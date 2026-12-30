import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => '&#'+c.charCodeAt(0)+';');
export function link(href,label) {
  if (!/^(?:https:\/\/[^/]|\/(?!\/))/.test(href) || /[\\\s]/.test(href)) throw Error('Invalid link');
  return '<a href="'+esc(href)+'">'+esc(label)+'</a>';
}
export function schema(data) {
  const json = JSON.stringify({'@context':'https://schema.org',...data}).replaceAll('<','\\u003c');
  return '<script type="application/ld+json">'+json+'</script>';
}

// Validate published HTML, not application query states. Sitemap URLs must be
// their own canonical; a search/filter URL can intentionally canonicalize home.
const unescape = value => value.replace(/&#(x[\da-f]+|\d+);|&(amp|quot|apos|lt|gt);/gi, (_, code, name) =>
  code ? String.fromCodePoint(code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code)) :
    ({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'})[name.toLowerCase()]);
function attributes(tag) {
  const result={};
  for(const m of tag.matchAll(/([^\s=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
    result[m[1].toLowerCase()]=unescape(m[2]??m[3]??m[4]);
  return result;
}
export function verifyIndexableHtml(html, url) {
  const clean=html.replace(/<!--[\s\S]*?-->/g,'')
    .replace(/<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  const head=clean.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1];
  if(head===undefined) throw Error('Missing HTML head: '+url);
  const readTags=section=>[...section.matchAll(/<(link|meta)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)]
    .map(m=>({tag:m[1].toLowerCase(),...attributes(m[0])}));
  const tags=readTags(head);
  const canonical=tags.filter(t=>t.tag==='link'&&t.rel?.toLowerCase().split(/\s+/).includes('canonical'));
  if(canonical.length!==1) throw Error('Expected one canonical: '+url);
  const target=canonical[0].href;
  if(!target?.startsWith('https://') || new URL(target).href!==new URL(url).href)
    throw Error('Canonical mismatch: '+url+' -> '+target);
  // Google also honors robots meta in the body. Keep canonical restricted to
  // the head, but never publish a sitemap page with an active body noindex.
  if(readTags(clean).some(t=>t.tag==='meta'&&['robots','googlebot','googlebot-news','yeti'].includes(t.name?.toLowerCase())&&
    /(?:^|[\s,])(?:noindex|none)(?:$|[\s,])/i.test(t.content||''))) throw Error('Noindex sitemap page: '+url);
  if(readTags(clean).some(t=>t.tag==='meta'&&t['http-equiv']?.toLowerCase()==='refresh')) throw Error('Redirecting sitemap page: '+url);
  return {url:new URL(url).href,canonical:new URL(target).href};
}

// HTTP checks are explicitly opt-in and only for canonical sitemap pages.
// Search/filter states and intentional aliases must not be passed to this API.
function googleWebNoindex(value) {
  const directives=new Set(['max-snippet','max-image-preview','max-video-preview','unavailable_after']);
  for(let token of value.split(',')) {
    token=token.trim();
    const scoped=token.match(/^([a-z*][a-z\d_-]*):\s*(.*)$/i);
    if(scoped) {
      const name=scoped[1].toLowerCase();
      // A named directive's value (e.g. max-image-preview: none) is not noindex.
      if(directives.has(name)) continue;
      if(!['*','googlebot'].includes(name)) continue;
      token=scoped[2];
      if(/^[a-z][a-z\d_-]*:/i.test(token)) continue;
    }
    // Fetch combines repeated header lines. An unscoped comma-separated rule
    // may be a new global header, so never inherit another crawler's scope.
    if(/(?:^|\s)(?:noindex|none)(?:$|\s)/i.test(token)) return true;
  }
  return false;
}

export async function verifyPublishedPage(url, {fetcher=fetch,timeoutMs=10000}={}) {
  const target=new URL(url);
  if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash)
    throw Error('Expected canonical HTTPS sitemap URL: '+url);
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000) throw Error('Invalid HTTP timeout');
  const response=await fetcher(target.href, {redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
  try {
    if(response.status!==200||response.redirected||(response.url&&new URL(response.url).href!==target.href))
      throw Error('Non-canonical HTTP response: '+url+' (HTTP '+response.status+')');
    if(!/^text\/html(?:\s*;|\s*$)/i.test(response.headers.get('content-type')||''))
      throw Error('Expected HTML response: '+url);
    if(googleWebNoindex(response.headers.get('x-robots-tag')||''))
      throw Error('HTTP noindex sitemap page: '+url);
    if(response.headers.has('refresh')) throw Error('HTTP refresh sitemap page: '+url);
    // A conflicting canonical in HTTP Link is also a conflicting signal, even
    // when the HTML canonical is correct. Do not fetch the header's target.
    const links=response.headers.get('link')||'';
    for(const match of links.matchAll(/<([^>]*)>((?:[^"<]|"[^"]*")*)(?=,\s*<|$)/g)) {
      const rel=match[2].match(/;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,]+))/i);
      if((rel?.[1]??rel?.[2]??'').toLowerCase().split(/\s+/).includes('canonical')&&
        new URL(match[1],target).href!==target.href) throw Error('HTTP canonical mismatch: '+url);
    }
    return {...verifyIndexableHtml(await response.text(),target.href),status:response.status};
  } finally {
    if(!response.bodyUsed) await response.body?.cancel();
  }
}


// Shared parser for generated XML and published XML, including CDATA locations.
function readSitemap(xml) {
  const clean=xml.replace(/<!--[\s\S]*?-->/g,'');
  const kind=clean.match(/<(sitemapindex|urlset)\b/)?.[1];
  if(!kind) throw Error('Unsupported sitemap');
  const entries=[...clean.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/g)];
  const locations=entries.map(([,raw])=>{
    const value=raw.trim();
    const cdata=value.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
    if(!cdata&&value.includes('<')) throw Error('Invalid sitemap location');
    return cdata?cdata[1].trim():unescape(value);
  });
  if(!locations.length||locations.some(v=>!v)) throw Error('Empty sitemap');
  if((clean.match(/<loc\b/g)||[]).length!==entries.length) throw Error('Malformed sitemap location');
  return {kind,locations};
}

// Explicit production audit: same-origin sitemap traversal and bounded GETs.
// Errors contain a report so CI can retain every failed URL without hiding failures.
export async function verifyPublishedSite({base,sitemap='sitemap.xml',fetcher=fetch,
  timeoutMs=10000,concurrency=4,maxPages=10000,maxSitemaps=100}={}) {
  const root=new URL(base);
  if(root.protocol!=='https:'||root.username||root.password||root.search||root.hash||!root.pathname.endsWith('/'))
    throw Error('Invalid site base');
  for(const [name,value,limit] of [['timeout',timeoutMs,120000],['concurrency',concurrency,8],['maxPages',maxPages,50000],['maxSitemaps',maxSitemaps,1000]])
    if(!Number.isInteger(value)||value<1||value>limit) throw Error('Invalid '+name);
  const checked=value=>{
    const url=new URL(value);
    if(url.origin!==root.origin||!url.pathname.startsWith(root.pathname)||url.username||url.password||url.search||url.hash)
      throw Error('Non-canonical sitemap URL: '+value);
    return url.href;
  };
  const maps=new Set(),pages=new Set();
  async function visit(value) {
    const url=checked(value);
    if(maps.has(url)) throw Error('Duplicate or cyclic sitemap: '+url);
    if(maps.size>=maxSitemaps) throw Error('Sitemap limit exceeded');
    maps.add(url);
    const response=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
    let xml;
    try {
      if(response.status!==200||response.redirected||(response.url&&new URL(response.url).href!==url))
        throw Error('Non-canonical sitemap HTTP response: '+url+' (HTTP '+response.status+')');
      if(!/^(?:application|text)\/xml(?:\s*;|\s*$)/i.test(response.headers.get('content-type')||''))
        throw Error('Expected XML sitemap: '+url);
      xml=await response.text();
    } finally { if(!response.bodyUsed) await response.body?.cancel(); }
    const {kind,locations}=readSitemap(xml);
    for(const location of locations) {
      const target=checked(location);
      if(kind==='sitemapindex') await visit(target);
      else {
        if(pages.has(target)) throw Error('Duplicate sitemap page: '+target);
        if(pages.size>=maxPages) throw Error('Sitemap page limit exceeded');
        pages.add(target);
      }
    }
  }
  await visit(new URL(sitemap,root).href);
  const urls=[...pages],failures=[];
  let next=0,passed=0;
  await Promise.all(Array.from({length:Math.min(concurrency,urls.length)},async()=>{
    while(next<urls.length) {
      const url=urls[next++];
      try { await verifyPublishedPage(url,{fetcher,timeoutMs}); passed++; }
      catch(error) { failures.push({url,error:error.message}); }
    }
  }));
  const report={base:root.href,pages:urls.length,sitemaps:maps.size,passed,failed:failures.length,
    failures:failures.sort((a,b)=>a.url.localeCompare(b.url))};
  if(failures.length) throw Object.assign(Error('Published SEO validation failed: '+failures.length+' URLs'),{report});
  return report;
}

// Static validation only: HTTP redirects, headers and Google's selected
// canonical still require a separate production/Search Console check.
export async function verifyStaticSite({out,base,sitemap='sitemap.xml'}) {
  const root=new URL(base),seenMaps=new Set(),seenPages=new Set();
  if(root.protocol!=='https:' || root.search || root.hash || !base.endsWith('/')) throw Error('Invalid site base');
  const localPath=url=>{
    const u=new URL(url);
    if(u.origin!==root.origin || !u.pathname.startsWith(root.pathname) || u.search || u.hash || u.username || u.password)
      throw Error('Non-canonical sitemap URL: '+url);
    const relative=u.pathname.slice(root.pathname.length);
    const key=routeKey(relative);
    return path.join(out,decodeURIComponent(key),!key||key.endsWith('/')?'index.html':'');
  };
  async function visit(url){
    if(seenMaps.has(url)) throw Error('Duplicate or cyclic sitemap: '+url);
    seenMaps.add(url);
    const xml=await readFile(localPath(url),'utf8');
    const {locations}=readSitemap(xml);
    if(!locations.length) throw Error('Empty sitemap: '+url);
    if(/<sitemapindex\b/.test(xml)){
      for(const loc of locations) await visit(new URL(loc).href);
    }else if(/<urlset\b/.test(xml)){
      for(const loc of locations){
        const page=new URL(loc).href;
        if(seenPages.has(page)) throw Error('Duplicate sitemap page: '+page);
        seenPages.add(page);
        verifyIndexableHtml(await readFile(localPath(page),'utf8'),page);
      }
    }else throw Error('Unsupported sitemap: '+url);
  }
  await visit(new URL(sitemap,base).href);
  return {pages:seenPages.size,sitemaps:seenMaps.size};
}

// Routes are relative to a service root. Normalize both Korean and percent-encoded input.
function routeKey(route) {
  if (!route) return '';
  const parts = route.replace(/\/$/,'').split('/');
  const encoded = parts.map(part=>{
    const value = decodeURIComponent(part).normalize('NFC');
    if (!value || value==='.' || value==='..' || /[\\/%?#:\x00-\x1f]/.test(value)) throw Error('Invalid route');
    return encodeURIComponent(value).replaceAll("'",'%27');
  });
  return encoded.join('/')+(route.endsWith('/')?'/':'');
}

export function groupRegions(rows, getKey, minimum=1) {
  const groups = new Map();
  for(const row of rows) {
    const key=getKey(row);
    if(!key) continue;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  return [...groups].filter(([,items])=>items.length>=minimum);
}

export function createSite({out,base,name,icon='icon-192.png',existing=[''],footer='',language='ko'}) {
  const origin=new URL(base);
  if(origin.protocol!=='https:' || origin.username || origin.password || origin.search || origin.hash ||
     origin.href!==base || !base.endsWith('/') || !name) throw Error('Invalid HTTPS service root');
  const urls=new Set();
  const register=route=>{
    const key=routeKey(route);
    if(urls.has(key)) throw Error('Duplicate URL '+key);
    if((base+key).length>=2048) throw Error('URL too long');
    urls.add(key);
    return key;
  };
  existing.forEach(register);
  const urlFor=route=>base+routeKey(route);
  const list=rows=>'<ul>'+rows.map(([p,n])=>'<li>'+link(urlFor(p),n)+'</li>').join('')+'</ul>';
  // body and footer are trusted template HTML. Escape data at the service boundary.
  async function page(route,title,desc,body,parents=[],extra=[]) {
    if(!route.endsWith('/') || !title || !desc) throw Error('Page needs a directory, title and description');
    const key=register(route);
    const url=base+key;
    const trail=[['',name],...parents,[key,title]];
    const crumb={'@type':'BreadcrumbList',itemListElement:trail.map(([p,label],i)=>({
      '@type':'ListItem',position:i+1,name:label,item:urlFor(p)
    }))};
  const html=`<!doctype html><html lang="${esc(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | ${esc(name)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(title)} | ${esc(name)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${esc(urlFor(icon))}"><meta property="og:description" content="${esc(desc)}">
${[crumb,...extra].map(schema).join('\n')}
<style>body{max-width:780px;margin:auto;padding:28px 20px 64px;font:17px/1.7 system-ui,sans-serif;color:#152e2a;word-break:keep-all;overflow-wrap:anywhere}a{color:#006652;text-underline-offset:4px}nav,footer,small{font-size:15px;color:#475f5a}h1{font-size:clamp(26px,5vw,38px);line-height:1.3}h2{font-size:21px;margin:32px 0 8px}ul{padding:0;list-style:none}li,footer{border-top:1px solid #d9e6e1;padding:13px 0}li a{font-weight:650}.cta a{display:inline-block;padding:12px 18px;border-radius:10px;background:#006652;color:white;text-decoration:none}footer{margin-top:36px}</style></head>
<body><nav>${trail.slice(0,-1).map(([p,n])=>link(urlFor(p),n)).join(' › ')}</nav><main><h1>${esc(title)}</h1><p>${esc(desc)}</p>${body}</main>
<footer>${footer}</footer></body></html>`;
    const dir=path.join(out,decodeURIComponent(key));
    await mkdir(dir,{recursive:true});
    await writeFile(path.join(dir,'index.html'),html);
  }

  async function faqPage({route,title,description,entries,intro='',parents=[]}){
    if(!entries.length || entries.some(([q,a])=>!q?.trim()||!a?.trim())) throw Error('Empty FAQ');
    const body=entries.map(([q,a])=>'<h2>'+esc(q)+'</h2><p>'+esc(a)+'</p>').join('');
    const mainEntity=entries.map(([name,text])=>({'@type':'Question',name,acceptedAnswer:{'@type':'Answer',text}}));
    await page(route,title,description,intro+body,parents,[{'@type':'FAQPage',mainEntity}]);
  }

  async function finish({summary,links=[],note='',robots='User-agent: *\nAllow: /',chunkSize=20000,verifyPages=false}={}) {
    if(!urls.size || !Number.isInteger(chunkSize) || chunkSize<1 || chunkSize>20000) throw Error('Invalid sitemap size');
    await mkdir(out,{recursive:true});
    const xml=(tag,items)=>'<?xml version="1.0" encoding="UTF-8"?>\n<'+tag+
      ' xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+items.join('\n')+'\n</'+tag+'>\n';
    const rows=[...urls].sort().map(key=>'<url><loc>'+base+key+'</loc></url>');
    if(rows.length>chunkSize*50000) throw Error('Too many sitemap shards');
    const shards=[];
    for(let i=0;i<rows.length;i+=chunkSize){
      const file=rows.length<=chunkSize?'sitemap.xml':'sitemap-'+(shards.length+1)+'.xml';
      await writeFile(path.join(out,file),xml('urlset',rows.slice(i,i+chunkSize)));
      shards.push('<sitemap><loc>'+base+file+'</loc></sitemap>');
    }
    if(shards.length>1) await writeFile(path.join(out,'sitemap.xml'),xml('sitemapindex',shards));
    if(robots!==false && origin.pathname==='/') {
      await writeFile(path.join(out,'robots.txt'),robots.trim()+'\n\nSitemap: '+base+'sitemap.xml\n');
    }
    if(summary){
      const refs=links.map(([route,label])=>{
        const url=route.startsWith('https://')?new URL(route).href:urlFor(route);
        return '- ['+label+']('+url+')';
      });
      await writeFile(path.join(out,'llms.txt'),['# '+name,'','> '+summary,'',...refs,'',note,''].join('\n'));
    }
    if(verifyPages) await verifyStaticSite({out,base});
    return {count:urls.size,shards:shards.length};
  }
  return {page,faqPage,list,urlFor,finish};
}

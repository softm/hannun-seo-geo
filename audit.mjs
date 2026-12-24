const sites=[["bunyanghannun","https://softm.github.io/bunyanghannun/"]];
async function read(url) {
 try {
  const r=await fetch(url,{signal:AbortSignal.timeout(12000),headers:{'User-Agent':'Hannun-service-owner-SEO-check/1.0'}});
  return {url:r.url,status:r.status,s:r.ok?(await r.text()).slice(0,3500000):''};
 }catch{return {url,status:0,s:''}}
}
async function inspect([n,url]){
 const h=await read(url),root=new URL(h.url);
 if(!['softm.github.io','dolbomhannun.kr'].includes(root.hostname)&&!root.hostname.endsWith('.softm.net')&&!root.hostname.endsWith('.designboard.net'))return;
 const [sm,robots,ai,guide,region]=await Promise.all(['sitemap.xml','/robots.txt','llms.txt','guide/','region/'].map(p=>read(new URL(p,root).href)));
 const ld=doc=>[...doc.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].flatMap(m=>[...m[1].matchAll(/"@type"\s*:\s*"([\w]+)"/g)].map(x=>x[1]));
 console.log('AUDIT '+JSON.stringify({n,url:h.url,status:h.status,canonical:h.s.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)/i)?.[1]||'',ld:[...new Set(ld(h.s))],sitemap:sm.status,urls:(sm.s.match(/<loc>/gi)||[]).length,robots:/user-agent:/i.test(robots.s)&&!/<html/i.test(robots.s),llms:ai.status===200&&/^#/.test(ai.s),faq:ld(guide.s).includes('FAQPage')||ld(h.s).includes('FAQPage'),regions:region.status===200&&ld(region.s).includes('BreadcrumbList')}));
}
await Promise.all(Array.from({length:3},async()=>{while(sites.length)await inspect(sites.shift())}));

const targets=[["bunyanghannun","https://softm.github.io/bunyanghannun/"]];
for(const [n,url] of targets){
  const check=async path=>read(url+path+'?verify=rollout1');
  const sitemap=await check('sitemap.xml');
  const urls=[...sitemap.s.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
  const errors=[];
  const paths=urls.filter(item=>item.startsWith(url));
  if(paths.length!==urls.length||new Set(paths).size!==urls.length||urls.length<4)errors.push('sitemap');
  if(!(await check('llms.txt')).s.includes(url+'guide/'))errors.push('llms');
  if(new URL(url).pathname==='/'&&!(await check('robots.txt')).s.includes(url+'sitemap.xml'))errors.push('robots');
  const regions=paths.filter(s=>s.startsWith(url+'region/')&&s!==url+'region/').length;
  if(!regions)errors.push('no regions');
  await Promise.all(Array.from({length:5},async()=>{
    while(paths.length){
      const u=paths.pop(),p=u.slice(url.length);
      let doc=await check(p);
      if(doc.status!==200)doc=await read(u);
      if(doc.status!==200){errors.push(p+' HTTP '+doc.status);continue}
      if(p.endsWith('.html'))continue;
      if(!doc.s.includes('rel="canonical" href="'+u+'"'))errors.push(p+' canonical');
      const expected=!p?'WebApplication':p==='guide/'?'FAQPage':p==='region/'?'BreadcrumbList':'ItemList';
      try{
        const ld=[...doc.s.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map(m=>JSON.parse(m[1]));
        if(!ld.some(v=>v['@type']===expected))errors.push(p+' '+expected);
      }catch{errors.push(p+' schema')}
      await new Promise(r=>setTimeout(r,125));
    }
  }));
  console.log('RESULT '+JSON.stringify({n,total:urls.length,regions,failed:errors.length,errors:errors.slice(0,4)}));
  if(errors.length)process.exitCode=1;
}

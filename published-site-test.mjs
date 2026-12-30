import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyPublishedSite,verifyPublishedPage} from './index.mjs';
const base='https://example.org/';
const map=(urls,kind='urlset')=>`<${kind}>${urls.map(url=>`<loc>${url}</loc>`).join('')}</${kind}>`;
const page=url=>`<head><link rel="canonical" href="${url}"></head><body>ok</body>`;
const xml=body=>new Response(body,{headers:{'content-type':'application/xml'}});
const html=body=>new Response(body,{headers:{'content-type':'text/html'}});
test('published site follows same-origin nested maps and CDATA with bounded concurrency',async()=>{
 let active=0,max=0;const calls=[];
 const urls=Array.from({length:9},(_,i)=>base+i+'/');
 const report=await verifyPublishedSite({base,concurrency:2,fetcher:async(url,options)=>{
  calls.push(url);assert.equal(options.redirect,'manual');
  if(url===base+'sitemap.xml')return xml(map([base+'nested.xml'],'sitemapindex'));
  if(url===base+'nested.xml')return xml(map(urls.map(u=>`<![CDATA[${u}]]>`)));
  active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;
  return html(page(url));
 }});
 assert.equal(report.passed,9);assert.equal(report.sitemaps,2);assert.equal(calls.length,11);assert.equal(max,2);
});
test('published site collects all page failures and throws with URL report',async()=>{
 const urls=[base+'ok/',base+'blocked/',base+'error/'];
 await assert.rejects(verifyPublishedSite({base,fetcher:async url=>url.endsWith('.xml')?xml(map(urls)):
  url.includes('blocked')?html(page(url)+'<meta name="robots" content="noindex">'):
  url.includes('error')?new Response('down',{status:503}):html(page(url))}),error=>{
  assert.equal(error.report.passed,1);assert.equal(error.report.failed,2);return true;
 });
});
test('foreign URLs, aliases, cycles, duplicates, empty and malformed maps fail closed',async()=>{
 for(const body of [map(['https://other.example/']),map([base+'?q=x']),map([base,base]),map([]),
  '<urlset><loc>broken</urlset>',map([base+'sitemap.xml'],'sitemapindex')]){
  const calls=[];
  await assert.rejects(verifyPublishedSite({base,fetcher:async url=>{calls.push(url);return xml(body);}}));
  assert.deepEqual(calls,[base+'sitemap.xml']);
 }
});
test('redirected and non-XML sitemaps and traversal limits fail before page requests',async()=>{
 for(const response of [new Response('',{status:302}),html('<html>not XML</html>')])
  await assert.rejects(verifyPublishedSite({base,fetcher:async()=>response}));
 await assert.rejects(verifyPublishedSite({base,maxPages:1,fetcher:async()=>xml(map([base,base+'two/']))}),/limit/);
 await assert.rejects(verifyPublishedSite({base,maxSitemaps:1,fetcher:async()=>xml(map([base+'child.xml'],'sitemapindex'))}),/limit/);
 for(const options of [{concurrency:0},{concurrency:9},{timeoutMs:0},{maxPages:0},{maxSitemaps:0}])
  await assert.rejects(verifyPublishedSite({base,...options,fetcher:()=>assert.fail('must not request')}),/Invalid/);
});
test('HTTP canonical conflict is rejected when followed by other Link values; body refresh fails',async()=>{
 await assert.rejects(verifyPublishedPage(base,{fetcher:async()=>new Response(page(base),{headers:{
  'content-type':'text/html',link:'<https://other.example/>; rel="canonical", </style.css>; rel="stylesheet"'}})}),/canonical mismatch/);
 await assert.rejects(verifyPublishedPage(base,{fetcher:async()=>html(page(base)+'<meta http-equiv="refresh" content="0;url=/other/">')}),/Redirecting/);
});

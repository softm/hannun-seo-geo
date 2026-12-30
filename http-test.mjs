import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyPublishedPage} from './index.mjs';
const url='https://example.org/지역/';
const html=`<head><link rel="canonical" href="${new URL(url).href}"></head><body>지역 안내</body>`;
const fixture=(headers={},body=html,status=200)=>new Response(body,{status,headers:{'content-type':'text/html; charset=utf-8',...headers}});
const run=(response)=>verifyPublishedPage(url,{fetcher:async()=>response});

test('HTTP canonical page validates HTML and sends one bounded request without following redirects',async()=>{
 let calls=0;
 const result=await verifyPublishedPage(url,{timeoutMs:5000,fetcher:async(actual,options)=>{
  calls++; assert.equal(actual,new URL(url).href);assert.equal(options.redirect,'manual');
  assert.ok(options.signal instanceof AbortSignal);return fixture();
 }});
 assert.equal(calls,1);assert.deepEqual(result,{url:new URL(url).href,canonical:new URL(url).href,status:200});
});
test('reject all redirect/error statuses rather than silently accepting the target HTML',async()=>{
 for(const status of [301,302,303,307,308,404,429,500,503]){
  const response=fixture({location:'https://other.example/'},html,status);
  await assert.rejects(run(response),/Non-canonical HTTP/);
  assert.equal(response.body.locked,false);
 }
});
test('a fetch adapter that follows redirects cannot hide the redirect',async()=>{
 for(const properties of [{redirected:true},{url:'https://example.org/other/'}]){
  const response=fixture();for(const [key,value] of Object.entries(properties))Object.defineProperty(response,key,{value});
  await assert.rejects(run(response),/Non-canonical HTTP/);
 }
});
test('HTTP Google web noindex/none overrides an otherwise valid HTML page',async()=>{
 for(const value of ['noindex','NoIndex, nofollow','none','googlebot: noindex, nofollow',
  'bingbot: index, googlebot: none','noindex, googlebot: index','max-snippet: 40, noindex'])
  await assert.rejects(run(fixture({'X-Robots-Tag':value})),/HTTP noindex/);
});
test('other crawler directives and unrestricted Google web responses are not false positives',async()=>{
 for(const value of ['index, follow','nofollow','max-snippet:40, max-image-preview:large',
  'bingbot: noindex, nofollow','googlebot-image: noindex','googlebot-news: noindex','bingbot: noindex, googlebot: index'])
  assert.equal((await run(fixture({'X-Robots-Tag':value}))).status,200);
});
test('HTTP Refresh and non-HTML responses fail',async()=>{
 await assert.rejects(run(fixture({refresh:'0; url=/'})),/HTTP refresh/);
 for(const type of ['application/json','text/plain','application/xhtml+xml',''])
  await assert.rejects(run(fixture({'content-type':type})),/Expected HTML/);
});
test('HTML canonical, noindex and meta refresh checks still apply to published pages',async()=>{
 for(const body of ['<head></head>',html.replace(new URL(url).href,'https://example.org/'),
  html.replace('</head>','<meta name="robots" content="noindex"></head>'),
  html.replace('</head>','<meta http-equiv="refresh" content="0; url=/"></head>')])
  await assert.rejects(run(fixture({},body)));
});
test('conflicting HTTP Link canonical fails without confusing alternate/style links',async()=>{
 for(const link of ['<https://other.example/>; rel="canonical"','</>; rel=canonical',
  '</style.css>; rel=stylesheet, </>; rel="alternate canonical"'])
  await assert.rejects(run(fixture({link})),/HTTP canonical mismatch/);
 for(const link of [`<${new URL(url).href}>; rel="canonical"`,
  `<${new URL(url).pathname}>; rel=canonical`, '</style.css>; rel=stylesheet, </en/>; rel="alternate"; hreflang="en"'])
  assert.equal((await run(fixture({link}))).status,200);
});
test('query/alias policy violations and invalid timeouts fail before any network call',async()=>{
 const fetcher=()=>assert.fail('must not fetch');
 for(const value of ['http://example.org/','https://example.org/?region=41','https://example.org/#map','https://user:password@example.org/'])
  await assert.rejects(verifyPublishedPage(value,{fetcher}),/canonical HTTPS/);
 for(const timeoutMs of [0,-1,Infinity,120001,1.5])await assert.rejects(verifyPublishedPage(url,{fetcher,timeoutMs}),/timeout/);
});
test('network failures remain failures, not successful indexing claims',async()=>{
 await assert.rejects(verifyPublishedPage(url,{fetcher:async()=>{throw Error('network unavailable')}}),/network unavailable/);
});

test('named robots directive values never become standalone noindex rules',async()=>{
 for(const value of ['max-image-preview: none','max-image-preview:none','googlebot: max-image-preview: none',
  'max-snippet: 0, max-image-preview: none'])
  assert.equal((await run(fixture({'X-Robots-Tag':value}))).status,200);
 await assert.rejects(run(fixture({'X-Robots-Tag':'max-image-preview: none, noindex'})),/HTTP noindex/);
});
test('combined repeated headers cannot conceal a global indexing prohibition',async()=>{
 const headers=new Headers([['content-type','text/html'],['X-Robots-Tag','bingbot: nofollow'],['X-Robots-Tag','noindex']]);
 await assert.rejects(run(new Response(html,{headers})),/HTTP noindex/);
 for(const value of ['bingbot: nofollow, none','googlebot-image: nofollow, noindex'])
  await assert.rejects(run(fixture({'X-Robots-Tag':value})),/HTTP noindex/);
});

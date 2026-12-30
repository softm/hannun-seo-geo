import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSite,groupRegions,link,verifyIndexableHtml,verifyStaticSite} from './index.mjs';

async function site(t,base='https://demo.example/'){
  const out=await mkdtemp(join(tmpdir(),'hannun-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  return {...createSite({out,base,name:'공원한눈'}),read:file=>readFile(join(out,file),'utf8')};
}
test('Korean names, one canonical, visible FAQ and safe JSON-LD',async t=>{
  const s=await site(t);
  await s.faqPage({route:'지역/',title:'질문',description:'안내',entries:[['운영시간?','</script> & 18시']]});
  const html=await s.read('지역/index.html');
  assert.ok(html.includes('href="'+s.urlFor('지역/')+'"'));
  assert.match(html,/&#60;\/script&#62; &#38; 18시/);
  const objects=[...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m=>JSON.parse(m[1]));
  assert.equal(objects[1].mainEntity[0].acceptedAnswer.text,'</script> & 18시');
  assert.equal(objects[0].itemListElement[0].name,'공원한눈');
  await assert.rejects(s.page(encodeURIComponent('지역')+'/','X','Y',''),/Duplicate/);
  await s.finish({summary:'공원 정보',links:[['지역/','지역 안내']]});
  assert.match(await s.read('robots.txt'),/https:\/\/demo.example\/sitemap.xml/);
  assert.ok((await s.read('llms.txt')).includes(s.urlFor('지역/')));
});
test('subdirectory, split sitemap, group minimum and isolation',async t=>{
  const s=await site(t,'https://example.org/demo/');
  assert.deepEqual(groupRegions(['A','A','B',''],x=>x,2),[['A',['A','A']]]);
  await s.page('region/','지역','목록',s.list([['','홈']]));
  assert.deepEqual(await s.finish({chunkSize:1}),{count:2,shards:2});
  assert.match(await s.read('sitemap.xml'),/sitemapindex/);
  assert.match(await s.read('sitemap-2.xml'),/example.org\/demo\/region\//);
  await assert.rejects(s.read('robots.txt'),{code:'ENOENT'});
});
test('reject path traversal, unsafe links and insecure origin',async t=>{
  const s=await site(t);
  for(const key of ['../','%2e%2e/','x%2fy/','//host/','x?y/','x%5cy/'])assert.throws(()=>s.urlFor(key));
  assert.throws(()=>link('javascript:alert(1)','x'));
  assert.throws(()=>createSite({base:'http://example.org/',name:'x'}));
});

test('indexable HTML rejects missing, duplicate, alternate, noindex and redirect heads',()=>{
  const url='https://example.org/지역/';
  const canonical=`<LINK HREF='${new URL(url).href}' REL='canonical'>`;
  const wrap=extra=>`<html><head>${canonical}${extra}</head><body>지역 안내</body></html>`;
  assert.equal(verifyIndexableHtml(wrap(''),url).url,new URL(url).href);
  for(const extra of [canonical,'<meta name="robots" content="max-snippet:20, NOINDEX">',
    '<meta content="none" name="googlebot">','<meta http-equiv="Refresh" content="0; url=/">'])
    assert.throws(()=>verifyIndexableHtml(wrap(extra),url));
  assert.throws(()=>verifyIndexableHtml('<head></head>',url),/one canonical/);
  assert.throws(()=>verifyIndexableHtml(wrap(''),'https://example.org/other/'),/mismatch/);
  assert.throws(()=>verifyIndexableHtml(wrap(''),url+'?filter=1'),/mismatch/);
  assert.doesNotThrow(()=>verifyIndexableHtml(wrap('<!-- <meta name="robots" content="noindex"> -->'+
    '<script>const example = \'<meta name="robots" content="noindex">\';</script>'),url));
});

test('strict finish checks existing HTML, Korean paths and every sitemap shard',async t=>{
  const out=await mkdtemp(join(tmpdir(),'hannun-verify-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  const base='https://example.org/app/';
  const s=createSite({out,base,name:'한눈'});
  await s.page('지역/','지역','설명','<p>실제 지역 안내</p>');
  await assert.rejects(s.finish({verifyPages:true,chunkSize:1}),{code:'ENOENT'});
  const writeHome=extra=>writeFile(join(out,'index.html'),`<head><link rel="canonical" href="${base}">${extra}</head>`);
  await writeHome('<meta name="robots" content="noindex">');
  await assert.rejects(s.finish({verifyPages:true,chunkSize:1}),/Noindex/);
  await writeHome('');
  assert.deepEqual(await s.finish({verifyPages:true,chunkSize:1}),{count:2,shards:2});
  assert.deepEqual(await verifyStaticSite({out,base}),{pages:2,sitemaps:3});
  await writeFile(join(out,'지역/index.html'),`<head><link rel="canonical" href="${base}"></head>`);
  await assert.rejects(verifyStaticSite({out,base}),/mismatch/);
});

test('sitemap validation rejects aliases, query URLs, duplicates and foreign URLs',async t=>{
  const out=await mkdtemp(join(tmpdir(),'hannun-invalid-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  const base='https://example.org/';
  await writeFile(join(out,'index.html'),`<head><link href="${base}" rel="canonical"></head>`);
  for(const urls of [[base+'index.html'],[base+'?region=41'],[base,base],['https://other.example/']]){
    await writeFile(join(out,'sitemap.xml'),'<urlset>'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>');
    await assert.rejects(verifyStaticSite({out,base}));
  }
  await writeFile(join(out,'sitemap.xml'),`<sitemapindex><sitemap><loc>${base}sitemap.xml</loc></sitemap></sitemapindex>`);
  await assert.rejects(verifyStaticSite({out,base}),/cyclic/);
});

test('body robots directives are enforced; markup examples in raw-text elements are ignored',()=>{
  const url='https://example.org/region/';
  const head=`<head><link rel="canonical" href="${url}"></head>`;
  for(const tag of ['<meta name="robots" content="noindex">','<meta content="none" name="googlebot">'])
    assert.throws(()=>verifyIndexableHtml(head+'<body>'+tag+'</body>',url),/Noindex/);
  for(const tag of ['script','style','textarea','title'])
    assert.doesNotThrow(()=>verifyIndexableHtml(head+`<body><${tag}><meta name="robots" content="noindex"></${tag}></body>`,url));
  assert.doesNotThrow(()=>verifyIndexableHtml(head+'<body><!-- <meta name="robots" content="noindex"> --></body>',url));
});

test('static sitemap validates CDATA pages instead of silently skipping them',async(t)=>{
  const out=await mkdtemp(join(tmpdir(),'seo-cdata-'));
  t.after(()=>rm(out,{recursive:true,force:true}));
  const base='https://example.org/';
  await writeFile(join(out,'index.html'),`<head><link rel="canonical" href="${base}"></head><body><meta name="robots" content="noindex"></body>`);
  await writeFile(join(out,'sitemap.xml'),`<urlset><url><loc><![CDATA[${base}]]></loc></url></urlset>`);
  await assert.rejects(verifyStaticSite({out,base}),/Noindex/);
});

test('HTML robots preview values do not block indexing but standalone none does',()=>{
 const url='https://example.org/';
 const html=value=>`<head><link rel="canonical" href="${url}"><meta name="robots" content="${value}"></head>`;
 for(const value of ['max-image-preview: none','max-image-preview:none','max-snippet: 0, max-image-preview: none'])
  assert.doesNotThrow(()=>verifyIndexableHtml(html(value),url));
 for(const value of ['max-image-preview: none, noindex','none','max-snippet: 0, none'])
  assert.throws(()=>verifyIndexableHtml(html(value),url),/Noindex/);
});

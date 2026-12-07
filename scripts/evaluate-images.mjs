// Normalize actually downloaded blog images with the same module as the app.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import purify from 'dompurify';
import JSZip from 'jszip';
await import('../src/core.js');globalThis.JSZip=JSZip;
const {chromium}=await import(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?pathToFileURL(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright/index.mjs').href:'playwright');
const fetched=JSON.parse(await readFile('test-output/live-images/fetch-results.json','utf8')),byURL=new Map(fetched.map(i=>[i.url,i]));
const source=await readFile('src/media.js','utf8');
const server=createServer((req,res)=>{res.writeHead(200,{'content-type':req.url==='/media.js'?'text/javascript':'text/html'});res.end(req.url==='/media.js'?source:'<!doctype html><title>Image evaluation</title>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const cases=JSON.parse(await readFile('eval/blog-cases.json','utf8')).filter(c=>/^(wbw|vogels)-/.test(c.id)),report=[];
await mkdir('test-output/media-epubs',{recursive:true});
try{
  const page=await browser.newPage();
  await page.route('https://**/*',async route=>{
    const item=byURL.get(route.request().url());
    if(!item||item.status!=='fetched'){await route.fulfill({status:502,body:'Image download failed'});return;}
    await route.fulfill({status:200,contentType:item.type,headers:{'access-control-allow-origin':'*'},body:await readFile('test-output/live-images/'+item.file)});
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  for(const item of cases){
    const article=JSON.parse(await readFile(`test-output/extracted-articles/${item.id}.json`,'utf8'));
    const dom=new JSDOM('',{url:article.url});globalThis.document=dom.window.document;globalThis.XMLSerializer=dom.window.XMLSerializer;globalThis.DOMPurify=purify(dom.window);
    const box=Pagebound.cleanHTML(article.html,article.url),sources=[...new Set([...box.querySelectorAll('img')].map(n=>n.getAttribute('src')))];
    const normalized=await page.evaluate(async sources=>{const {imageAsset}=await import('/media.js');const assets={},failures=[];for(const src of sources){try{assets[src]=await imageAsset(src);}catch(e){failures.push({src,error:e.message});}}return {assets,failures};},sources);
    article.assets=normalized.assets;
    const output=await Pagebound.makeEPUB([article],{images:true,profile:'large'});
    const file=`test-output/media-epubs/${item.id}.epub`;await writeFile(file,output.bytes);
    const zip=await JSZip.loadAsync(output.bytes),chapter=new dom.window.DOMParser().parseFromString(await zip.file('OEBPS/article-1.xhtml').async('string'),'application/xml');
    const images=[...chapter.querySelectorAll('img')];
    for(const img of images){assert.ok(!/^https?:/.test(img.getAttribute('src')));const asset=zip.file('OEBPS/'+img.getAttribute('src'));assert.ok(asset);assert.ok((await asset.async('uint8array')).length>0);}
    const missing=chapter.querySelectorAll('.missing-image').length;
    assert.equal(images.length+missing,item.reference.images);
    report.push({id:item.id,title:item.title,expectedImages:item.reference.images,downloaded:sources.filter(s=>byURL.get(s)?.status==='fetched').length,decodedAndEmbedded:images.length,markedMissing:missing,failures:normalized.failures,epubBytes:output.bytes.length,file,pass:normalized.failures.length===0&&images.length===item.reference.images});
  }
}finally{await browser.close();server.close();}
const result={evaluatedAt:new Date().toISOString(),scope:'Actual remote bytes fetched by Python using no redirects/5 MiB limit; decoded, normalized and embedded by the app imageAsset module in Chromium. Fetch permission prompts/CORS in an installed extension are not tested.',allPassed:report.every(c=>c.pass),cases:report};
await writeFile('test-output/media-evaluation.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
if(!result.allPassed)process.exitCode=1;

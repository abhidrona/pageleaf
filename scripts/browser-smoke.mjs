// Optional UI integration test. Uses a disposable browser profile and fixture-only host permission.
import {createServer} from 'node:http';
import {mkdtemp,cp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const packagePath=process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?pathToFileURL(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright/index.mjs')).href:'playwright';
const {chromium}=await import(packagePath);
const webMode=process.env.PAGEBOUND_WEB_QA==='1';
const root=path.resolve(import.meta.dirname,'..'),temp=await mkdtemp(path.join(tmpdir(),'pagebound-qa-'));
const fixture=`<!doctype html><html lang="en"><head><title>Reading fixture</title></head><body><nav>Ignore this menu</nav><article><h1>Reading fixture</h1><p>${'This is the full article. Its text should survive capture and EPUB conversion without any rewriting. '.repeat(12)}</p><div class="advertisement">Advertisement: remove me</div><h2>Preserving structure</h2><pre>public void example() {\n    return;\n}</pre><p>${'A readable document preserves headings and code while adapting to the reader’s settings. '.repeat(10)}</p></article></body></html>`;
const dynamicFixture=`<!doctype html><html><head><title>Dynamic article</title></head><body><main>Loading…</main><script>setTimeout(()=>{document.querySelector('main').innerHTML='<article><h1>Dynamic article</h1><p>${'Dynamically loaded article text must be preserved in full. '.repeat(30)}</p><p>Final dynamically loaded paragraph.</p></article>';},1000);</script></body></html>`;
const csp=JSON.parse(await readFile(path.join(root,'extension/manifest.json'),'utf8')).content_security_policy.extension_pages;
let imageBytes;
const server=createServer(async(req,res)=>{
  if(req.url==='/image.png' && imageBytes){res.writeHead(200,{'content-type':'image/png'});res.end(imageBytes);return;}
  if(req.url==='/article'){res.writeHead(200,{'content-type':'text/html'});res.end(fixture);return;}
  if(req.url==='/dynamic'){res.writeHead(200,{'content-type':'text/html'});res.end(dynamicFixture);return;}
  try{const pathname=new URL(req.url,'http://localhost').pathname;const file=path.resolve(root,'extension','.'+pathname);if(!file.startsWith(path.join(root,'extension')+path.sep))throw new Error('invalid path');const data=await readFile(file);res.writeHead(200,{'content-type':({'.html':'text/html','.js':'text/javascript','.css':'text/css'})[path.extname(file)]||'application/octet-stream','content-security-policy':csp});res.end(data);}catch{res.writeHead(404);res.end('Not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const url=`http://127.0.0.1:${server.address().port}/article`;
let context;
try{
  const ext=path.join(temp,'extension');await cp(path.join(root,'extension'),ext,{recursive:true});
  const manifest=JSON.parse(await readFile(path.join(ext,'manifest.json'),'utf8'));manifest.background={service_worker:'test-background.js'};manifest.host_permissions=['http://127.0.0.1/*'];
  await writeFile(path.join(ext,'manifest.json'),JSON.stringify(manifest));await writeFile(path.join(ext,'test-background.js'),'chrome.runtime.onInstalled.addListener(() => {});');
  context=await chromium.launchPersistentContext(path.join(temp,'profile'),{headless:true,executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',ignoreDefaultArgs:webMode?[]:['--disable-extensions'],args:['--no-sandbox',...(webMode?[]:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`])],acceptDownloads:true,viewport:{width:1450,height:1050}});
  let worker,id;
  if(!webMode){worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');id=new URL(worker.url()).host;}
  const source=await context.newPage();await source.goto(url);
  let capture;
  if(webMode){
    for(const file of ['vendor/Readability.js','vendor/purify.min.js','core.js','extract.js'])await source.addScriptTag({path:path.join(ext,file)});
    capture=await source.evaluate(await readFile(path.join(ext,'capture.js'),'utf8'));
  }else capture=await worker.evaluate(async(url)=>{
    const tab=(await chrome.tabs.query({})).find(t=>t.url===url);
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','core.js','extract.js']});
    return (await chrome.scripting.executeScript({target:{tabId:tab.id},files:['capture.js']}))[0].result;
  },url);
  assert.match(capture.html,/full article/);assert.doesNotMatch(capture.html,/Advertisement: remove me/);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(webMode?new URL('/app.html',url).href:`chrome-extension://${id}/app.html`);
  await source.close();
  await page.locator('#article-url').fill(url);await page.locator('#import-button').click();
  await page.locator('#title').getByText('Reading fixture',{exact:true}).waitFor();
  await page.locator('#sample').click();await page.locator('#title').getByText('The queue between saving and reading',{exact:true}).waitFor();
  await page.locator('#profile').selectOption('compact');assert.equal(await page.locator('#body table').count(),0);assert.equal(await page.locator('#body dt').count(),12);
  const first=page.locator('#body p').first(),text=await first.textContent();await page.locator('#remove-mode').click();await first.click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Block removed'));assert.notEqual(await page.locator('#body p').first().textContent(),text);
  await page.locator('#undo').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('undone'));assert.equal(await page.locator('#body p').first().textContent(),text);await page.locator('#remove-mode').click();
  await page.locator('#title').fill('My quiet reading collection');await page.locator('#save-title').click();await page.waitForFunction(()=>document.querySelector('#status').textContent==='Title saved.');
  await mkdir(path.join(root,'test-output'),{recursive:true});
  let pending=page.waitForEvent('download');await page.locator('#download').click();let download=await pending;await download.saveAs(path.join(root,'test-output','browser-single.epub'));assert.match(download.suggestedFilename(),/My quiet reading collection/);
  await page.reload();assert.equal(await page.locator('#title').textContent(),'My quiet reading collection');
  const checkboxes=page.locator('.article-item input[type=checkbox]');for(let i=0;i<await checkboxes.count();i++)await checkboxes.nth(i).check();await page.locator('#collection').click();
  pending=page.waitForEvent('download');await page.locator('#collection-dialog button[value=export]').click();download=await pending;await download.saveAs(path.join(root,'test-output','browser-collection.epub'));
  await page.screenshot({path:path.join(root,'test-output','desktop-qa.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(root,'test-output','mobile-qa.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'mobile layout must not overflow horizontally');
  const inlineImage=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=32;const x=c.getContext('2d');x.fillStyle='#185b4d';x.fillRect(0,0,64,32);return c.toDataURL('image/png');});
  imageBytes=Buffer.from(inlineImage.split(',')[1],'base64');
  await page.evaluate(async({inlineImage,imageURL})=>{const {getArticle,putArticle}=await import('./db.js');const a=await getArticle(new URLSearchParams(location.search).get('id'));a.html+=`<figure><img src="${inlineImage}" alt="Inline sample"/></figure><figure><img src="${imageURL}" alt="Fetched sample"/></figure>`;await putArticle(a);},{inlineImage,imageURL:new URL('/image.png',url).href});
  await page.reload();await page.locator('#embed').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('2 images saved offline'));
  pending=page.waitForEvent('download');await page.locator('#download').click();download=await pending;await download.saveAs(path.join(root,'test-output','browser-images.epub'));
  assert.deepEqual(errors,[]);
  // Exercise the render orchestration in a real browser, with an API adapter for this test.
  const {renderedArticle}=await import('../src/load.js');let renderPage;
  const renderAPI={tabs:{create:async({url})=>{renderPage=await context.newPage();await renderPage.goto(url);return{id:1};},get:async()=>({status:'complete'}),remove:async()=>{await renderPage.close();}},scripting:{executeScript:async({func,files})=>{
    if(func)return[{result:await renderPage.evaluate(func)}];let result;
    for(const file of files){if(file==='capture.js')result=await renderPage.evaluate(await readFile(path.join(ext,file),'utf8'));else await renderPage.addScriptTag({path:path.join(ext,file)});}return[{result}];
  }}};
  const dynamicArticle=await renderedArticle(new URL('/dynamic',url).href,renderAPI);
  assert.match(dynamicArticle.html,/Final dynamically loaded paragraph/);assert.equal(dynamicArticle.extraction.mode,'background-render');assert.equal(renderPage.isClosed(),true);
  console.log(JSON.stringify({mode:webMode?'web UI with extension CSP':'installed test extension',URLImportWithSourceTabClosed:'passed',dynamicRenderWithAPIAdapter:'passed',capture:'passed',CSP:'passed',libraryPersistence:'passed',removalAndUndo:'passed',compactTables:'passed',singleEPUB:'passed',collectionEPUB:'passed',inlineAndFetchedImages:'passed',mobileOverflow:'passed',pageErrors:errors,limitation:webMode?'Extension installation, scripting API invocation, toolbar activeTab permission, and real-device delivery are not verified.':'Capture used fixture host permission; browser toolbar activeTab grant and real-device delivery still need manual verification.'},null,2));
}finally{await context?.close();server.close();await rm(temp,{recursive:true,force:true});}

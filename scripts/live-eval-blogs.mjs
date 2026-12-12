// Live evaluation: imports real articles through the built extension in Chromium and checks them against what the browser renders.
// Needs Playwright and a Chromium: CHROMIUM_PATH=/path/to/chrome node scripts/live-eval-blogs.mjs [pg|altman|wp1|wp2]  (default: all)
// Output (EPUBs and a JSON report per group) goes to test-output/live/. Run `npm run build` first: it tests the built extension/.
import {mkdtemp,cp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import path from 'node:path';
import JSZip from 'jszip';
import {mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const packagePath=process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?pathToFileURL(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright/index.mjs')).href:'playwright';
const {chromium}=await import(packagePath);
const root=path.resolve(import.meta.dirname,'..'),S=path.join(root,'test-output');await mkdir(path.join(S,'live'),{recursive:true});
const requested=process.argv[2];
const GROUPS={
 pg:['https://paulgraham.com/startupideas.html','https://paulgraham.com/superlinear.html','https://paulgraham.com/wealth.html','https://paulgraham.com/essay.html','https://paulgraham.com/cities.html','https://paulgraham.com/love.html','https://paulgraham.com/hwh.html'],
 altman:['https://blog.samaltman.com/how-to-be-successful','https://blog.samaltman.com/the-gentle-singularity','https://blog.samaltman.com/what-i-wish-someone-had-told-me'],
 wp1:['https://fs.blog/chestertons-fence/','https://fs.blog/mental-models/','https://slatestarcodex.com/2014/07/30/meditations-on-moloch/','https://www.joelonsoftware.com/2002/11/11/the-law-of-leaky-abstractions/','https://www.ribbonfarm.com/2009/10/07/the-gervais-principle-or-the-office-according-to-the-office/'],
 wp2:['https://stratechery.com/2015/aggregation-theory/','https://collabfund.com/blog/the-psychology-of-money/','https://jamesclear.com/atomic-habits-summary','https://markmanson.net/how-to-be-happy'],
};
const groupsToRun=requested?[requested]:Object.keys(GROUPS).filter(g=>g!=='recheck');
const urls=groupsToRun.flatMap(g=>GROUPS[g]);const group=requested||'all';
const CHROME=process.env.CHROMIUM_PATH;if(!CHROME)throw new Error('Set CHROMIUM_PATH to a Chromium or Chrome executable.');
const temp=await mkdtemp(path.join(tmpdir(),'pl-live-'));const ext=path.join(temp,'extension');await cp(path.join(root,'extension'),ext,{recursive:true});
// Test-only: grant host access up front (a real user clicks the permission prompt once per site).
// Article origins only, as a real user would have granted; CDN hosts stay blocked.
// Article origins only, as a real user would have granted; CDN hosts stay blocked.
const m=JSON.parse(await readFile(path.join(ext,'manifest.json'),'utf8'));
m.host_permissions=[...new Set(Object.values(GROUPS).flat().map(u=>new URL(u).origin+'/*'))];
await writeFile(path.join(ext,'manifest.json'),JSON.stringify(m));
const context=await chromium.launchPersistentContext(path.join(temp,'profile'),{headless:true,executablePath:CHROME,ignoreDefaultArgs:['--disable-extensions'],args:[`--disable-extensions-except=${ext}`,`--load-extension=${ext}`,'--headless=new'],acceptDownloads:true,viewport:{width:1200,height:900},userAgent:undefined});
const norm=t=>t.toLowerCase().replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[^a-z0-9]+/g,'');
const results=[];
try{
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');const id=new URL(worker.url()).host;
  for(const url of urls){
    const row={url};const t0=Date.now();
    try{
      // 1) what the browser actually shows: reference paragraphs + styled words
      const ref=await context.newPage();
      await ref.goto(url,{waitUntil:'domcontentloaded',timeout:45000}).catch(()=>{});await ref.waitForTimeout(1500);
      const truth=await ref.evaluate(()=>{
        const bad='nav,header,footer,aside,form,[class*=comment i],[id*=comment i],[class*=sidebar i],[class*=related i],[class*=share i],[class*=menu i],[class*=footer i],[class*=subscribe i],[class*=newsletter i],[class*=widget i]';
        const W=t=>t.split(/\s+/).filter(Boolean).length;
        let ps=[...document.querySelectorAll('p')].filter(p=>!p.closest(bad)&&p.innerText.trim().length>=60);
        let mode='p';let texts=ps.map(p=>p.innerText.replace(/\s+/g,' ').trim());
        if(ps.length<8){mode='text';texts=document.body.innerText.split(/\n\s*\n/).map(t=>t.replace(/\s+/g,' ').trim()).filter(t=>t.length>=60);ps=[];}
        let bold=0,italic=0;
        // pages not built from <p> (Paul Graham's): measure emphasis over the body text instead
        if(!ps.length)ps=[document.body];
        for(const p of ps){const base=getComputedStyle(p);const w=document.createTreeWalker(p,4);while(w.nextNode()){const n=w.currentNode;if(!n.nodeValue.trim())continue;const cs=getComputedStyle(n.parentElement),k=W(n.nodeValue);
          if(n.parentElement.closest(bad+',script,style,h1,h2,h3,h4,h5,h6'))continue;if(Number(cs.fontWeight)>=600&&!(Number(base.fontWeight)>=600))bold+=k;if(/italic|oblique/.test(cs.fontStyle)&&!/italic|oblique/.test(base.fontStyle))italic+=k;}}
        return {mode,texts,bold,italic,title:document.title};
      });
      await ref.close();
      // 2) the real extension import + export
      const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,120));});
      await page.goto(`chrome-extension://${id}/app.html?import=${encodeURIComponent(url)}&download=1`);
      const dlP=page.waitForEvent('download',{timeout:90000}).catch(()=>null);
      for(let i=0;i<180;i++){const t=await page.locator('#import-status').textContent().catch(()=>'');if(/Loaded|failed/.test(t))break;await page.waitForTimeout(500);}
      row.status=(await page.locator('#import-status').textContent()).slice(0,330);
      const dl=await dlP;
      if(!dl){row.error='no download';results.push(row);await page.close();continue;}
      const out=path.join(S,'live',`${group}-${results.length}.epub`);await dl.saveAs(out);row.epub=out;
      row.title=await page.locator('#title').textContent();row.byline=await page.locator('#byline').textContent();
      row.warnings=(await page.locator('#warnings').textContent()).slice(0,200);row.consoleErrors=errors.length;row.consoleSamples=[...new Set(errors)].slice(0,3);
      await page.close();
      const zip=await JSZip.loadAsync(await readFile(out));
      const files=Object.keys(zip.files).filter(n=>/OEBPS\/article-\d+(-\d+)?\.xhtml$/.test(n));
      let xml='';for(const f of files)xml+=await zip.file(f).async('string');
      const body=xml.replace(/<h1[^>]*>[\s\S]*?<\/h1>/,'');
      const text=body.replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/\s+/g,' ');
      const flat=norm(text);
      row.words=text.split(' ').filter(Boolean).length;
      const keys=truth.texts.map(t=>norm(t).slice(0,45)).filter(k=>k.length>=25);
      const missing=truth.texts.filter((t,i)=>{const k=norm(t).slice(0,45);return k.length>=25&&!flat.includes(k);});
      row.refParas=keys.length;row.coverage=keys.length?+(1-missing.length/keys.length).toFixed(3):null;row.refMode=truth.mode;
      row.missingSamples=missing.slice(0,3).map(t=>t.slice(0,70));
      const chrome=/subscribe|newsletter|skip to|menu|log ?in|sign ?up|privacy|cookie|follow|share|about the author|co-founded|copyright|©|all rights|search|podcast|sponsor|become a member|your email|join over|get the latest|read more|comments?\b|posthaven|responses|« back/i;
      row.missingReal=missing.filter(t=>!chrome.test(t)).map(t=>t.slice(0,160));row.missingChrome=missing.length-row.missingReal.length;
      const strongWords=[...xml.matchAll(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/g)].reduce((n,m)=>n+m[1].replace(/<[^>]+>/g,' ').split(/\s+/).filter(Boolean).length,0);
      const emWords=[...xml.matchAll(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/g)].reduce((n,m)=>n+m[1].replace(/<[^>]+>/g,' ').split(/\s+/).filter(Boolean).length,0);
      row.emphasis={pageBold:truth.bold,epubBold:strongWords,pageItalic:truth.italic,epubItalic:emWords};
      row.clutter=['Subscribe','Share this','Related Posts','Leave a Reply','Leave a comment','Sign up','Cookie','Newsletter','Follow us','Read more','Advertisement'].map(w=>[w,(text.match(new RegExp(w,'gi'))||[]).length]).filter(([,n])=>n);
      row.images=(xml.match(/<img\b/g)||[]).length;row.placeholders=(xml.match(/Image unavailable offline/g)||[]).length;row.headings=(xml.match(/<h[2-4]\b/g)||[]).length;row.tables=(xml.match(/<table\b/g)||[]).length;
    }catch(e){row.error=String(e.message||e).slice(0,160);}
    row.seconds=Math.round((Date.now()-t0)/1000);results.push(row);console.log(JSON.stringify({u:url.replace(/^https?:\/\/(www\.)?/,'').slice(0,48),words:row.words,cov:row.coverage,refParas:row.refParas,mode:row.refMode,emph:row.emphasis,err:row.error,s:row.seconds}));
  }
}finally{await writeFile(path.join(S,'live',`${group}.json`),JSON.stringify(results,null,1));await context.close();await rm(temp,{recursive:true,force:true});}

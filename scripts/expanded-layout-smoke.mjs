import {readFile,writeFile,access} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
const {chromium}=await import(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?pathToFileURL(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright/index.mjs').href:'playwright');
const cases=JSON.parse(await readFile('eval/blog-cases.json','utf8'));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const results=[];
try{
  const page=await browser.newPage();
  for(const item of cases){
    const mediaPath=`test-output/media-epubs/${item.id}.epub`;let file;
    try{await access(mediaPath);file=mediaPath;}catch{file=`test-output/eval-epubs/${item.id}.epub`;}
    const zip=await JSZip.loadAsync(await readFile(file));let html=await zip.file('OEBPS/article-1.xhtml').async('string');const css=await zip.file('OEBPS/style.css').async('string');
    html=html.replace(/<\?xml[^>]*>/,'').replace(/<link[^>]+href="style.css"[^>]*\/>/,`<style>${css}</style>`);
    for(const name of Object.keys(zip.files).filter(n=>n.startsWith('OEBPS/images/')&&!zip.files[n].dir))html=html.replaceAll(`src="${name.slice(6)}"`,`src="data:image/jpeg;base64,${await zip.file(name).async('base64')}"`);
    for(const width of [360,600,1000]){
      await page.setViewportSize({width,height:900});await page.setContent(html);await page.addStyleTag({content:'body { font-family: Georgia, serif; font-size: 28px; margin: 24px; }'});
      const layout=await page.evaluate(async()=>{
        await Promise.all([...document.images].map(n=>n.decode().catch(()=>{})));
        const p=[...document.querySelectorAll('p')].find(n=>!n.matches('.byline,.source')&&n.textContent.trim().length>40),rect=p?.getBoundingClientRect(),body=document.body.getBoundingClientRect(),style=p&&getComputedStyle(p);
        return {found:!!p,left:rect?.left,bodyLeft:body.left,width:rect?.width,bodyWidth:body.width,alignment:style?.textAlign,wordSpacing:style?.wordSpacing,overflow:document.documentElement.scrollWidth>innerWidth,images:document.images.length,decodedImages:[...document.images].filter(n=>n.complete&&n.naturalWidth>0).length,wideImages:[...document.images].filter(n=>n.getBoundingClientRect().width>body.width+1).length};
      });
      const pass=layout.found&&Math.abs(layout.left-layout.bodyLeft)<1&&Math.abs(layout.width-layout.bodyWidth)<1&&layout.alignment==='left'&&layout.wordSpacing==='0px'&&!layout.overflow&&!layout.wideImages&&layout.decodedImages===layout.images;
      results.push({id:item.id,viewport:width,pass,...layout});
      if(width===600&&/^(wbw|vogels)-/.test(item.id))await page.screenshot({path:`test-output/${item.id}-layout-qa.png`});
    }
  }
}finally{await browser.close();}
const output={passed:results.every(r=>r.pass),scope:'Actual exported XHTML/CSS at three widths with 28 px test text. New article images loaded from embedded EPUB bytes. This is not a Kindle emulator.',results};
await writeFile('test-output/expanded-layout-results.json',JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify({passed:output.passed,checked:results.length,failures:results.filter(r=>!r.pass)},null,2));if(!output.passed)process.exitCode=1;

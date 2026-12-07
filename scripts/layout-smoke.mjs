// Render the actual exported XHTML/CSS at narrow and wide reading widths.
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
const {chromium}=await import(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?pathToFileURL(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright/index.mjs').href:'playwright');
const zip=await JSZip.loadAsync(await readFile('test-output/eval-epubs/pg-growth.epub'));
const xhtml=await zip.file('OEBPS/article-1.xhtml').async('string'),css=await zip.file('OEBPS/style.css').async('string');
const html=xhtml.replace(/<\?xml[^>]*>/,'').replace(/<link[^>]+href="style.css"[^>]*\/>/,`<style>${css}</style>`);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const results=[];
try{
  const page=await browser.newPage();
  for(const width of [360,600,1000]){
    await page.setViewportSize({width,height:900});await page.setContent(html);
    await page.addStyleTag({content:'body { font-family: Georgia, serif; font-size: 28px; margin: 24px; }'});
    const layout=await page.evaluate(()=>{
      const p=[...document.querySelectorAll('p')].find(n=>n.textContent.startsWith('A startup is a company designed'));
      const start=p?.getBoundingClientRect(),body=document.body.getBoundingClientRect(),style=p&&getComputedStyle(p);
      return {found:!!p,left:start?.left,bodyLeft:body.left,width:start?.width,bodyWidth:body.width,alignment:style?.textAlign,wordSpacing:style?.wordSpacing,paragraphs:document.querySelectorAll('p').length,overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert.equal(layout.found,true);assert.ok(Math.abs(layout.left-layout.bodyLeft)<1);assert.ok(Math.abs(layout.width-layout.bodyWidth)<1);assert.equal(layout.alignment,'left');assert.equal(layout.wordSpacing,'0px');assert.equal(layout.overflow,false);assert.ok(layout.paragraphs>80);
    if(width===600)await page.screenshot({path:'test-output/growth-layout-qa.png'});
    results.push({viewport:width,...layout});
  }
  await page.setContent(`<html dir="rtl"><head><style>${css}</style></head><body dir="rtl"><p>مثال عربي لفقرة قابلة لإعادة التدفق.</p></body></html>`);
  assert.equal(await page.locator('p').evaluate(n=>getComputedStyle(n).textAlign),'right');
  console.log(JSON.stringify({passed:true,results,rtl:'passed',limit:'Browser layout only; Amazon conversion and physical Kindle have not been verified.'},null,2));
  await writeFile('test-output/layout-results.json',JSON.stringify({passed:true,results,rtl:'passed'},null,2)+'\n');
}finally{await browser.close();}

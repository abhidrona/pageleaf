// Regression against reviewed source regions. Goldens contain hashes, not article text.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {Readability} from '@mozilla/readability';
import purify from 'dompurify';
import JSZip from 'jszip';
await import('../src/core.js');await import('../src/extract.js');
globalThis.Readability=Readability;globalThis.JSZip=JSZip;
const norm=s=>s.normalize('NFC').replace(/\s+/gu,''),sha=s=>createHash('sha256').update(s).digest('hex');
const cases=JSON.parse(await readFile('eval/blog-cases.json','utf8')),report=[];
await mkdir('test-output/eval-epubs',{recursive:true});
await mkdir('test-output/extracted-articles',{recursive:true});
for(const item of cases){
  try{
    const html=await readFile(`test-output/live-sources/${item.id}.html`,'utf8');
    const dom=new JSDOM(html,{url:item.url}),doc=dom.window.document;
    globalThis.document=doc;globalThis.XMLSerializer=dom.window.XMLSerializer;globalThis.DOMPurify=purify(dom.window);
    const reference=doc.createElement('div');
    item.reference.selectors.forEach(selector=>{const node=doc.querySelector(selector);if(!node)throw new Error('Reference selector changed; human review required.');reference.append(node.cloneNode(true));});
    for(const selector of item.reference.excludeSelectors||[])reference.querySelectorAll(selector).forEach(n=>n.remove());
    const expected=norm(reference.textContent);
    if(sha(expected)!==item.reference.textSHA256)throw new Error('Reference article text changed; human review required before updating goldens.');
    let blocks;
    if(item.id.startsWith('pg'))blocks=reference.children[0].innerHTML.split(/(?:<br\s*\/?>(?:\s|&nbsp;)*){2,}/i).map(s=>{const n=doc.createElement('div');n.innerHTML=s;return norm(n.textContent);}).filter(Boolean);
    else blocks=[...reference.querySelectorAll('p,pre,h2,h3,figcaption,li')].filter(n=>!n.querySelector('p,pre,li')).map(n=>norm(n.textContent)).filter(Boolean);
    if(JSON.stringify(blocks.map(sha))!==JSON.stringify(item.reference.blockSHA256))throw new Error('Reference block structure changed; review goldens.');
    const raw=new Readability(doc.cloneNode(true)).parse();
    const baseline=Pagebound.cleanHTML(raw?.content||'',item.url),baselineText=norm(baseline.textContent);
    const article=PageboundExtract.fromDocument(doc,item.url,{mode:'url'}),extracted=Pagebound.cleanHTML(article.html,item.url),actual=norm(extracted.textContent);
    await writeFile(`test-output/extracted-articles/${item.id}.json`,JSON.stringify(article));
    const exported=await Pagebound.makeEPUB([article],{profile:'large',images:true});
    await writeFile(`test-output/eval-epubs/${item.id}.epub`,exported.bytes);
    const zip=await JSZip.loadAsync(exported.bytes),xml=await zip.file('OEBPS/article-1.xhtml').async('string');
    const epub=new dom.window.DOMParser().parseFromString(xml,'application/xml');
    if(epub.querySelector('parsererror'))throw new Error('EPUB XHTML is not valid XML.');
    const originalNotes=item.reference.legacyNoteIDs;
    const noteCount=container=>originalNotes.filter(id=>[...container.querySelectorAll('[id]')].some(n=>n.id===id)&&[...container.querySelectorAll('a[href]')].some(a=>a.getAttribute('href')==='#'+id)).length;
    const epubNotes=noteCount(epub),baselineNotes=noteCount(baseline),extractedNotes=noteCount(extracted);
    epub.querySelectorAll('body > h1,body > .byline,body > .source,.missing-image').forEach(n=>n.remove());
    const epubText=norm(epub.querySelector('body').textContent);
    const sourceCode=[...reference.querySelectorAll('pre')].map(n=>n.textContent),outputCode=[...extracted.querySelectorAll('pre')].map(n=>n.textContent);
    const headings=n=>[...n.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h=>h.tagName+':'+norm(h.textContent));
    const structure={headings:JSON.stringify(headings(reference))===JSON.stringify(headings(extracted)),tables:reference.querySelectorAll('table').length===extracted.querySelectorAll('table').length,listItems:reference.querySelectorAll('li').length===extracted.querySelectorAll('li').length};
    const completeText=actual===expected,completeEPUBText=epubText===expected,codePreserved=JSON.stringify(sourceCode)===JSON.stringify(outputCode);
    report.push({id:item.id,title:item.title,url:item.url,referenceNormalizedCharacters:expected.length,referenceBlocks:blocks.length,baselineBlocksRetained:blocks.filter(t=>baselineText.includes(t)).length,extractedBlocksRetained:blocks.filter(t=>actual.includes(t)).length,exactTextMatch:completeText,exactEPUBTextMatch:completeEPUBText,firstAndLastMatch:sha(actual.slice(0,100))===item.reference.first100SHA256&&sha(actual.slice(-100))===item.reference.last100SHA256,baselineNoteLinks:baselineNotes,expectedNoteLinks:originalNotes.length,extractedNoteLinks:extractedNotes,epubNoteLinks:epubNotes,expectedImages:item.reference.images,extractedImages:extracted.querySelectorAll('img').length,structure,codeBlocks:sourceCode.length,codePreserved,extractor:article.extraction.extractor,pass:completeText&&completeEPUBText&&codePreserved&&epubNotes===originalNotes.length&&extracted.querySelectorAll('img').length===item.reference.images&&Object.values(structure).every(Boolean)});
  }catch(error){report.push({id:item.id,title:item.title,url:item.url,pass:false,error:error.message});}
}
const output={evaluatedAt:new Date().toISOString(),scope:`${cases.length} fetched public article snapshots. Text comparison ignores whitespace only; code comparison preserves whitespace. Images are checked as references, not downloaded in this evaluation.`,cases:report,allPassed:report.every(r=>r.pass)};
await writeFile('test-output/blog-evaluation.json',JSON.stringify(output,null,2)+'\n');console.log(JSON.stringify(output,null,2));if(!output.allPassed)process.exitCode=1;

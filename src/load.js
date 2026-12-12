import {isPDFURL,pdfToArticle} from './pdf.js';
export function articleURL(value){
  const u=new URL(value.trim());
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new Error('Enter an HTTP or HTTPS article URL without credentials.');
  u.hash='';return u.href;
}
const ACCEPT='text/html,application/xhtml+xml,application/pdf;q=0.9';
const GENERIC_BINARY=['','application/octet-stream','binary/octet-stream'];
export async function fetchArticle(url,{fetcher=fetch,timeout=25000,maxBytes=8*1024*1024,maxPdfBytes=64*1024*1024,credentials='omit',pdfjs,onProgress}={}){
  url=articleURL(url);
  const initialOrigin=new URL(url).origin;
  let currentURL=url,response;
  if(credentials==='include'){
    // Never forward browser session cookies across origins on HTTP redirects.
    for(let hops=0;hops<=3;hops+=1){
      response=await fetcher(currentURL,{credentials:'include',referrerPolicy:'no-referrer',redirect:'manual',signal:AbortSignal.timeout(timeout),headers:{Accept:ACCEPT}});
      if(response.status>=300&&response.status<400){
        const location=response.headers.get('location');
        if(!location)throw new Error(`The article server returned HTTP ${response.status}.`);
        const nextURL=articleURL(new URL(location,currentURL).href);
        if(new URL(nextURL).origin!==initialOrigin)throw new Error('Refused cross-origin redirect while using your browser session.');
        if(hops===3)throw new Error('Too many redirects while fetching the article.');
        currentURL=nextURL;
        continue;
      }
      break;
    }
  }else{
    response=await fetcher(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'follow',signal:AbortSignal.timeout(timeout),headers:{Accept:ACCEPT}});
  }
  if(!response.ok)throw new Error(`The article server returned HTTP ${response.status}.`);
  const mime=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  // A PDF is recognised by its content type, or by a .pdf path when the server sends no useful type.
  const isPDF=mime==='application/pdf'||(isPDFURL(response.url||currentURL)&&GENERIC_BINARY.includes(mime));
  if(!isPDF&&mime&&!['text/html','application/xhtml+xml'].includes(mime))throw new Error('This URL does not return an HTML article.');
  const limit=isPDF?maxPdfBytes:maxBytes,tooLarge=isPDF?'The PDF is too large; no partial copy was saved.':'The page is too large; no partial article was saved.';
  if(Number(response.headers.get('content-length'))>limit)throw new Error(tooLarge);
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw new Error(tooLarge);chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  if(isPDF){
    const finalURL=articleURL(response.url||currentURL);
    if(credentials==='include'&&new URL(finalURL).origin!==initialOrigin)throw new Error('Refused cross-origin redirect while using your browser session.');
    const article=await pdfToArticle(bytes,finalURL,{pdfjs,onProgress});
    article.originalURL=url;article.extraction.fetchedBytes=size;article.extraction.finalURL=finalURL;
    if(credentials==='include')article.extraction.mode='pdf-session';
    return article;
  }
  const head=new TextDecoder().decode(bytes.slice(0,2048));
  const charset=/charset\s*=\s*["']?([\w-]+)/i.exec(response.headers.get('content-type')||'')?.[1]||/charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1]||'utf-8';
  let decoder;try{decoder=new TextDecoder(charset);}catch{decoder=new TextDecoder('utf-8');}
  const doc=new DOMParser().parseFromString(decoder.decode(bytes),'text/html');
  const finalURL=articleURL(response.url||currentURL);
  if(credentials==='include'&&new URL(finalURL).origin!==initialOrigin)throw new Error('Refused cross-origin redirect while using your browser session.');
  // Drop the page's own <base>; links resolve against the fetched URL (adding a <base> here would violate the extension's CSP).
  doc.querySelectorAll('base').forEach(b=>b.remove());
  const article=PageboundExtract.fromDocument(doc,finalURL,{mode:'url'});
  if(credentials==='include')article.extraction.mode='url-session';
  article.originalURL=url;article.extraction.fetchedBytes=size;article.extraction.finalURL=finalURL;
  return article;
}
export async function renderedArticle(url,api,onProgress=()=>{}){
  if(!api?.scripting||!api?.tabs)throw new Error('This page needs JavaScript rendering. Use the installed extension or a rendering worker.');
  const tab=await api.tabs.create({url,active:false});
  try{
    onProgress('Loading the full page in a background tab…');
    const started=Date.now();let settled=false;
    while(Date.now()-started<25000){const state=await api.tabs.get(tab.id);if(state.status==='complete'){settled=true;break;}await new Promise(r=>setTimeout(r,400));}
    if(!settled)throw new Error('The page did not finish loading. No partial article was saved.');
    const [{result:readiness}]=await api.scripting.executeScript({target:{tabId:tab.id},func:async()=>{
      const start=Date.now();let previous='',stable=0;
      while(Date.now()-start<12000){
        window.scrollBy(0,Math.max(600,innerHeight,Math.ceil(document.documentElement.scrollHeight/12)));await new Promise(r=>setTimeout(r,500));
        const signature=`${document.body.innerText.length}:${document.body.scrollHeight}`;
        const atBottom=scrollY+innerHeight>=document.documentElement.scrollHeight-8;
        stable=signature===previous?stable+1:0;previous=signature;
        if(atBottom&&stable>=4)return {settled:true};
      }
      return {settled:false};
    }});
    await api.scripting.executeScript({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','core.js','extract.js']});
    const [{result:article}]=await api.scripting.executeScript({target:{tabId:tab.id},files:['capture.js']});
    if(!article?.html)throw new Error('The rendered page did not produce an article.');
    article.extraction.mode='background-render';article.extraction.status='review_required';
    article.warnings.push(readiness?.settled?'The page loaded and stabilized. Check completeness; this is not a completeness guarantee.':'The page did not stabilize within the rendering limit. Review for missing content.');
    return article;
  }finally{await api.tabs.remove(tab.id).catch(()=>{});}
}

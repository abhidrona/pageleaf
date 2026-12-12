import {putArticle} from './db.js';
import {isPDFURL} from './pdf.js';
const api=globalThis.browser || chrome;
const status=document.querySelector('#status');
const shortcutSetup=document.querySelector('#shortcut-setup');
let activeTab;

api.tabs.query({active:true,currentWindow:true}).then(([tab])=>{
  activeTab=tab;
  const httpPage=/^https?:\/\//.test(tab?.url||'');
  document.querySelector('#quick-download').disabled=!httpPage;
  document.querySelector('#read-full-page').disabled=!httpPage;
  document.querySelector('#capture').disabled=!httpPage;
  if(isPDFURL(tab?.url||'')){
    document.querySelector('#quick-download').textContent='Convert PDF to EPUB now';
    document.querySelector('#capture').textContent='Add PDF to queue';
  }
});

if(api?.commands?.getAll){
  api.commands.getAll().then((commands)=>{
    const cmd=commands?.find((c)=>c.name==='quick-download');
    if(!cmd)return;
    if(cmd.shortcut){
      status.textContent=`Shortcut: ${cmd.shortcut} for instant download.`;
    }else{
      status.textContent='Shortcut unassigned — set Cmd/Ctrl+Shift+K in Extensions → Shortcuts.';
      if(shortcutSetup&&!/Firefox\//i.test(navigator?.userAgent||''))shortcutSetup.hidden=false;
    }
  }).catch(()=>{});
}

shortcutSetup?.addEventListener('click',()=>{
  api.tabs.create({url:'chrome://extensions/shortcuts'});
  window.close();
});

/* PDFs, and pages the browser will not let us script (its built-in PDF viewer), are fetched by URL in the app page instead. */
const byURL=Symbol('byURL');
async function openByURL(tab,extra=''){
  await api.tabs.create({url:api.runtime.getURL(`app.html?import=${encodeURIComponent(tab.url)}${extra}`)});
  window.close();
}
async function inject(options){
  try{return await api.scripting.executeScript(options);}
  catch(error){throw Object.assign(error,{[byURL]:true});}
}
async function activeHTTPTab(what){
  const [tab]=await api.tabs.query({active:true,currentWindow:true});
  if(!tab?.id || !/^https?:\/\//.test(tab.url||'')) throw new Error(`Open a regular article webpage or a PDF link first. Browser settings pages cannot be ${what}.`);
  return tab;
}
async function captureActiveTab(){
  const tab=await activeHTTPTab('captured');
  await inject({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','core.js','extract.js']});
  const results=await inject({target:{tabId:tab.id},files:['capture.js']});
  const article=results[0]?.result;
  if(!article?.html) throw new Error('The page could not be captured. Try a page with an article in the main frame.');
  await putArticle(article);
  return article;
}

document.querySelector('#quick-download').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Building EPUB…';
  try{
    const tab=await activeHTTPTab('downloaded');
    if(isPDFURL(tab.url))return await openByURL(tab,'&download=1');
    await inject({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','vendor/jszip.min.js','core.js','extract.js','quick-download.js']});
    window.close();
  }catch(error){
    if(error?.[byURL]){const [tab]=await api.tabs.query({active:true,currentWindow:true});return openByURL(tab,'&download=1');}
    status.textContent=error.message;event.target.disabled=false;
  }
});

document.querySelector('#read-full-page').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Opening full-page reader…';
  try{
    const tab=await activeHTTPTab('captured');
    if(isPDFURL(tab.url))return await openByURL(tab,'&view=reader');
    const article=await captureActiveTab();
    await api.tabs.create({url:api.runtime.getURL(`app.html?id=${encodeURIComponent(article.id)}&view=reader`)});
    window.close();
  }catch(error){
    if(error?.[byURL]){const [tab]=await api.tabs.query({active:true,currentWindow:true});return openByURL(tab,'&view=reader');}
    status.textContent=error.message;event.target.disabled=false;
  }
});

document.querySelector('#capture').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Extracting the article…';
  try{
    const tab=await activeHTTPTab('captured');
    if(isPDFURL(tab.url))return await openByURL(tab);
    const article=await captureActiveTab();
    await api.tabs.create({url:api.runtime.getURL(`app.html?id=${encodeURIComponent(article.id)}`)});
    window.close();
  }catch(error){
    if(error?.[byURL]){const [tab]=await api.tabs.query({active:true,currentWindow:true});return openByURL(tab);}
    status.textContent=error.message;event.target.disabled=false;
  }
});

document.querySelector('#library').addEventListener('click',async()=>{
  const tab=activeTab||(await api.tabs.query({active:true,currentWindow:true}))[0];
  const target=/^https?:\/\//.test(tab?.url||'')?`app.html?url=${encodeURIComponent(tab.url)}`:'app.html';
  await api.tabs.create({url:api.runtime.getURL(target)});
  window.close();
});

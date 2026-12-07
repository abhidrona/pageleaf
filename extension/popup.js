import {putArticle} from './db.js';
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
});

if(api?.commands?.getAll){
  api.commands.getAll().then((commands)=>{
    const cmd=commands?.find((c)=>c.name==='quick-download');
    if(!cmd)return;
    if(cmd.shortcut){
      status.textContent=`Shortcut: ${cmd.shortcut} for instant download.`;
    }else{
      status.textContent='Shortcut unassigned — set Cmd/Ctrl+Shift+K in Extensions → Shortcuts.';
      if(shortcutSetup&&!globalThis.browser)shortcutSetup.hidden=false;
    }
  }).catch(()=>{});
}

shortcutSetup?.addEventListener('click',()=>{
  api.tabs.create({url:'chrome://extensions/shortcuts'});
  window.close();
});

async function captureActiveTab(){
  const [tab]=await api.tabs.query({active:true,currentWindow:true});
  if(!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular article webpage first. Browser settings and PDF pages cannot be captured.');
  await api.scripting.executeScript({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','core.js','extract.js']});
  const results=await api.scripting.executeScript({target:{tabId:tab.id},files:['capture.js']});
  const article=results[0]?.result;
  if(!article?.html) throw new Error('The page could not be captured. Try a page with an article in the main frame.');
  await putArticle(article);
  return article;
}

document.querySelector('#quick-download').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Building EPUB…';
  try{
    const [tab]=await api.tabs.query({active:true,currentWindow:true});
    if(!tab?.id || !/^https?:\/\//.test(tab.url||''))throw new Error('Open a regular article webpage first. Browser settings and PDF pages cannot be downloaded.');
    await api.scripting.executeScript({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','vendor/jszip.min.js','core.js','extract.js','quick-download.js']});
    window.close();
  }catch(error){status.textContent=error.message;event.target.disabled=false;}
});

document.querySelector('#read-full-page').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Opening full-page reader…';
  try{
    const article=await captureActiveTab();
    await api.tabs.create({url:api.runtime.getURL(`app.html?id=${encodeURIComponent(article.id)}&view=reader`)});
    window.close();
  }catch(error){status.textContent=error.message;event.target.disabled=false;}
});

document.querySelector('#capture').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Extracting the article…';
  try{
    const article=await captureActiveTab();
    await api.tabs.create({url:api.runtime.getURL(`app.html?id=${encodeURIComponent(article.id)}`)});
    window.close();
  }catch(error){status.textContent=error.message;event.target.disabled=false;}
});

document.querySelector('#library').addEventListener('click',async()=>{
  const tab=activeTab||(await api.tabs.query({active:true,currentWindow:true}))[0];
  const target=/^https?:\/\//.test(tab?.url||'')?`app.html?url=${encodeURIComponent(tab.url)}`:'app.html';
  await api.tabs.create({url:api.runtime.getURL(target)});
  window.close();
});

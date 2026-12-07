import {putArticle} from './db.js';
const api=globalThis.browser || chrome;
const status=document.querySelector('#status');
let activeTab;
api.tabs.query({active:true,currentWindow:true}).then(([tab])=>{
  activeTab=tab;
  const httpPage=/^https?:\/\//.test(tab?.url||'');
  document.querySelector('#quick-download').disabled=!httpPage;
  document.querySelector('#save-url').disabled=!httpPage;
});
document.querySelector('#quick-download').addEventListener('click',async(event)=>{
  event.target.disabled=true;status.textContent='Building EPUB…';
  try{
    const [tab]=await api.tabs.query({active:true,currentWindow:true});
    if(!tab?.id || !/^https?:\/\//.test(tab.url||''))throw new Error('Open a regular article webpage first. Browser settings and PDF pages cannot be downloaded.');
    await api.scripting.executeScript({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','vendor/jszip.min.js','core.js','extract.js','quick-download.js']});
    window.close();
  }catch(error){status.textContent=error.message;event.target.disabled=false;}
});
document.querySelector('#save-url').addEventListener('click',async(event)=>{
  if(!activeTab?.url)return;event.target.disabled=true;
  try{
    const granted=await api.permissions.request({origins:[new URL(activeTab.url).origin+'/*']});
    if(!granted)throw new Error('Website access is needed to fetch the complete article.');
    await api.tabs.create({url:api.runtime.getURL(`app.html?import=${encodeURIComponent(activeTab.url)}`)});window.close();
  }catch(error){status.textContent=error.message;event.target.disabled=false;}
});
document.querySelector('#capture').addEventListener('click',async(event)=>{
  event.target.disabled=true; status.textContent='Extracting the article…';
  try {
    const [tab]=await api.tabs.query({active:true,currentWindow:true});
    if(!tab?.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a regular article webpage first. Browser settings and PDF pages cannot be captured.');
    await api.scripting.executeScript({target:{tabId:tab.id},files:['vendor/Readability.js','vendor/purify.min.js','core.js','extract.js']});
    const results=await api.scripting.executeScript({target:{tabId:tab.id},files:['capture.js']});
    const article=results[0]?.result;
    if(!article?.html) throw new Error('The page could not be captured. Try a page with an article in the main frame.');
    await putArticle(article);
    await api.tabs.create({url:api.runtime.getURL(`app.html?id=${encodeURIComponent(article.id)}`)});
    window.close();
  } catch(error) {status.textContent=error.message;event.target.disabled=false;}
});
document.querySelector('#library').addEventListener('click',async()=>{
  const tab=activeTab||(await api.tabs.query({active:true,currentWindow:true}))[0];
  const target=/^https?:\/\//.test(tab?.url||'')?`app.html?url=${encodeURIComponent(tab.url)}`:'app.html';
  await api.tabs.create({url:api.runtime.getURL(target)});
  window.close();
});

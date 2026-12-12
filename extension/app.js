import {imageAsset} from './media.js';
import {allArticles,putArticle,deleteArticle,getSetting,putSetting} from './db.js';
import {articleURL,fetchArticle,renderedArticle} from './load.js';
import {isPDFBytes,pdfToArticle} from './pdf.js';
import {initDelivery} from './email-ui.js';
import {sanitizePreferences,findDuplicateArticle,moveItem,serializeQueueBackup,parseQueueBackup} from './backup.js';
const $=s=>document.querySelector(s), api=globalThis.browser || globalThis.chrome, engine=globalThis.PageLeaf || globalThis.Pagebound;
function datePrefix(d=new Date()){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
const params=new URLSearchParams(location.search);
const pendingImport=params.get('import');
const prefillURL=params.get('url');
const initialFullPage=params.get('view')==='reader';
let fullPage=false;
function setArticleURL(value){if(typeof value==='string'&&/^https?:\/\//.test(value.trim()))$('#article-url').value=value.trim();}
function syncHistoryURL(){
  if(!current){history.replaceState(null,'','app.html');return;}
  const suffix=fullPage?'&view=reader':'';
  history.replaceState(null,'',`?id=${encodeURIComponent(current.id)}${suffix}`);
}
function setFullPage(enabled,{updateHistory=true}={}){
  fullPage=Boolean(enabled&&current);
  document.body.classList.toggle('full-page-reader',fullPage);
  $('#reader-bar').hidden=!fullPage;
  $('#title').setAttribute('contenteditable',fullPage?'false':'plaintext-only');
  if(fullPage){
    removing=false;
    $('#remove-mode').setAttribute('aria-pressed','false');
    document.body.classList.remove('removing');
    $('#reader-profile').value=$('#profile').value;
    $('#reader-font').value=$('#font').value;
    $('#reader-source').href=engine.safeURL(current.url)||'#';
    $('#reader-bar-meta').textContent=`${current.site} · ${Math.max(1,Math.ceil(current.words/220))} min read`;
    document.title=`${current.title} · PageLeaf`;
    window.scrollTo(0,0);
  }else{
    document.title='PageLeaf · Your reading queue';
  }
  if(updateHistory)syncHistoryURL();
}
let articles=[],current=null,removing=false,undo=[],selected=new Set(),collectionOrder=[],busy=false,afterImport=null;
function currentPreferences(){return sanitizePreferences({profile:$('#profile').value,font:$('#font').value,images:$('#images').checked,book:$('#book').checked});}
function applyPreferences(prefs){
  const p=sanitizePreferences(prefs);
  $('#profile').value=p.profile;$('#reader-profile').value=p.profile;
  $('#font').value=p.font;$('#reader-font').value=p.font;
  $('#images').checked=p.images;$('#book').checked=p.book;
}
function savePreferences(){putSetting('reader-preferences',currentPreferences()).catch(()=>{});}
function safeExportName(title,fallback='reading'){
  return String(title||fallback).replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,'-').replace(/^\.+/,'').slice(0,120).trim()||fallback;
}
function triggerDownload(blob,filename){
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
const BLOCKS='p,h1,h2,h3,h4,h5,h6,li,figure,img,blockquote,pre,table';
const setStatus=text=>{$('#status').textContent=text;};
function showWarnings(messages){$('#warnings').hidden=!messages.length;$('#warnings').textContent=messages.join(' ');}
async function refresh(){articles=(await allArticles()).sort((a,b)=>b.savedAt-a.savedAt);renderList();}
function renderList(){
  $('#count').textContent=articles.length;const list=$('#list');list.replaceChildren();const q=$('#search').value.toLowerCase();
  for(const article of articles.filter(a=>`${a.title} ${a.site} ${a.author}`.toLowerCase().includes(q))){
    const row=document.createElement('div');row.className=`article-item ${current?.id===article.id?'active':''}`;
    const check=document.createElement('input');check.type='checkbox';check.checked=selected.has(article.id);check.setAttribute('aria-label',`Include ${article.title} in collection`);
    check.addEventListener('change',()=>{check.checked?selected.add(article.id):selected.delete(article.id);updateCollection();});
    const button=document.createElement('button');button.className='article-button';
    const title=document.createElement('strong');title.textContent=article.title;
    const meta=document.createElement('span');meta.textContent=`${article.site} · ${Math.max(1,Math.ceil(article.words/220))} min`;
    button.append(title,meta);button.addEventListener('click',()=>openArticle(article.id));row.append(check,button);list.append(row);
  }
  if(!list.children.length){const p=document.createElement('p');p.className='list-empty';p.textContent=q?'No matching articles.':'Your saved articles will appear here.';list.append(p);}
  updateCollection();
}
function updateCollection(){
  $('#collection').disabled=!selected.size||busy;
  $('#collection').textContent=selected.size?`Export collection (${selected.size})`:'Export collection';
  $('#delete-selected').disabled=!selected.size||busy;
  $('#delete-selected').textContent=selected.size?`Delete selected (${selected.size})`:'Delete selected';
}
function openArticle(id,{syncURL=true}={}){current=articles.find(a=>a.id===id)||null;undo=[];removing=false;$('#remove-mode').setAttribute('aria-pressed','false');document.body.classList.remove('removing');if(!current&&fullPage)setFullPage(false,{updateHistory:false});if(syncURL&&current)setArticleURL(current.originalURL||current.url);renderArticle();renderList();syncHistoryURL();}
function renderArticle(){
  $('#empty').hidden=!!current;$('#editor').hidden=!current;if(!current)return;
  $('#title').textContent=current.title;$('#byline').textContent=[current.author,current.published?new Date(current.published).toLocaleDateString():null].filter(Boolean).join(' · ');
  $('#article-meta').textContent=`${current.site} · ${current.words.toLocaleString()} words · ${Math.max(1,Math.ceil(current.words/220))} min read`;
  $('#source').href=engine.safeURL(current.url)||'#';
  const body=engine.cleanHTML(current.html,current.url);
  [...body.querySelectorAll(BLOCKS)].forEach((node,i)=>node.dataset.pbKey=String(i));
  if($('#profile').value==='compact')engine.stackWideTables(body,3);else if($('#profile').value==='standard')engine.stackWideTables(body,5);
  // Namespace preview IDs so untrusted article content cannot clobber extension UI IDs.
  const previewIds=new Map();
  body.querySelectorAll('[id]').forEach(el=>{
    const orig=el.id;
    const safe=`pb-preview-${orig}`;
    previewIds.set(orig,safe);
    el.id=safe;
  });
  body.querySelectorAll('a[href^="#"]').forEach(a=>{
    const raw=a.getAttribute('href').slice(1);
    let target=raw;try{target=decodeURIComponent(raw);}catch{}
    if(previewIds.has(target))a.setAttribute('href','#'+previewIds.get(target));
  });
  for(const img of body.querySelectorAll('img')){
    if(!$('#images').checked){img.remove();continue;}
    const src=img.getAttribute('src');const asset=current.assets?.[src];
    if(asset&&['image/png','image/jpeg','image/gif'].includes(asset.type))img.src=`data:${asset.type};base64,${asset.base64}`;
    else if(!/^data:image\/(png|jpeg|gif|webp|avif);base64,/.test(src || '')){
      const placeholder=document.createElement('span');placeholder.className='image-placeholder';placeholder.textContent=img.alt?`Image: ${img.alt}`:'Article image';placeholder.title='Download article images to include this image offline.';placeholder.dataset.pbKey=img.dataset.pbKey;img.replaceWith(placeholder);
    }
  }
  body.querySelectorAll('a').forEach(a=>{if(!a.getAttribute('href')?.startsWith('#')){a.target='_blank';a.rel='noreferrer';}});
  $('#body').replaceChildren(...body.childNodes);$('#reader').lang=current.lang;$('#reader').dir=current.dir==='rtl'?'rtl':'ltr';
  $('#reader').dataset.profile=$('#profile').value;$('#reader').dataset.font=$('#font').value;
  $('#reader-profile').value=$('#profile').value;$('#reader-font').value=$('#font').value;
  $('#reader-source').href=engine.safeURL(current.url)||'#';
  $('#reader-bar-meta').textContent=`${current.site} · ${Math.max(1,Math.ceil(current.words/220))} min read`;
  if(fullPage)document.title=`${current.title} · PageLeaf`;
  const isPDF=current.extraction?.mode?.startsWith('pdf');for(const id of ['#render-again','#embed'])$(id).hidden=isPDF;
  $('#undo').disabled=!undo.length;showWarnings(current.warnings || []);
}
async function persist(){current.words=engine.inspect(engine.cleanHTML(current.html,current.url)).words;await putArticle(current);await refresh();}
$('#search').addEventListener('input',renderList);
for(const id of ['#profile','#font','#images','#book'])$(id).addEventListener('change',()=>{savePreferences();if(id!=='#book')renderArticle();});
$('#save-title').addEventListener('click',async()=>{const title=$('#title').textContent.trim().slice(0,300);if(!title)return;current.title=title;await persist();setStatus('Title saved.');});
$('#remove-mode').addEventListener('click',()=>{removing=!removing;$('#remove-mode').setAttribute('aria-pressed',String(removing));document.body.classList.toggle('removing',removing);setStatus(removing?'Click a block in the preview to remove it.':'Removal mode is off.');});
$('#body').addEventListener('click',async e=>{
  if(!removing || busy)return;e.preventDefault();const target=e.target.closest('[data-pb-key]');if(!target)return;
  const box=engine.cleanHTML(current.html,current.url);const node=box.querySelectorAll(BLOCKS)[Number(target.dataset.pbKey)];if(!node)return;
  undo.push(current.html);node.remove();current.html=box.innerHTML;await persist();renderArticle();setStatus('Block removed. You can undo this change.');
});
$('#undo').addEventListener('click',async()=>{if(!undo.length)return;current.html=undo.pop();await persist();renderArticle();setStatus('Removal undone.');});
$('#delete').addEventListener('click',async()=>{if(!confirm(`Delete “${current.title}” from this browser?`))return;selected.delete(current.id);await deleteArticle(current.id);await refresh();openArticle(articles[0]?.id);});
function setBusy(value){busy=value;for(const id of ['#book','#pdf-pick','#download','#download-md','#reader-download','#reader-download-md','#full-page','#send-email','#embed','#sample','#backup-export','#backup-import','#delete','#save-title','#remove-mode','#profile','#reader-profile','#font','#reader-font','#images','#import-button','#render-again'])$(id).disabled=value;updateCollection();}
function promptDuplicate(existing){
  const dialog=$('#duplicate-dialog');
  if(!dialog?.showModal)return Promise.resolve('copy');
  dialog.returnValue='';
  const savedDate=new Date(existing.savedAt||Date.now()).toLocaleDateString();
  $('#duplicate-message').textContent=`“${existing.title}” is already in your queue (saved ${savedDate}). Replace the existing entry or save this as a separate copy?`;
  return new Promise((resolve)=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue||'cancel'),{once:true});
    dialog.showModal();
  });
}
async function resolveDuplicateSave(article,{prompt=true}={}){
  const existing=findDuplicateArticle(articles,article);
  if(!existing)return {article,replaced:false};
  if(!prompt)return {article,replaced:false};
  const choice=await promptDuplicate(existing);
  if(choice==='cancel')return {article:null,replaced:false,cancelled:true};
  if(choice==='replace'){
    article.id=existing.id;
    return {article,replaced:true};
  }
  return {article,replaced:false};
}
async function importArticle(value,{granted=false,render=false}={}){
  if(busy)return;setBusy(true);
  try{
    const url=articleURL(value);
    if(api?.permissions&&!granted){const allowed=await api.permissions.request({origins:[new URL(url).origin+'/*']});if(!allowed)throw new Error('Website access was not granted.');}
    const progress=text=>{$('#import-status').textContent=text;};progress('Fetching the complete page from its URL…');
    let article;
    try{
      article=render?await renderedArticle(url,api,progress):await fetchArticle(url,{onProgress:progress});
    }catch(error){
      if(!render&&error.code==='ACCESS_GATED'){
        progress('This page requires your browser session. Retrying with your signed-in session…');
        try{
          article=await fetchArticle(url,{credentials:'include',onProgress:progress});
        }catch(authError){
          if(authError.code==='ACCESS_GATED'||authError.code==='NEEDS_RENDERING'){
            progress('Loading the full page in a background tab with your browser session…');
            article=await renderedArticle(url,api,progress);
          }else throw authError;
        }
      }else if(!render&&error.code==='NEEDS_RENDERING'){
        article=await renderedArticle(url,api,progress);
      }else throw error;
    }
    const dup=await resolveDuplicateSave(article,{prompt:!afterImport?.download});
    if(dup.cancelled){progress('Import cancelled; existing article kept in your queue.');afterImport=null;return null;}
    article=dup.article;
    await putArticle(article);await refresh();openArticle(article.id);
    // Images the extension may already fetch (the article's own site) are saved now, so the book works offline straight away.
    let imageNote='';
    if(!article.extraction.mode?.startsWith('pdf')){
      try{
        const r=await embedImages(article,{ask:false,progress});
        if(r.saved){await putArticle(article);await refresh();openArticle(article.id);}
        imageNote=[r.saved?` ${r.saved} image${r.saved===1?'':'s'} saved offline.`:'',r.blocked.length?` Images hosted on ${hostList(r.blocked)} were not saved: click “Download article images” to allow them.`:'',r.failed?` ${r.failed} image${r.failed===1?'':'s'} could not be saved.`:''].join('');
      }catch{/* images are optional; the text is already saved */}
    }
    const note=article.extraction.accessGated?'The page still appears gated — sign in on the site first, then try Reload with page rendering or Capture open page.':article.extraction.status==='review_required'?'Review the completeness notes below.':'Ready to review and export.';
    progress(`Loaded ${article.words.toLocaleString()} words from the ${article.extraction.mode?.startsWith('pdf')?'PDF':'article URL'}. ${note}${imageNote}`);
    return article;
  }catch(error){$('#import-status').textContent=`Article import failed: ${error.message}`;afterImport=null;return null;}finally{setBusy(false);}
}
// Popup/shortcut hand-offs ask for a view or an immediate download once the import succeeds.
async function importThenAct(value,opts){
  const article=await importArticle(value,opts);
  const action=afterImport;afterImport=null;
  if(!article||!action)return article;
  if(action.view==='reader'&&!fullPage)setFullPage(true);
  if(action.download)await download([article]);
  return article;
}
const MAX_PDF_BYTES=64*1024*1024;
// Local PDFs never touch the network or need site permission: the file's bytes go straight to the converter.
async function importPDFFile(file){
  if(busy||!file)return;setBusy(true);
  const progress=text=>{$('#import-status').textContent=text;};
  try{
    if(file.size>MAX_PDF_BYTES)throw new Error('The PDF is too large; no partial copy was saved.');
    progress(`Reading ${file.name}…`);
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(!isPDFBytes(bytes))throw new Error('That file is not a PDF.');
    const article=await pdfToArticle(bytes,`file:///${encodeURIComponent(file.name)}`,{onProgress:progress});
    article.extraction.fileSize=file.size;
    const dup=await resolveDuplicateSave(article,{prompt:true});
    if(dup.cancelled){progress('Import cancelled; existing PDF kept in your queue.');return;}
    await putArticle(dup.article);await refresh();openArticle(dup.article.id,{syncURL:false});
    progress(`${dup.replaced?'Replaced existing entry with':'Loaded'} ${dup.article.words.toLocaleString()} words from the PDF. Review the completeness notes below.`);
  }catch(error){progress(`PDF import failed: ${error.message}`);}finally{setBusy(false);}
}
$('#pdf-pick').addEventListener('click',()=>$('#pdf-file').click());
$('#pdf-file').addEventListener('change',event=>{const [file]=event.target.files;event.target.value='';importPDFFile(file);});
document.addEventListener('dragover',event=>{if([...(event.dataTransfer?.types||[])].includes('Files'))event.preventDefault();});
document.addEventListener('drop',event=>{const [file]=event.dataTransfer?.files||[];if(!file)return;event.preventDefault();importPDFFile(file);});
$('#import-form').addEventListener('submit',event=>{event.preventDefault();importThenAct($('#article-url').value);});
$('#render-again').addEventListener('click',()=>{if(current)importArticle(current.extraction?.finalURL||current.originalURL||current.url,{render:true});});
async function download(items,title){
  setBusy(true);setStatus('Building your EPUB…');
  try{
    const result=await engine.makeEPUB(items,{title,profile:$('#profile').value,images:$('#images').checked,book:$('#book').checked});
    const safeTitle=safeExportName(result.title,'reading');
    triggerDownload(new Blob([result.bytes],{type:'application/epub+zip'}),items.length===1?`${datePrefix()} - ${safeTitle}.epub`:`${safeTitle}.epub`);
    showWarnings([...new Set([...items.flatMap(a=>a.warnings || []),...result.warnings])]);setStatus(`EPUB exported (${(result.bytes.length/1024).toFixed(0)} KB). Upload it with Send to Kindle, or open it in an EPUB reader.`);
  }catch(error){setStatus(`Export failed: ${error.message}`);}finally{setBusy(false);}
}
async function downloadMarkdown(items,title){
  setBusy(true);setStatus('Building Markdown…');
  try{
    const result=engine.makeMarkdown(items,{title,images:$('#images').checked});
    const safeTitle=safeExportName(result.title,'reading');
    const blob=new Blob([result.markdown],{type:'text/markdown;charset=utf-8'});
    triggerDownload(blob,items.length===1?`${datePrefix()} - ${safeTitle}.md`:`${safeTitle}.md`);
    setStatus(`Markdown exported (${(blob.size/1024).toFixed(1)} KB). Ready for Obsidian, Notion, or any editor.`);
  }catch(error){setStatus(`Markdown export failed: ${error.message}`);}finally{setBusy(false);}
}
function renderCollectionOrder(){
  const list=$('#collection-order');list.replaceChildren();
  let draggedIndex=-1;
  collectionOrder.forEach((id,index)=>{
    const item=articles.find(a=>a.id===id);
    if(!item)return;
    const li=document.createElement('li');
    li.draggable=true;
    li.dataset.index=String(index);
    const num=document.createElement('span');num.className='chapter-num';num.textContent=`${index+1}.`;
    const label=document.createElement('span');label.className='chapter-label-text';label.textContent=item.title;label.title=item.title;
    const moves=document.createElement('span');moves.className='chapter-moves';
    const up=document.createElement('button');up.type='button';up.textContent='↑';up.setAttribute('aria-label',`Move ${item.title} up`);up.disabled=index===0;
    up.addEventListener('click',()=>{collectionOrder=moveItem(collectionOrder,index,index-1);renderCollectionOrder();});
    const down=document.createElement('button');down.type='button';down.textContent='↓';down.setAttribute('aria-label',`Move ${item.title} down`);down.disabled=index===collectionOrder.length-1;
    down.addEventListener('click',()=>{collectionOrder=moveItem(collectionOrder,index,index+1);renderCollectionOrder();});
    moves.append(up,down);
    li.append(num,label,moves);
    li.addEventListener('dragstart',()=>{draggedIndex=index;li.classList.add('dragging');});
    li.addEventListener('dragend',()=>{draggedIndex=-1;li.classList.remove('dragging');});
    li.addEventListener('dragover',(e)=>{e.preventDefault();});
    li.addEventListener('drop',(e)=>{
      e.preventDefault();
      if(draggedIndex<0||draggedIndex===index)return;
      collectionOrder=moveItem(collectionOrder,draggedIndex,index);
      renderCollectionOrder();
    });
    list.append(li);
  });
}
$('#download').addEventListener('click',()=>download([current]));
$('#download-md').addEventListener('click',()=>downloadMarkdown([current]));
$('#reader-download').addEventListener('click',()=>download([current]));
$('#reader-download-md').addEventListener('click',()=>downloadMarkdown([current]));
$('#full-page').addEventListener('click',()=>setFullPage(true));
$('#exit-full-page').addEventListener('click',()=>setFullPage(false));
$('#reader-profile').addEventListener('change',()=>{$('#profile').value=$('#reader-profile').value;savePreferences();renderArticle();});
$('#reader-font').addEventListener('change',()=>{$('#font').value=$('#reader-font').value;savePreferences();renderArticle();});
document.addEventListener('keydown',(event)=>{if(event.key==='Escape'&&fullPage&&!document.querySelector('dialog[open]'))setFullPage(false);});
const emailDelivery=await initDelivery({engine,setBusy,setStatus,showWarnings,getOptions:()=>({profile:$('#profile').value,images:$('#images').checked,book:$('#book').checked})});
$('#send-email').addEventListener('click',()=>{if(!busy&&current)emailDelivery.send([current]);});
$('#collection').addEventListener('click',()=>{
  collectionOrder=articles.filter(a=>selected.has(a.id)).sort((a,b)=>a.savedAt-b.savedAt).map(a=>a.id);
  renderCollectionOrder();
  const dialog=$('#collection-dialog');
  dialog.returnValue='';
  dialog.showModal();
});
$('#collection-dialog').addEventListener('close',()=>{
  const action=$('#collection-dialog').returnValue;
  if(['export','email','markdown'].includes(action)){
    const items=collectionOrder.map(id=>articles.find(a=>a.id===id)).filter(Boolean);
    if(!items.length)return;
    const title=$('#collection-title').value.trim()||'My reading collection';
    if(action==='email')emailDelivery.send(items,title);
    else if(action==='markdown')downloadMarkdown(items,title);
    else download(items,title);
  }
});
$('#delete-selected').addEventListener('click',async()=>{
  if(!selected.size||busy)return;
  const count=selected.size;
  if(!confirm(`Delete ${count} selected article${count===1?'':'s'} from this browser?`))return;
  setBusy(true);
  try{
    const ids=[...selected];
    for(const id of ids)await deleteArticle(id);
    selected.clear();
    await refresh();
    openArticle(articles.some(a=>a.id===current?.id)?current.id:articles[0]?.id);
    setStatus(`Deleted ${count} article${count===1?'':'s'}.`);
  }finally{setBusy(false);}
});
$('#backup-export').addEventListener('click',()=>{
  if(busy)return;
  const json=serializeQueueBackup(articles,currentPreferences());
  const blob=new Blob([json],{type:'application/json;charset=utf-8'});
  triggerDownload(blob,`PageLeaf-backup-${datePrefix()}.json`);
  setStatus(`Backup exported (${articles.length} article${articles.length===1?'':'s'}, ${(blob.size/1024).toFixed(0)} KB). Email credentials are never included.`);
});
$('#backup-import').addEventListener('click',()=>$('#backup-file').click());
$('#backup-file').addEventListener('change',async(event)=>{
  const [file]=event.target.files;event.target.value='';
  if(!file||busy)return;
  setBusy(true);
  try{
    const text=await file.text();
    const {articles:imported,skipped,preferences}=parseQueueBackup(text);
    const existingIds=new Set(articles.map(a=>a.id));
    let added=0,updated=0;
    for(const item of imported){
      if(existingIds.has(item.id))updated+=1;else added+=1;
      await putArticle(item);
    }
    if(preferences){applyPreferences(preferences);await putSetting('reader-preferences',preferences);}
    await refresh();
    if(!current&&articles.length)openArticle(articles[0].id);
    else if(current)renderArticle();
    setStatus(`Backup restored: ${added} added, ${updated} updated${skipped?`, ${skipped} invalid skipped`:''}.`);
  }catch(error){setStatus(`Backup restore failed: ${error.message}`);}finally{setBusy(false);}
});
/* Saves an article's remote images for offline use. `ask:true` (the button) may prompt for access to the image hosts; `ask:false`
   (import) only uses access already granted, so a first import never interrupts the user with a prompt. */
async function embedImages(target,{ask,progress}){
  const box=engine.cleanHTML(target.html,target.url);
  const sources=[...new Set([...box.querySelectorAll('img')].map(i=>i.getAttribute('src')).filter(s=>/^https?:/.test(s||'')))];
  const missing=sources.filter(s=>!target.assets?.[s]);
  const result={saved:0,failed:0,blocked:[],denied:false,wanted:missing.length};
  if(!missing.length)return result;
  const originOf=s=>{try{return new URL(s).origin;}catch{return null;}};
  let wanted=missing.slice(0,60);
  const origins=[...new Set(wanted.map(originOf).filter(Boolean))];
  if(api?.permissions){
    if(ask){
      const granted=await api.permissions.request({origins:origins.map(o=>`${o}/*`)});
      if(!granted){result.denied=true;result.blocked=origins;return result;}
    }else{
      const allowed=new Set();
      for(const o of origins){try{if(await api.permissions.contains({origins:[`${o}/*`]}))allowed.add(o);}catch{/* treat as not allowed */}}
      result.blocked=origins.filter(o=>!allowed.has(o));
      wanted=wanted.filter(s=>allowed.has(originOf(s)));
    }
  }
  target.assets ||= {};let total=Object.values(target.assets).reduce((n,a)=>n+a.base64.length*0.75,0);
  for(const [i,src] of wanted.entries()){
    progress(`Saving image ${i+1} of ${wanted.length}…`);
    try{const asset=await imageAsset(src);if(total+asset.base64.length*0.75>20*1024*1024)throw new Error('Article image budget exceeded.');target.assets[src]=asset;total+=asset.base64.length*0.75;result.saved+=1;}catch{result.failed+=1;}
  }
  result.failed+=Math.max(0,missing.length-60);
  return result;
}
const hostList=origins=>origins.map(o=>new URL(o).hostname).slice(0,3).join(', ');
$('#embed').addEventListener('click',async()=>{
  if(!current || busy)return;
  const target=current;setBusy(true);
  try{
    const r=await embedImages(target,{ask:true,progress:setStatus});
    if(r.denied){setStatus('Image access was not granted. Text export is still available.');return;}
    if(!r.wanted){setStatus('All article images are already available offline.');return;}
    await putArticle(target);await refresh();
    if(current?.id===target.id){current=target;renderArticle();}
    setStatus(`${r.saved} images saved offline.${r.failed?` ${r.failed} could not be saved; their positions will be marked in the EPUB.`:''}`);
  }catch(error){setStatus(`Could not save images: ${error.message}`);}finally{setBusy(false);}
});
$('#sample').addEventListener('click',async()=>{
  const article={id:crypto.randomUUID(),title:'The queue between saving and reading',author:'PageLeaf sample',site:'Sample article',url:'https://example.com/pageleaf-sample',lang:'en',dir:'ltr',savedAt:Date.now(),published:'',assets:{},warnings:[],html:`<p>Saving an article feels like a small act of optimism. There is something here worth understanding, and a future version of us will find a quiet moment to read it. The browser tab closes. The queue grows.</p><p>The problem is rarely a shortage of interesting writing. It is the distance between the moment of discovery and the place where we actually want to read. A work browser is built for switching tasks. A reading device gives a single piece of writing the room to hold our attention.</p><h2>A useful reading queue</h2><p>A small collection is often more inviting than a complete archive. Choose two essays, a tutorial, and something that surprises you. A table of contents turns those bookmarks into an evening of reading, with each article still attributed to its original author.</p><blockquote><p>A good reading workflow makes the next page easier to reach.</p></blockquote><p>The export should keep the structure that carries meaning: headings, lists, examples, captions, and links. Navigation menus and advertising belong to the website interface. They do not belong between paragraphs of an essay.</p><h2>Keep technical writing readable</h2><p>Code must remain text. Preserve whitespace and indentation, while allowing long lines to wrap visually on a narrow screen. Never insert new line breaks into the stored code just to imitate one particular device.</p><pre><code>public boolean shouldDeliver(ReadingBatch batch) {\n    return batch.isReady()\n        &amp;&amp; !batch.wasSubmitted();\n}</code></pre><p>For a simple wide table, a compact profile can display each row as a set of labeled values. This keeps the relationship between each header and its value clear. Merged cells require more care: preserve the original structure and flag it for review.</p><table><caption>A sample reading collection</caption><thead><tr><th>Article</th><th>Type</th><th>Minutes</th><th>Images</th><th>Code</th><th>Status</th></tr></thead><tbody><tr><td>Designing a queue</td><td>Essay</td><td>8</td><td>0</td><td>No</td><td>Ready</td></tr><tr><td>Reliable delivery</td><td>Tutorial</td><td>12</td><td>2</td><td>Yes</td><td>Review</td></tr></tbody></table><h2>Let the reader choose</h2><p>One person reads with large text. Another prefers generous margins. A reflowable document can support both without creating a separate file for every screen. Good formatting supplies a clear structure and leaves the comfortable details to the person holding the device.</p><p>Before exporting, scroll through the preview. If something does not belong, turn on removal mode and click the unwanted block. You can undo a removal while this article stays open. The original page remains available through its source link.</p><p>This is original sample text included to demonstrate PageLeaf. It is not an article captured from your browsing history, and it has not been sent anywhere.</p>`};article.words=engine.inspect(engine.cleanHTML(article.html,article.url)).words;await putArticle(article);await refresh();openArticle(article.id);setStatus('Sample added. Try a compact layout, remove a block, or export an EPUB.');
});
const savedPrefs=await getSetting('reader-preferences').catch(()=>null);
if(savedPrefs)applyPreferences(savedPrefs);
await refresh();const requested=params.get('id');if(prefillURL)setArticleURL(prefillURL);if(articles.length)openArticle(articles.some(a=>a.id===requested)?requested:articles[0].id,{syncURL:!prefillURL});
if(initialFullPage&&current)setFullPage(true,{updateHistory:false});
if(pendingImport){
  history.replaceState(null,'',current?`?id=${encodeURIComponent(current.id)}`:'app.html');setArticleURL(pendingImport);
  afterImport={view:params.get('view')==='reader'?'reader':null,download:params.get('download')==='1'};
  // activeTab does not carry over to this page, so a first visit to a site needs one real click to grant access.
  let granted=true;
  try{if(api?.permissions?.contains)granted=await api.permissions.contains({origins:[new URL(pendingImport).origin+'/*']});}catch{granted=false;}
  if(granted)await importThenAct(pendingImport,{granted:true});
  else{$('#import-status').textContent=`Click “Fetch full article” to allow access to ${new URL(pendingImport).hostname} and convert this page.`;$('#import-button').focus();}
}

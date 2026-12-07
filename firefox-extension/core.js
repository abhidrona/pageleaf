/* Shared, deterministic conversion engine. No network requests or rewriting. */
(function (root) {
  'use strict';
  const TAGS = ['a','abbr','article','aside','b','blockquote','br','caption','cite','code','dd','del','details','div','dl','dt','em','figcaption','figure','h1','h2','h3','h4','h5','h6','hr','i','img','kbd','li','mark','ol','p','pre','q','s','samp','section','small','span','strong','sub','summary','sup','table','tbody','td','tfoot','th','thead','tr','u','ul'];
  const ATTRS = ['id','href','src','alt','title','colspan','rowspan','scope','lang','dir','start','value'];
  const cleanText = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  const xml = value => cleanText(value).replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
  function safeURL(value, base) {
    try { const u = new URL(value, base); return ['https:', 'http:'].includes(u.protocol) ? u.href : null; } catch { return null; }
  }
  function language(value) { return /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(value || '') ? value : 'und'; }
  function normalizeFlow(box) {
    // Flatten unmistakable one-cell page-layout tables; keep actual data tables.
    [...box.querySelectorAll('table')].reverse().forEach(table=>{
      const cells=[...table.rows].flatMap(row=>[...row.cells]);
      if(cells.length!==1||table.querySelector('th,caption')||cells[0].textContent.trim().length<300||!cells[0].querySelector('p,section,article'))return;
      const div=document.createElement('div');if(table.id)div.id=table.id;div.append(...cells[0].childNodes);table.replaceWith(div);
    });
    const blocks=new Set(['P','DIV','SECTION','ARTICLE','ASIDE','BLOCKQUOTE','H1','H2','H3','H4','H5','H6','PRE','UL','OL','DL','TABLE','FIGURE','HR']);
    function visit(parent) {
      if(parent.matches?.('pre,code,kbd,samp'))return [parent];
      // Inline-only paragraphs use the same split logic as legacy flow containers.
      const isParagraph=parent.tagName==='P';
      const fragments=[];let run=document.createDocumentFragment(),breaks=[];
      function emitBreaks(){for(const n of breaks)run.append(n);breaks=[];}
      function flush(){
        if(run.textContent.trim()||run.querySelector?.('img,a[id],br'))fragments.push(run);
        run=document.createDocumentFragment();
      }
      for(const child of [...parent.childNodes]){
        if(child.nodeType===1&&blocks.has(child.tagName)){
          emitBreaks();flush();
          if(child.matches('div,section,article,aside,blockquote,p'))fragments.push(...visit(child));
          else {child.querySelectorAll('td,th,li,dd,figcaption').forEach(n=>visit(n));fragments.push(child);}
          continue;
        }
        if(child.nodeType===1&&child.tagName==='BR'){breaks.push(child);continue;}
        if(child.nodeType===3&&!child.textContent.trim()&&breaks.length){breaks.push(child);continue;}
        if(breaks.filter(n=>n.nodeType===1).length>=2){flush();breaks=[];}else emitBreaks();
        run.append(child);
      }
      if(breaks.filter(n=>n.nodeType===1).length<2)emitBreaks();else breaks=[];
      flush();
      if(isParagraph){
        if(fragments.length<=1){parent.replaceChildren(...fragments);return [parent];}
        return fragments.map((part,i)=>{const p=document.createElement('p');if(i===0&&parent.id)p.id=parent.id;p.append(part);return p;});
      }else{
        parent.replaceChildren();for(const part of fragments){if(part.nodeType===11){const p=document.createElement('p');p.append(part);parent.append(p);}else parent.append(part);}
      }
      return [parent];
    }
    visit(box);return box;
  }
  function cleanHTML(html, baseURL) {
    const box = document.createElement('div');
    box.innerHTML = root.DOMPurify.sanitize(cleanText(html), {ALLOWED_TAGS:TAGS, ALLOWED_ATTR:ATTRS, ALLOW_DATA_ATTR:false, ALLOW_ARIA_ATTR:false, FORBID_TAGS:['style','script','form','input','button','iframe','object','embed','svg','math']});
    box.querySelectorAll('a').forEach(a => {
      const href = a.getAttribute('href') || '';
      if (!href) { a.removeAttribute('href'); return; }
      if (href.startsWith('#')) return;
      const resolved = safeURL(href, baseURL);
      if (!resolved) { a.removeAttribute('href'); return; }
      const u = new URL(resolved), base = new URL(baseURL);
      a.setAttribute('href', u.origin === base.origin && u.pathname === base.pathname && u.search === base.search && u.hash ? u.hash : resolved);
    });
    box.querySelectorAll('img').forEach(img => {
      const src = img.getAttribute('src') || '';
      if (!src) { img.removeAttribute('src'); return; }
      const data = /^data:image\/(png|jpeg|gif|webp|avif);base64,[A-Za-z0-9+/=\s]+$/.test(src);
      const resolved = data ? src : safeURL(src, baseURL);
      if (resolved) img.setAttribute('src', resolved); else img.removeAttribute('src');
      if (!img.hasAttribute('alt')) img.setAttribute('alt', '');
    });
    box.querySelectorAll('summary').forEach(el => { const p=document.createElement('p'),strong=document.createElement('strong');strong.append(...el.childNodes);p.append(strong);el.replaceWith(p); });
    box.querySelectorAll('details').forEach(el => { const div = document.createElement('div'); div.append(...el.childNodes); el.replaceWith(div); });
    // Discard only invalid control characters; preserve punctuation, code, and Unicode.
    const walker = document.createTreeWalker(box, 4);
    while (walker.nextNode()) {
      const node=walker.currentNode;
      node.nodeValue=cleanText(node.nodeValue);
      if(!node.parentElement.closest('pre,code,kbd,samp'))node.nodeValue=node.nodeValue.replace(/\u00a0/g,' ');
    }
    return normalizeFlow(box);
  }
  function inspect(box) {
    const text = box.textContent.trim();
    const warnings = [];
    if (text.length < 400) warnings.push('This capture is short. Check that the full article is present.');
    if (box.querySelector('table [rowspan]:not([rowspan="1"]), table [colspan]:not([colspan="1"])')) warnings.push('A table has merged cells. Its structure is preserved; check it on your reader.');
    if ([...box.querySelectorAll('pre')].some(x => x.textContent.split('\n').some(l => l.length > 90))) warnings.push('Long code lines will wrap visually. Code text and indentation stay unchanged.');
    return {words: text.split(/\s+/u).filter(Boolean).length, warnings};
  }
  function stackWideTables(box, maxColumns) {
    box.querySelectorAll('table').forEach(table => {
      const rows = [...table.rows];
      if (rows.length < 2 || rows[0].cells.length <= maxColumns) return;
      if (rows.some(r => [...r.cells].some(c => c.rowSpan !== 1 || c.colSpan !== 1))) return;
      if (![...rows[0].cells].every(c => c.tagName === 'TH')) return;
      const width = rows[0].cells.length;
      if (rows.slice(1).some(r => r.cells.length !== width)) return;
      const wrap = document.createElement('section');
      if (table.id) wrap.id = table.id;
      if (table.dataset.pbKey) wrap.dataset.pbKey = table.dataset.pbKey;
      const caption = table.querySelector('caption');
      if (caption) { const p = document.createElement('p'); p.textContent = caption.textContent; wrap.append(p); }
      rows.slice(1).forEach((row, index) => {
        const dl = document.createElement('dl');
        const label = document.createElement('p'); label.textContent = `Row ${index + 1}`; wrap.append(label);
        [...row.cells].forEach((cell, i) => {
          const dt = document.createElement('dt'); dt.textContent = rows[0].cells[i].textContent;
          const dd = document.createElement('dd'); dd.append(...[...cell.childNodes].map(n=>n.cloneNode(true)));
          dl.append(dt, dd);
        });
        wrap.append(dl);
      });
      table.replaceWith(wrap);
    });
  }
  const CSS = `html, body { margin: 0; padding: 0; }
body { font-size: 1em; text-align: left; overflow-wrap: anywhere; word-wrap: break-word; }
body[dir="rtl"] { text-align: right; }
article, section, div { margin: 0; padding: 0; width: auto; max-width: none; }
p { margin: 0 0 0.65em; padding: 0; text-indent: 0; text-align: left; white-space: normal; word-spacing: normal; letter-spacing: normal; }
body[dir="rtl"] p { text-align: right; }
h1, h2, h3, h4, h5, h6 { text-align: left; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 1.7em; } h2 { font-size: 1.3em; } h3 { font-size: 1.15em; }
img { max-width: 100%; height: auto; } figure { margin: 1em 0; }
figcaption, .byline, .source { font-size: 0.85em; }
blockquote { margin: 1em 4%; padding: 0; }
pre, code, kbd, samp { font-family: monospace; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; word-wrap: break-word; margin: 1em 0; }
table { border-collapse: collapse; max-width: 100%; width: 100%; }
th, td { border-bottom: 1px solid; padding: 0.3em; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
dt { font-weight: bold; } dd { margin: 0 0 0.6em; }
a { overflow-wrap: anywhere; } .source { margin-top: 1.5em; }
`;
  function serializeChildren(box) { const s = new XMLSerializer(); return [...box.childNodes].map(n => s.serializeToString(n)).join(''); }
  function xhtml(title, lang, body, dir='ltr') {
    return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xml(language(lang))}" lang="${xml(language(lang))}" dir="${dir === 'rtl' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"/><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>${body}</body></html>`;
  }
  async function makeEPUB(articles, options={}) {
    if (!articles.length) throw new Error('Choose at least one saved article.');
    const zip = new root.JSZip();
    const title = options.title || (articles.length === 1 ? articles[0].title : 'My reading collection');
    const uid = `urn:uuid:${crypto.randomUUID()}`;
    const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const lang = articles.every(a=>a.lang === articles[0].lang) ? language(articles[0].lang) : 'und';
    const assets = [], chapters = [], warningSet = new Set();
    zip.file('mimetype', 'application/epub+zip', {compression:'STORE', createFolders:false});
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OEBPS/style.css', CSS);
    for (const [i, article] of articles.entries()) {
      const box = cleanHTML(article.html, article.url);
      const first = box.querySelector('h1');
      if (first?.textContent.trim() === article.title.trim()) first.remove();
      if (options.profile === 'compact') stackWideTables(box, 3);
      else if (options.profile !== 'large') stackWideTables(box, 5);
      const usedIDs = new Set(), idMap = new Map();
      box.querySelectorAll('[id]').forEach((el,j)=> {
        const old=el.id;
        if(idMap.has(old)){el.removeAttribute('id');return;}
        let next=/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(old)?old:`pb-id-${j}`;
        while(usedIDs.has(next))next+='-x';el.id=next;usedIDs.add(next);idMap.set(old,next);
      });
      let imageIndex = 0;
      for (const img of [...box.querySelectorAll('img')]) {
        if (options.images === false) { img.remove(); continue; }
        const src = img.getAttribute('src');
        let asset = article.assets?.[src];
        const match = /^data:(image\/(png|jpeg|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(src || '');
        if (!asset && match) asset = {type:match[1], base64:match[3]};
        if (!asset || !['image/png','image/jpeg','image/gif'].includes(asset.type)) {
          const p=document.createElement('span'); p.className='missing-image';p.textContent=img.alt ? `[Image unavailable offline: ${img.alt}]` : '[Image unavailable offline]'; img.replaceWith(p);
          warningSet.add('Some images could not be embedded; their locations are marked in the EPUB.'); continue;
        }
        const ext = {'image/png':'png','image/jpeg':'jpg','image/gif':'gif'}[asset.type];
        const path = `images/${i+1}-${++imageIndex}.${ext}`;
        zip.file(`OEBPS/${path}`,asset.base64,{base64:true});
        assets.push({id:`img-${i+1}-${imageIndex}`,path,type:asset.type});
        img.setAttribute('src',path);
      }
      const headings=[];
      for (const [j,h] of [...box.querySelectorAll('h2,h3')].entries()) {
        if (!h.id) { let id=`pb-heading-${j+1}`; while(usedIDs.has(id)) id+='-x'; h.id=id; usedIDs.add(id); }
        headings.push({id:h.id,title:h.textContent.trim()});
      }
      // Links to omitted sections fall back to the original source, never a broken internal target.
      box.querySelectorAll('a[href^="#"]').forEach(a=>{ const hash=a.getAttribute('href').slice(1); let id=hash; try{id=decodeURIComponent(hash);}catch{} if(idMap.has(id))a.setAttribute('href','#'+idMap.get(id));else if(!usedIDs.has(id)) a.href=new URL('#'+hash,article.url).href; });
      inspect(box).warnings.forEach(w=>warningSet.add(w));
      const file=`article-${i+1}.xhtml`;
      chapters.push({id:`article-${i+1}`,file,title:article.title,headings});
      const byline=[article.author,article.published].filter(Boolean).join(' · ');
      const body=`<h1>${xml(article.title)}</h1>${byline?`<p class="byline">${xml(byline)}</p>`:''}${serializeChildren(box)}<p class="source">Source: <a href="${xml(article.url)}">${xml(article.site || new URL(article.url).hostname)}</a><br/>Saved ${xml(new Date(article.savedAt).toISOString().slice(0,10))}</p>`;
      zip.file(`OEBPS/${file}`,xhtml(article.title,article.lang,body,article.dir));
    }
    const navItems=chapters.map(c=>`<li><a href="${c.file}">${xml(c.title)}</a>${c.headings.length?`<ol>${c.headings.map(h=>`<li><a href="${c.file}#${xml(h.id)}">${xml(h.title)}</a></li>`).join('')}</ol>`:''}</li>`).join('');
    zip.file('OEBPS/nav.xhtml',xhtml(title,lang,`<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${navItems}</ol></nav>`));
    zip.file('OEBPS/toc.ncx',`<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${xml(uid)}"/></head><docTitle><text>${xml(title)}</text></docTitle><navMap>${chapters.map((c,i)=>`<navPoint id="nav-${i+1}" playOrder="${i+1}"><navLabel><text>${xml(c.title)}</text></navLabel><content src="${c.file}"/></navPoint>`).join('')}</navMap></ncx>`);
    zip.file('OEBPS/content.opf',`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">${xml(uid)}</dc:identifier><dc:title>${xml(title)}</dc:title><dc:language>${xml(lang)}</dc:language><dc:creator>${xml(articles.length===1?(articles[0].author||'Unknown author'):'Various authors')}</dc:creator><meta property="dcterms:modified">${modified}</meta><meta property="rendition:layout">reflowable</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/>${chapters.map(c=>`<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`).join('')}${assets.map(a=>`<item id="${a.id}" href="${a.path}" media-type="${a.type}"/>`).join('')}</manifest><spine toc="ncx">${chapters.map(c=>`<itemref idref="${c.id}"/>`).join('')}</spine></package>`);
    const bytes=await zip.generateAsync({type:'uint8array',compression:'DEFLATE',compressionOptions:{level:6}});
    return {bytes,title,warnings:[...warningSet]};
  }
  root.Pagebound={cleanHTML,normalizeFlow,inspect,makeEPUB,stackWideTables,safeURL,xml,CSS,language};
  root.PageLeaf=root.Pagebound;
})(globalThis);

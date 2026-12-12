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
  // Pages publish dates as ISO timestamps ("2014-07-30T04:00:00+00:00"); a reader should see "July 30, 2014".
  function prettyDate(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    const d = new Date(text);
    if (Number.isNaN(d.getTime())) return /^\d{4}-\d{2}-\d{2}T/.test(text) ? '' : (/\d/.test(text) && text.length <= 40 && !/[<>]/.test(text) && /[A-Za-z]/.test(text) ? text : '');
    return d.toLocaleDateString('en-US', {year:'numeric', month:'long', day:'numeric', timeZone:'UTC'});
  }
  const sameTitle = (a, b) => { const n = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); const x = n(a), y = n(b); return x.length >= 6 && (x === y || y.startsWith(x) || x.startsWith(y)); };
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
  // Emphasis expressed as styling (not <b>/<em>) is presentation to a sanitizer, so it must become semantic tags first.
  const BLOCKISH='address,article,aside,blockquote,details,div,dl,fieldset,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,ul,tr,td,th';
  const isBold=w=>/^(bold|bolder)$/i.test(w)||Number(w)>=600, isLight=w=>/^(normal|lighter)$/i.test(w)||(w!==''&&Number(w)<=500);
  function emphasizeDOM(box) {
    const doc = box.ownerDocument;
    const wrap = (el, tag) => { const w = doc.createElement(tag); w.append(...el.childNodes); el.append(w); };
    for (const el of [...box.querySelectorAll('[style]')].reverse()) {
      const tag = el.localName, st = el.style, weight = st.fontWeight || '', slant = st.fontStyle || '';
      const decoration = `${st.textDecorationLine || ''} ${st.textDecoration || ''}`, align = st.verticalAlign || '';
      // Google Docs and CMS exports wrap whole documents in <b style="font-weight:normal">.
      if ((tag === 'b' || tag === 'strong') && isLight(weight) || (tag === 'i' || tag === 'em') && /^normal$/i.test(slant)) { el.replaceWith(...el.childNodes); continue; }
      if (/^(h[1-6]|th|pre|code|kbd|samp|table|tr|td|ul|ol|dl|hr)$/.test(tag) || el.querySelector(BLOCKISH)) continue;
      // Each converted property is consumed so a second pass (extractor, then cleanHTML) cannot wrap twice.
      if (isBold(weight) && !/^(b|strong)$/.test(tag)) { wrap(el, 'strong'); st.removeProperty('font-weight'); }
      if (/^(italic|oblique)/i.test(slant) && !/^(i|em)$/.test(tag)) { wrap(el, 'em'); st.removeProperty('font-style'); }
      if (/underline/i.test(decoration) && tag !== 'u' && tag !== 'a') { wrap(el, 'u'); st.removeProperty('text-decoration'); st.removeProperty('text-decoration-line'); }
      if (/^super$/i.test(align) && tag !== 'sup') { wrap(el, 'sup'); st.removeProperty('vertical-align'); } else if (/^sub$/i.test(align) && tag !== 'sub') { wrap(el, 'sub'); st.removeProperty('vertical-align'); }
    }
  }
  function cleanHTML(html, baseURL) {
    // Inert document: no scripts run and no images load while styles are converted, before sanitising.
    if (/\sstyle\s*=/i.test(html)) { const inert = document.implementation.createHTMLDocument(''); inert.body.innerHTML = cleanText(html); emphasizeDOM(inert.body); html = inert.body.innerHTML; }
    // Built in an inert document too: in the live one, merely creating an <img> starts loading it (and rewriting its src later
    // fires a second, failing request).
    const box = document.implementation.createHTMLDocument('').createElement('div');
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
b, strong { font-weight: bold; } i, em, cite { font-style: italic; } u { text-decoration: underline; }
dt { font-weight: bold; } dd { margin: 0 0 0.6em; }
a { overflow-wrap: anywhere; } .source { margin-top: 1.5em; }
`;
  function serializeChildren(box) { const s = new XMLSerializer(); return [...box.childNodes].map(n => s.serializeToString(n)).join(''); }
  function xhtml(title, lang, body, dir='ltr') {
    return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xml(language(lang))}" lang="${xml(language(lang))}" dir="${dir === 'rtl' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"/><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>${body}</body></html>`;
  }
  // Opt-in book typography: indented paragraphs with no gaps, a flush opening paragraph with a small-caps lead-in,
  // centred headings and ornamental breaks, plus a title page and chapter openings. Reader font and margin settings still apply.
  const BOOK_CSS = `
body { line-height: 1.5; }
p { margin: 0; text-indent: 1.5em; text-align: justify; hyphens: auto; -webkit-hyphens: auto; }
p.first, h1 + p, h2 + p, h3 + p, blockquote p, li p, td p { text-indent: 0; }
.lead { font-variant: small-caps; letter-spacing: 0.04em; }
h1, h2, h3 { text-align: center; }
h2 { font-size: 1.2em; margin: 2.2em 0 0.9em; }
h3 { font-size: 1.05em; font-style: italic; font-weight: normal; margin: 1.8em 0 0.7em; }
ul, ol { margin: 0.8em 0; }
li { margin: 0 0 0.4em; text-align: left; }
.chapter-label { text-align: center; text-indent: 0; text-transform: uppercase; letter-spacing: 0.2em; font-size: 0.7em; margin: 4em 0 0; }
.chapter-title { font-size: 1.7em; line-height: 1.2; margin: 0.4em 0 0.3em; }
.ornament { text-align: center; text-indent: 0; margin: 1.5em 0; letter-spacing: 0.5em; }
.byline { text-align: center; text-indent: 0; font-style: italic; margin: 0 0 1em; }
.source { text-align: center; text-indent: 0; margin-top: 3em; }
.titlepage { text-align: center; }
.titlepage p { text-indent: 0; text-align: center; }
.titlepage .kicker { text-transform: uppercase; letter-spacing: 0.25em; font-size: 0.72em; margin: 5em 0 0; }
.titlepage .book-title { font-size: 2.1em; line-height: 1.2; margin: 1em 0 0.3em; }
.titlepage .author { font-size: 1.15em; margin: 1.2em 0 0; }
.titlepage .subtitle { font-style: italic; margin: 0.6em 0 0; }
.titlepage .meta { font-size: 0.78em; margin: 0.4em 0 0; }
.titlepage .colophon { margin-top: 6em; }
nav#toc h1 { margin: 2em 0 1.2em; }
nav#toc ol { list-style: none; margin: 0; padding: 0; }
nav#toc li { margin: 0.55em 0; text-align: center; text-indent: 0; }
nav#toc a { color: inherit; text-decoration: none; }
nav#toc.long ol ol { display: none; }
`;
  const looksLikeYearRange = titles => { const ys = titles.flatMap(t => (t.match(/\b(?:19|20)\d\d\b/g) || []).slice(0,1)).map(Number); return ys.length >= 2 ? [Math.min(...ys), Math.max(...ys)] : null; };
  function polishBook(holder, {lead=false}={}) {
    holder.querySelectorAll('hr').forEach(hr => { const p = document.createElement('p'); p.className = 'ornament'; p.textContent = '* * *'; hr.replaceWith(p); });
    const breaks = /^(H[1-6]|TABLE|UL|OL|DL|BLOCKQUOTE|FIGURE|PRE)$/;
    // A short line ending in a colon ("To our shareholders:") is a salutation: the paragraph after it also opens flush.
    const salutation = el => el.tagName === 'P' && /:$/.test(el.textContent.trim()) && el.textContent.trim().split(/\s+/).length <= 8;
    let prev = null;
    for (const el of [...holder.children]) {
      if (el.tagName === 'P' && !el.className && (!prev || breaks.test(prev.tagName) || prev.classList.contains('ornament') || salutation(prev))) el.className = 'first';
      prev = el;
    }
    // The small-caps lead-in goes on the chapter's first real paragraph (within its first three blocks).
    const opening = lead ? [...holder.children].slice(0, 3).find(el => el.tagName === 'P' && el.className === 'first' && el.textContent.trim().split(/\s+/).length >= 8) : null;
    if (opening?.firstChild?.nodeType === 3) {
      const m = /^(\S+(?:\s+\S+){2})(\s[\s\S]*)$/.exec(opening.firstChild.nodeValue);
      if (m && m[2].trim().split(/\s+/).length >= 3) { const span = document.createElement('span'); span.className = 'lead'; span.textContent = m[1]; opening.firstChild.nodeValue = m[2]; opening.insertBefore(span, opening.firstChild); }
    }
  }
  function wrapCoverLines(ctx, text, maxWidth, maxLines) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return ['Untitled'];
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else if (!current) {
        lines.push(word);
      } else {
        lines.push(current);
        current = word;
      }
      if (lines.length === maxLines) break;
    }
    if (current && lines.length < maxLines) lines.push(current);
    if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
      let last = lines[maxLines - 1];
      while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1).trimEnd();
      lines[maxLines - 1] = `${last}…`;
    }
    return lines;
  }
  function makeCoverPNG({ title = 'Untitled', author = '', site = '', subtitle = '' } = {}) {
    try {
      if (typeof document === 'undefined' || !document.createElement) return null;
      const canvas = document.createElement('canvas');
      if (/jsdom/i.test(document.defaultView?.navigator?.userAgent || '') && canvas instanceof (document.defaultView?.HTMLCanvasElement || Function)) return null;
      canvas.width = 1200;
      canvas.height = 1600;
      const ctx = canvas.getContext?.('2d');
      if (!ctx) return null;
      // Warm PageLeaf paper background with crisp editorial frame and #185b4d accent.
      ctx.fillStyle = '#f4f7f5';
      ctx.fillRect(0, 0, 1200, 1600);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(64, 64, 1072, 1472);
      ctx.strokeStyle = '#dce3e0';
      ctx.lineWidth = 4;
      ctx.strokeRect(64, 64, 1072, 1472);
      ctx.fillStyle = '#185b4d';
      ctx.fillRect(64, 64, 1072, 24);
      // Brandmark monogram
      ctx.fillStyle = '#185b4d';
      ctx.fillRect(140, 160, 72, 72);
      ctx.fillStyle = '#ffffff';
      ctx.font = '400 48px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('P', 176, 198);
      // Kicker / site
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#185b4d';
      ctx.font = '700 26px system-ui, -apple-system, sans-serif';
      const kicker = String(site || 'PAGELEAF').toUpperCase().slice(0, 48);
      ctx.fillText(kicker, 236, 206);
      // Title (adaptive serif sizing)
      const cleanTitle = cleanText(title).trim() || 'Untitled';
      const titleSize = cleanTitle.length > 75 ? 62 : cleanTitle.length > 42 ? 74 : 88;
      ctx.fillStyle = '#182323';
      ctx.font = `400 ${titleSize}px Georgia, "Times New Roman", serif`;
      const lines = wrapCoverLines(ctx, cleanTitle, 920, 6);
      let y = 390;
      const lineHeight = Math.round(titleSize * 1.24);
      for (const line of lines) {
        ctx.fillText(line, 140, y);
        y += lineHeight;
      }
      // Accent divider
      y = Math.max(y + 36, 760);
      ctx.fillStyle = '#185b4d';
      ctx.fillRect(140, y, 120, 6);
      y += 72;
      if (author) {
        ctx.fillStyle = '#182323';
        ctx.font = '400 38px Georgia, "Times New Roman", serif';
        for (const line of wrapCoverLines(ctx, cleanText(author), 920, 2)) {
          ctx.fillText(line, 140, y);
          y += 50;
        }
      }
      if (subtitle) {
        ctx.fillStyle = '#677473';
        ctx.font = 'italic 30px Georgia, "Times New Roman", serif';
        ctx.fillText(cleanText(subtitle).slice(0, 80), 140, y + 18);
      }
      // Footer colophon
      ctx.fillStyle = '#677473';
      ctx.font = '600 22px system-ui, -apple-system, sans-serif';
      ctx.fillText('PAGELEAF', 140, 1458);
      const dataUrl = canvas.toDataURL('image/png');
      const base64 = dataUrl?.split(',')[1];
      return base64 ? { type: 'image/png', base64 } : null;
    } catch {
      return null;
    }
  }
  function mdInline(node, opts) {
    if (node.nodeType === 3) return cleanText(node.nodeValue || '').replace(/\s+/g, ' ');
    if (node.nodeType !== 1) return '';
    const tag = node.localName;
    if (tag === 'br') return '  \n';
    if (tag === 'img') {
      if (opts.images === false) return '';
      const src = node.getAttribute('src') || '';
      if (!src) return '';
      const alt = cleanText(node.getAttribute('alt') || '').replace(/[\[\]\r\n]/g, ' ').trim();
      return `![${alt}](${src})`;
    }
    if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
      const raw = cleanText(node.textContent || '');
      const ticks = raw.includes('`') ? '``' : '`';
      const padded = /^`|`$/.test(raw) ? ` ${raw} ` : raw;
      return `${ticks}${padded}${ticks}`;
    }
    const inner = [...node.childNodes].map(n => mdInline(n, opts)).join('');
    if (tag === 'strong' || tag === 'b') {
      const t = inner.trim();
      return t ? inner.replace(t, `**${t}**`) : inner;
    }
    if (tag === 'em' || tag === 'i' || tag === 'cite') {
      const t = inner.trim();
      return t ? inner.replace(t, `*${t}*`) : inner;
    }
    if (tag === 'del' || tag === 's') {
      const t = inner.trim();
      return t ? inner.replace(t, `~~${t}~~`) : inner;
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      const label = inner.trim();
      if (!href || !label) return inner;
      return `[${label}](${href})`;
    }
    return inner;
  }
  function mdBlock(node, opts, indent = '') {
    if (node.nodeType === 3) {
      const text = cleanText(node.nodeValue || '').replace(/\s+/g, ' ').trim();
      return text ? `${indent}${text}\n\n` : '';
    }
    if (node.nodeType !== 1) return '';
    const tag = node.localName;
    if (/^h[1-6]$/.test(tag)) {
      const level = Math.min(6, Number(tag[1]) + (opts.headingOffset || 0));
      const text = [...node.childNodes].map(n => mdInline(n, opts)).join('').replace(/\s+/g, ' ').trim();
      return text ? `${'#'.repeat(level)} ${text}\n\n` : '';
    }
    if (tag === 'hr') return '---\n\n';
    if (tag === 'pre') {
      const code = cleanText(node.textContent || '').replace(/\n$/, '');
      const fence = code.includes('```') ? '~~~~' : '```';
      return `${fence}\n${code}\n${fence}\n\n`;
    }
    if (tag === 'blockquote') {
      const inner = [...node.childNodes].map(n => mdBlock(n, opts)).join('').trim();
      if (!inner) return '';
      return inner.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n') + '\n\n';
    }
    if (tag === 'ul' || tag === 'ol') {
      const ordered = tag === 'ol';
      let index = Number(node.getAttribute('start')) || 1;
      const items = [...node.children].filter(c => c.localName === 'li').map(li => {
        const marker = ordered ? `${index++}. ` : '- ';
        const parts = [];
        let inlineBuf = '';
        const flushInline = () => {
          const t = inlineBuf.replace(/\s+/g, ' ').trim();
          if (t) parts.push(t);
          inlineBuf = '';
        };
        for (const child of [...li.childNodes]) {
          if (child.nodeType === 1 && (child.localName === 'ul' || child.localName === 'ol')) {
            flushInline();
            parts.push(mdBlock(child, opts, indent + '  ').trimEnd());
          } else if (child.nodeType === 1 && /^(p|div|blockquote|pre|table|figure)$/.test(child.localName)) {
            flushInline();
            const b = mdBlock(child, opts).trim();
            if (b) parts.push(b);
          } else {
            inlineBuf += mdInline(child, opts);
          }
        }
        flushInline();
        if (!parts.length) return '';
        const [first, ...rest] = parts;
        const sub = rest.map(p => p.split('\n').map(l => (l.startsWith(indent + '  ') ? l : `${indent}  ${l}`)).join('\n')).join('\n');
        return `${indent}${marker}${first}${sub ? '\n' + sub : ''}`;
      }).filter(Boolean);
      return items.length ? items.join('\n') + '\n\n' : '';
    }
    if (tag === 'dl') {
      const lines = [];
      for (const child of [...node.children]) {
        const text = [...child.childNodes].map(n => mdInline(n, opts)).join('').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        if (child.localName === 'dt') lines.push(`**${text}**`);
        else if (child.localName === 'dd') lines.push(`: ${text}\n`);
      }
      return lines.length ? lines.join('\n') + '\n\n' : '';
    }
    if (tag === 'table') {
      const rows = [...node.rows].map(r => [...r.cells].map(c => [...c.childNodes].map(n => mdInline(n, opts)).join('').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()));
      if (!rows.length) return '';
      const cols = Math.max(...rows.map(r => r.length), 1);
      const pad = r => Array.from({ length: cols }, (_, i) => r[i] || '');
      const header = pad(rows[0]);
      const sep = Array.from({ length: cols }, () => '---');
      const bodyRows = rows.slice(1).map(pad);
      const caption = node.querySelector('caption')?.textContent?.trim();
      const capLine = caption ? `*${cleanText(caption)}*\n\n` : '';
      return `${capLine}| ${header.join(' | ')} |\n| ${sep.join(' | ')} |\n${bodyRows.map(r => `| ${r.join(' | ')} |`).join('\n')}\n\n`;
    }
    if (tag === 'figure') {
      const parts = [];
      for (const child of [...node.childNodes]) {
        if (child.nodeType === 1 && child.localName === 'figcaption') {
          const cap = [...child.childNodes].map(n => mdInline(n, opts)).join('').replace(/\s+/g, ' ').trim();
          if (cap) parts.push(`*${cap}*`);
        } else {
          const content = child.nodeType === 1 && child.localName === 'img' ? mdInline(child, opts).trim() : mdBlock(child, opts).trim();
          if (content) parts.push(content);
        }
      }
      return parts.length ? parts.join('\n\n') + '\n\n' : '';
    }
    if (tag === 'p') {
      const text = [...node.childNodes].map(n => mdInline(n, opts)).join('').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();
      return text ? `${indent}${text}\n\n` : '';
    }
    if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'aside') {
      return [...node.childNodes].map(n => mdBlock(n, opts, indent)).join('');
    }
    const fallback = mdInline(node, opts).trim();
    return fallback ? `${indent}${fallback}\n\n` : '';
  }
  const yamlScalar = value => JSON.stringify(cleanText(value || '').replace(/\r?\n/g, ' ').trim());
  function makeMarkdown(articles, options = {}) {
    if (!articles.length) throw new Error('Choose at least one saved article.');
    const title = options.title || (articles.length === 1 ? articles[0].title : 'My reading collection');
    const savedISO = new Date(Math.max(...articles.map(a => a.savedAt || Date.now()))).toISOString().slice(0, 10);
    const frontmatter = ['---', `title: ${yamlScalar(title)}`];
    if (articles.length === 1) {
      const a = articles[0];
      if (a.author) frontmatter.push(`author: ${yamlScalar(a.author)}`);
      if (a.site) frontmatter.push(`site: ${yamlScalar(a.site)}`);
      if (/^https?:/.test(a.url || '')) frontmatter.push(`source: ${yamlScalar(a.url)}`);
      const pub = prettyDate(a.published);
      if (pub) frontmatter.push(`published: ${yamlScalar(pub)}`);
    } else {
      frontmatter.push(`articles: ${articles.length}`);
    }
    frontmatter.push(`saved: ${yamlScalar(savedISO)}`, '---', '');
    const parts = [frontmatter.join('\n'), `# ${cleanText(title).trim()}\n`];
    if (articles.length > 1) {
      parts.push('## Contents\n');
      parts.push(articles.map((a, i) => `${i + 1}. ${cleanText(a.title).trim()}`).join('\n') + '\n');
    }
    articles.forEach((article, i) => {
      const box = cleanHTML(article.html, article.url);
      const first = box.querySelector('h1');
      if (first?.textContent.trim() === article.title.trim()) first.remove();
      const lead = box.firstElementChild;
      if (lead && !article.extraction?.chapters && sameTitle(lead.textContent, article.title) && (/^H[1-3]$/.test(lead.tagName) || (lead.querySelector('h1,h2,h3') && lead.textContent.trim().length <= article.title.length * 1.3 + 10))) lead.remove();
      if (articles.length > 1) {
        parts.push(`\n---\n\n## ${cleanText(article.title).trim()}\n`);
      }
      const metaBits = [article.author, prettyDate(article.published), /^https?:/.test(article.url || '') ? `[${article.site || new URL(article.url).hostname}](${article.url})` : (article.site || '')].filter(Boolean);
      if (metaBits.length) parts.push(`*${metaBits.join(' · ')}*\n`);
      const bodyMd = [...box.childNodes].map(n => mdBlock(n, { images: options.images !== false, headingOffset: articles.length > 1 ? 1 : 0 })).join('').replace(/\n{3,}/g, '\n\n').trim();
      if (bodyMd) parts.push(bodyMd + '\n');
    });
    const markdown = parts.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    return { markdown, title };
  }
  async function makeEPUB(articles, options={}) {
    if (!articles.length) throw new Error('Choose at least one saved article.');
    const zip = new root.JSZip();
    const title = options.title || (articles.length === 1 ? articles[0].title : 'My reading collection');
    const uid = `urn:uuid:${crypto.randomUUID()}`;
    const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const lang = articles.every(a=>a.lang === articles[0].lang) ? language(articles[0].lang) : 'und';
    const book = options.book === true;
    const assets = [], chapters = [], front = [], warningSet = new Set();
    zip.file('mimetype', 'application/epub+zip', {compression:'STORE', createFolders:false});
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OEBPS/style.css', book ? CSS + BOOK_CSS : CSS);
    for (const [i, article] of articles.entries()) {
      const box = cleanHTML(article.html, article.url);
      const first = box.querySelector('h1');
      if (first?.textContent.trim() === article.title.trim()) first.remove();
      // Some sites put the title in an <h2>/<h3> at the top of the body; the book already shows it as the chapter title.
      const lead = box.firstElementChild;
      if (lead && !article.extraction?.chapters && sameTitle(lead.textContent, article.title) && (/^H[1-3]$/.test(lead.tagName) || (lead.querySelector('h1,h2,h3') && lead.textContent.trim().length <= article.title.length * 1.3 + 10))) lead.remove();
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
      box.querySelectorAll('a[href^="#"]').forEach(a=>{ const hash=a.getAttribute('href').slice(1); let id=hash; try{id=decodeURIComponent(hash);}catch{} if(idMap.has(id))a.setAttribute('href','#'+idMap.get(id));else if(!usedIDs.has(id)) { if(/^https?:/.test(article.url)) a.href=new URL('#'+hash,article.url).href; else a.removeAttribute('href'); } });
      inspect(box).warnings.forEach(w=>warningSet.add(w));
      const byline = [article.author, prettyDate(article.published)].filter(Boolean).join(' · ');
      const sourceLine = `<p class="source">Source: ${/^https?:/.test(article.url) ? `<a href="${xml(article.url)}">${xml(article.site || new URL(article.url).hostname)}</a>` : xml(article.site || 'Local file')}<br/>Saved ${xml(new Date(article.savedAt).toISOString().slice(0,10))}</p>`;
      // A document of several letters carries its chapter titles as top-level <h1>s: each becomes its own file.
      const sections = [];
      if (article.extraction?.chapters) {
        let current = null;
        for (const node of [...box.childNodes]) {
          if (node.nodeType === 1 && node.localName === 'h1') { current = {title: node.textContent.trim(), holder: document.createElement('div')}; sections.push(current); }
          else if (current) current.holder.append(node);
        }
      }
      const headingsOf = holder => [...holder.querySelectorAll('h2,h3')].map(h => ({id:h.id, title:h.textContent.trim()}));
      if (sections.length >= 2) {
        article.__sections = sections.map(x => x.title);
        sections.forEach((sec, k) => {
          const id = `article-${i+1}-${k+1}`, file = `${id}.xhtml`;
          if (book) polishBook(sec.holder, {lead:true});
          const head = book ? `<p class="chapter-label">${k+1} of ${sections.length}</p><h1 class="chapter-title">${xml(sec.title)}</h1><p class="ornament">* * *</p>` : `<h1>${xml(sec.title)}</h1>`;
          const inner = `${head}${serializeChildren(sec.holder)}`;
          zip.file(`OEBPS/${file}`, xhtml(sec.title, article.lang, book ? `<section epub:type="chapter" class="chapter">${inner}</section>` : inner, article.dir));
          chapters.push({id, file, title:sec.title, headings:headingsOf(sec.holder)});
        });
        if (!book) {
          const id = `article-${i+1}`, file = `${id}.xhtml`;
          zip.file(`OEBPS/${file}`, xhtml(article.title, article.lang, `<h1>${xml(article.title)}</h1>${byline ? `<p class="byline">${xml(byline)}</p>` : ''}${sourceLine}`, article.dir));
          chapters.splice(chapters.length - sections.length, 0, {id, file, title:article.title, headings:[]});
        }
      } else {
        const file = `article-${i+1}.xhtml`;
        chapters.push({id:`article-${i+1}`, file, title:article.title, headings});
        if (book) {
          polishBook(box, {lead:true});
          const inner = `<h1 class="chapter-title">${xml(article.title)}</h1>${byline ? `<p class="byline">${xml(byline)}</p>` : ''}<p class="ornament">* * *</p>${serializeChildren(box)}${sourceLine}`;
          zip.file(`OEBPS/${file}`, xhtml(article.title, article.lang, `<section epub:type="chapter" class="chapter">${inner}</section>`, article.dir));
        } else {
          zip.file(`OEBPS/${file}`, xhtml(article.title, article.lang, `<h1>${xml(article.title)}</h1>${byline ? `<p class="byline">${xml(byline)}</p>` : ''}${serializeChildren(box)}${sourceLine}`, article.dir));
        }
      }
    }
    const one = articles.length === 1 ? articles[0] : null;
    let subtitle;
    if (one?.__sections) {
      const sectionTitles = one.__sections;
      const noun = (() => { const last = sectionTitles.map(t => t.split(/\s+/).at(-1).toLowerCase().replace(/[^a-z]/g,'')); return last.every(w => w === last[0]) && /^(letter|report)$/.test(last[0]) ? `${last[0]}s` : 'chapters'; })();
      const range = looksLikeYearRange(sectionTitles);
      subtitle = `${sectionTitles.length} ${noun}${range && range[0] !== range[1] ? ` · ${range[0]}–${range[1]}` : ''}`;
    } else if (one) subtitle = `${Math.max(1, Math.ceil((one.words || 0) / 220))} min read`;
    else subtitle = `${articles.length} pieces`;
    const authorLine = one?.author || '';
    const kicker = one ? (one.site || '') : 'A reading collection';
    let coverMeta = '', coverItem = '';
    let coverAsset = null;
    if (options.cover !== false) {
      if (options.cover && ['image/png','image/jpeg'].includes(options.cover.type) && typeof options.cover.base64 === 'string' && options.cover.base64.length) {
        coverAsset = options.cover;
      } else if (options.images !== false) {
        coverAsset = makeCoverPNG({ title, author: authorLine, site: kicker, subtitle });
      }
    }
    if (coverAsset) {
      const coverExt = coverAsset.type === 'image/jpeg' ? 'jpg' : 'png';
      const coverPath = `images/cover.${coverExt}`;
      zip.file(`OEBPS/${coverPath}`, coverAsset.base64, { base64: true });
      coverMeta = '<meta name="cover" content="cover-image"/>';
      coverItem = `<item id="cover-image" href="${coverPath}" media-type="${coverAsset.type}" properties="cover-image"/>`;
    }
    if (book) {
      const src = one ? (/^https?:/.test(one.url) ? `<p class="meta">${xml(one.site || new URL(one.url).hostname)}</p>` : '') : '';
      zip.file('OEBPS/title.xhtml', xhtml(title, lang, `<section epub:type="titlepage" class="titlepage"><p class="kicker">${xml(kicker)}</p><h1 class="book-title">${xml(title)}</h1><p class="ornament">* * *</p>${authorLine ? `<p class="author">${xml(authorLine)}</p>` : ''}<p class="subtitle">${xml(subtitle)}</p>${src}<p class="meta colophon">Prepared with PageLeaf · ${xml(new Date(Math.max(...articles.map(a => a.savedAt || Date.now()))).toISOString().slice(0,10))}</p></section>`));
      front.push({id:'titlepage', file:'title.xhtml'});
    }
    const navItems=chapters.map(c=>`<li><a href="${c.file}">${xml(c.title)}</a>${c.headings.length?`<ol>${c.headings.map(h=>`<li><a href="${c.file}#${xml(h.id)}">${xml(h.title)}</a></li>`).join('')}</ol>`:''}</li>`).join('');
    const landmarks = book ? `<nav epub:type="landmarks" hidden=""><ol><li><a epub:type="titlepage" href="title.xhtml">Title page</a></li><li><a epub:type="toc" href="nav.xhtml#toc">Contents</a></li><li><a epub:type="bodymatter" href="${chapters[0].file}">Start of book</a></li></ol></nav>` : '';
    zip.file('OEBPS/nav.xhtml',xhtml(title,lang,`<nav epub:type="toc" id="toc"${book && chapters.length >= 4 ? ' class="long"' : ''}><h1>Contents</h1><ol>${navItems}</ol></nav>${landmarks}`));
    zip.file('OEBPS/toc.ncx',`<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${xml(uid)}"/></head><docTitle><text>${xml(title)}</text></docTitle><navMap>${chapters.map((c,i)=>`<navPoint id="nav-${i+1}" playOrder="${i+1}"><navLabel><text>${xml(c.title)}</text></navLabel><content src="${c.file}"/></navPoint>`).join('')}</navMap></ncx>`);
    zip.file('OEBPS/content.opf',`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">${xml(uid)}</dc:identifier><dc:title>${xml(title)}</dc:title><dc:language>${xml(lang)}</dc:language><dc:creator>${xml(articles.length===1?(articles[0].author||'Unknown author'):'Various authors')}</dc:creator><meta property="dcterms:modified">${modified}</meta><meta property="rendition:layout">reflowable</meta>${coverMeta}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/>${coverItem}${front.map(c=>`<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`).join('')}${chapters.map(c=>`<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`).join('')}${assets.map(a=>`<item id="${a.id}" href="${a.path}" media-type="${a.type}"/>`).join('')}</manifest><spine toc="ncx">${front.map(c=>`<itemref idref="${c.id}"/>`).join('')}${book?'<itemref idref="nav"/>':''}${chapters.map(c=>`<itemref idref="${c.id}"/>`).join('')}</spine></package>`);
    const bytes=await zip.generateAsync({type:'uint8array',compression:'DEFLATE',compressionOptions:{level:6}});
    return {bytes,title,warnings:[...warningSet]};
  }
  root.Pagebound={prettyDate,emphasizeDOM,cleanHTML,normalizeFlow,inspect,makeEPUB,makeMarkdown,makeCoverPNG,stackWideTables,safeURL,xml,CSS,language};
  root.PageLeaf=root.Pagebound;
})(globalThis);

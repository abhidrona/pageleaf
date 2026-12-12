import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import purify from 'dompurify';
import JSZip from 'jszip';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const dom=new JSDOM('',{url:'https://example.com/article'});
globalThis.document=dom.window.document;globalThis.XMLSerializer=dom.window.XMLSerializer;
globalThis.DOMPurify=purify(dom.window);globalThis.JSZip=JSZip;
await import('../src/core.js');const E=globalThis.Pagebound;
const article=(html,extra={})=>({id:'test',title:'A <clean> & readable article',author:'Writer',site:'Example',url:'https://example.com/article',lang:'en',dir:'ltr',savedAt:Date.now(),html,assets:{},...extra});
function parseXML(text){const d=new dom.window.DOMParser().parseFromString(text,'application/xml');assert.equal(d.querySelector('parsererror'),null,text);return d;}
test('sanitization removes executable content and unsafe protocols without rewriting code',()=>{
  const html='<p onclick="alert(1)">Hello &amp; goodbye.</p><script>alert(1)</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(1)">bad</a><img src="data:image/svg+xml,bad" onerror="alert(1)"><pre>  if (x &lt; 3) {\n    return "₹";\n  }</pre>';
  const box=E.cleanHTML(html,'https://example.com/article');
  assert.equal(box.querySelector('script,iframe,svg'),null);assert.equal(box.querySelector('[onclick],[onerror]'),null);assert.equal(box.querySelector('a').hasAttribute('href'),false);assert.equal(box.querySelector('img').hasAttribute('src'),false);
  assert.equal(box.querySelector('pre').textContent,'  if (x < 3) {\n    return "₹";\n  }');
});
test('same-page references remain internal; relative media and external links resolve',()=>{
  const box=E.cleanHTML('<p><a href="/article#note">note</a><a href="../other">more</a></p><aside id="note">A footnote.</aside><img src="./photo.png"/>','https://example.com/article');
  assert.equal(box.querySelector('a').getAttribute('href'),'#note');assert.equal(box.querySelectorAll('a')[1].getAttribute('href'),'https://example.com/other');assert.equal(box.querySelector('img').getAttribute('src'),'https://example.com/photo.png');assert.ok(box.querySelector('aside#note'));
});
test('expandable article sections become visible, valid static content',()=>{
  const box=E.cleanHTML('<details><summary>Example explanation</summary><p>All of the explanation remains readable.</p></details>','https://example.com/article');
  assert.equal(box.querySelector('details,summary'),null);assert.equal(box.querySelector('strong').textContent,'Example explanation');assert.match(box.textContent,/All of the explanation/);
});
test('wide simple tables retain every header-value pair; merged tables stay unchanged',()=>{
  const box=E.cleanHTML('<table><tr><th>A</th><th>B</th><th>C</th><th>D</th></tr><tr><td>1</td><td>2</td><td>3</td><td>4</td></tr></table>','https://example.com');E.stackWideTables(box,3);
  assert.equal(box.querySelector('table'),null);assert.deepEqual([...box.querySelectorAll('dt')].map(n=>n.textContent),['A','B','C','D']);assert.deepEqual([...box.querySelectorAll('dd')].map(n=>n.textContent),['1','2','3','4']);
  const merged=E.cleanHTML('<table><tr><th colspan="2">AB</th><th>C</th><th>D</th><th>E</th></tr><tr><td>1</td><td>2</td><td>3</td><td>4</td><td>5</td></tr></table>','https://example.com');E.stackWideTables(merged,3);assert.ok(merged.querySelector('table'));
});
test('EPUB preserves Unicode and code; bundles assets; has valid XML, metadata, and navigation',async()=>{
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2TioAAAAASUVORK5CYII=';
  const one=article('<h2 id="bad id">మంచి పఠనం</h2><p>₹ &amp; "words" <a href="#bad%20id">Heading</a><a href="#gone">Original note</a></p><pre>  a &lt; b\n    c &amp; d</pre><img src="https://example.com/photo.png" alt="Diagram"/><img src="https://example.com/missing.png" alt="Missing"/>',{assets:{'https://example.com/photo.png':{type:'image/png',base64:png}}});
  const two=article('<h2>Next article</h2><p>Readable second chapter.</p>',{id:'two',title:'Second article'});
  const output=await E.makeEPUB([one,two],{title:'A & B reading collection',profile:'compact'});const zip=await JSZip.loadAsync(output.bytes);
  assert.equal(await zip.file('mimetype').async('string'),'application/epub+zip');assert.equal(new DataView(output.bytes.buffer).getUint16(8,true),0,'first ZIP entry must be uncompressed');
  assert.equal(new TextDecoder().decode(output.bytes.slice(30,38)),'mimetype');
  for(const [name,file] of Object.entries(zip.files)){if(/\.(xhtml|xml|opf|ncx)$/.test(name))parseXML(await file.async('string'));}
  const chapter=await zip.file('OEBPS/article-1.xhtml').async('string');const d=parseXML(chapter);
  assert.equal(d.querySelector('pre').textContent,'  a < b\n    c & d');assert.match(chapter,/మంచి పఠనం/);assert.ok(d.querySelector('img[src="images/1-1.png"]'));assert.match(chapter,/Image unavailable offline: Missing/);assert.ok(d.querySelector('a[href="#pb-id-0"]'));assert.ok(d.querySelector('a[href="https://example.com/article#gone"]'));
  assert.ok(zip.file('OEBPS/images/1-1.png'));assert.match(await zip.file('OEBPS/nav.xhtml').async('string'),/article-2.xhtml/);assert.equal(output.warnings.some(w=>w.includes('could not be embedded')),true);
  await mkdir('test-output',{recursive:true});await writeFile('test-output/conversion-fixture.epub',output.bytes);
});
test('image-free EPUB has no image assets or remote image requests',async()=>{
  const {bytes}=await E.makeEPUB([article('<p>A paragraph.</p><img src="https://example.com/photo.png"/>')],{images:false});const zip=await JSZip.loadAsync(bytes);
  assert.equal(Object.keys(zip.files).some(n=>n.startsWith('OEBPS/images/')),false);assert.doesNotMatch(await zip.file('OEBPS/article-1.xhtml').async('string'),/<img/);
});
test('legacy spacing and a prose layout table become normal paragraphs without changing code',()=>{
  const box=E.cleanHTML('<table width="450" align="right"><tr><td><p style="margin-left:25%;text-align:justify">'+('Readable article words. '.repeat(20))+'<br/><br/>Second paragraph&nbsp;with a note <a id="note">1</a>.</p><pre>  exact\n    code&nbsp;space</pre></td></tr></table>','https://example.com/article');
  assert.equal(box.querySelector('table'),null);assert.equal(box.querySelectorAll('p').length,2);assert.equal(box.querySelector('p br'),null);assert.equal(box.querySelector('[style],[width],[align]'),null);assert.match(box.querySelectorAll('p')[1].textContent,/Second paragraph with/);assert.equal(box.querySelector('pre').textContent,'  exact\n    code\u00a0space');assert.ok(box.querySelector('#note'));
});
test('missing inline images use valid phrasing content inside paragraphs and links',async()=>{
  const {bytes}=await E.makeEPUB([article('<p>Before <a href="https://example.com/image"><img src="https://example.com/missing.png" alt="Figure"/></a> after.</p>')]);
  const zip=await JSZip.loadAsync(bytes),d=parseXML(await zip.file('OEBPS/article-1.xhtml').async('string'));
  assert.equal(d.querySelector('p p'),null);assert.ok(d.querySelector('p a span.missing-image'));assert.match(d.querySelector('.missing-image').closest('p').textContent,/Before.*Figure.*after/);
});
test('capture extracts main article, omits ad and navigation, and leaves the live page intact',async()=>{
  const require=createRequire(import.meta.url);const fixture=new JSDOM(`<!doctype html><html lang="en"><head><title>My article</title></head><body><nav>Navigation menu</nav><article><h1>My article</h1><p>${'This is the useful article with actual content about how reading works. '.repeat(12)}</p><div class="advertisement">BUY THIS PRODUCT</div><h2>A detail</h2><pre>  code example\n    second line</pre><p>${'More useful details that should be retained in the capture. '.repeat(10)}</p></article><div role="dialog">Accept cookies</div></body></html>`,{url:'https://example.com/article',runScripts:'outside-only'});
  fixture.window.eval(await readFile(require.resolve('@mozilla/readability/Readability.js'),'utf8'));
  fixture.window.DOMPurify=purify(fixture.window);fixture.window.eval(await readFile(new URL('../src/core.js',import.meta.url),'utf8'));
  fixture.window.eval(await readFile(new URL('../src/extract.js',import.meta.url),'utf8'));
  const captured=fixture.window.eval(await readFile(new URL('../src/capture.js',import.meta.url),'utf8'));
  assert.match(captured.html,/useful article/);assert.doesNotMatch(captured.html,/BUY THIS PRODUCT|Navigation menu|Accept cookies/);assert.match(captured.html,/code example/);assert.ok(fixture.window.document.querySelector('.advertisement'));assert.equal(captured.lang,'en');
});
test('style-based emphasis becomes semantic tags; "normal" wrappers do not bold everything',()=>{
  const box=E.cleanHTML('<p>a <span style="font-weight:700">bold</span> <span style="font-style: italic">ital</span> <span style="font-weight:bold;font-style:italic">both</span> <span style="text-decoration:underline">und</span> x<span style="vertical-align:super">2</span></p><p><b style="font-weight:normal" id="docs-internal-guid-1">plain <span style="font-weight:400">p</span></b> <i style="font-style:normal">upright</i></p>','https://example.com/');
  const texts=sel=>[...box.querySelectorAll(sel)].map(n=>n.textContent);
  assert.deepEqual(texts('strong'),['bold','both']);assert.deepEqual(texts('em'),['ital','both']);
  assert.deepEqual(texts('u'),['und']);assert.deepEqual(texts('sup'),['2']);
  const second=box.querySelectorAll('p')[1];assert.equal(second.querySelector('b,strong,i,em'),null);assert.equal(second.textContent,'plain p upright');
});
test('block containers with emphasis styles never produce invalid inline-around-block nesting',()=>{
  const box=E.cleanHTML('<div style="font-weight:bold"><p>Heading-like paragraph</p></div><blockquote style="font-style:italic">Epigraph text</blockquote>','https://example.com/');
  assert.equal(box.querySelector('strong p, em p, b p, i p'),null);
  assert.equal(box.querySelector('blockquote').textContent,'Epigraph text');assert.equal(box.querySelector('blockquote em')?.textContent,'Epigraph text');
});
test('extraction keeps style- and class-based emphasis (Readability would otherwise strip it)',async()=>{
  const {JSDOM:J}=await import('jsdom');
  const {Readability}=await import('@mozilla/readability');globalThis.Readability=Readability;await import('../src/extract.js');
  const prose='Plain sentence that gives the article enough body text to be extracted properly. '.repeat(8);
  const html=`<html><head><title>T</title><style>.it{font-style:italic}.bd{font-weight:bold}</style></head><body><article><h1>T</h1><p>${prose}<span style="font-weight:700">inline bold</span> and <span class="it">class italic</span> and <span class="bd">class bold</span>.</p><p>${prose}</p></article></body></html>`;
  const fromURL=new J(html,{url:'https://example.com/p'});
  const a=globalThis.PageboundExtract.fromDocument(fromURL.window.document,'https://example.com/p',{mode:'url'});
  assert.match(a.html,/<strong>inline bold<\/strong>/);
  const live=new J(html,{url:'https://example.com/p'});
  const b=globalThis.PageboundExtract.fromDocument(live.window.document,'https://example.com/p',{mode:'browser'});
  assert.match(b.html,/<strong>inline bold<\/strong>/);assert.doesNotMatch(a.html+b.html,/<strong><strong>|<em><em>/);assert.match(b.html,/<em>class italic<\/em>/);assert.match(b.html,/<strong>class bold<\/strong>/);
});

// ---- book layout ----
const letters=(n)=>Array.from({length:n},(_,k)=>`<h1>${2001+k} Letter</h1><p>To our shareholders: here is the opening paragraph of the ${2001+k} letter, which runs for a good while longer than three words.</p><p>A second paragraph follows the first one in this letter.</p><hr/><h2>Section ${k}</h2><p>Text under the section heading of letter ${k} continues here with more words.</p>`).join('');
const collection=(extra={})=>article(letters(3),{title:'Jane Founder Shareholder Letters 2001–2003',author:'Jane Founder',site:'example.com',url:'https://example.com/letters.pdf',words:140,extraction:{mode:'pdf',chapters:true,chapterCount:3},...extra});
const read=async(zip,name)=>zip.file(name).async('string');
test('book layout: a collection is split into one file per letter, behind a title page and a visible contents page',async()=>{
  const out=await E.makeEPUB([collection()],{book:true,profile:'standard'});const zip=await JSZip.loadAsync(out.bytes);
  for(const [name,file] of Object.entries(zip.files))if(/\.(xhtml|xml|opf|ncx)$/.test(name))parseXML(await file.async('string'));
  const opf=await read(zip,'OEBPS/content.opf');
  const spine=[...opf.matchAll(/<itemref idref="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(spine,['titlepage','nav','article-1-1','article-1-2','article-1-3']);
  const title=await read(zip,'OEBPS/title.xhtml');
  assert.match(title,/Jane Founder Shareholder Letters 2001–2003/);assert.match(title,/Jane Founder/);assert.match(title,/3 letters · 2001–2003/);assert.match(title,/example\.com/);
  const ch2=await read(zip,'OEBPS/article-1-2.xhtml');
  assert.match(ch2,/<h1[^>]*>2002 Letter<\/h1>/);assert.doesNotMatch(ch2,/2001 Letter|2003 Letter/);assert.match(ch2,/2 of 3/);
  const nav=await read(zip,'OEBPS/nav.xhtml');
  assert.match(nav,/2002 Letter/);assert.match(nav,/epub:type="landmarks"/);assert.match(nav,/Section 1/);
});
test('book layout: ornaments replace rules, and the first paragraph opens flush with a small-caps lead-in',async()=>{
  const out=await E.makeEPUB([collection()],{book:true});const zip=await JSZip.loadAsync(out.bytes);
  const ch=await read(zip,'OEBPS/article-1-1.xhtml');
  assert.doesNotMatch(ch,/<hr/);assert.match(ch,/class="ornament"/);
  assert.match(ch,/<p (?:xmlns="[^"]+" )?class="first"><span class="lead">To our shareholders:<\/span> here is/);
  assert.match(await read(zip,'OEBPS/style.css'),/text-indent:\s*1\.[0-9]+em/);
});
test('without book layout, nothing about the existing output changes except that chapters are still split',async()=>{
  const plain=await E.makeEPUB([article('<h2>Heading</h2><p>Plain body text.</p>')],{});const zip=await JSZip.loadAsync(plain.bytes);
  assert.equal(zip.file('OEBPS/title.xhtml'),null);assert.ok(zip.file('OEBPS/article-1.xhtml'));assert.doesNotMatch(await read(zip,'OEBPS/style.css'),/ornament/);
  const split=await E.makeEPUB([collection()],{});const z2=await JSZip.loadAsync(split.bytes);
  assert.ok(z2.file('OEBPS/article-1-3.xhtml'));assert.equal(z2.file('OEBPS/title.xhtml'),null);
});
test('book layout works for an ordinary article too: title page, then the article',async()=>{
  const out=await E.makeEPUB([article('<p>Hello there, this is a perfectly ordinary article body of text for the reader.</p>',{author:'Writer',words:2000})],{book:true});const zip=await JSZip.loadAsync(out.bytes);
  const opf=await read(zip,'OEBPS/content.opf');assert.deepEqual([...opf.matchAll(/<itemref idref="([^"]+)"/g)].map(m=>m[1]),['titlepage','nav','article-1']);
  assert.match(await read(zip,'OEBPS/title.xhtml'),/10 min read/);
});
test('book layout: after a salutation line the first real paragraph opens flush with the small-caps lead-in; contents links are plain',async()=>{
  const a=article('<h1>1999 Letter</h1><p>To our shareholders:</p><p>Long-term thinking is both a requirement and an outcome of true ownership here.</p><p>A second paragraph follows the opening one in this letter, indented as usual.</p><h1>2000 Letter</h1><p>Another letter opens here with a paragraph of ordinary length and some prose in it.</p>',{extraction:{mode:'pdf',chapters:true},title:'Letters'});
  const out=await E.makeEPUB([a],{book:true});const zip=await JSZip.loadAsync(out.bytes);
  const ch=await read(zip,'OEBPS/article-1-1.xhtml');
  assert.match(ch,/<p (?:xmlns="[^"]+" )?class="first">To our shareholders:<\/p>/);
  assert.match(ch,/<p (?:xmlns="[^"]+" )?class="first"><span class="lead">Long-term thinking is<\/span> both a requirement/);
  assert.doesNotMatch(ch,/class="first"><span class="lead">To our/);
  assert.match(await read(zip,'OEBPS/style.css'),/nav#toc a\s*\{[^}]*text-decoration:\s*none/);
});

test('cleanHTML builds its tree in an inert document, so images in it are never fetched by the live page',()=>{
  const box=E.cleanHTML('<p>text</p><img src="https://example.com/photo.png" alt="x"/>','https://example.com/a');
  assert.notEqual(box.ownerDocument,document,'the sanitised tree must not belong to the live document');
  assert.equal(box.querySelector('img').getAttribute('src'),'https://example.com/photo.png');
});

// ---- findings from the live blog run ----
const PROSE='This is ordinary article prose that is long enough for extraction to treat it as the real body of the post. '.repeat(6);
async function extractFrom(html,mode='url'){
  const {JSDOM:J}=await import('jsdom');const {Readability}=await import('@mozilla/readability');globalThis.Readability=Readability;await import('../src/extract.js');
  const d=new J(html,{url:'https://example.com/post'});
  return globalThis.PageboundExtract.fromDocument(d.window.document,'https://example.com/post',{mode});
}
test('a title repeated as the first heading of the body (any level) is dropped, so it is not shown twice',async()=>{
  const a=await extractFrom(`<html><head><title>What I Wish Someone Had Told Me</title></head><body><div class="post"><article><h2>What I Wish Someone Had Told Me</h2><p>${PROSE}</p><p>${PROSE}</p></article></div></body></html>`);
  assert.doesNotMatch(a.html,/^<h[1-3]>What I Wish/);assert.match(a.html,/ordinary article prose/);
  const keep=await extractFrom(`<html><head><title>Post</title></head><body><article><h2>A different section heading</h2><p>${PROSE}</p><p>${PROSE}</p></article></body></html>`);
  assert.match(keep.html,/<h2>A different section heading<\/h2>/);
});
test('makeEPUB also drops a leading heading that repeats the title, even in articles saved before the fix',async()=>{
  const out=await E.makeEPUB([article('<h2>A &lt;clean&gt; &amp; readable article</h2><p>Body text of the article follows right here.</p>')],{});const zip=await JSZip.loadAsync(out.bytes);
  const x=(await zip.file('OEBPS/article-1.xhtml').async('string')).replace(/^[\s\S]*<body>/,'');assert.equal((x.match(/readable article/g)||[]).length,1,'only the chapter title, not a second copy in the body');
});
test('junk bylines ("About the author.", "Posted on …") are rejected, "By " is stripped, and the page author metadata is the fallback',async()=>{
  const page=(byline,meta='')=>`<html><head><title>T</title>${meta}</head><body><article><div class="byline">${byline}</div><h1>T</h1><p>${PROSE}</p><p>${PROSE}</p></article></body></html>`;
  assert.equal((await extractFrom(page('<a rel="author">About the author.</a>','<meta name="author" content="Joel Spolsky">'))).author,'Joel Spolsky');
  assert.equal((await extractFrom(page('Posted on 2014-07-30T04:00:00+00:00'))).author,'');
  assert.equal((await extractFrom(page('By Jane Doe'))).author,'Jane Doe');
  assert.equal((await extractFrom(page('','<script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"Ann Writer"}}</script>'))).author,'Ann Writer');
});
test('the EPUB byline shows a readable date, never a raw ISO timestamp',async()=>{
  const out=await E.makeEPUB([article('<p>Body text of the article follows right here, long enough to matter.</p>',{author:'Jane Doe',published:'2014-07-30T04:00:00+00:00'})],{});const zip=await JSZip.loadAsync(out.bytes);
  const x=await zip.file('OEBPS/article-1.xhtml').async('string');
  assert.match(x,/Jane Doe · July 30, 2014/);assert.doesNotMatch(x,/T04:00/);
  const none=await E.makeEPUB([article('<p>Body text of the article follows right here, long enough to matter.</p>',{author:'',published:'not a date'})],{});
  assert.doesNotMatch(await (await JSZip.loadAsync(none.bytes)).file('OEBPS/article-1.xhtml').async('string'),/not a date/);
});

test('a title wrapped as <div><h2><a>Title</a></h2></div> at the top of the body is also dropped (Sam Altman\'s blog)',async()=>{
  const a=await extractFrom(`<html><head><title>How To Be Successful</title></head><body><article><div><h2><a href="https://example.com/post">How To Be Successful</a></h2></div><div id="post_body_1"><div><p>${PROSE}</p><p>${PROSE}</p></div></div></article></body></html>`);
  assert.doesNotMatch(a.html,/How To Be Successful/);assert.match(a.html,/ordinary article prose/);
  const keep=await extractFrom(`<html><head><title>Post</title></head><body><article><div><h2>An unrelated lead-in heading with more words than the title</h2><p>${PROSE}</p></div><p>${PROSE}</p></article></body></html>`);
  assert.match(keep.html,/unrelated lead-in heading/,'a wrapper holding other content is never removed');
  const out=await E.makeEPUB([article('<div><h2><a href="https://example.com/a">A &lt;clean&gt; &amp; readable article</a></h2></div><p>Body text of the article follows right here.</p>')],{});
  const x=(await (await JSZip.loadAsync(out.bytes)).file('OEBPS/article-1.xhtml').async('string')).replace(/^[\s\S]*<body>/,'');
  assert.equal((x.match(/readable article/g)||[]).length,1);
});

test('posts from X / Twitter carry no images, so no "image unavailable" placeholders appear',async()=>{
  const {JSDOM:J}=await import('jsdom');const {Readability}=await import('@mozilla/readability');globalThis.Readability=Readability;await import('../src/extract.js');
  for(const host of ['x.com','twitter.com','www.x.com']){
    const url=`https://${host}/levie/status/1`;
    const d=new J(`<html><head><title>Aaron Levie on X</title></head><body><article><img src="https://pbs.twimg.com/profile_images/1/a.jpg" alt="@levie"><p>${PROSE}</p><img src="https://pbs.twimg.com/media/b.jpg" alt="Box"></article></body></html>`,{url});
    const a=globalThis.PageboundExtract.fromDocument(d.window.document,url,{mode:'url'});
    assert.ok(!/<img/i.test(a.html),host);
    assert.match(a.html,/ordinary article prose/);
  }
  const other=await extractFrom(`<html><head><title>T</title></head><body><article><p>${PROSE}</p><img src="https://example.com/p.png" alt="p"></article></body></html>`);
  assert.match(other.html,/<img/i);
});

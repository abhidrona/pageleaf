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

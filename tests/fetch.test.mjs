import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {Readability} from '@mozilla/readability';
import purify from 'dompurify';
const dom=new JSDOM('<p>This open document is unrelated to the requested article.</p>',{url:'https://unrelated.example/'});
globalThis.document=dom.window.document;globalThis.DOMParser=dom.window.DOMParser;globalThis.Readability=Readability;globalThis.DOMPurify=purify(dom.window);
await import('../src/core.js');await import('../src/extract.js');
const {fetchArticle,articleURL}=await import('../src/load.js');
const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
const fullText='The entire article is fetched independently, including the final paragraph and its note. '.repeat(12);
test('URL import uses the fetched response and retains final paragraph and legacy note links',async()=>{
  let requested;
  const result=await fetchArticle('https://example.com/full#fragment',{fetcher:async(url,options)=>{
    requested={url,options};return new Response(`<html><head><title>Complete article</title></head><body><nav>Navigation</nav><article><h1>Complete article</h1><p>${fullText}</p><p>Last paragraph <a href="#note">1</a></p><aside><a name="note">1</a> The original note.</aside></article></body></html>`,{headers:{'content-type':'text/html; charset=utf-8'}});
  }});
  assert.equal(requested.url,'https://example.com/full');assert.equal(requested.options.credentials,'omit');assert.match(result.html,/Last paragraph/);assert.match(result.html,/id="note"/);assert.match(result.html,/href="#note"/);assert.doesNotMatch(result.html,/unrelated|Navigation/);assert.equal(result.extraction.mode,'url');assert.equal(result.extraction.completeVerified,false);
});
test('oversized, failed and non-HTML responses are rejected without returning a partial article',async()=>{
  await assert.rejects(fetchArticle('https://example.com/full',{maxBytes:20,fetcher:async()=>new Response(fullText,{headers:{'content-type':'text/html'}})}),/too large/);
  await assert.rejects(fetchArticle('https://example.com/full',{fetcher:async()=>new Response('Unavailable',{status:403})}),/HTTP 403/);
  await assert.rejects(fetchArticle('https://example.com/full',{pdfjs,fetcher:async()=>new Response('PDF',{headers:{'content-type':'application/pdf'}})}),/could not be read as a PDF/);
  await assert.rejects(fetchArticle('https://example.com/full',{fetcher:async()=>new Response('x',{headers:{'content-type':'image/png'}})}),/does not return an HTML article/);
  assert.throws(()=>articleURL('file:///private'),/HTTP/);assert.throws(()=>articleURL('https://user:pass@example.com'),/credentials/);
});
test('a JavaScript shell asks for rendering instead of saving loading text as an article',async()=>{
  await assert.rejects(fetchArticle('https://example.com/dynamic',{fetcher:async()=>new Response('<html><head><title>Article</title></head><body><main>Loading…</main><script>loadArticle()</script></body></html>',{headers:{'content-type':'text/html'}})}),error=>error.code==='NEEDS_RENDERING');
});
test('Wait But Why keeps article illustrations and both note directions while excluding promotions and trackers',()=>{
  const doc=new dom.window.DOMParser().parseFromString(`<title>A blog</title><article><header>Blog header</header><div class="entry-content"><p>${fullText}</p><p><a id="note-1" href="#footnote-1">1</a></p><p><img src="https://example.com/diagram.png" alt="Diagram"/><img src="https://example.com/pixel.gif" width="1" height="1"/></p><p>To support Wait But Why, visit our Patreon page.</p><p>Two related WBW posts:</p><p>Unrelated recommendations.</p><div class="footnotes"><ol><li id="footnote-1"><p>A substantive note.<a href="#note-1">Back</a></p></li></ol></div><div id="social-ads">Tweet</div></div></article>`,'text/html');
  const a=PageboundExtract.fromDocument(doc,'https://waitbutwhy.com/a-post'),box=Pagebound.cleanHTML(a.html,a.url);
  assert.equal(box.querySelectorAll('img').length,1);assert.match(box.textContent,/A substantive note/);assert.ok(box.querySelector('a[href="#footnote-1"]'));assert.ok(box.querySelector('a[href="#note-1"]'));assert.doesNotMatch(box.textContent,/Blog header|Patreon|recommendations|Tweet/);
});
test('All Things Distributed retains its ending and code and removes only the recommendation tail',()=>{
  const doc=new dom.window.DOMParser().parseFromString(`<title>Technical post</title><span itemprop="articleBody"><p>${fullText}</p><pre>  {"key": 1}\n  exact code</pre><p>Article conclusion.</p><h2 id="recommended-posts">Recommended posts</h2><ul><li>An unrelated post</li></ul></span>`,'text/html');
  const a=PageboundExtract.fromDocument(doc,'https://www.allthingsdistributed.com/test.html'),box=Pagebound.cleanHTML(a.html,a.url);
  assert.match(box.textContent,/Article conclusion/);assert.equal(box.querySelector('pre').textContent,'  {"key": 1}\n  exact code');assert.doesNotMatch(box.textContent,/Recommended|unrelated/);
});
test('gated blog teasers trigger ACCESS_GATED on anonymous fetch and succeed cleanly with session credentials',async()=>{
  const gatedHTML=`<html><head><title>The Future of AI Hardware - Colossus</title></head><body><article class="transcript"><header class="banner"><h3>Transcript</h3></header><div class="transcript__columns"><nav class="contents"><ul><li>Introduction</li></ul></nav><div class="transcript__content"><h2>Introduction</h2><p><span class="transcript__speaker">Patrick</span><br/>${fullText}</p><div class="content-gate-obscure"></div></div></div></article><section class="content-gate"><div class="content-gate__notice-title">Access the full transcript</div><div class="content-gate__notice-text"><a href="#login">Log In</a> or <a href="#register">register</a> to view episode transcripts.</div></section></body></html>`;
  const fullHTML=`<html><head><title>The Future of AI Hardware - Colossus</title></head><body><article class="transcript"><header class="banner"><h3>Transcript</h3></header><div class="transcript__columns"><nav class="contents"><ul><li>Introduction</li><li>Chapter 2</li></ul></nav><div class="transcript__content"><h2>Introduction</h2><p><span class="transcript__speaker">Patrick</span><br/>${fullText}</p><h2>Nobody Believed in Two 21-Year-Olds</h2><p><span class="transcript__speaker">Gavin</span><br/>Full conversation continues to the end of the episode.</p></div></div></article></body></html>`;
  const fetcher=async(_url,options)=>new Response(options.credentials==='include'?fullHTML:gatedHTML,{headers:{'content-type':'text/html; charset=utf-8'}});
  await assert.rejects(fetchArticle('https://colossus.com/episode/the-future-of-ai-hardware/',{fetcher}),error=>error.code==='ACCESS_GATED');
  const unlocked=await fetchArticle('https://colossus.com/episode/the-future-of-ai-hardware/',{fetcher,credentials:'include'});
  assert.equal(unlocked.extraction.mode,'url-session');
  assert.equal(unlocked.extraction.extractor,'colossus-transcript-v1');
  assert.equal(unlocked.extraction.accessGated,false);
  assert.match(unlocked.html,/<strong>Patrick<\/strong>/);
  assert.match(unlocked.html,/<strong>Gavin<\/strong>/);
  assert.match(unlocked.html,/Nobody Believed in Two 21-Year-Olds/);
  assert.doesNotMatch(unlocked.html,/Transcript<\/h3>/);
});
test('generic member/paywall teasers flag ACCESS_GATED in URL mode and warn in browser mode without false positives on full articles',()=>{
  const substackGated=new dom.window.DOMParser().parseFromString(`<title>Paid Post</title><article><p>${fullText}</p><div class="paywall"><h3>This post is for paid subscribers</h3><p>Already a paid subscriber? Sign in</p></div></article>`,'text/html');
  assert.throws(()=>PageboundExtract.fromDocument(substackGated,'https://writer.substack.com/p/paid',{mode:'url'}),error=>error.code==='ACCESS_GATED');
  const browserView=PageboundExtract.fromDocument(substackGated,'https://writer.substack.com/p/paid',{mode:'browser'});
  assert.equal(browserView.extraction.accessGated,true);
  assert.ok(browserView.warnings.some(w=>/gated behind a login or membership wall/i.test(w)));

  const longFreeArticle=new dom.window.DOMParser().parseFromString(`<title>Essay on Paywalls</title><article><h1>Essay on Paywalls</h1><p>${'This is a complete public essay discussing why some publications use a paywall and how readers subscribe to independent writers. '.repeat(80)}</p></article><div class="paywall-footer"><p>Support independent writing by joining our newsletter.</p></div>`,'text/html');
  const ok=PageboundExtract.fromDocument(longFreeArticle,'https://blog.example.com/essay',{mode:'url'});
  assert.equal(ok.extraction.accessGated,false);
});

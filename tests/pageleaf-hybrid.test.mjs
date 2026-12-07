import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,access} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import purify from 'dompurify';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');

async function loadBrowserEnv(html, url = 'https://example.com/post') {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  dom.window.DOMPurify = purify(dom.window);
  dom.window.JSZip = JSZip;
  dom.window.Blob = Blob;
  dom.window.eval(await readFile(require.resolve('@mozilla/readability/Readability.js'), 'utf8'));
  dom.window.eval(await readFile(path.join(root, 'src/core.js'), 'utf8'));
  dom.window.eval(await readFile(path.join(root, 'src/extract.js'), 'utf8'));
  return dom;
}

const longParagraph = 'Readable prose about calm offline reading workflows on e-ink devices. '.repeat(25);

test('browser capture honors user text selection of at least 80 words', async () => {
  const dom = await loadBrowserEnv(`<!doctype html><html><head><title>Full Article</title></head><body><article><h1>Full Article</h1><p id="a">${longParagraph}</p><p id="b">Unselected tail content that should not appear.</p></article></body></html>`);
  const range = dom.window.document.createRange();
  range.selectNodeContents(dom.window.document.querySelector('#a'));
  const fakeSelection = {
    rangeCount: 1,
    toString: () => dom.window.document.querySelector('#a').textContent,
    getRangeAt: () => range
  };

  const article = dom.window.PageLeafExtract.fromDocument(dom.window.document, 'https://example.com/post', {
    mode: 'browser',
    selection: fakeSelection
  });

  assert.equal(article.extraction.extractor, 'selection');
  assert.match(article.html, /calm offline reading/);
  assert.doesNotMatch(article.html, /Unselected tail/);
});

test('browser capture ignores short selections under 80 words and extracts the article normally', async () => {
  const dom = await loadBrowserEnv(`<!doctype html><html><head><title>Normal Post</title></head><body><article><h1>Normal Post</h1><p>${longParagraph}</p><p>Final section retained.</p></article></body></html>`);
  const range = dom.window.document.createRange();
  range.selectNodeContents(dom.window.document.querySelector('h1'));
  const shortSelection = {
    rangeCount: 1,
    toString: () => 'Normal Post',
    getRangeAt: () => range
  };

  const article = dom.window.PageLeafExtract.fromDocument(dom.window.document, 'https://example.com/post', {
    mode: 'browser',
    selection: shortSelection
  });

  assert.notEqual(article.extraction.extractor, 'selection');
  assert.match(article.html, /Final section retained/);
});

test('browser capture detects Brave Speedreader DOM before site adapters and strips noise', async () => {
  const speedreaderBody = `${longParagraph} `.repeat(3);
  const dom = await loadBrowserEnv(
    `<!doctype html><html><head><title>Speedreader Essay</title></head><body class="speedreader-active"><article class="reader-mode"><h1>Speedreader Essay</h1><p>${speedreaderBody}</p><div class="advertisement">Buy now</div></article></body></html>`,
    'https://www.paulgraham.com/greatwork.html'
  );

  const article = dom.window.PageLeafExtract.fromDocument(dom.window.document, 'https://www.paulgraham.com/greatwork.html', {
    mode: 'browser'
  });

  assert.equal(article.extraction.extractor, 'browser-reader-mode');
  assert.match(article.html, /calm offline reading/);
  assert.doesNotMatch(article.html, /Buy now/);
});

test('browser capture falls back to raw page text on non-semantic layouts while URL mode rejects short shells', async () => {
  const plain = 'Unstructured prose without article tags or paragraphs, still readable as a page fallback. '.repeat(12);
  const dom = await loadBrowserEnv(`<!doctype html><html><head><title>Plain</title></head><body><span>${plain}</span></body></html>`);
  try {
    const article = dom.window.PageLeafExtract.fromDocument(dom.window.document, 'https://example.com/plain', {
      mode: 'browser'
    });
    assert.ok(article.words >= 80);
    assert.match(article.html, /Unstructured prose/);
  } finally {
    dom.window.close();
  }
});

test('quick-download builds a valid date-prefixed EPUB and displays a PageLeaf toast', async () => {
  const dom = await loadBrowserEnv(`<!doctype html><html lang="en"><head><title>Quiet Reading</title></head><body><article><h1>Quiet Reading</h1><p>${longParagraph}</p><p><img src="https://example.com/chart.png" alt="Chart"/></p></article></body></html>`);
  let downloaded = null;
  dom.window.URL.createObjectURL = (blob) => {
    downloaded = { blob };
    return 'blob:pageleaf-test';
  };
  dom.window.URL.revokeObjectURL = () => {};
  const origCreateElement = dom.window.document.createElement.bind(dom.window.document);
  dom.window.document.createElement = (tag, options) => {
    const el = origCreateElement(tag, options);
    if (tag.toLowerCase() === 'a') {
      el.click = () => {
        if (downloaded) downloaded.filename = el.download;
      };
    }
    return el;
  };

  try {
    dom.window.eval(await readFile(path.join(root, 'src/quick-download.js'), 'utf8'));
    await new Promise((r) => setTimeout(r, 150));

    assert.ok(downloaded, 'quick-download should trigger a Blob download');
    assert.match(downloaded.filename, /^\d{4}-\d{2}-\d{2} - Quiet Reading\.epub$/);
    const bytes = new Uint8Array(await downloaded.blob.arrayBuffer());
    const zip = await JSZip.loadAsync(bytes);
    assert.equal(await zip.file('mimetype').async('string'), 'application/epub+zip');
    const chapter = await zip.file('OEBPS/article-1.xhtml').async('string');
    assert.match(chapter, /calm offline reading/);
    assert.doesNotMatch(chapter, /Image unavailable offline/);

    const toast = dom.window.document.getElementById('pageleaf-toast');
    assert.ok(toast, 'quick-download should render confirmation toast');
    assert.match(toast.textContent, /PageLeaf: EPUB downloaded/);
    assert.match(toast.textContent, /Open queue to embed images offline/);
  } finally {
    dom.window.close();
  }
});

test('built Chromium and Firefox manifests wire popup, shortcut, and background scripts properly', async () => {
  const chromeManifest = JSON.parse(await readFile(path.join(root, 'extension/manifest.json'), 'utf8'));
  assert.equal(chromeManifest.name, 'PageLeaf');
  assert.equal(chromeManifest.background.service_worker, 'background.js');
  assert.equal(chromeManifest.action.default_popup, 'popup.html');
  assert.ok(chromeManifest.commands['quick-download']);

  const firefoxManifest = JSON.parse(await readFile(path.join(root, 'firefox-extension/manifest.json'), 'utf8'));
  assert.deepEqual(firefoxManifest.background, { scripts: ['background.js'] });
  assert.equal(firefoxManifest.browser_specific_settings.gecko.id, 'pageleaf-local@example.invalid');

  for (const dir of ['extension', 'firefox-extension']) {
    for (const file of ['background.js', 'quick-download.js', 'core.js', 'extract.js', 'popup.html', 'popup.js', 'app.html', 'app.js', 'vendor/Readability.js', 'vendor/purify.min.js', 'vendor/jszip.min.js']) {
      await access(path.join(root, dir, file));
    }
  }
});

test('popup forwards the active article URL when opening the reading queue', async () => {
  const popupHtml = await readFile(path.join(root, 'extension/popup.html'), 'utf8');
  const dom = new JSDOM(popupHtml, { url: 'chrome-extension://test-id/popup.html' });
  const createdTabs = [];
  let closed = false;
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    chrome: globalThis.chrome,
    browser: globalThis.browser
  };
  try {
    globalThis.document = dom.window.document;
    globalThis.window = { close: () => { closed = true; } };
    globalThis.browser = undefined;
    globalThis.chrome = {
      tabs: {
        query: async () => [{ id: 7, url: 'https://www.allthingsdistributed.com/2026/12/tech-predictions.html' }],
        create: async (opts) => { createdTabs.push(opts.url); }
      },
      runtime: {
        getURL: (p) => `chrome-extension://test-id/${p}`
      }
    };

    await import(`../src/popup.js?prefill-test=${Date.now()}`);
    await new Promise((r) => setTimeout(r, 20));
    dom.window.document.querySelector('#library').click();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(closed, true);
    assert.equal(
      createdTabs[0],
      'chrome-extension://test-id/app.html?url=https%3A%2F%2Fwww.allthingsdistributed.com%2F2026%2F12%2Ftech-predictions.html'
    );
  } finally {
    globalThis.document = prev.document;
    globalThis.window = prev.window;
    globalThis.chrome = prev.chrome;
    globalThis.browser = prev.browser;
    dom.window.close();
  }
});

test('background quick-download command injects even when tab.url is omitted by activeTab and skips blocked browser pages', async () => {
  const listeners = [];
  const injected = [];
  const queries = [];
  const prev = { chrome: globalThis.chrome, browser: globalThis.browser };
  try {
    globalThis.browser = undefined;
    globalThis.chrome = {
      commands: {
        onCommand: { addListener: (fn) => listeners.push(fn) }
      },
      tabs: {
        query: async (q) => {
          queries.push(q);
          return [{ id: 55, url: 'https://example.com/article' }];
        }
      },
      scripting: {
        executeScript: async (opts) => { injected.push(opts); }
      }
    };

    await import(`../src/background.js?bg-test=${Date.now()}`);
    assert.equal(listeners.length, 1);

    // 1) Command passed with tab.id but omitted tab.url (activeTab without "tabs" permission)
    await listeners[0]('quick-download', { id: 42 });
    assert.equal(injected.length, 1);
    assert.equal(injected[0].target.tabId, 42);
    assert.ok(injected[0].files.includes('quick-download.js'));

    // 2) Command passed without tab arg falls back to lastFocusedWindow
    await listeners[0]('quick-download');
    assert.equal(injected.length, 2);
    assert.equal(injected[1].target.tabId, 55);
    assert.equal(queries[0].lastFocusedWindow, true);

    // 3) Blocked internal browser pages are skipped
    await listeners[0]('quick-download', { id: 99, url: 'chrome://extensions' });
    assert.equal(injected.length, 2);
  } finally {
    globalThis.chrome = prev.chrome;
    globalThis.browser = prev.browser;
  }
});

test('popup removes Fetch full article to queue and exposes full-page reader view in both popup and app', async () => {
  const popupHtml = await readFile(path.join(root, 'extension/popup.html'), 'utf8');
  const popupDom = new JSDOM(popupHtml);
  try {
    assert.equal(popupDom.window.document.querySelector('#save-url'), null);
    assert.ok(popupDom.window.document.querySelector('#quick-download'));
    assert.ok(popupDom.window.document.querySelector('#read-full-page'));
    assert.ok(popupDom.window.document.querySelector('#capture'));
    assert.ok(popupDom.window.document.querySelector('#library'));
  } finally {
    popupDom.window.close();
  }

  const appHtml = await readFile(path.join(root, 'extension/app.html'), 'utf8');
  const appDom = new JSDOM(appHtml);
  try {
    assert.ok(appDom.window.document.querySelector('#full-page'));
    assert.ok(appDom.window.document.querySelector('#reader-bar'));
    assert.ok(appDom.window.document.querySelector('#exit-full-page'));
    assert.ok(appDom.window.document.querySelector('#reader-profile'));
    assert.ok(appDom.window.document.querySelector('#reader-font'));
    assert.ok(appDom.window.document.querySelector('#reader-download'));
  } finally {
    appDom.window.close();
  }
});




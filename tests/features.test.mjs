import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {JSDOM} from 'jsdom';
import purify from 'dompurify';
import JSZip from 'jszip';
import {
  sanitizePreferences,
  normalizeQueueURL,
  findDuplicateArticle,
  moveItem,
  serializeQueueBackup,
  parseQueueBackup
} from '../src/backup.js';

const root = path.resolve(import.meta.dirname, '..');
const dom = new JSDOM('', { url: 'https://example.com/article' });
globalThis.document = dom.window.document;
globalThis.XMLSerializer = dom.window.XMLSerializer;
globalThis.DOMPurify = purify(dom.window);
globalThis.JSZip = JSZip;
await import('../src/core.js');
const E = globalThis.PageLeaf;

function parseXML(text) {
  const d = new dom.window.DOMParser().parseFromString(text, 'application/xml');
  assert.equal(d.querySelector('parsererror'), null, text);
  return d;
}

const sampleArticle = (overrides = {}) => ({
  id: 'art-1',
  title: 'Calm Reading Systems',
  author: 'Jane Doe',
  site: 'Example Journal',
  published: '2026-07-30T04:00:00Z',
  url: 'https://example.com/calm-reading',
  originalURL: 'https://example.com/calm-reading',
  lang: 'en',
  dir: 'ltr',
  savedAt: Date.UTC(2026, 11, 12),
  words: 420,
  warnings: [],
  assets: {},
  html: `
    <h1>Calm Reading Systems</h1>
    <p>Intro with <strong>bold</strong>, <em>italic</em>, and <code>inline \`code\`</code> plus a <a href="https://example.com/ref">reference</a>.</p>
    <h2>Core Ideas</h2>
    <blockquote><p>Keep the text clean.</p></blockquote>
    <ul><li>First item<ul><li>Nested bullet</li></ul></li><li>Second item</li></ul>
    <pre><code>const fence = "\`\`\`";\nconsole.log(fence);</code></pre>
    <table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody><tr><td>Words</td><td>420</td></tr></tbody></table>
    <figure><img src="https://example.com/diagram.png" alt="Flow"/><figcaption>Pipeline diagram</figcaption></figure>
  `,
  ...overrides
});

test('makeMarkdown exports YAML frontmatter, GFM structures, and omits repeated title', () => {
  const { markdown, title } = E.makeMarkdown([sampleArticle()]);
  assert.equal(title, 'Calm Reading Systems');
  assert.match(markdown, /^---\ntitle: "Calm Reading Systems"\nauthor: "Jane Doe"\nsite: "Example Journal"\nsource: "https:\/\/example\.com\/calm-reading"\npublished: "July 30, 2026"\nsaved: "2026-12-12"\n---/);
  assert.equal((markdown.match(/^# Calm Reading Systems$/gm) || []).length, 1);
  assert.match(markdown, /\*\*bold\*\*, \*italic\*, and `` inline `code` ``/);
  assert.match(markdown, /\[reference\]\(https:\/\/example\.com\/ref\)/);
  assert.match(markdown, /^## Core Ideas$/m);
  assert.match(markdown, /^> Keep the text clean\.$/m);
  assert.match(markdown, /^- First item\n  - Nested bullet\n- Second item$/m);
  assert.match(markdown, /~~~~\nconst fence = "```";\nconsole\.log\(fence\);\n~~~~/);
  assert.match(markdown, /\| Metric \| Value \|\n\| --- \| --- \|\n\| Words \| 420 \|/);
  assert.match(markdown, /!\[Flow\]\(https:\/\/example\.com\/diagram\.png\)/);
  assert.match(markdown, /\*Pipeline diagram\*/);

  const noImages = E.makeMarkdown([sampleArticle()], { images: false }).markdown;
  assert.doesNotMatch(noImages, /!\[Flow\]/);
});

test('makeMarkdown exports multi-article collections with TOC in exact chapter order', () => {
  const first = sampleArticle({ id: 'a1', title: 'Chapter One', html: '<p>First body.</p>' });
  const second = sampleArticle({ id: 'a2', title: 'Chapter Two', html: '<h2>Subhead</h2><p>Second body.</p>' });
  const { markdown } = E.makeMarkdown([second, first], { title: 'Weekend Bundle' });
  assert.match(markdown, /title: "Weekend Bundle"\narticles: 2/);
  assert.match(markdown, /1\. Chapter Two\n2\. Chapter One/);
  assert.ok(markdown.indexOf('## Chapter Two') < markdown.indexOf('## Chapter One'));
  assert.match(markdown, /^### Subhead$/m);
});

test('makeEPUB embeds cover-image manifest property and Kindle cover meta when cover PNG is provided', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2TioAAAAASUVORK5CYII=';
  const { bytes } = await E.makeEPUB([sampleArticle()], { book: true, images: false, cover: { type: 'image/png', base64: png } });
  const zip = await JSZip.loadAsync(bytes);
  assert.ok(zip.file('OEBPS/images/cover.png'));
  const opfText = await zip.file('OEBPS/content.opf').async('string');
  const opf = parseXML(opfText);
  const coverItem = opf.querySelector('manifest item[id="cover-image"]');
  assert.ok(coverItem);
  assert.equal(coverItem.getAttribute('href'), 'images/cover.png');
  assert.equal(coverItem.getAttribute('media-type'), 'image/png');
  assert.equal(coverItem.getAttribute('properties'), 'cover-image');
  assert.match(opfText, /<meta name="cover" content="cover-image"\/>/);

  const noCover = await E.makeEPUB([sampleArticle()], { images: false, cover: false });
  const zipNoCover = await JSZip.loadAsync(noCover.bytes);
  assert.equal(zipNoCover.file('OEBPS/images/cover.png'), null);
});

test('makeCoverPNG draws onto a 2D canvas when available and returns a PNG asset', () => {
  const origCreate = document.createElement.bind(document);
  const ops = [];
  document.createElement = (tag, opts) => {
    if (tag === 'canvas') {
      return {
        width: 0,
        height: 0,
        getContext: () => ({
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 0,
          font: '',
          textAlign: '',
          textBaseline: '',
          fillRect: (...a) => ops.push(['fillRect', a]),
          strokeRect: (...a) => ops.push(['strokeRect', a]),
          fillText: (t) => ops.push(['fillText', t]),
          measureText: (t) => ({ width: t.length * 40 })
        }),
        toDataURL: () => 'data:image/png;base64,iVBORw0KGgo='
      };
    }
    return origCreate(tag, opts);
  };
  try {
    const cover = E.makeCoverPNG({ title: 'The Future of AI Hardware', author: 'Patrick', site: 'Colossus', subtitle: '45 min read' });
    assert.deepEqual(cover, { type: 'image/png', base64: 'iVBORw0KGgo=' });
    assert.ok(ops.some(([op, val]) => op === 'fillText' && val === 'COLOSSUS'));
    assert.ok(ops.some(([op, val]) => op === 'fillText' && val === 'Patrick'));
  } finally {
    document.createElement = origCreate;
  }
});

test('queue backup serializes and restores articles and preferences while stripping unsafe assets and invalid records', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2TioAAAAASUVORK5CYII=';
  const rawJson = serializeQueueBackup(
    [sampleArticle({ assets: { 'https://example.com/a.png': { type: 'image/png', base64: png } } })],
    { profile: 'compact', font: '28', images: false, book: true }
  );
  const restored = parseQueueBackup(rawJson);
  assert.equal(restored.articles.length, 1);
  assert.equal(restored.skipped, 0);
  assert.deepEqual(restored.preferences, { profile: 'compact', font: '28', images: false, book: true });
  assert.equal(restored.articles[0].assets['https://example.com/a.png'].base64, png);

  // Tampered backup with invalid article + SVG asset + invalid prefs
  const tampered = JSON.stringify({
    format: 'pageleaf-backup',
    version: 1,
    preferences: { profile: 'evil', font: '999', images: true, book: false },
    articles: [
      { title: 'Bad URL', html: '<p>x</p>', url: 'javascript:alert(1)' },
      {
        id: 'ok-1',
        title: 'Clean',
        html: '<p>Good</p>',
        url: 'https://example.com/good',
        assets: {
          'https://example.com/bad.svg': { type: 'image/svg+xml', base64: 'PHN2Zz4=' },
          'https://example.com/ok.png': { type: 'image/png', base64: png }
        }
      }
    ]
  });
  const parsed = parseQueueBackup(tampered);
  assert.equal(parsed.articles.length, 1);
  assert.equal(parsed.skipped, 1);
  assert.equal('https://example.com/bad.svg' in parsed.articles[0].assets, false);
  assert.ok(parsed.articles[0].assets['https://example.com/ok.png']);
  assert.deepEqual(parsed.preferences, { profile: 'standard', font: '22', images: true, book: false });

  assert.throws(() => parseQueueBackup('not json'), /valid JSON/);
  assert.throws(() => parseQueueBackup('{"format":"other","version":1,"articles":[]}'), /not a supported PageLeaf backup/);
  assert.deepEqual(sanitizePreferences(null), { profile: 'standard', font: '22', images: true, book: true });
});

test('duplicate detection matches canonical, original, trailing-slash, hash, and local PDF URLs', () => {
  const queue = [
    sampleArticle({ id: 'a1', url: 'https://Colossus.com/episode/ai-hardware/', originalURL: 'https://colossus.com/episode/ai-hardware/#intro' }),
    sampleArticle({ id: 'a2', url: 'file:///Report.pdf', originalURL: 'file:///Report.pdf' })
  ];
  assert.equal(normalizeQueueURL('https://Colossus.com/episode/ai-hardware/#part2'), 'https://colossus.com/episode/ai-hardware');
  assert.equal(findDuplicateArticle(queue, { id: 'new-1', url: 'https://colossus.com/episode/ai-hardware' })?.id, 'a1');
  assert.equal(findDuplicateArticle(queue, { id: 'a1', url: 'https://colossus.com/episode/ai-hardware' }), null);
  assert.equal(findDuplicateArticle(queue, { id: 'new-2', url: 'file:///report.pdf' })?.id, 'a2');
  assert.equal(findDuplicateArticle(queue, { id: 'new-3', url: 'https://example.com/other' }), null);
});

test('moveItem reorders collection chapters immutably', () => {
  const initial = ['a', 'b', 'c'];
  assert.deepEqual(moveItem(initial, 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(moveItem(initial, 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(initial, ['a', 'b', 'c']);
  assert.deepEqual(moveItem(initial, 0, -1), ['a', 'b', 'c']);
});

test('background context menus register save/read link items and route only HTTP(S) links', async () => {
  const createdMenus = [];
  const openedTabs = [];
  let onInstalledFn, onClickedFn;
  const prev = { chrome: globalThis.chrome, browser: globalThis.browser };
  try {
    globalThis.browser = undefined;
    globalThis.chrome = {
      runtime: {
        onInstalled: { addListener: (fn) => { onInstalledFn = fn; } },
        onStartup: { addListener: () => {} },
        getURL: (p) => `chrome-extension://test-id/${p}`
      },
      contextMenus: {
        removeAll: (cb) => { cb?.(); },
        create: (item) => { createdMenus.push(item); },
        onClicked: { addListener: (fn) => { onClickedFn = fn; } }
      },
      tabs: {
        create: async (opts) => { openedTabs.push(opts.url); }
      }
    };

    await import(`../src/background.js?ctx-test=${Date.now()}`);
    onInstalledFn();
    assert.deepEqual(createdMenus.map((m) => m.id), ['pageleaf-save-link', 'pageleaf-read-link']);
    assert.ok(createdMenus.every((m) => m.contexts.includes('link')));

    await onClickedFn({ menuItemId: 'pageleaf-save-link', linkUrl: 'https://news.ycombinator.com/item?id=1#top' });
    await onClickedFn({ menuItemId: 'pageleaf-read-link', linkUrl: 'https://paulgraham.com/greatwork.html' });
    await onClickedFn({ menuItemId: 'pageleaf-save-link', linkUrl: 'javascript:alert(1)' });

    assert.equal(openedTabs.length, 2);
    assert.equal(openedTabs[0], 'chrome-extension://test-id/app.html?import=https%3A%2F%2Fnews.ycombinator.com%2Fitem%3Fid%3D1');
    assert.equal(openedTabs[1], 'chrome-extension://test-id/app.html?import=https%3A%2F%2Fpaulgraham.com%2Fgreatwork.html&view=reader');
  } finally {
    globalThis.chrome = prev.chrome;
    globalThis.browser = prev.browser;
  }
});

test('manifests declare contextMenus and app.html wires Markdown, backup/restore, reordering, batch delete, and duplicate dialogs', async () => {
  for (const manifestPath of ['extension/manifest.json', 'firefox-extension/manifest.json']) {
    const manifest = JSON.parse(await readFile(path.join(root, manifestPath), 'utf8'));
    assert.ok(manifest.permissions.includes('contextMenus'), `${manifestPath} missing contextMenus`);
  }

  const appHtml = await readFile(path.join(root, 'extension/app.html'), 'utf8');
  const appDom = new JSDOM(appHtml);
  try {
    const d = appDom.window.document;
    for (const selector of [
      '#download-md',
      '#reader-download-md',
      '#delete-selected',
      '#backup-export',
      '#backup-import',
      '#backup-file',
      '#collection-order',
      '#collection-dialog button[value="markdown"]',
      '#duplicate-dialog',
      '#duplicate-dialog button[value="replace"]',
      '#duplicate-dialog button[value="copy"]'
    ]) {
      assert.ok(d.querySelector(selector), `app.html missing ${selector}`);
    }
  } finally {
    appDom.window.close();
  }
});

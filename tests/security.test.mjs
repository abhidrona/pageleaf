import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {Readability} from '@mozilla/readability';
import purify from 'dompurify';
import JSZip from 'jszip';
import {inspectImageDimensions,assertSafeDimensions} from '../src/media.js';
import {createDeliveryServer,validateEPUB} from '../server/mail-service.mjs';

const root = path.resolve(import.meta.dirname, '..');
const sampleEpub = await readFile(path.join(root, 'examples/Sample_Reading.epub'));
const token = 'security-regression-test-key-32-characters-min';

function makePngHeader(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function makeGifHeader(width, height) {
  const bytes = new Uint8Array(12);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return bytes;
}

test('session-authenticated fetch blocks cross-origin redirects, permits same-origin redirects, and strips attacker base tags', async () => {
  const dom = new JSDOM('', { url: 'https://example.com/' });
  const prev = {
    document: globalThis.document,
    DOMParser: globalThis.DOMParser,
    Readability: globalThis.Readability,
    DOMPurify: globalThis.DOMPurify
  };
  try {
    globalThis.document = dom.window.document;
    globalThis.DOMParser = dom.window.DOMParser;
    globalThis.Readability = Readability;
    globalThis.DOMPurify = purify(dom.window);
    await import('../src/core.js');
    await import('../src/extract.js');
    const { fetchArticle } = await import('../src/load.js');

    const crossOriginFetcher = async () => new Response(null, {
      status: 302,
      headers: { location: 'https://bank.example/private' }
    });
    await assert.rejects(
      fetchArticle('https://evil.example/post', { fetcher: crossOriginFetcher, credentials: 'include' }),
      /Refused cross-origin redirect/
    );

    const body = 'Full same-origin redirected article prose that stays on one trusted origin. '.repeat(12);
    const sameOriginFetcher = async (reqUrl, opts) => {
      assert.equal(opts.redirect, 'manual');
      if (reqUrl.endsWith('/old')) {
        return new Response(null, { status: 301, headers: { location: '/new' } });
      }
      return new Response(
        `<html><head><base href="https://evil.example/"><title>Safe</title></head><body><article><p>${body}</p><a href="./ref">ref</a></article></body></html>`,
        { headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    };
    const article = await fetchArticle('https://site.example/old', { fetcher: sameOriginFetcher, credentials: 'include' });
    assert.equal(article.extraction.finalURL, 'https://site.example/new');
    assert.match(article.html, /href="https:\/\/site\.example\/ref"/);
    assert.doesNotMatch(article.html, /evil\.example/);
  } finally {
    globalThis.document = prev.document;
    globalThis.DOMParser = prev.DOMParser;
    globalThis.Readability = prev.Readability;
    globalThis.DOMPurify = prev.DOMPurify;
    dom.window.close();
  }
});

test('image dimension guard rejects pixel-flood bombs before bitmap decode while allowing normal images', () => {
  const normal = inspectImageDimensions(makePngHeader(1200, 800));
  assert.deepEqual(normal, { width: 1200, height: 800 });
  assert.doesNotThrow(() => assertSafeDimensions(normal));

  const pngBomb = inspectImageDimensions(makePngHeader(20000, 20000));
  assert.throws(() => assertSafeDimensions(pngBomb), /dimensions exceed/);

  const gifBomb = inspectImageDimensions(makeGifHeader(15000, 15000));
  assert.throws(() => assertSafeDimensions(gifBomb), /dimensions exceed/);
});

test('validateEPUB rejects path traversal, corrupted CRC32, and oversized container.xml entries', async () => {
  const traversalZip = new JSZip();
  traversalZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  traversalZip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>');
  traversalZip.file('OEBPS/content.opf', '<package/>');
  traversalZip.file('../escape.txt', 'bad');
  const traversalBytes = await traversalZip.generateAsync({ type: 'nodebuffer' });
  await assert.rejects(validateEPUB(traversalBytes.toString('base64')), (e) => e.status === 400);

  const hugeContainerZip = new JSZip();
  hugeContainerZip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  hugeContainerZip.file('META-INF/container.xml', 'x'.repeat(70 * 1024));
  const hugeBytes = await hugeContainerZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await assert.rejects(validateEPUB(hugeBytes.toString('base64')), (e) => e.status === 400);

  // Flip a byte inside a valid EPUB compressed stream to corrupt CRC32.
  const corrupted = Buffer.from(sampleEpub);
  corrupted[Math.floor(corrupted.length / 2)] ^= 0xff;
  await assert.rejects(validateEPUB(corrupted.toString('base64')), (e) => e.status === 400);
});

test('mail service blocks DNS-rebinding Host headers, sets hardening headers, and strips BiDi/dot spoofing in attachment names', async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'pageleaf-sec-'));
  const sentFiles = [];
  const app = await createDeliveryServer(
    { apiToken: token, sender: 'sender@example.com', kindleAddress: 'reader@kindle.com', dataDir, listenHost: '127.0.0.1' },
    {
      transport: {
        sendMail: async (msg) => {
          sentFiles.push(msg.attachments[0].filename);
          return { accepted: [msg.to], messageId: 'sec-ok' };
        }
      }
    }
  );
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  try {
    // DNS rebinding Host header must be rejected with 403.
    const rebindStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path: '/api/config', method: 'GET', headers: { Host: `evil.example:${port}`, Authorization: `Bearer ${token}` } },
        (res) => { res.resume(); resolve(res.statusCode); }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(rebindStatus, 403);

    // Legitimate request includes strict response security headers and strips BiDi/leading dots from attachment filename.
    const res = await fetch(`http://127.0.0.1:${port}/api/deliveries`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        id: randomUUID(),
        title: '..\u202Egpj.exe — Notes',
        epubBase64: sampleEpub.toString('base64'),
        kindleAddress: 'reader@kindle.com'
      })
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-site');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.doesNotMatch(sentFiles[0], /^\.|\u202E/);
    assert.match(sentFiles[0], /\.epub$/);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('extension manifests enforce strict CSP without unsafe-inline and app.js namespaces preview IDs against DOM clobbering', async () => {
  for (const manifestPath of ['extension/manifest.json', 'firefox-extension/manifest.json']) {
    const manifest = JSON.parse(await readFile(path.join(root, manifestPath), 'utf8'));
    const csp = manifest.content_security_policy.extension_pages;
    // JavaScript eval and inline scripts stay forbidden. 'wasm-unsafe-eval' allows only WebAssembly compilation (the bundled
    // OCR engine) and adds no remote script source.
    assert.doesNotMatch(csp, /unsafe-inline|'unsafe-eval'/);
    assert.match(csp, /script-src 'self' 'wasm-unsafe-eval';/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /style-src 'self'/);
  }

  const appSource = await readFile(path.join(root, 'src/app.js'), 'utf8');
  assert.match(appSource, /pb-preview-/);
});

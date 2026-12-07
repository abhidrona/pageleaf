/* PageLeaf 1-click instant EPUB downloader powered by the shared PageLeaf engine. */
(() => {
  'use strict';

  const APP_NAME = 'PageLeaf';
  const engine = globalThis.PageLeaf || globalThis.Pagebound;
  const extractor = globalThis.PageLeafExtract || globalThis.PageboundExtract;

  function datePrefix(date = new Date()) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function sanitizeFilename(input) {
    const cleaned = String(input || 'article')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[\/\\?%*:|"<>]/g, '-')
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/^\.+/, '')
      .slice(0, 110)
      .trim();
    return cleaned || 'article';
  }

  function humanSource(name) {
    switch (name) {
      case 'browser-reader-mode':
        return 'reader mode';
      case 'selection':
        return 'selected text';
      case 'semantic-article-v1':
        return 'semantic article';
      case 'readability':
        return 'Readability';
      case 'raw-page':
        return 'page fallback';
      default:
        return name ? name.replace(/-v\d+$/, '').replace(/-/g, ' ') : 'local extraction';
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.documentElement.appendChild(a);
    a.click();
    a.remove();

    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60000);
  }

  function showToast(message, tone = 'success') {
    const existing = document.getElementById('pageleaf-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'pageleaf-toast';
    toast.textContent = message;

    Object.assign(toast.style, {
      position: 'fixed',
      right: '20px',
      bottom: '20px',
      zIndex: '2147483647',
      padding: '11px 14px',
      borderRadius: '10px',
      background: tone === 'error' ? '#7f1d1d' : '#185b4d',
      color: '#ffffff',
      fontSize: '13px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
      maxWidth: '360px',
      lineHeight: '1.35'
    });

    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), tone === 'error' ? 4500 : 3000);
  }

  async function main() {
    if (!engine || !extractor) {
      showToast(`${APP_NAME}: Extraction engine failed to load.`, 'error');
      return;
    }

    let article;
    try {
      article = extractor.fromDocument(document, location.href, { mode: 'browser' });
    } catch {
      article = null;
    }

    if (!article || article.words < 80) {
      showToast(`${APP_NAME}: Could not find a readable article on this page.`, 'error');
      return;
    }

    const hasRemoteImages = /<img\b/i.test(article.html);
    const result = await engine.makeEPUB([article], { profile: 'standard', images: false });
    const blob = new Blob([result.bytes], { type: 'application/epub+zip' });
    const filename = `${datePrefix()} - ${sanitizeFilename(article.title)}.epub`;
    downloadBlob(blob, filename);

    const sourceLabel = humanSource(article.extraction?.extractor);
    const imageHint = hasRemoteImages ? ' Open queue to embed images offline.' : '';
    showToast(`${APP_NAME}: EPUB downloaded (${sourceLabel}).${imageHint}`);
  }

  main().catch((err) => {
    console.error(`${APP_NAME} quick-download failed`, err);
    showToast(`${APP_NAME}: ${err?.message || String(err)}`, 'error');
  });
})();

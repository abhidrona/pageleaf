/* Background service worker / script handling PageLeaf keyboard shortcuts. */
const api = globalThis.browser || chrome;

const BLOCKED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'moz-extension://',
  'brave://',
  'edge://',
  'about:',
  'file://'
];

const QUICK_DOWNLOAD_FILES = [
  'vendor/Readability.js',
  'vendor/purify.min.js',
  'vendor/jszip.min.js',
  'core.js',
  'extract.js',
  'quick-download.js'
];

async function runQuickDownload(tab) {
  let target = tab;
  if (!target?.id) {
    const [queried] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    target = queried;
  }
  if (!target?.id) return;

  // Only reject when a URL is present and known to be non-HTTP(S)/internal.
  // With activeTab (and no broad "tabs" permission), tab.url may be omitted
  // even though scripting.executeScript is permitted on target.id.
  const url = target.url || target.pendingUrl || '';
  if (url && (!/^https?:\/\//.test(url) || BLOCKED_PREFIXES.some((prefix) => url.startsWith(prefix)))) {
    return;
  }

  // PDFs cannot be scripted and a worker has no DOM: convert them in the app page, which downloads when ready.
  const openByURL = () => api.tabs.create({ url: api.runtime.getURL(`app.html?import=${encodeURIComponent(url)}&download=1`) });
  if (/\.pdf$/i.test((() => { try { return new URL(url).pathname; } catch { return ''; } })())) {
    await openByURL();
    return;
  }

  try {
    await api.scripting.executeScript({
      target: { tabId: target.id },
      files: QUICK_DOWNLOAD_FILES
    });
  } catch (err) {
    console.error('PageLeaf failed to inject quick-download script', err);
    // Browser-owned viewers (such as the built-in PDF viewer) refuse injection: fetch by URL instead.
    if (url) await openByURL();
  }
}

const MENU_SAVE_LINK = 'pageleaf-save-link';
const MENU_READ_LINK = 'pageleaf-read-link';

function safeLinkURL(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

function registerContextMenus() {
  if (!api?.contextMenus?.create) return;
  const createItems = () => {
    try {
      api.contextMenus.create({
        id: MENU_SAVE_LINK,
        title: 'Save link to PageLeaf',
        contexts: ['link']
      });
      api.contextMenus.create({
        id: MENU_READ_LINK,
        title: 'Open link in PageLeaf Full Page Reader',
        contexts: ['link']
      });
    } catch (err) {
      console.error('PageLeaf failed to register context menus', err);
    }
  };
  if (api.contextMenus.removeAll) {
    let called = false;
    const once = () => { if (called) return; called = true; createItems(); };
    try {
      const maybePromise = api.contextMenus.removeAll(once);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(once, once);
      }
    } catch {
      once();
    }
  } else {
    createItems();
  }
}

if (api?.runtime?.onInstalled) {
  api.runtime.onInstalled.addListener(registerContextMenus);
}
if (api?.runtime?.onStartup) {
  api.runtime.onStartup.addListener(registerContextMenus);
}
if (api?.contextMenus?.onClicked) {
  api.contextMenus.onClicked.addListener(async (info) => {
    if (info.menuItemId !== MENU_SAVE_LINK && info.menuItemId !== MENU_READ_LINK) return;
    const link = safeLinkURL(info.linkUrl);
    if (!link) return;
    const extra = info.menuItemId === MENU_READ_LINK ? '&view=reader' : '';
    await api.tabs.create({ url: api.runtime.getURL(`app.html?import=${encodeURIComponent(link)}${extra}`) });
  });
}

if (api?.commands?.onCommand) {
  api.commands.onCommand.addListener(async (command, tab) => {
    if (command !== 'quick-download') return;
    await runQuickDownload(tab);
  });
}

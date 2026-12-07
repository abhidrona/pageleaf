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

  try {
    await api.scripting.executeScript({
      target: { tabId: target.id },
      files: QUICK_DOWNLOAD_FILES
    });
  } catch (err) {
    console.error('PageLeaf failed to inject quick-download script', err);
  }
}

if (api?.commands?.onCommand) {
  api.commands.onCommand.addListener(async (command, tab) => {
    if (command !== 'quick-download') return;
    await runQuickDownload(tab);
  });
}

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

async function runQuickDownload(tab) {
  if (!tab?.id) return;
  const url = tab.url || '';
  if (!/^https?:\/\//.test(url) || BLOCKED_PREFIXES.some((prefix) => url.startsWith(prefix))) {
    return;
  }

  try {
    await api.scripting.executeScript({
      target: { tabId: tab.id },
      files: [
        'vendor/Readability.js',
        'vendor/purify.min.js',
        'vendor/jszip.min.js',
        'core.js',
        'extract.js',
        'quick-download.js'
      ]
    });
  } catch (err) {
    console.error('PageLeaf failed to inject quick-download script', err);
  }
}

if (api?.commands?.onCommand) {
  api.commands.onCommand.addListener(async (command) => {
    if (command !== 'quick-download') return;
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    await runQuickDownload(tab);
  });
}

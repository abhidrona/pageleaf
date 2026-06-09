chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;

  const url = tab.url || "";
  const blockedPrefixes = [
    "chrome://",
    "chrome-extension://",
    "brave://",
    "edge://",
    "about:",
    "file://"
  ];

  if (blockedPrefixes.some((prefix) => url.startsWith(prefix))) {
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });
  } catch (err) {
    console.error("PageLeaf failed to inject content script", err);
  }
});

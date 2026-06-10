# PageLeaf

Version: 0.1.3

PageLeaf is a simple utility to download the current page in reader mode as a clean, reflowable EPUB.

PageLeaf is a tiny local-first Chrome/Brave extension that downloads the current page in reader-mode style as a clean, reflowable EPUB.

It is built for a simple personal workflow:

```text
Open article → click PageLeaf → reader-mode EPUB downloads
```

## Why this exists

Sending bookmarked articles to Kindle should not require a SaaS account, a complex read-later workflow, or broad browser permissions.

PageLeaf does one thing: it turns the current page into a reader-mode-style EPUB download after you click the extension. It does not try to preserve the website layout; it creates a Kindle-friendly, reflowable reading document.

## Privacy

PageLeaf does not have a server.

PageLeaf does not collect, store, sell, sync, or transmit your reading data.

It does **not** request:

- browsing history
- bookmarks
- cookies
- all website access
- account login
- remote API access
- downloads permission

It only requests:

- `activeTab` — temporary access to the current tab after you click the extension
- `scripting` — to run the local article extraction script on that clicked tab

## Extraction order

PageLeaf downloads the page as a reader-mode-style EPUB using this extraction order:

1. Browser reader-mode-like DOM, if the current page already appears simplified.
2. Selected text, if you selected enough content before clicking.
3. Local Readability-like extraction.
4. Raw article/main/body fallback.

PageLeaf also flattens old HTML layout tables into normal blocks so pages like old blog essays render as full-width, reflowable Kindle text instead of fixed-width web tables.

### Brave Speedreader

If Brave Speedreader has already simplified the visible page, PageLeaf will usually reuse that simplified DOM.

### Chrome Reading Mode

Chrome's built-in Reading Mode lives in Chrome UI/side panel, so PageLeaf cannot directly read that panel. On Chrome, PageLeaf uses local extraction from the current page instead.

## Install locally

1. Unzip the bundle.
2. Open `chrome://extensions` or `brave://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the `pageleaf-extension` folder.
6. Pin PageLeaf in the toolbar.

## Use

Open an article and click the PageLeaf extension icon. PageLeaf will download the current page in reader-mode style as an EPUB.

It downloads an EPUB named like:

```text
2026-06-09 - Article Title.epub
```

You can then send that EPUB to Kindle manually using Amazon Send to Kindle.

## Shortcut

The extension declares:

```text
Command + Shift + K on macOS
Ctrl + Shift + K elsewhere
```

Chrome/Brave may require you to enable or change the shortcut at:

```text
chrome://extensions/shortcuts
brave://extensions/shortcuts
```

## Limitations

This is intentionally v0.1:

- Remote images are referenced, not embedded.
- Some JavaScript-heavy or paywalled pages may extract poorly.
- The output is reader-mode EPUB, not a pixel-perfect screenshot of the original web page.
- EPUB is downloaded locally; PageLeaf does not automatically email it to Kindle.
- No bookmark queue or daily digest yet.

## Roadmap

Possible next small upgrades:

- preview/edit before download
- embed images in EPUB
- daily digest EPUB
- optional local queue
- optional native Mac helper to email EPUB to Kindle

# PageLeaf

Version: 0.6.0

PageLeaf is a local-first Chrome, Brave, Edge, and Firefox extension that turns web articles into clean, offline, reflowable EPUBs.

It supports two workflows in one extension:

1. **Instant 1-click download** — press `Command+Shift+K` (`Ctrl+Shift+K`) or click **Download EPUB now** in the popup to save the current page immediately as `YYYY-MM-DD - Article Title.epub`.
2. **Reading queue & Kindle delivery** — fetch full articles by URL (with automatic background-tab rendering for JS-heavy pages), preview and remove clutter blocks, download & embed offline images, bundle multi-article EPUB collections, and optionally email EPUBs to Kindle via a local SMTP service.

## Privacy & Permissions

PageLeaf stays local-first. There is no hosted server, account, analytics, or cloud sync.

- **`activeTab` & `scripting`** — used when you trigger instant download or capture the current page.
- **`unlimitedStorage`** — stores your local reading queue, offline images, and delivery history in browser IndexedDB.
- **`optional_host_permissions`** — requested **only when needed**, per site origin (when fetching an article URL, downloading offline images, or connecting to your local mail service).

## Extraction Pipeline

In browser capture / instant-download mode, PageLeaf uses this order:

1. **User text selection** (if you highlighted ≥80 words before triggering).
2. **Brave Speedreader / simplified reader-mode DOM** (when active).
3. **Site-specific adapters** (Paul Graham, Martin Fowler, Karan Sharma, Wait But Why, All Things Distributed) preserving footnotes, appendices, code blocks, and sources while stripping promos and tracking pixels.
4. **Semantic article markup & Mozilla Readability**, sanitized with DOMPurify.
5. **Raw page fallback** (browser capture mode only).

In URL-fetch mode, PageLeaf downloads the HTML directly (omitting cookies/referrers), detects JavaScript shells, and falls back to bounded background-tab rendering when needed.

HTML formatting preserves data tables (stacking wide simple tables into labeled rows on compact/standard profiles) while flattening single-cell prose layout tables into reflowable paragraphs.

## Install Locally

No Node/npm step is needed to load the prebuilt extension.

### Chrome / Brave / Edge
1. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions`.
2. Enable **Developer mode**.
3. If upgrading from PageLeaf `0.1.x` (which loaded from the repo root), **remove** the old card first.
4. Click **Load unpacked** and select the **`extension/`** folder (the folder directly containing `manifest.json`).
5. Pin PageLeaf to the toolbar.

### Firefox (v128+)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select **`firefox-extension/manifest.json`**.
3. Pin PageLeaf from the Extensions menu.

> Temporary Firefox add-ons unload when the browser restarts, which can clear IndexedDB queue data. Export any EPUBs you want to keep.

## Usage & Keyboard Shortcut

- **Instant download:** press `Command+Shift+K` (`Ctrl+Shift+K` on Windows/Linux) or open the popup and click **Download EPUB now**. Manage shortcuts at `chrome://extensions/shortcuts`, `brave://extensions/shortcuts`, or Firefox `about:addons` → **Manage Extension Shortcuts**.
- **Reading queue & offline images:** click **Fetch full article to queue** (or **Capture open page to queue** for logged-in/paywalled tabs, or **Open reading queue** to paste any URL). Inside the queue, click **Download article images** to embed images offline, toggle **Remove unwanted blocks** to clean clutter with Undo, or select multiple articles to **Export collection**.

## Optional: Email EPUBs to Kindle

PageLeaf includes a separate local Node.js mail service under `server/` so SMTP credentials never enter the browser extension.

```bash
npm ci --omit=dev
npm run setup:mail
npm run mail
```

Then approve your sender email in Amazon's **Personal Document Settings**, open **Kindle email setup** in PageLeaf's reading queue, enter `http://127.0.0.1:8931` and your generated API key, and enter your `@kindle.com` address in the queue. See [docs/EMAIL_SETUP.md](docs/EMAIL_SETUP.md) for full details.

## Develop, Build & Test

Requires Node.js 22+.

```bash
npm ci
npm run build            # copies src/ and vendor/ into extension/ and firefox-extension/
npm test                 # runs 31 unit tests (conversion, extraction, URL fetch, mail service, hybrid quick-download)
npm run package:chromium # creates and verifies a standalone Chromium ZIP
npm run eval:blogs       # runs 12 real-blog extraction regressions (requires Python 3)
```

After running `npm run build`, click **Reload** on the PageLeaf card in `chrome://extensions`, `brave://extensions`, or `about:debugging#/runtime/this-firefox`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/EVALUATION.md](docs/EVALUATION.md), and [docs/VALIDATION.md](docs/VALIDATION.md) for architecture and validation details.

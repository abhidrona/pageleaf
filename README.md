# PageLeaf

Version: 0.7.0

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

## Install (Latest Release)

Download the prebuilt browser package from the **[Latest GitHub Release](https://github.com/abhidrona/pageleaf/releases/latest)**:

- **Chrome / Brave / Edge:** [Download `PageLeaf-Chromium.zip`](https://github.com/abhidrona/pageleaf/releases/latest/download/PageLeaf-Chromium.zip)
- **Firefox (v128+):** [Download `PageLeaf-Firefox.zip`](https://github.com/abhidrona/pageleaf/releases/latest/download/PageLeaf-Firefox.zip)
- **Checksums:** [`SHA256SUMS.txt`](https://github.com/abhidrona/pageleaf/releases/latest/download/SHA256SUMS.txt)

No Node/npm step is needed to install the extension.

### Chrome / Brave / Edge
1. Unzip `PageLeaf-Chromium.zip` into a permanent folder (or use the `extension/` folder if cloned locally).
2. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions`.
3. Enable **Developer mode**.
4. If upgrading from PageLeaf `0.1.x` (which loaded from the repo root), **remove** the old card first.
5. Click **Load unpacked** and select the extracted folder (the folder directly containing `manifest.json`).
6. Pin PageLeaf to the toolbar.

### Firefox (v128+)
1. Unzip `PageLeaf-Firefox.zip` (or use `firefox-extension/` if cloned locally).
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `manifest.json` inside the extracted folder.
4. Pin PageLeaf from the Extensions menu.

> Temporary Firefox add-ons unload when the browser restarts, which can clear IndexedDB queue data. Export any EPUBs you want to keep.

## Usage & Keyboard Shortcut

- **Instant download:** press `Command+Shift+K` (`Ctrl+Shift+K` on Windows/Linux) or open the popup and click **Download EPUB now**. Manage shortcuts at `chrome://extensions/shortcuts`, `brave://extensions/shortcuts`, or Firefox `about:addons` → **Manage Extension Shortcuts**.
- **Full-page reader view:** click **Read in full page view** in the popup to open the current article directly in a distraction-free editorial reader (or click **Full page view** inside the reading queue; press `Esc` or **← Back to queue** to exit).
- **Reading queue & offline images:** click **Capture open page to queue** (or **Open reading queue** to paste any URL). Inside the queue, click **Download article images** to embed images offline, toggle **Remove unwanted blocks** to clean clutter with Undo, or select multiple articles to **Export collection**.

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
npm test                 # runs 39 unit & security tests
npm run package:chromium # creates and verifies a standalone Chromium ZIP
npm run package:firefox  # creates and verifies a standalone Firefox ZIP
npm run package:mail     # creates a standalone local mail-service ZIP (no credentials)
npm run eval:blogs       # runs 12 real-blog extraction regressions (requires Python 3)
```

After running `npm run build`, click **Reload** on the PageLeaf card in `chrome://extensions`, `brave://extensions`, or `about:debugging#/runtime/this-firefox`.

## CI & Automatic Releases

Every push and pull request to `main` runs [.github/workflows/build-and-release.yml](.github/workflows/build-and-release.yml):

1. Runs `npm ci`, `npm audit --audit-level=high`, `npm run build`, and `npm test` (39 unit & security tests).
2. Packages and verifies both browser archives (`PageLeaf-Chromium.zip` and `PageLeaf-Firefox.zip`) plus `SHA256SUMS.txt`.
3. On every passing push to `main`, automatically creates the next release tag (`v<version>`, or `v<version>.N` for subsequent pushes on the same version) and publishes it as the **[Latest Release](https://github.com/abhidrona/pageleaf/releases/latest)** — keeping the download links above automatically up to date.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/EVALUATION.md](docs/EVALUATION.md), and [docs/VALIDATION.md](docs/VALIDATION.md) for architecture and validation details.

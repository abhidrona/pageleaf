# PageLeaf

Local-first browser extension for Chrome, Brave, Edge, and Firefox that turns web articles and PDFs into clean, offline, reflowable EPUBs and Markdown.

**Version:** `0.7.0` · **License:** Local-first, no account, no cloud sync, no telemetry.

## Features

- **1-click EPUB download** — Press `Cmd+Shift+K` (`Ctrl+Shift+K`) or click **Download EPUB now** to save the current page immediately as `YYYY-MM-DD - Article Title.epub`. Respects highlighted selections (≥80 words) and Brave Speedreader.
- **Full-page reader** — Open any article in a distraction-free editorial reader from the popup or reading queue (`Esc` to return), with layout, font, image, and book-mode preferences saved automatically.
- **Right-click any link** — Context menu actions to **Save link to PageLeaf** or **Open link in PageLeaf Full Page Reader** without leaving the page.
- **Local reading queue** — Paste any URL or capture open tabs into IndexedDB with clutter block removal (with Undo), automatic duplicate detection (**Replace** or **Save as copy**), and batch delete.
- **Book-grade EPUB 3 output** — Auto-generated typographic PNG cover for Kindle library grids, title page, nested table of contents, chapter splitting, preserved emphasis and data tables, and offline image embedding.
- **Multi-article collections** — Select multiple queued articles, reorder chapters via drag-and-drop or arrow buttons, and export together as a single EPUB, Markdown bundle, or Kindle email.
- **Export to Markdown** — Download clean GitHub-Flavored Markdown with YAML frontmatter for Obsidian, Notion, or local notes.
- **PDF & scanned PDF conversion** — Bundled `pdf.js` reconstructs paragraphs, de-hyphenation, headings, lists, tables, and multi-letter chapters from URLs or local drag-and-drop files; bundled offline English `tesseract.js` OCRs image-only scans in-browser (nothing uploaded).
- **Smart extraction for real blogs** — Site adapters for Paul Graham, Martin Fowler, Wait But Why, All Things Distributed, Colossus, Karan Sharma, and clean X/Twitter extraction, plus automatic signed-in browser retry for member-gated pages and background-tab rendering for JS-heavy sites.
- **Portable queue backup** — Export and restore your full reading queue (including offline images) as a single validated JSON file. Email credentials are never included.
- **Optional Send-to-Kindle mail service** — Companion local Node.js service in `server/` keeps SMTP credentials outside the browser extension.

## Install (Latest Release)

Download the prebuilt archive from the **[Latest GitHub Release](https://github.com/abhidrona/pageleaf/releases/latest)** — no Node or build step required:

- **Chrome / Brave / Edge:** [PageLeaf-Chromium.zip](https://github.com/abhidrona/pageleaf/releases/latest/download/PageLeaf-Chromium.zip)
- **Firefox (v128+):** [PageLeaf-Firefox.zip](https://github.com/abhidrona/pageleaf/releases/latest/download/PageLeaf-Firefox.zip)
- **Checksums:** [SHA256SUMS.txt](https://github.com/abhidrona/pageleaf/releases/latest/download/SHA256SUMS.txt)

### Chrome, Brave, or Edge

1. Unzip `PageLeaf-Chromium.zip` into a permanent folder (or use `extension/` from a local clone).
2. Open `chrome://extensions`, `brave://extensions`, or `edge://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Pin **PageLeaf** to the toolbar. Configure `Cmd/Ctrl+Shift+K` at `chrome://extensions/shortcuts` (or `brave://extensions/shortcuts`).

### Firefox (v128+)

1. Unzip `PageLeaf-Firefox.zip` (or use `firefox-extension/` from a local clone).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and choose `manifest.json`.
3. Pin **PageLeaf** from the Extensions menu. Manage shortcuts under `about:addons` → **Manage Extension Shortcuts**.

> Temporary Firefox add-ons unload on browser restart, which can clear IndexedDB. Use **Backup** in the queue to keep a JSON snapshot of your library.

## Privacy & Permissions

PageLeaf runs entirely locally in your browser. No articles, PDFs, or scans are ever sent to a third-party server.

- `activeTab` & `scripting` — capture the current tab when you trigger a download, reader view, or queue import.
- `contextMenus` — add right-click link actions for saving or reading articles.
- `unlimitedStorage` — store your reading queue, offline images, preferences, and delivery history in IndexedDB.
- `optional_host_permissions` — requested per site origin only when fetching a URL, downloading external CDN images, or connecting to your local mail service.
- **Bundled OCR CSP** — includes `'wasm-unsafe-eval'` (WebAssembly only; JS `eval` and inline scripts remain blocked) and `connect-src 'self'` so bundled Tesseract can load its local English model.

## Optional: Email EPUBs to Kindle

Run the local delivery service under `server/` (requires Node.js 22+):

```bash
npm ci --omit=dev
npm run setup:mail
npm run mail
```

Approve your sender email in Amazon's **Personal Document Settings**, then open **Kindle email setup** in PageLeaf's reading queue and enter `http://127.0.0.1:8931` plus your generated API key. See [docs/EMAIL_SETUP.md](docs/EMAIL_SETUP.md) for details.

## Develop, Build & Test

Requires Node.js 22+.

```bash
npm ci
npm run build            # syncs src/ and vendor/ into extension/ and firefox-extension/
npm test                 # runs 155 unit, feature, and security tests
npm run package:chromium # builds & verifies PageLeaf-Chromium.zip
npm run package:firefox  # builds & verifies PageLeaf-Firefox.zip
npm run package:mail     # builds a standalone mail-service ZIP (no credentials)
npm run eval:blogs       # runs 12 real-blog extraction regressions (requires Python 3)
```

After running `npm run build`, click **Reload** on the PageLeaf card in your browser's extensions page.

Every push to `main` runs [.github/workflows/build-and-release.yml](.github/workflows/build-and-release.yml) to audit dependencies, run the test suite, verify both browser archives, tag the release, and publish updated downloads to **[Latest Release](https://github.com/abhidrona/pageleaf/releases/latest)**.

Further docs: [Architecture](docs/ARCHITECTURE.md) · [Evaluation](docs/EVALUATION.md) · [Validation](docs/VALIDATION.md) · [Email Setup](docs/EMAIL_SETUP.md)

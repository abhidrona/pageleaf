# Pagebound: complete blog URL to readable EPUB

Updated 7 December 2026.

## Product contract

The primary input is an article URL or bookmark. The application must retrieve the article itself. The user should not need to keep it open, scroll through it, or manually load its text before saving it.

The workflow is: URL intake, full-page retrieval, article extraction, completeness checks, reader formatting, asset packaging, EPUB validation, and delivery. Capturing an already open page is a fallback for a browser-visible version.

An entire blog archive is a separate input mode: discover article URLs through a feed, sitemap, or curated index; let the user select them; run the same per-article pipeline. The current prototype supports individual URLs, not an archive crawler.

## Retrieval and extraction are different jobs

| Stage | Responsibility |
| --- | --- |
| Retrieval | Obtain the full response body, follow permitted redirects, decode the character encoding, and enforce time/size limits. A summary feed is not the article. |
| Rendering | If required, run the page in an isolated browser, wait for its content, and trigger bounded lazy loading. Track whether the process actually settled. |
| Extraction | Identify the article and its supporting notes, code, figures, captions, and appendices. Exclude website navigation and advertising. |
| Completeness | Detect missing sections, unresolved notes, pagination, unavailable media, and suspicious truncation. Rendering success and HTTP 200 are insufficient evidence. |
| Formatting | Produce semantic XHTML and conservative reflowable styling. Preserve text and code rather than rewriting them. |
| Delivery | Submit an immutable validated artifact through a supported destination adapter and report evidence-based status. |

The current extension implements independent HTTP fetching, a bounded background-tab rendering path, reader preview, and EPUB export. A production cloud service can perform the same retrieval and rendering without requiring the browser to stay open. It should keep the conversion core and its regression corpus shared with the extension.

## PDF input

A response with `Content-Type: application/pdf` (or a `.pdf` path with a generic binary type) enters the same retrieval limits, with its own 64 MiB ceiling, and is converted by `src/pdf.js` instead of an HTML extractor. pdf.js supplies positioned text items; the layout stage groups them into lines, drops running headers and page numbers (text repeated in the page margins on at least 30% of pages), derives the left margin per page, and classifies each line as heading, paragraph start or continuation, list item, separator or table row. It emits sanitised semantic HTML, so everything downstream (preview, edits, `makeEPUB`, delivery) is shared with web articles. The layout stage is a pure function of positioned text, tested without a PDF engine. Known gaps: scanned PDFs (no OCR), images and charts, multi-column reading order, footnote linking, bold titles are recognised from font weight, but a bold title inside a mostly-bold document is indistinguishable from body text. Verified on Berkshire Hathaway's 2022 letter (10 pages) and the 218-page Nomad Investment Partnership collection: both pass EPUBCheck 5.4.0 with no messages.

## Columns and scanned pages

Reading order. `orderRows` finds a gutter, a vertical band near the middle of a page that almost no line crosses and with prose (at least ~25 characters per line, six or more lines) on both sides; tables have empty bands too but not prose, so they are not split. A row counts as spanning only if an item reaches clearly past the gutter on both sides, so a ragged word poking into the band does not break the columns. Within a region between spanning rows the left column is read in full, then the right; each column is its own flow, and a paragraph continues from one flow into the next only the way it continues across a page break. Side-by-side tables below the columns follow their own column.

OCR. Pages with no text layer are rendered at about 300 dpi and recognised by tesseract.js (`createBrowserOCR`; the engine, worker, WebAssembly core and the 3 MB quantised English model are bundled, with `cacheMethod:'none'` and `workerBlobURL:false` so nothing leaves the extension). `ocrWordsToItems` turns recognised words into the same positioned items a text layer yields, after cleaning that only OCR needs: a confidence bar that rises as tokens get shorter, repeated-character rules, line heights smoothed (descenders are not larger type), drop caps joined to the word they open, and stray tokens far from their line dropped. Everything after that is the shared layout engine. A scanned table is replaced by a JPEG crop of the page when its rows disagree about their cell count (`isReliableTable`), and short fragments directly under it are absorbed into the crop. The recogniser and the snapshot function are injected (`ocr`, `snapshot`), which is how the pipeline is tested without a browser.

## Collections and the book layout

`splitChapters` in `src/pdf.js` divides a document into letters only when it finds at least three boundaries, using, in order: report mastheads ("Interim Letter", "Annual Report") that open a page; salutations at the top of a page together with signatures repeated at the end of letters (a signature is recognised by its first three words); and a repeated letterhead. A chapter far shorter than the collection's median is trailing matter (footnote, P.S.) and stays with the previous letter. Years are assigned by maximising mentions subject to letters being in time order, so a 2003 letter quoting "the 1997 letter" is not dated 1997; undated letters between dated neighbours are filled in only when exactly one assignment fits. Chapter headings are top-level `<h1>` elements in the article HTML, so the preview, block removal and EPUB export all work on the same text.

`makeEPUB(…,{book:true})` renders the layout: `title.xhtml` (spine first), a visible contents page, one file per chapter with a chapter label, title and ornament, and an additional stylesheet. It is opt-in, so email and quick-download output is unchanged. Body size is judged per page because a collection can set one letter larger than the rest; only a page with real prose sets its own size. Limits: titles are inferred and can be wrong when the text gives no clear year or date; no cover image is generated.

## Inline emphasis

Web: emphasis written as `<b>/<strong>/<i>/<em>` survives sanitising. Emphasis written as styling is converted to those tags *before* Readability or DOMPurify can strip it (`emphasizeDOM` in `core.js`): inline `font-weight`, `font-style`, `text-decoration: underline` and `vertical-align: super/sub`, plus, in browser-capture mode only, class-driven styles read from the live page's computed style. A fetched page's external stylesheet is not available in URL mode, so class-only emphasis there cannot be recovered. Wrapper tags such as Google Docs' `<b style="font-weight:normal">` are unwrapped rather than bolding the whole article. PDF: bold and italic come from each text run's font (pdf.js `fontExtraProperties`), are carried through line joins and hyphen repair, and are ignored when over 60% of the text has the style (the typeface, not emphasis).

## Retrieval policy

1. Fetch the saved URL directly with bounded response size and elapsed time.
2. Prefer the complete publisher article representation when one is explicitly available. Do not use metadata descriptions or a feed excerpt as the full article.
3. If the response is a JavaScript shell, render it. Scroll and wait only within declared limits. Do not treat an arbitrary fixed delay or network-idle event as proof that all text arrived.
4. For pagination or continuation controls, use a verified site adapter. Do not follow a generic “next” link automatically: it can point to another post.
5. If access is restricted, show an actionable failure or offer an authorized browser-session fallback. Do not save a login screen or teaser as a successful complete article.

The prototype attempts rendering when extraction identifies a shell, and offers a manual render retry. It flags possible pagination and continuation controls; it does not yet traverse them automatically.

## Extraction policy

Use known article containers where they are reliable, semantic article markup on other sites, and Readability as a general fallback. Sanitize extracted HTML with DOMPurify and a restricted vocabulary. An extractor is not a security sanitizer.

The initial adapters address observed source structures:

- **Paul Graham:** legacy article region (including split font containers), double-break paragraph boundaries, notes, acknowledgements, and named anchors converted to IDs.
- **Martin Fowler:** article body plus its substantive sidebars and appendices; no blanket removal of `aside` elements.
- **Karan Sharma:** inner article main region, retaining technical examples and figure references.
- **Wait But Why:** article body and both note systems, with subscriptions, merchandise, recommendations, social widgets and explicit tracking pixels excluded. Preserve the Sources block.
- **All Things Distributed:** article body and technical content, excluding the terminal Recommended posts section.

Version 0.4 additionally tests actual offline image decoding/embedding on the six new posts and browser layout on all twelve. Emergency visual wrapping for inline code/URLs and long headings does not modify stored characters.

Adapters are versioned. They must not assume that matching a hostname proves extraction completeness. Unrecognized layouts should fall back or require review. Store original URL, resolved URL, canonical URL when supplied, capture time, extractor version, and content hash separately.

## What evaluation must establish

A valid EPUB can still contain a truncated article. Keep content evaluation separate from file-format validation.

| Check | Evidence |
| --- | --- |
| Full text | Compare all normalized source-region text, including order, against extracted text and exported EPUB text. |
| Structure | Match source blocks, headings, lists, tables, notes, and meaningful paragraph boundaries. |
| End of article | Verify the final section and notes; a long word count alone is insufficient. |
| Footnotes | Every retained reference has a valid target inside the EPUB. Preserve backlinks where present. |
| Code | Preserve characters and whitespace exactly; visual wrapping must not rewrite stored code. |
| Images | Count expected references, download assets, verify hashes/decoding, and mark failures. Counting references alone is not offline-image verification. |
| Clutter | Check that known navigation, advertisements, and unrelated recommendations are absent. |
| EPUB | Validate metadata, manifest, spine, XHTML, links, and packaged assets with EPUBCheck. |
| Reader behavior | Inspect actual delivery/conversion output on physical target devices at multiple font sizes. |

The supplied corpus has twelve reviewed article regions. Goldens contain selectors and hashes, not full copyrighted essays. If reference content or block structure changes, the evaluation fails for human review instead of silently resetting its expected output. These are regression cases; add held-out sites and languages before making broad extraction-quality claims.

Useful future coverage includes long essays, legacy HTML, modern static blogs, JavaScript articles, lazy images, actual multi-page articles, newsletters, code-heavy posts, merged tables, equations, Indic scripts, RTL text, and deliberate teaser/login failures. Measure block recall and unwanted-content inclusion separately.

## Formatting for Kindle and other readers

Use reflowable EPUB as the master. Screen size and reader font settings determine pagination; fixed page dimensions do not belong in an article export.

LTR paragraphs default to left alignment, RTL paragraphs to right alignment. Keep zero publisher body insets, normal word spacing, and semantic paragraphs rather than retained double-break spacers. Flatten only unmistakable page-layout tables; preserve data tables.

Compact, Standard, and Large profiles influence preview width and handling of wide tables. Preserve exact code, use responsive images, retain useful captions, and leave body font and margin preferences to the reader. Complex tables and equations need reviewed fallbacks. A browser preview is not a Kindle emulator.

A collection contains ordered article versions, one chapter per article, a linked table of contents, and original author/source attribution. Generate the artifact once, validate it, then reuse those exact bytes for delivery and retries.

## Production components

| Component | Role |
| --- | --- |
| WebExtension | Save URLs, show local preview, provide an authorized browser fallback, and offer portable export. |
| Web library | Queue, tags, collections, review status, article versions, and delivery history. |
| API | Ownership, bounded intake, article/artifact records, explicit delivery requests. |
| Retrieval worker | HTTP fetching, controlled rendering, site adapters, and completeness evidence. |
| Conversion worker | Shared normalization, bounded image processing, EPUB building and validation. |
| Delivery worker | Send-to-Kindle email integration or another supported adapter, provider events, retries and reconciliation. |
| Postgres/object storage | Versioned metadata and private article snapshots/artifacts. |

A practical stack is TypeScript for extraction and conversion, Next.js for a cloud library if needed, FastAPI for the API, Postgres, object storage, and a background worker. Avoid duplicating extraction semantics across Python and JavaScript.

For server fetching, validate destinations after DNS resolution and on every redirect, block private/link-local/metadata destinations, bound decoded image dimensions and total bytes, and isolate browser jobs. Never upload browser credentials, raw form data, or the full browsing session. The extension’s local data remains local until a user explicitly enables a cloud/delivery workflow.

## Delivery and state

Version 0.5 can submit an EPUB by email through a configured single-user SMTP service. It requires an approved sender and a user-owned Kindle destination. Manual download/upload remains available. The extension keeps SMTP credentials out of its build; a local/private server stores them and records submission outcomes in a durable journal. Check current service terms and limits before designing commercial-scale delivery.

Suggested lifecycle: `URL saved → fetching → rendering if needed → extracted/review required → artifact ready → queued → submitted to provider`.

Use explicit fetch, extraction, asset, validation, bounce, and conversion failures. Provider acceptance is not proof of delivery to a Kindle or of reading. Keep an idempotency key over the user, immutable artifact, destination, and delivery intent. An intentional resend is a new intent; a retry should reuse the existing artifact.

The original Karakeep article supplies a useful reading-inbox idea. Its KOReader/RSS/jailbreak setup is an optional destination approach rather than a requirement for this app.

## Sources

- Original workflow: https://mrkaran.dev/posts/karakeep-kindle/
- Readability: https://github.com/mozilla/readability
- W3C EPUB: https://www.w3.org/TR/epub-33/
- Amazon text guidance: https://kdp.amazon.com/en_US/help/topic/GH4DRT75GWWAGBTU
- Amazon table guidance: https://kdp.amazon.com/en_US/help/topic/GZ8BAXASXKB5JVML
- Chrome activeTab: https://developer.chrome.com/docs/extensions/develop/concepts/activeTab
- EPUBCheck: https://github.com/w3c/epubcheck


## Implemented email delivery in 0.5

The Node service authenticates requests with a private API key, validates bounded EPUB attachments, and sends from the sender configured on the server to a valid Kindle address entered in the authenticated app. It does not accept arbitrary email destinations or sender overrides. Production SMTP requires TLS. An accepted provider result is `submitted`; SMTP rejection is `failed`; an ambiguous provider timeout is `uncertain`. The app retains `unconfirmed` requests when an HTTP response is lost and can retry their exact artifact/ID. The journal prevents another SMTP attempt for an already recorded ID, including after restarts; uncertain records require human/provider reconciliation before a new intent.

This single-user service has a 20 MiB attachment cap and a 20-submission/hour limit. It does not implement Gmail OAuth, automatic bounce/conversion ingestion, a public multi-user relay, or confirmed Kindle-device delivery. See EMAIL_SETUP.md for configuration and validation.


## Recipient field in 0.6

The reading queue exposes a Kindle email address input for both single-article and collection delivery. It is stored separately from sender/service credentials, so changing the destination does not require changing server configuration. The server default is optional and only supplies an initial suggestion. Both client and server validate a single @kindle.com or @free.kindle.com address. The service advertises recipient-input support so the app can require a matching service version instead of silently ignoring a typed address.

Every intent persists its original destination and incorporates it into the request fingerprint. Editing the field never redirects a pending retry; a new recipient requires a new explicit send intent. History displays the destination alongside the result.

# Blog evaluation — version 0.4

Run: 5 December 2026. The original six regression snapshots are joined by three Wait But Why posts and three All Things Distributed posts fetched directly from their article URLs on this date.

| Article | Reference blocks retained | Extracted and EPUB text | Images | Exact code blocks |
| --- | --- | --- | --- | --- |
| [How to Do Great Work](https://www.paulgraham.com/greatwork.html) | 233/233 | Match | 0 references | 0 |
| [Do Things that Don't Scale](https://www.paulgraham.com/ds.html) | 73/73 | Match | 0 references | 0 |
| [A Project of One's Own](https://www.paulgraham.com/own.html) | 33/33 | Match | 0 references | 0 |
| [Jailbreaking a Kindle to Read My Bookmarks](https://mrkaran.dev/posts/karakeep-kindle/) | 62/62 | Match | 2 references | 8 |
| [Is High Quality Software Worth the Cost?](https://martinfowler.com/articles/is-quality-worth-cost.html) | 58/58 | Match | 5 references | 0 |
| [Startup = Growth](https://www.paulgraham.com/growth.html) | 85/85 | Match | 0 references | 0 |
| [Why Procrastinators Procrastinate](https://waitbutwhy.com/2013/10/why-procrastinators-procrastinate.html) | 32/32 | Match | 13/13 embedded | 0 |
| [The Tail End](https://waitbutwhy.com/2015/12/the-tail-end.html) | 29/29 | Match | 12/12 embedded | 0 |
| [The Fermi Paradox - Wait But Why](https://waitbutwhy.com/2014/05/fermi-paradox.html) | 76/76 | Match | 10/10 embedded | 0 |
| [Eventually Consistent - Revisited](https://www.allthingsdistributed.com/2008/12/eventually_consistent.html) | 52/52 | Match | 0/0 embedded | 0 |
| [In S3 simplicity is table stakes](https://www.allthingsdistributed.com/2025/03/in-s3-simplicity-is-table-stakes.html) | 37/37 | Match | 1/1 embedded | 0 |
| [Document Model Support in DynamoDB: Flexibility, Availability, Performance, and Scale...Together at last](https://www.allthingsdistributed.com/2014/10/document-model-dynamodb.html) | 28/28 | Match | 0/0 embedded | 1 |

“Match” means all text in the selected reference regions appears in order after Unicode NFC normalization and removal of whitespace. Code blocks are checked separately with whitespace preserved. Heading text/order, data-table counts, and list-item counts also match the reviewed references. The original six cases check image references; the six new cases additionally test actual image bytes.

## What was fixed

- Wait But Why: use the article-content region, preserve both note systems and note backlinks, and exclude subscription, PDF purchase, merchandise, sharing, and recommendation sections. The Sources block in The Fermi Paradox remains in the article.
- All Things Distributed: use the article-body region and drop its terminal Recommended posts section. Keep the technical body, bibliography and JSON code sample.
- Remove explicit tracking pixels before packaging. In The Fermi Paradox, an Amazon ad-system tracking image was mixed into an otherwise substantive paragraph; the paragraph stays, and the pixel is removed.
- Narrow screens exposed overflow from long inline code paths, URLs and headings, including in an older Karan case. Visual emergency wrapping now handles these without inserting breaks into the stored text or code.
- Earlier fixes remain covered: Paul Graham named footnotes and split article containers, Fowler’s substantive sidebars/appendices, and valid inline missing-image placeholders.

## Actual offline image test

All **36 of 36** expected illustrations in the six new cases downloaded successfully without redirects under the 5 MiB input limit. The exact downloaded bytes were decoded and normalized by the same browser `imageAsset` module the application imports. The resulting JPEGs were embedded in EPUBs and every XHTML image reference resolved to packaged nonempty bytes. There were zero missing-image markers.

| New article | Downloaded, decoded and embedded |
| --- | --- |
| Why Procrastinators Procrastinate | 13/13 |
| The Tail End | 12/12 |
| The Fermi Paradox | 10/10 |
| Eventually Consistent — Revisited | 0 images in article |
| In S3 simplicity is table stakes | 1/1 |
| Document Model Support in DynamoDB | 0 images in article |

Network downloading uses Python with the app’s no-redirect/size policy. A browser test replays those exact bytes into the shared application module. This checks real bytes, decoding, normalization and packaging; it does not verify installed-extension host permission prompts, browser CORS behavior, or future availability of those image URLs.

## Layout and file validation

The actual exported XHTML and stylesheet passed **36 browser layout checks**: 12 articles at 360, 600 and 1,000 px with 28 px test body text. Paragraphs use the available body width, left alignment and normal word spacing; there is no horizontal overflow. New article illustrations load from their embedded EPUB bytes, decode, and stay within the reading width. Selected 600 px results were visually inspected. The RTL alignment check from the original layout suite also passed.

EPUBCheck 5.4.0 validates 12 text/reference exports plus 6 exports containing the new articles’ downloaded images. All 18 passed with zero errors or warnings. These files are checked separately from content completeness and browser layout.

## Reference scope and limits

Reference regions include article text and notes, not the whole website. For Wait But Why they exclude promotional/footer material while retaining footnotes, source lists and relevant article continuation links. For All Things Distributed they include the introduction, full technical or guest article, code and bibliography where present, excluding recommendations. The S3 simplicity article includes an introduction by Werner Vogels and the guest article by Andy Warfield.

Selectors, exclusion boundaries, hashes and counts are recorded in `eval/blog-cases.json`. Any changed reference text or block structure fails the suite for review. These cases guided the fixes, so they are regression coverage rather than an independent web-wide quality benchmark. They do not prove that other posts or future layouts will extract correctly.

Browser geometry is not physical Kindle rendering or Amazon conversion. Dense Wait But Why charts may require zoom; matching image bytes and responsive width do not establish that every chart label is legible on a small e-reader. Automatic pagination, equations, SVG and arbitrary interactive content remain outside full coverage.

Full article HTML, downloaded illustrations and generated real-blog EPUBs stay under excluded `test-output/` directories and are not redistributed. Only code, URL/hash references and result metadata are included in the package.

## Reproduce

```bash
npm ci
npm run eval:blogs
npm run eval:images
CHROMIUM_PATH=/path/to/chromium npm run test:expanded-layout
```

Python 3 is required for downloading. The browser image/layout scripts require Playwright and a Chromium executable; install Playwright separately if the environment does not provide it. EPUBCheck is an additional validator and is not bundled.


## Live blog evaluation (real sites, real browser)

`npm run eval:live-blogs` (needs Playwright and `CHROMIUM_PATH`; run `npm run build` first) imports 19 articles through the built extension in Chromium: seven Paul Graham essays, three Sam Altman posts and nine popular WordPress-style essays (Farnam Street, Slate Star Codex, Joel on Software, Ribbonfarm, Stratechery, Collaborative Fund, James Clear, Mark Manson). Host access is granted for the article origins only, as a real user would grant it, so CDN-hosted images stay blocked. For each article it reports:

- **Paragraph coverage**: the share of the page's own rendered paragraphs found in the exported EPUB. Misses are classified as site chrome (menus, subscribe boxes, related-post teasers, author bios) or real prose; only real prose counts against the extractor.
- **Emphasis**: words that render bold or italic on the page against words in `strong`/`em` in the EPUB.
- Clutter words, embedded images against placeholders, headings and tables.

Run EPUBCheck on the resulting files. Sites change, so a failure here is a prompt to look, not proof of a regression; unreachable URLs are reported as such. PDFs are checked the same way against their own text layer (share of source words present in the book), plus EPUBCheck; scanned files have no text layer, so they are judged by reading them.

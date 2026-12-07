# Validation record

Pagebound 0.6.0, 7 December 2026.

## Packaging fix

Version 0.4.1 adds a dedicated Chromium installation ZIP with `manifest.json` at its root. The existing full source archive retains its explicit `Pagebound/extension` build folder. ZIP CRC checks, manifest JSON, Chromium-only metadata, manifest pages, local HTML references, JS imports, and extracted-file reads are verified by the packaging script. This verifies package structure; real browser installation remains a separate check.

## Completed

- Chromium/Firefox builds assembled with the new shared media module.
- **25 automated tests passed**: sanitization, Unicode/code preservation, links and notes, legacy paragraph/layout normalization, table behavior, valid missing-image markup, independent URL fetching and failure handling, JavaScript-shell detection, Wait But Why footer/pixel removal, and All Things Distributed ending/code retention.
- **12 of 12 real-blog cases passed** complete selected-reference text comparison in both extracted content and EPUB, along with heading order, tables, list items, images and exact code where applicable.
- **36 of 36 actual new-blog images** downloaded, decoded, normalized with the app’s shared module, and embedded without missing-image markers.
- **36 of 36 exported-layout checks passed** across 12 articles at three widths. Embedded images decoded, paragraphs used body width with natural spacing, and no horizontal overflow occurred.
- EPUBCheck 5.4.0: 12 reference exports plus 6 image-bearing exports all passed with zero errors or warnings. See eval/epubcheck-results.json for per-file outcomes.
- Browser UI smoke test passed: independent URL import after closing the source tab, local persistence, editing/undo, single and collection exports, inline/fetched image handling, narrow layout, and dynamic rendering through a browser-backed API adapter. No uncaught page errors were observed.

## Not verified

Actual extension installation, browser-native permission prompts/background-tab APIs, real SMTP account authentication, Amazon conversion/delivery, physical Kindle/KOReader/Kobo rendering, arbitrary new sites, and all dense-image readability remain unverified. The browser media replay tests real downloaded bytes but not the installed extension’s network integration.

See EVALUATION.md for per-article results, reviewed source boundaries, findings and remaining limits.


## Email delivery checks added in 0.5

- Local SMTP captured real MIME messages for single articles and collections. Recipient/sender headers, EPUB attachment type/name and exact bytes were verified by parsing the messages.
- Durable replay after restart and concurrent duplicate requests produced one SMTP attempt per intent. Reusing an ID with changed content was rejected.
- Authentication, web-origin filtering, recipient overrides, invalid EPUB input and header injection were rejected.
- SMTP rejection and uncertain timeout were recorded distinctly and did not trigger automatic resend.
- Browser UI tested setup, SMTP submission, local settings/history persistence, narrow layout and retry after a deliberately lost HTTP response with no duplicate email.
- The two UI-generated emailed EPUB fixtures passed EPUBCheck 5.4.0 with zero errors or warnings.

All mail was captured on a local test SMTP server; no external emails were sent. Real provider login, Amazon conversion and physical Kindle delivery remain untested.


## Recipient-input checks in 0.6

- Client and service validation accept a single Kindle address and reject invalid domains, multiple recipients, header injection and empty sends.
- The service starts without a default destination; the app supplies the typed address per request.
- Browser UI sends a single-article EPUB to a typed address different from the server default, persists a changed address across reload, and sends a collection to that changed address.
- Retrying after a lost response still targets the original address despite editing the field and does not generate another SMTP message. The existing intent rejects changes to its recipient.
- The field and send controls remain within a narrow viewport. Validation still uses a local SMTP inbox, not an external account or Kindle device.

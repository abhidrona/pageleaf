(() => {
  "use strict";

  const APP_NAME = "PageLeaf";

  async function main() {
    const article = extractArticle();

    if (!article || wordCount(article.textContent) < 80) {
      showToast(`${APP_NAME}: Could not find a readable article on this page.`, "error");
      return;
    }

    const epubBlob = await buildEpub({
      title: article.title || document.title || "Untitled Article",
      author: article.author || location.hostname,
      sourceUrl: location.href,
      contentHtml: article.contentHtml,
      textContent: article.textContent,
      language: normalizeLanguage(document.documentElement.lang || "en"),
      extractionSource: article.extractionSource
    });

    const filename = `${datePrefix()} - ${sanitizeFilename(article.title || document.title || "article")}.epub`;
    downloadBlob(epubBlob, filename);

    showToast(`${APP_NAME}: EPUB downloaded using ${humanSource(article.extractionSource)}.`);
  }

  function extractArticle() {
    return (
      extractFromBrowserReaderMode() ||
      extractFromSelection() ||
      extractWithReadabilityLite() ||
      extractRawPage()
    );
  }

  // 1) Use browser-reader-like DOM when the current page is already simplified.
  // Brave Speedreader modifies the visible page, so this catches that path without relying on private APIs.
  function extractFromBrowserReaderMode() {
    const markerSelectors = [
      "[class*='speedreader' i]",
      "[id*='speedreader' i]",
      "[class*='reader' i]",
      "[id*='reader' i]",
      "[class*='readability' i]",
      "[id*='readability' i]"
    ];

    const hasReaderMarker = markerSelectors.some((selector) => document.querySelector(selector));
    const root = pickBestCandidate([
      ...Array.from(document.querySelectorAll("article, main, [role='main'], .reader, .reader-mode, .article-content, .post-content, .entry-content"))
    ]);

    if (!root) return null;

    const text = normalizeText(root.textContent || "");
    if (wordCount(text) < 300) return null;

    const totalNoise = document.querySelectorAll("nav, aside, footer, form, iframe").length;
    const rootNoise = root.querySelectorAll("nav, aside, footer, form, iframe").length;
    const linkDensity = getLinkDensity(root);

    const looksLikeSimplifiedPage = totalNoise <= 4 && rootNoise <= 2 && linkDensity < 0.15;

    if (!hasReaderMarker && !looksLikeSimplifiedPage) {
      return null;
    }

    return {
      title: findTitle(root),
      author: findAuthor() || location.hostname,
      contentHtml: sanitizeToXhtml(root.innerHTML),
      textContent: text,
      sourceUrl: location.href,
      extractionSource: "browser-reader-mode"
    };
  }

  // 2) User-selected content. Useful for messy articles, newsletters, docs, and partial captures.
  function extractFromSelection() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;

    const text = normalizeText(selection.toString() || "");
    if (wordCount(text) < 80) return null;

    const container = document.createElement("div");
    for (let i = 0; i < selection.rangeCount; i += 1) {
      container.appendChild(selection.getRangeAt(i).cloneContents());
    }

    return {
      title: document.title || "Selected Text",
      author: findAuthor() || location.hostname,
      contentHtml: sanitizeToXhtml(container.innerHTML || `<p>${escapeXml(text)}</p>`),
      textContent: text,
      sourceUrl: location.href,
      extractionSource: "selection"
    };
  }

  // 3) Local Readability-like extraction. No remote call, no external library.
  function extractWithReadabilityLite() {
    const clone = document.cloneNode(true);

    for (const selector of [
      "script", "style", "noscript", "iframe", "svg", "canvas", "form", "input", "button", "select",
      "nav", "aside", "footer", "header", "[role='navigation']", "[role='banner']", "[role='contentinfo']",
      ".advertisement", ".ads", ".ad", ".promo", ".newsletter", ".subscribe", ".comments", ".comment",
      "[class*='cookie' i]", "[id*='cookie' i]", "[class*='share' i]", "[id*='share' i]"
    ]) {
      clone.querySelectorAll?.(selector).forEach((el) => el.remove());
    }

    const candidates = Array.from(clone.querySelectorAll?.("article, main, [role='main'], section, div, td") || []);
    const best = pickBestCandidate(candidates);

    if (!best) return null;

    const text = normalizeText(best.textContent || "");
    if (wordCount(text) < 200) return null;

    return {
      title: findTitle(best),
      author: findAuthor() || location.hostname,
      contentHtml: sanitizeToXhtml(best.innerHTML),
      textContent: text,
      sourceUrl: location.href,
      extractionSource: "readability-lite"
    };
  }

  // 4) Last resort.
  function extractRawPage() {
    const root = document.querySelector("article") || document.querySelector("main") || document.body;
    if (!root) return null;

    const text = normalizeText(root.textContent || "");
    if (wordCount(text) < 80) return null;

    return {
      title: findTitle(root),
      author: findAuthor() || location.hostname,
      contentHtml: sanitizeToXhtml(root.innerHTML),
      textContent: text,
      sourceUrl: location.href,
      extractionSource: "raw-page"
    };
  }

  function pickBestCandidate(candidates) {
    let best = null;
    let bestScore = 0;

    for (const candidate of candidates) {
      if (!(candidate instanceof HTMLElement)) continue;

      const score = scoreCandidate(candidate);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }

    return bestScore >= 30 ? best : null;
  }

  function scoreCandidate(el) {
    const text = normalizeText(el.textContent || "");
    const words = wordCount(text);
    const paragraphs = el.querySelectorAll("p").length;
    const headings = el.querySelectorAll("h1, h2, h3").length;
    const linkDensity = getLinkDensity(el);
    const classAndId = `${el.className || ""} ${el.id || ""}`.toLowerCase();

    let score = 0;

    score += Math.min(50, words / 30);
    score += Math.min(30, paragraphs * 3);
    score += Math.min(10, headings * 2);

    if (el.matches("article")) score += 30;
    if (el.matches("main, [role='main']")) score += 20;
    if (el.matches("td") && words > 500) score += 25;
    if (/article|post|entry|content|story|body|reader/.test(classAndId)) score += 20;
    if (/comment|footer|header|nav|sidebar|menu|related|promo|ad|share|subscribe/.test(classAndId)) score -= 35;

    if (linkDensity > 0.35) score -= 35;
    if (linkDensity < 0.12) score += 15;

    if (words < 150) score -= 25;

    return score;
  }

  function getLinkDensity(el) {
    const textLength = normalizeText(el.textContent || "").length || 1;
    const linkTextLength = Array.from(el.querySelectorAll("a"))
      .map((a) => a.textContent || "")
      .join(" ").length;

    return linkTextLength / textLength;
  }

  function findTitle(root) {
    const titleSelectors = [
      "meta[property='og:title']",
      "meta[name='twitter:title']"
    ];

    for (const selector of titleSelectors) {
      const meta = document.querySelector(selector);
      if (meta instanceof HTMLMetaElement && meta.content?.trim()) {
        return cleanTitle(meta.content.trim());
      }
    }

    const h1 = root?.querySelector?.("h1")?.textContent?.trim() || document.querySelector("h1")?.textContent?.trim();
    if (h1) return cleanTitle(h1);

    return cleanTitle(document.title || "Untitled Article");
  }

  function cleanTitle(title) {
    return normalizeText(title)
      .replace(/\s+[|—-]\s+[^|—-]{2,80}$/u, "")
      .trim() || "Untitled Article";
  }

  function findAuthor() {
    const selectors = [
      "meta[name='author']",
      "meta[property='article:author']",
      "meta[name='byl']",
      "[rel='author']",
      ".byline",
      "[class*='byline' i]",
      "[class*='author' i]"
    ];

    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (!el) continue;

      if (el instanceof HTMLMetaElement && el.content?.trim()) {
        return normalizeText(el.content).slice(0, 120);
      }

      const text = normalizeText(el.textContent || "");
      if (text && text.length <= 120) return text;
    }

    return undefined;
  }

  function sanitizeToXhtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<article>${html}</article>`, "text/html");
    const root = doc.querySelector("article");
    if (!root) return "";

    return Array.from(root.childNodes).map((node) => serializeNode(node)).join("\n");
  }

  function serializeNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return escapeXml(node.textContent || "");
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return "";
    }

    const el = node;
    const originalTag = el.tagName.toLowerCase();

    if (["script", "style", "noscript", "iframe", "form", "input", "button", "select", "textarea", "svg", "canvas"].includes(originalTag)) {
      return "";
    }

    // Kindle renders HTML layout tables as fixed-width blocks, which can make old pages
    // like paulgraham.com look clipped/narrow instead of full-page and reflowable.
    // PageLeaf is a reader-mode EPUB exporter, so flatten layout/table wrappers into blocks.
    if (["table", "thead", "tbody", "tfoot", "tr", "td", "th"].includes(originalTag)) {
      const children = Array.from(el.childNodes).map((child) => serializeNode(child)).join("");
      return children.trim() ? `<div>${children}</div>` : "";
    }

    const allowed = new Set([
      "p", "div", "section", "article", "main", "span",
      "h1", "h2", "h3", "h4", "h5", "h6",
      "ul", "ol", "li", "blockquote", "pre", "code",
      "strong", "b", "em", "i", "u", "s", "sup", "sub",
      "a", "img", "figure", "figcaption", "br", "hr"
    ]);

    const tag = allowed.has(originalTag) ? normalizeTag(originalTag) : "span";

    if (tag === "br" || tag === "hr") {
      return `<${tag} />`;
    }

    if (tag === "img") {
      const src = absolutizeUrl(el.getAttribute("src") || el.getAttribute("data-src") || "");
      if (!src) return "";
      const alt = escapeXml(el.getAttribute("alt") || "");
      return `<img src="${escapeXml(src)}" alt="${alt}" />`;
    }

    const children = Array.from(el.childNodes).map((child) => serializeNode(child)).join("");

    if (!children.trim() && ["p", "div", "section", "article", "main", "span", "a"].includes(tag)) {
      return "";
    }

    const attrs = [];

    if (tag === "a") {
      const href = absolutizeUrl(el.getAttribute("href") || "");
      if (href) attrs.push(`href="${escapeXml(href)}"`);
    }

    return `<${tag}${attrs.length ? " " + attrs.join(" ") : ""}>${children}</${tag}>`;
  }

  function normalizeTag(tag) {
    if (tag === "b") return "strong";
    if (tag === "i") return "em";
    if (tag === "main") return "div";
    if (tag === "article") return "div";
    if (tag === "section") return "div";
    return tag;
  }

  function numericAttr(value) {
    if (!value) return null;
    const n = Number.parseInt(value, 10);
    if (!Number.isFinite(n) || n < 1 || n > 20) return null;
    return String(n);
  }

  function absolutizeUrl(value) {
    const raw = (value || "").trim();
    if (!raw || raw.startsWith("javascript:") || raw.startsWith("mailto:")) return "";

    try {
      const url = new URL(raw, document.baseURI);
      if (!["http:", "https:", "data:"].includes(url.protocol)) return "";
      return url.toString();
    } catch {
      return "";
    }
  }

  async function buildEpub(input) {
    const safeTitle = escapeXml(input.title || "Untitled Article");
    const safeAuthor = escapeXml(input.author || "Unknown");
    const safeUrl = escapeXml(input.sourceUrl || location.href);
    const safeLang = escapeXml(input.language || "en");
    const safeExtraction = escapeXml(humanSource(input.extractionSource));
    const uuid = crypto.randomUUID ? crypto.randomUUID() : makeUuid();
    const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

    const files = [
      {
        path: "mimetype",
        data: "application/epub+zip"
      },
      {
        path: "META-INF/container.xml",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n  <rootfiles>\n    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />\n  </rootfiles>\n</container>`
      },
      {
        path: "OEBPS/style.css",
        data: `@page {\n  margin: 0;\n}\nbody {\n  font-family: serif;\n  line-height: 1.5;\n  margin: 0;\n  padding: 0;\n}\narticle {\n  margin: 0;\n  padding: 0;\n}\np {\n  margin: 0 0 1em 0;\n}\nh1, h2, h3, h4 {\n  line-height: 1.25;\n  margin: 0 0 0.8em 0;\n}\ndiv {\n  margin: 0;\n  padding: 0;\n}\nimg {\n  max-width: 100%;\n  height: auto;\n}\n.source {\n  font-size: 0.8em;\n  color: #666;\n  border-bottom: 1px solid #ddd;\n  padding-bottom: 0.8em;\n  margin-bottom: 1.2em;\n}\npre, code {\n  white-space: pre-wrap;\n}\nblockquote {\n  border-left: 3px solid #999;\n  padding-left: 1em;\n  margin-left: 0;\n}`
      },
      {
        path: "OEBPS/article.xhtml",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" lang="${safeLang}">\n<head>\n  <title>${safeTitle}</title>\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <link rel="stylesheet" type="text/css" href="style.css" />\n</head>\n<body>\n  <h1>${safeTitle}</h1>\n  <p class="source">By ${safeAuthor}<br />Source: <a href="${safeUrl}">${safeUrl}</a><br />Extracted using: ${safeExtraction}</p>\n  <article>\n${input.contentHtml || `<p>${escapeXml(input.textContent || "")}</p>`}\n  </article>\n</body>\n</html>`
      },
      {
        path: "OEBPS/nav.xhtml",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${safeLang}">\n<head>\n  <title>Contents</title>\n</head>\n<body>\n  <nav epub:type="toc" id="toc">\n    <h1>Contents</h1>\n    <ol>\n      <li><a href="article.xhtml">${safeTitle}</a></li>\n    </ol>\n  </nav>\n</body>\n</html>`
      },
      {
        path: "OEBPS/content.opf",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">\n  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n    <dc:identifier id="bookid">urn:uuid:${uuid}</dc:identifier>\n    <dc:title>${safeTitle}</dc:title>\n    <dc:creator>${safeAuthor}</dc:creator>\n    <dc:language>${safeLang}</dc:language>\n    <dc:source>${safeUrl}</dc:source>\n    <meta property="dcterms:modified">${modified}</meta>\n  </metadata>\n  <manifest>\n    <item id="article" href="article.xhtml" media-type="application/xhtml+xml" />\n    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />\n    <item id="style" href="style.css" media-type="text/css" />\n  </manifest>\n  <spine>\n    <itemref idref="article" />\n  </spine>\n</package>`
      }
    ];

    const zipBytes = createZip(files);
    return new Blob([zipBytes], { type: "application/epub+zip" });
  }

  function createZip(files) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = encoder.encode(file.path);
      const dataBytes = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
      const crc = crc32(dataBytes);

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const localView = new DataView(localHeader.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0, true);
      localView.setUint16(8, 0, true); // store, no compression
      localView.setUint16(10, 0, true);
      localView.setUint16(12, 0, true);
      localView.setUint32(14, crc, true);
      localView.setUint32(18, dataBytes.length, true);
      localView.setUint32(22, dataBytes.length, true);
      localView.setUint16(26, nameBytes.length, true);
      localView.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, dataBytes);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const centralView = new DataView(centralHeader.buffer);
      centralView.setUint32(0, 0x02014b50, true);
      centralView.setUint16(4, 20, true);
      centralView.setUint16(6, 20, true);
      centralView.setUint16(8, 0, true);
      centralView.setUint16(10, 0, true);
      centralView.setUint16(12, 0, true);
      centralView.setUint16(14, 0, true);
      centralView.setUint32(16, crc, true);
      centralView.setUint32(20, dataBytes.length, true);
      centralView.setUint32(24, dataBytes.length, true);
      centralView.setUint16(28, nameBytes.length, true);
      centralView.setUint16(30, 0, true);
      centralView.setUint16(32, 0, true);
      centralView.setUint16(34, 0, true);
      centralView.setUint16(36, 0, true);
      centralView.setUint32(38, 0, true);
      centralView.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + dataBytes.length;
    }

    const centralOffset = offset;
    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);

    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(4, 0, true);
    endView.setUint16(6, 0, true);
    endView.setUint16(8, files.length, true);
    endView.setUint16(10, files.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, centralOffset, true);
    endView.setUint16(20, 0, true);

    return concatUint8([...localParts, ...centralParts, end]);
  }

  function concatUint8(parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  let CRC_TABLE = null;

  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let i = 0; i < 256; i += 1) {
        let c = i;
        for (let k = 0; k < 8; k += 1) {
          c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        CRC_TABLE[i] = c >>> 0;
      }
    }

    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    a.style.display = "none";
    document.documentElement.appendChild(a);
    a.click();

    setTimeout(() => {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1000);
  }

  function showToast(message, tone = "success") {
    const existing = document.getElementById("pageleaf-toast");
    if (existing) existing.remove();

    const toast = document.createElement("div");
    toast.id = "pageleaf-toast";
    toast.textContent = message;

    Object.assign(toast.style, {
      position: "fixed",
      right: "20px",
      bottom: "20px",
      zIndex: "2147483647",
      padding: "11px 14px",
      borderRadius: "10px",
      background: tone === "error" ? "#7f1d1d" : "#111827",
      color: "#ffffff",
      fontSize: "13px",
      fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
      boxShadow: "0 10px 30px rgba(0,0,0,0.25)",
      maxWidth: "360px",
      lineHeight: "1.35"
    });

    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), tone === "error" ? 4500 : 2600);
  }

  function humanSource(source) {
    switch (source) {
      case "browser-reader-mode":
        return "reader mode";
      case "selection":
        return "selected text";
      case "readability-lite":
        return "local readability";
      case "raw-page":
        return "page fallback";
      default:
        return "local extraction";
    }
  }

  function sanitizeFilename(input) {
    const cleaned = normalizeText(input || "article")
      .replace(/[\/\\?%*:|"<>]/g, "-")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .slice(0, 110)
      .trim();

    return cleaned || "article";
  }

  function datePrefix() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function normalizeText(input) {
    return String(input || "").replace(/\s+/g, " ").trim();
  }

  function wordCount(input) {
    return normalizeText(input).split(/\s+/).filter(Boolean).length;
  }

  function normalizeLanguage(lang) {
    const value = String(lang || "en").trim().split(/[_\s]/)[0];
    return /^[a-z]{2,8}(-[a-z0-9]{2,8})?$/i.test(value) ? value : "en";
  }

  function escapeXml(input) {
    return String(input || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&apos;");
  }

  function makeUuid() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      const v = c === "x" ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }


  main().catch((err) => {
    console.error(`${APP_NAME} failed`, err);
    showToast(`${APP_NAME}: ${err?.message || String(err)}`, "error");
  });
})();

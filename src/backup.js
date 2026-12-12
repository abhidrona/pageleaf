/* Pure helpers for reader preference persistence, duplicate detection, collection ordering, and JSON queue backups. */
export const BACKUP_FORMAT = 'pageleaf-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 100 * 1024 * 1024;
const VALID_PROFILES = new Set(['standard', 'compact', 'large']);
const VALID_FONTS = new Set(['18', '22', '28', '34']);
const VALID_ASSET_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif']);

export function sanitizePreferences(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return {
    profile: VALID_PROFILES.has(input.profile) ? input.profile : 'standard',
    font: VALID_FONTS.has(String(input.font)) ? String(input.font) : '22',
    images: input.images !== false,
    book: input.book !== false
  };
}

export function normalizeQueueURL(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.startsWith('file:///')) return text.toLowerCase();
  try {
    const u = new URL(text);
    if (!['https:', 'http:'].includes(u.protocol)) return '';
    u.hash = '';
    const pathname = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return '';
  }
}

export function findDuplicateArticle(articles, incoming) {
  if (!Array.isArray(articles) || !incoming) return null;
  const targets = new Set([
    normalizeQueueURL(incoming.url),
    normalizeQueueURL(incoming.originalURL),
    normalizeQueueURL(incoming.extraction?.finalURL)
  ].filter(Boolean));
  if (!targets.size) return null;
  return articles.find((existing) => {
    if (!existing || existing.id === incoming.id) return false;
    const keys = [
      normalizeQueueURL(existing.url),
      normalizeQueueURL(existing.originalURL),
      normalizeQueueURL(existing.extraction?.finalURL)
    ].filter(Boolean);
    return keys.some((k) => targets.has(k));
  }) || null;
}

export function moveItem(list, fromIndex, toIndex) {
  if (!Array.isArray(list) || fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) {
    return [...(list || [])];
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function safeRecordURL(value) {
  const text = String(value || '').trim();
  if (/^file:\/\/\/[^\\\x00-\x1f]+$/.test(text)) return text;
  try {
    const u = new URL(text);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return '';
    return u.href;
  } catch {
    return '';
  }
}

function sanitizeAssets(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (!value || typeof value !== 'object') continue;
    if (!VALID_ASSET_TYPES.has(value.type)) continue;
    if (typeof value.base64 !== 'string' || !value.base64.length || /[^A-Za-z0-9+/=\s]/.test(value.base64)) continue;
    out[key] = { type: value.type, base64: value.base64 };
  }
  return out;
}

function sanitizeArticleRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const title = String(raw.title || '').trim().slice(0, 300);
  const html = typeof raw.html === 'string' ? raw.html : '';
  const url = safeRecordURL(raw.url);
  if (!title || !html || !url) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() && raw.id.length <= 128 ? raw.id.trim() : crypto.randomUUID();
  const originalURL = safeRecordURL(raw.originalURL) || url;
  const savedAt = typeof raw.savedAt === 'number' && Number.isFinite(raw.savedAt) ? raw.savedAt : Date.now();
  const words = typeof raw.words === 'number' && Number.isFinite(raw.words) && raw.words >= 0 ? Math.round(raw.words) : 0;
  const warnings = Array.isArray(raw.warnings) ? raw.warnings.filter((w) => typeof w === 'string').slice(0, 50) : [];
  const extraction = raw.extraction && typeof raw.extraction === 'object' && !Array.isArray(raw.extraction)
    ? {
        mode: typeof raw.extraction.mode === 'string' ? raw.extraction.mode : 'backup',
        extractor: typeof raw.extraction.extractor === 'string' ? raw.extraction.extractor : 'backup',
        status: typeof raw.extraction.status === 'string' ? raw.extraction.status : 'extracted',
        completeVerified: Boolean(raw.extraction.completeVerified),
        ...(raw.extraction.chapters ? { chapters: true } : {}),
        ...(safeRecordURL(raw.extraction.finalURL) ? { finalURL: safeRecordURL(raw.extraction.finalURL) } : {})
      }
    : { mode: 'backup', extractor: 'backup', status: 'extracted', completeVerified: false };
  return {
    id,
    title,
    author: typeof raw.author === 'string' ? raw.author.slice(0, 200) : '',
    site: typeof raw.site === 'string' ? raw.site.slice(0, 200) : '',
    published: typeof raw.published === 'string' ? raw.published.slice(0, 80) : '',
    url,
    originalURL,
    html,
    lang: typeof raw.lang === 'string' && /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(raw.lang) ? raw.lang : 'und',
    dir: raw.dir === 'rtl' ? 'rtl' : 'ltr',
    savedAt,
    words,
    warnings,
    assets: sanitizeAssets(raw.assets),
    extraction
  };
}

export function serializeQueueBackup(articles, preferences) {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    preferences: sanitizePreferences(preferences),
    articles: (articles || []).map(sanitizeArticleRecord).filter(Boolean)
  }, null, 2);
}

export function parseQueueBackup(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) throw new Error('The backup file is empty.');
  if (rawText.length > MAX_BACKUP_BYTES) throw new Error('The backup file exceeds the 100 MiB size limit.');
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('The backup file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.format !== BACKUP_FORMAT || parsed.version !== BACKUP_VERSION || !Array.isArray(parsed.articles)) {
    throw new Error('This file is not a supported PageLeaf backup.');
  }
  const articles = parsed.articles.map(sanitizeArticleRecord).filter(Boolean);
  const skipped = parsed.articles.length - articles.length;
  const preferences = parsed.preferences ? sanitizePreferences(parsed.preferences) : null;
  return { articles, skipped, preferences };
}

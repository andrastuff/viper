// ============================================================
// WEB TARGET DETECTION
// ============================================================
// Deteksi URL atau DOMAIN TELANJANG dari teks bebas, lalu normalisasi ke URL https.
// Dipakai untuk: (1) routing → boost skill web_crawling, (2) ekstraksi param `url`.
//
// Sengaja TLD-aware + blocklist ekstensi-file agar TIDAK false-positive pada
// "data.json", "index.ts", "3.14", "dll.", atau domain email "user@foo.com".
// ============================================================

// Ekstensi file umum (dev + dokumen + media) — JANGAN dianggap domain.
const FILE_EXT = new Set([
  'json', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'csv', 'xlsx', 'xls', 'png', 'jpg', 'jpeg',
  'gif', 'svg', 'webp', 'ico', 'pdf', 'md', 'txt', 'html', 'htm', 'css', 'scss', 'xml', 'yml',
  'yaml', 'env', 'sh', 'py', 'java', 'go', 'rs', 'rb', 'php', 'sql', 'zip', 'gz', 'tar', 'doc',
  'docx', 'ppt', 'pptx', 'mp3', 'mp4', 'mov', 'avi', 'lock', 'log', 'conf', 'ini', 'toml',
]);

// gTLD/ccTLD umum yang sering diketik user. (ccTLD 2-huruf lain diterima generik di bawah.)
const COMMON_TLD = new Set([
  'com', 'net', 'org', 'io', 'co', 'ai', 'app', 'dev', 'xyz', 'info', 'biz', 'tv', 'gov',
  'edu', 'mil', 'int', 'asia', 'online', 'site', 'tech', 'store', 'shop', 'cloud', 'live',
  'news', 'blog', 'space', 'world', 'media', 'agency', 'studio', 'digital', 'global', 'group',
]);

function cleanUrl(raw: string): string {
  // Buang tanda baca penutup yang ikut tertangkap.
  return raw.replace(/[)\].,;:'"!?]+$/g, '');
}

/** Apakah TLD masuk akal sebagai domain (bukan ekstensi file / angka)? */
function isPlausibleTld(tld: string): boolean {
  if (FILE_EXT.has(tld)) return false;
  if (COMMON_TLD.has(tld)) return true;
  // ccTLD generik: 2 huruf (id, sg, uk, us, jp, ...) — file-ext 2 huruf sudah disaring di atas.
  return tld.length === 2 && /^[a-z]+$/.test(tld);
}

/**
 * Kembalikan target web pertama dalam teks sebagai URL https ternormalisasi, atau null.
 * Mendukung: "https://foo.com/x", "www.foo.io", "sevaqu.com", "foo.co.id/path".
 */
export function detectWebTarget(text: string): string | null {
  const input = String(text || '');
  if (!input) return null;

  // 1) URL ber-skema → langsung pakai.
  const scheme = input.match(/https?:\/\/[^\s]+/i);
  if (scheme) return cleanUrl(scheme[0]);

  // 2) Domain telanjang: label(.label)+ + TLD, opsional path. Word-boundary di depan.
  const re = /(^|[^a-z0-9@._-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(\/[^\s]*)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const host = m[2].toLowerCase();
    const path = m[3] || '';
    const labels = host.split('.');
    const tld = labels[labels.length - 1];

    if (!isPlausibleTld(tld)) continue;
    if (labels.every(l => /^\d+$/.test(l))) continue; // "3.14", "192.168" → bukan domain
    if (labels.some(l => l.length === 0)) continue;

    return `https://${cleanUrl(host + path)}`;
  }
  return null;
}

/** Versi boolean ringan untuk sinyal routing. */
export function hasWebTarget(text: string): boolean {
  return detectWebTarget(text) !== null;
}

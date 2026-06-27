// ============================================================
// tool-relevance.util — pemecah-seri (tiebreak) leksikal antar-tool
// ============================================================
// Saat satu intent vektor (mis. "utilities") memetakan BANYAK tool (get_weather + get_time),
// skor cosine intent disalin identik ke setiap tool → SERI. Tanpa pemecah seri, pilihan "tool
// teratas" jadi arbitrer (urutan map), sehingga "sekarang jam berapa?" bisa salah → get_weather.
//
// Pemecah seri ini GENERIK & bukan hardcode domain: ia hanya membaca IDENTITAS tool yang
// dideklarasikan tool itu sendiri (slug/nama/tags/deskripsi/routingExamples) lalu mengukur
// tumpang-tindih token dengan query. Tool yang kata-kunci deklaratifnya paling cocok dengan
// query menang. Bonusnya kecil (cap) — hanya memecah seri, tak pernah menutup gap antar-intent.

const STOPWORDS = new Set([
  // ID
  'di', 'ke', 'dari', 'yang', 'untuk', 'dan', 'atau', 'apa', 'adalah', 'ini', 'itu',
  'saya', 'kamu', 'anda', 'tolong', 'coba', 'mohon', 'sekarang', 'berapa', 'kah',
  // EN
  'the', 'a', 'an', 'is', 'are', 'what', 'please', 'get', 'show', 'me', 'my', 'of', 'to', 'in', 'on'
]);

/** Tokenisasi generik: lowercase, pisah pemisah, buang simbol & stopword, sisakan token >=2 char. */
export function tokenizeRelevance(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[\/_\-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(token => token.length >= 2 && !STOPWORDS.has(token));
}

/** Himpunan token dari seluruh metadata deklaratif tool (identitas tool itu sendiri). */
export function toolSurfaceTokens(tool: any): Set<string> {
  const routingTexts = Array.isArray(tool?.routingExamples)
    ? tool.routingExamples.map((example: any) => example?.text).filter(Boolean)
    : [];
  const tags = Array.isArray(tool?.tags) ? tool.tags : [];
  const parts: string[] = [tool?.slug, tool?.name, tool?.description, ...tags, ...routingTexts]
    .filter(Boolean)
    .map(String);
  const tokens = new Set<string>();
  for (const part of parts) {
    for (const token of tokenizeRelevance(part)) tokens.add(token);
  }
  return tokens;
}

/** Jumlah token query yang juga muncul di identitas tool (0 = tak ada sinyal). */
export function queryToolOverlap(queryTokens: string[], tool: any): number {
  const surface = toolSurfaceTokens(tool);
  let overlap = 0;
  for (const token of new Set(queryTokens)) {
    if (surface.has(token)) overlap++;
  }
  return overlap;
}

/**
 * Bonus pemecah-seri kecil & ber-cap berdasarkan relevansi leksikal query↔tool.
 * Maks +0.03: cukup memecah seri (skor sama) tanpa pernah menutup selisih skor antar-intent
 * yang berbeda (>=0.05 sudah dianggap perbedaan nyata oleh planner).
 */
export function lexicalTiebreakBonus(queryTokens: string[], tool: any): number {
  if (queryTokens.length === 0) return 0;
  const overlap = queryToolOverlap(queryTokens, tool);
  return Math.min(0.03, overlap * 0.01);
}

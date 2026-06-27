// ============================================================
// FOLLOW-UP CLASSIFIER (C2)
// ============================================================
// Mengklasifikasi follow-up DALAM subjek aktif menjadi:
//   - 'meta'      : user bertanya tentang KEMAMPUAN ("kok kamu tahu?", "dari mana?")
//                   → dijelaskan di lapisan jawaban (C1)
//   - 'expansion' : user minta LEBIH ("apa lagi?", "yang lain?")
//                   → gali ulang kapabilitas pemilik data (C3)
//   - 'ambiguous' : tidak jelas → serahkan ke LLM scorer (C3)
//   - 'none'      : tidak ada subjek aktif → bukan urusan kapabilitas
//
// Deterministik hanya untuk PENANDA KONVERSASIONAL tertutup (sejenis boolean
// ya/tidak) — BUKAN pattern domain. Kasus ambigu diserahkan ke LLM.
// ============================================================

export type FollowupClass = 'meta' | 'expansion' | 'ambiguous' | 'none';

// Penanda "minta lebih" (closed set konversasional).
const EXPANSION_MARKERS = [
  'apa lagi', 'apalagi', 'ada lagi', 'adalagi',
  'yang lain', 'yang lainnya', 'lainnya', 'selain itu', 'selain ini',
  'selengkapnya', 'lebih lengkap', 'lebih banyak', 'lebih detail', 'lebih rinci',
  'what else', 'anything else', 'tell me more', 'more'
];

// Penanda "meta/penjelasan kemampuan" (closed set konversasional).
const META_MARKERS = [
  'kok tau', 'kok tahu', 'kok bisa tau', 'kok bisa tahu', 'kok kamu tahu', 'kok kamu tau',
  'kok anda tahu', 'kok anda tau', 'dari mana', 'darimana', 'dari mana kamu tahu',
  'bagaimana bisa', 'gimana bisa', 'bagaimana kamu tahu', 'gimana kamu tau',
  'kenapa tahu', 'kenapa tau', 'kenapa kamu tahu',
  'how do you know', 'how did you know', 'why do you know'
];

function normalize(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsAny(normalized: string, markers: string[]): boolean {
  return markers.some(marker => {
    const m = normalize(marker);
    return normalized === m || normalized.includes(m);
  });
}

/**
 * Klasifikasi follow-up. `hasActiveSubject` = ada `activeCapability`/`activeContext`
 * yang masih relevan. Tanpa subjek aktif → 'none' (bukan urusan kapabilitas).
 */
export function classifyFollowup(text: string, hasActiveSubject: boolean): FollowupClass {
  const n = normalize(text);
  if (!n) return 'none';
  if (!hasActiveSubject) return 'none';

  // Meta diperiksa dulu — "kok kamu tahu" lebih spesifik daripada penanda umum.
  if (containsAny(n, META_MARKERS)) return 'meta';
  if (containsAny(n, EXPANSION_MARKERS)) return 'expansion';

  return 'ambiguous';
}

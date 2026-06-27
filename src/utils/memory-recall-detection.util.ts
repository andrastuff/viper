// ============================================================
// EXPLICIT MEMORY-RECALL DETECTION (shared)
// ============================================================
// Deteksi frasa eksplisit "tanya apa yang saya tanyakan / riwayat percakapan".
// Dipakai bersama oleh ContinuationResolver (agar tidak ditelan continuation)
// dan PerceptionStage (agar deterministik route ke memory_recall, lepas dari
// ketergantungan SkillRouter threshold / LLM classifier yang bisa salah-label).
//
// Pola di sini SUDAH ada sebelumnya (dipindahkan dari continuation.resolver),
// bukan regex domain baru.
// ============================================================

const EXPLICIT_MEMORY_PATTERNS: RegExp[] = [
  /\bapa yang saya (tanyakan|tanya|bahas|bicarakan|obrolkan)\b/,
  /\bapa yang saya (perintahkan|minta|suruh)\b/,
  /\byang saya (perintahkan|minta|suruh)\b/,
  /\bperintah saya\b/,
  /\bapa saja yang saya (tanyakan|tanya|bahas|bicarakan|obrolkan)\b/,
  /\bsaya (tanya|bertanya|bahas|bicarakan|obrolkan) apa\b/,
  /\b(riwayat|history) (percakapan|chat|obrolan|pertanyaan|pembahasan)\b/,
  /\b(topik|pembahasan) terakhir\b/,
  /\bisi (memory|memori|ingatan)\b/,
  /\b(memory|memori|ingatan) (anda|kamu|saya)\b/,
  /\bapa yang (anda|kamu) (ingat|simpan)\b/,
  /\bapa yang (diingat|disimpan)\b/
];

function normalizeForMemoryGuard(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True jika teks adalah permintaan eksplisit untuk recall riwayat/memori percakapan. */
export function isExplicitMemoryRecallText(input: string): boolean {
  const normalized = normalizeForMemoryGuard(input);
  if (!normalized) return false;
  return EXPLICIT_MEMORY_PATTERNS.some(pattern => pattern.test(normalized));
}

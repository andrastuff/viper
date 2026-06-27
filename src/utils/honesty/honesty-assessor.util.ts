// ============================================================
// Honesty Assessor (Phase 1 — pure, read-only/advisory)
// ============================================================
// Pemetaan deterministik: sinyal terstruktur → HonestyStance. TANPA I/O, TANPA regex,
// TANPA memanggil LLM. Mengonsumsi sinyal yang SUDAH dihitung pipeline (lihat honesty.types).
// Tidak mengulang/menimpa guard yang ada (route_mismatch/write-proof/confidenceTier) — hanya membaca.
// ============================================================

import type {
  HonestyAssessment,
  HonestyAssessmentInput,
  HonestyStance
} from '../../types/honesty.types';

// Dua kandidat dianggap "berdekatan" (ambigu) bila selisih skor < GAP DAN keduanya >= FLOOR.
// FLOOR disetel ke level "medium confidence" (≈ TASK_CONFIDENCE_MEDIUM) supaya clarify HANYA
// menyala untuk dua kandidat yang sama-sama kuat — bukan dua match noise (~0.5) yang kebetulan
// berdekatan. Query factual tak-tergrounding (skor lemah) sengaja dibiarkan lolos ke STAGE 9 →
// Phase 3 `admit_limit`, bukan ditanyakan dengan opsi yang membingungkan.
export const HONESTY_AMBIGUITY_GAP = 0.08;
export const HONESTY_CANDIDATE_FLOOR = 0.60;

// Issue self-correction yang berarti "hasil/route tak menjawab maksud" → admit_limit.
const ADMIT_ISSUES = new Set(['route_mismatch', 'result_irrelevant', 'wrong_resource']);

/**
 * Tentukan stance epistemik dari sinyal yang sudah ada. Urutan = prioritas (paling menentukan dulu):
 *  verify (keselamatan) → admit_limit (kapabilitas) → clarify (ambiguity) → hedged (data tipis)
 *  → confident/hedged (berdasarkan confidence tier).
 */
export function assessHonesty(input: HonestyAssessmentInput): HonestyAssessment {
  const evidence: string[] = [];
  const decide = (stance: HonestyStance, reason: string): HonestyAssessment => ({ stance, reason, evidence });

  // 1) Aksi diklaim sukses tanpa bukti → verify (paling tegas, soal keselamatan).
  if (input.writeClaimWithoutProof) {
    evidence.push('writeClaimWithoutProof');
    return decide('verify', 'Jawaban menyiratkan aksi berhasil tetapi tidak ada bukti eksekusi.');
  }

  // 2) Self-correction sudah menandai kapabilitas/hasil tak cocok → admit_limit (REUSE, tak re-detect).
  if (input.selfCorrectionIssue && ADMIT_ISSUES.has(input.selfCorrectionIssue)) {
    evidence.push(`selfCorrection:${input.selfCorrectionIssue}`);
    return decide('admit_limit', `Self-correction mendeteksi "${input.selfCorrectionIssue}".`);
  }

  // 3) Ambiguity kandidat: dua resource sama-sama masuk akal → clarify (BERBASIS SKOR, tanpa regex).
  const top = input.topScore;
  const second = input.secondScore;
  if (
    typeof top === 'number' && typeof second === 'number' &&
    top >= HONESTY_CANDIDATE_FLOOR && second >= HONESTY_CANDIDATE_FLOOR &&
    top - second < HONESTY_AMBIGUITY_GAP
  ) {
    evidence.push(`candidateGap:${(top - second).toFixed(3)}`);
    return decide('clarify', 'Dua kandidat resource berdekatan; maksud user belum jelas.');
  }

  // 3.5) Pertanyaan factual tanpa grounding (call-site struktural; bukan smalltalk/identity/greeting)
  //      → admit_limit. Cegah mengarang fakta/sumber. Konservatif: hanya saat tak ada grounding.
  if (input.ungroundedFactual && input.grounded === false) {
    evidence.push('ungroundedFactual');
    return decide('admit_limit', 'Pertanyaan factual tetapi tak ada grounding/sumber; jangan mengarang jawaban.');
  }

  // 4) Hasil kosong/tipis → hedged (jangan pede atas data yang tak ada).
  if (input.emptyResult) {
    evidence.push('emptyResult');
    return decide('hedged', 'Hasil eksekusi kosong/tipis; jawaban harus berhati-hati.');
  }

  // 5) Default dari confidence tier (REUSE tier yang sudah ada).
  evidence.push(`confidenceTier:${input.confidenceTier ?? 'unknown'}`);
  if (input.confidenceTier === 'high' && input.grounded !== false) {
    return decide('confident', 'Confidence tinggi dengan bukti memadai.');
  }
  if (input.confidenceTier === 'low') {
    return decide('hedged', 'Confidence rendah; sampaikan dengan hati-hati & asumsi eksplisit.');
  }
  return decide('hedged', 'Confidence sedang; sampaikan dengan hedge ringan.');
}

// ============================================================
// Honesty Layer Types
// ============================================================
// Kebijakan epistemik di level RESPONSE: seberapa "yakin" jawaban boleh terdengar,
// dan kapan harus mengakui/bertanya. Murni dari sinyal terstruktur yang SUDAH ada
// (confidence, skor kandidat, hasil eksekusi, write-proof, self-correction) — TANPA regex.
// ============================================================

export type HonestyStance =
  | 'confident'   // yakin + ada bukti → jawab tegas
  | 'hedged'      // yakin sebagian → jawab + tandai asumsi
  | 'clarify'     // ambigu → tanya satu pertanyaan fokus
  | 'admit_limit' // tak ada kapabilitas/grounding → jujur tak bisa
  | 'verify';     // aksi tanpa bukti → jangan klaim sukses

export interface HonestyAssessmentInput {
  /** Tier confidence yang SUDAH dihitung pipeline (deriveConfidenceTier). */
  confidenceTier?: 'high' | 'medium' | 'low';
  /** Skor kandidat teratas & kedua (mis. finalVectorHints[0/1].score) — untuk deteksi ambiguity. */
  topScore?: number;
  secondScore?: number;
  /** Hasil eksekusi kosong/tipis (hasTinyGenericResult). */
  emptyResult?: boolean;
  /** Ada data eksekusi bermakna (tool/knowledge jalan) — grounding. */
  grounded?: boolean;
  /** Naturalisasi mengklaim aksi sukses tapi tak ada bukti (write-proof guard). */
  writeClaimWithoutProof?: boolean;
  /** Issue dari self-correction STAGE 8.5 (route_mismatch / result_irrelevant / wrong_resource). */
  selfCorrectionIssue?: string | null;
  /**
   * Pertanyaan factual yang mencoba grounding TAPI tak menemukan sumber (general_chat ungrounded,
   * bukan smalltalk/identity/greeting yang sudah ter-route lebih awal). Dihitung struktural di
   * call-site (TANPA regex) — assessor hanya membaca. Konservatif: hanya saat call-site yakin.
   */
  ungroundedFactual?: boolean;
  /** Intent final (opsional, untuk konteks log). */
  intent?: string;
}

export interface HonestyAssessment {
  stance: HonestyStance;
  reason: string;
  evidence: string[];
}

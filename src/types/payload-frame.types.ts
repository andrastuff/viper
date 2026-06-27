// ============================================================
// PayloadFrame — pemisahan "object/payload" vs "subject/instruction"
// ============================================================
// Saat 1 query berisi instruksi + lampiran besar (CSV/kode/JSON/log/dokumen), PayloadExtractor
// memisahkan apa yang user BERI (payload.content) dari apa yang user MINTA (instruction).
// Understanding & Planner hanya menalar `instruction`; payload diakses eksekusi via `payload.ref`.
//
// SENGAJA MINIMAL: tidak ada type/category/confidence/intent/resourceHint. Extractor BUKAN router.
// Field tambahan = duplikasi reasoning = sumber inkonsistensi routing (dihindari).
// ============================================================

export interface PayloadFrame {
  /** Teks yang diteruskan ke Understanding/Planner (tanpa konten payload). */
  instruction: string;
  hasPayload: boolean;
  payload?: {
    /** Id internal untuk dirujuk tahap eksekusi (mis. "payload_<uuid>"). */
    ref: string;
    /** Konten lampiran mentah — TIDAK masuk prompt Understanding. */
    content: string;
  };
}

/** Hasil detektor deterministik: hanya memutuskan PERLU ekstraksi, bukan cara memisah. */
export interface PayloadNeedDetection {
  needExtraction: boolean;
  /** Petunjuk struktur untuk fast-path/telemetry — BUKAN keputusan routing. */
  hint: 'code' | 'csv' | 'json' | 'log' | 'bulk' | null;
}

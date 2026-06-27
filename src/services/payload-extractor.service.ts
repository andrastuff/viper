// ============================================================
// PayloadExtractorService — pisahkan instruksi (subject) dari lampiran (object)
// ============================================================
// HYBRID: (1) detektor deterministik memutuskan apakah ekstraksi perlu; (2a) untuk payload
// berdelimiter JELAS (code fence / blok CSV / blok JSON) → ekstraksi DETERMINISTIK (gratis);
// (2b) campuran prosa+data ambigu → LLM splitter (gated). Gagal apa pun → fallback aman:
// { instruction: input, hasPayload:false } = persis perilaku tanpa extractor (zero-regresi).
//
// Extractor BUKAN router: tidak pernah memilih skill/tool/knowledge/resource/action.
// ============================================================

import { randomUUID } from 'node:crypto';
import { appLogger } from '../utils/logger.util';
import { openAiService } from './llm/openAi.service';
import { config } from '../config';
import type { PayloadFrame, PayloadNeedDetection } from '../types/payload-frame.types';

// Ambang konservatif — hindari false-positive pada prosa normal.
const BULK_MIN_CHARS = 400;
const BULK_MIN_NEWLINES = 4;
const CSV_MIN_ROWS = 3;
// Instruksi sisa minimal agar ekstraksi bermakna (kalau tak ada instruksi, tak ada yang dirutekan).
const MIN_INSTRUCTION_CHARS = 2;

class PayloadExtractorService {
  /**
   * Deterministik: apakah input PERLU dipisah? Tidak memutuskan cara memisah.
   */
  detectNeed(text: string): PayloadNeedDetection {
    const raw = String(text || '');
    if (!raw.trim()) return { needExtraction: false, hint: null };

    if (this.hasCodeFence(raw)) return { needExtraction: true, hint: 'code' };
    if (this.hasJsonBlock(raw)) return { needExtraction: true, hint: 'json' };
    if (this.hasCsvBlock(raw)) return { needExtraction: true, hint: 'csv' };
    if (this.hasLogPattern(raw)) return { needExtraction: true, hint: 'log' };

    const newlines = (raw.match(/\n/g) || []).length;
    if (raw.length >= BULK_MIN_CHARS && newlines >= BULK_MIN_NEWLINES) {
      return { needExtraction: true, hint: 'bulk' };
    }

    return { needExtraction: false, hint: null };
  }

  /**
   * Orkestrasi ekstraksi. Fase 0/2: deterministik dulu; LLM splitter (Fase 1) di-inject lewat
   * `llmSplit` opsional agar service ini bisa diuji tanpa LLM. Tanpa llmSplit → fallback aman.
   */
  async extract(
    text: string,
    llmSplit?: (input: string) => Promise<{ instruction: string; content: string } | null>
  ): Promise<PayloadFrame> {
    const raw = String(text || '');
    const fallback: PayloadFrame = { instruction: raw, hasPayload: false };

    const need = this.detectNeed(raw);
    if (!need.needExtraction) return fallback;

    // (2a) Ekstraksi deterministik untuk delimiter jelas.
    const deterministic = this.tryDeterministicExtract(raw, need.hint);
    if (deterministic) return deterministic;

    // (2b) Ambigu → LLM splitter bila tersedia.
    if (llmSplit) {
      try {
        const split = await llmSplit(raw);
        const built = this.buildFrameFromSplit(raw, split);
        if (built) return built;
      } catch (error) {
        appLogger.debug('[PayloadExtractor] LLM split failed, fallback', {
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }

    return fallback;
  }

  /**
   * Konvensi pipeline: ekstrak dengan LLM splitter bawaan untuk kasus ambigu. Deterministik tetap
   * diutamakan; LLM hanya jalan bila delimiter tidak jelas. Aman dipanggil untuk semua query —
   * detektor deterministik menahan query normal agar tak menyentuh LLM.
   */
  async extractForPipeline(text: string): Promise<PayloadFrame> {
    return this.extract(text, input => this.runLlmSplit(input));
  }

  /**
   * LLM splitter SEMPIT: hanya pisahkan instruction vs content. Tanpa reasoning/routing/resource.
   * Prompt menekankan "JANGAN memilih tool/skill/aksi". Gagal/aneh → null (caller fallback aman).
   */
  async runLlmSplit(text: string): Promise<{ instruction: string; content: string } | null> {
    const prompt = [
      'Tugas: PISAHKAN sebuah pesan menjadi dua bagian saja. JANGAN menalar maksud, JANGAN memilih',
      'tool/skill/aksi, JANGAN menjelaskan. Hanya pisahkan:',
      '- "instruction": kalimat perintah/permintaan singkat dari user (apa yang user MINTA).',
      '- "content": lampiran/data/teks yang user TEMPELKAN (apa yang user BERI: data, kode, log, dokumen).',
      'Aturan:',
      '- Jika tidak ada lampiran, "content" = "" (string kosong).',
      '- Jangan mengubah/merangkum isi content; salin apa adanya.',
      '- Jangan menambah field lain. Balas JSON murni: {"instruction": "...", "content": "..."}',
      '',
      `Pesan:\n"""\n${text.slice(0, 8000)}\n"""`
    ].join('\n');

    try {
      const raw = await openAiService.generateJson(
        prompt,
        { temperature: 0, num_predict: 1200 },
        config.understanding.model || undefined
      );
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start < 0 || end <= start) return null;
      const parsed = JSON.parse(raw.slice(start, end + 1));
      if (typeof parsed?.instruction !== 'string') return null;
      return { instruction: parsed.instruction, content: typeof parsed.content === 'string' ? parsed.content : '' };
    } catch (error) {
      appLogger.debug('[PayloadExtractor] runLlmSplit failed', {
        error: error instanceof Error ? error.message : String(error)
      });
      return null;
    }
  }

  /** Ekstraksi deterministik untuk payload berdelimiter jelas. Null bila tak yakin. */
  tryDeterministicExtract(text: string, hint: PayloadNeedDetection['hint']): PayloadFrame | null {
    if (hint === 'code') return this.extractByRegexBlock(text, /```[\s\S]*?```/g, content =>
      content.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim()
    );
    if (hint === 'json') {
      const block = this.findJsonBlock(text);
      if (block) return this.buildFrameFromBlock(text, block, block.trim());
    }
    if (hint === 'csv') {
      const block = this.findCsvBlock(text);
      if (block) return this.buildFrameFromBlock(text, block, block.trim());
    }
    // log/bulk: tak berdelimiter jelas → biarkan LLM yang memisah.
    return null;
  }

  // ── Detektor struktur ────────────────────────────────────────

  private hasCodeFence(text: string): boolean {
    return /```[\s\S]*?```/.test(text);
  }

  private hasJsonBlock(text: string): boolean {
    return !!this.findJsonBlock(text);
  }

  private hasCsvBlock(text: string): boolean {
    return !!this.findCsvBlock(text);
  }

  private hasLogPattern(text: string): boolean {
    const stackLines = (text.match(/^\s*at\s+.+\(.+\)\s*$/gm) || []).length;
    const isoTs = (text.match(/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/g) || []).length;
    const errLines = (text.match(/\b(error|exception|stack trace|traceback)\b/gi) || []).length;
    return stackLines >= 2 || isoTs >= 3 || (errLines >= 1 && stackLines >= 1);
  }

  // ── Pencari blok ─────────────────────────────────────────────

  /** Blok JSON multi-baris kontigu ({...} atau [...]) yang seimbang. */
  private findJsonBlock(text: string): string | null {
    const match = text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (!match) return null;
    const block = match[0];
    if (!block.includes('\n')) return null; // satu baris pendek → bukan payload
    try {
      JSON.parse(block);
      return block;
    } catch {
      return null; // bukan JSON valid → jangan paksa ekstrak deterministik
    }
  }

  /** Blok kontigu ≥3 baris berpola CSV (jumlah koma konsisten ≥1). */
  private findCsvBlock(text: string): string | null {
    const lines = text.split('\n');
    let best: string[] = [];
    let current: string[] = [];
    let expectedCommas = -1;

    const flush = () => {
      if (current.length >= CSV_MIN_ROWS && current.length > best.length) best = [...current];
      current = [];
      expectedCommas = -1;
    };

    for (const line of lines) {
      const commas = (line.match(/,/g) || []).length;
      if (commas >= 1 && line.trim()) {
        if (expectedCommas === -1) expectedCommas = commas;
        // toleransi ±0: kolom harus konsisten agar yakin ini tabel
        if (commas === expectedCommas) {
          current.push(line);
          continue;
        }
      }
      flush();
    }
    flush();

    return best.length >= CSV_MIN_ROWS ? best.join('\n') : null;
  }

  // ── Builder frame ────────────────────────────────────────────

  private extractByRegexBlock(
    text: string,
    pattern: RegExp,
    normalizeContent: (raw: string) => string
  ): PayloadFrame | null {
    const blocks = text.match(pattern);
    if (!blocks || blocks.length === 0) return null;

    const content = blocks.map(normalizeContent).filter(Boolean).join('\n\n');
    const instruction = text.replace(pattern, ' ').replace(/\s+/g, ' ').trim();
    if (content.length === 0 || instruction.length < MIN_INSTRUCTION_CHARS) return null;

    return this.makeFrame(instruction, content);
  }

  private buildFrameFromBlock(text: string, block: string, content: string): PayloadFrame | null {
    const instruction = text.replace(block, ' ').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    if (content.length === 0 || instruction.length < MIN_INSTRUCTION_CHARS) return null;
    return this.makeFrame(instruction, content);
  }

  private buildFrameFromSplit(
    original: string,
    split: { instruction: string; content: string } | null
  ): PayloadFrame | null {
    if (!split) return null;
    const instruction = String(split.instruction || '').trim();
    const content = String(split.content || '').trim();
    // LLM harus benar-benar memisah: instruksi ada, konten ada & lebih pendek dari original.
    if (instruction.length < MIN_INSTRUCTION_CHARS || content.length === 0) return null;
    if (content.length >= original.length) return null;
    return this.makeFrame(instruction, content);
  }

  private makeFrame(instruction: string, content: string): PayloadFrame {
    return {
      instruction,
      hasPayload: true,
      payload: { ref: `payload_${randomUUID()}`, content }
    };
  }
}

export const payloadExtractorService = new PayloadExtractorService();

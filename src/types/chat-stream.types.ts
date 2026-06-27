// ============================================================
// Chat Stream Types (Viper Streaming Response — Phase 1)
// ============================================================
// Kontrak event streaming. Opt-in via input.stream === true. Final response tetap
// authoritative; event progress hanya membuat UI terasa hidup. Offer/clarification tetap
// dikirim sebagai structured metadata (lihat event `contract`), bukan token text.
// ============================================================

export type ChatStreamStage =
  | 'routing'
  | 'planning'
  | 'execution'
  | 'naturalization'
  | 'finalizing';

export type ChatStreamEvent =
  | { type: 'stream_started'; requestId: string; messageId?: string; timestamp: number }
  | { type: 'status'; requestId: string; text: string; stage?: ChatStreamStage; timestamp: number }
  // "Thinking" — jejak penalaran VIPER (apa yang dipahami + rencana) untuk ditampilkan UI
  // sebelum jawaban, seperti panel thinking di chat app. Bersifat progress/observability;
  // jawaban final tetap authoritative (lihat `token`/`contract`/`final`).
  | { type: 'reasoning'; requestId: string; text: string; stage?: ChatStreamStage; timestamp: number }
  | { type: 'tool_started'; requestId: string; tool: string; label?: string; timestamp: number }
  | {
      type: 'tool_finished';
      requestId: string;
      tool: string;
      label?: string;
      ok: boolean;
      summary?: string;
      timestamp: number;
    }
  | { type: 'token'; requestId: string; text: string; timestamp: number }
  | {
      type: 'contract';
      requestId: string;
      answer?: string;
      clarificationOptions?: unknown;
      footerOffer?: unknown;
      timestamp: number;
    }
  | { type: 'final'; requestId: string; response: unknown; timestamp: number }
  | { type: 'error'; requestId: string; text: string; recoverable: boolean; timestamp: number };

/** Helper: Omit yang menyebar ke setiap anggota union (agar discriminant `type` tetap utuh). */
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

/**
 * Event yang dikirim caller ke `streamContext.emit` — TANPA `requestId`/`timestamp`.
 * Keduanya diisi otomatis oleh context supaya pemanggil ringkas & tidak salah requestId.
 */
export type ChatStreamEventInput = DistributiveOmit<ChatStreamEvent, 'requestId' | 'timestamp'>;

/**
 * Konteks streaming yang diteruskan dari route → pipeline → execution/naturalization.
 * `emit` adalah closure ke koneksi WS spesifik; no-op bila `stream=false` atau tak ada koneksi.
 */
export interface PipelineStreamContext {
  requestId: string;
  stream: boolean;
  emit(event: ChatStreamEventInput): void;
}

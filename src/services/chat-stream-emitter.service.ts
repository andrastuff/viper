// ============================================================
// Chat Stream Emitter Service (Viper Streaming Response — Phase 1)
// ============================================================
// Mengirim ChatStreamEvent ke koneksi WS aktif milik user. Memakai registry yang SAMA
// dengan notifier (chatWsService.broadcastToUser) — tidak membuat mekanisme baru.
// Semua operasi non-blocking & no-op-aman: tidak pernah melempar ke pemanggil pipeline.
// ============================================================

import { randomUUID } from 'crypto';
import { chatWsService } from './chat-ws.service';
import { appLogger } from '../utils/logger.util';
import type {
  ChatStreamEvent,
  ChatStreamEventInput,
  PipelineStreamContext
} from '../types/chat-stream.types';

/** Streaming aktif hanya bila input.stream === true (opt-in). */
export function isStreamingEnabled(input: { stream?: boolean } | null | undefined): boolean {
  return input?.stream === true;
}

class ChatStreamEmitterService {
  /**
   * Kirim satu event ke koneksi WS aktif milik user.
   * @returns true bila terkirim ke ≥1 koneksi; false bila tak ada koneksi / gagal (no-op).
   */
  emit(userId: string, appName: string, event: ChatStreamEvent): boolean {
    try {
      // chatWsService.broadcastToUser mengetik `type` sebagai WS_MESSAGE_TYPE (enum), tapi
      // payload-nya `[key:string]: any` dan hanya di-JSON.stringify ke client. Stream events
      // memakai `type` kustom (stream_started/status/token/…) yang aman dikirim sebagai string.
      const result = chatWsService.broadcastToUser(userId, event as any);
      return (result?.connectionsFound ?? 0) > 0;
    } catch (error) {
      appLogger.debug('[ChatStream] emit failed (non-blocking)', {
        userId,
        appName,
        type: event.type,
        error: error instanceof Error ? error.message : String(error)
      });
      return false;
    }
  }

  /**
   * Buat PipelineStreamContext yang menutup (closure) ke user/app + requestId tetap.
   * `emit` menjadi no-op bila `stream=false`. requestId di-generate bila kosong.
   */
  createStreamContext(opts: {
    userId: string;
    appName: string;
    stream: boolean;
    requestId?: string;
  }): PipelineStreamContext {
    const requestId = opts.requestId?.trim() || `req_${randomUUID()}`;
    const enabled = opts.stream === true;

    const emitFull = (event: ChatStreamEvent): boolean => this.emit(opts.userId, opts.appName, event);

    return {
      requestId,
      stream: enabled,
      emit: (event: ChatStreamEventInput): void => {
        if (!enabled) return;
        // Isi requestId + timestamp otomatis agar pemanggil ringkas & konsisten.
        emitFull({ ...(event as object), requestId, timestamp: Date.now() } as ChatStreamEvent);
      }
    };
  }
}

export const chatStreamEmitterService = new ChatStreamEmitterService();

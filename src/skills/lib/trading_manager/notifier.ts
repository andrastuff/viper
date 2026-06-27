// ============================================================
// TRADING MANAGER — NOTIFIER (Phase 7)
// ============================================================
// Push event background (goal hit / loss limit / stopped). Runner berjalan TANPA
// konteks request user, jadi event di-push lewat notifier (bukan return handler).
// Default best-effort: log; integrasi notification_manager/WS dilakukan saat runtime.
// Injectable agar runner dapat diuji tanpa efek samping.
// ============================================================

import type { TradingEvent } from './types';

export interface TradingNotifier {
  emit(event: TradingEvent): void;
}

/** Default: best-effort, tidak boleh meng-crash runner. */
export const defaultNotifier: TradingNotifier = {
  emit(event: TradingEvent): void {
    try {
      // Runtime: di sini bisa dipanggil notificationService/WS push.
      // Phase 7: log ringkas sebagai kontrak event.
      // eslint-disable-next-line no-console
      console.log(`[TradingNotifier] ${event.type} session=${event.sessionId}`, event.data ?? '');
    } catch {
      /* noop */
    }
  },
};

/** No-op untuk test. */
export const silentNotifier: TradingNotifier = { emit() { /* noop */ } };

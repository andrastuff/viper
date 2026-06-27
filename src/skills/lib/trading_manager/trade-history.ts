// ============================================================
// TRADING MANAGER — TRADE HISTORY & ADAPTIVE LEARNING (Tahap 3)
// ============================================================
// Catat hasil tiap trade tertutup, lalu sebelum entry analisa rugi beruntun:
// jika sisi yang sama (mis. LONG) rugi N kali berturut → sinyal "balik arah".
// MURNI & deterministik (testable). Dipakai dua arah: konteks LLM + safety flip.
// ============================================================

import type { AdaptiveAnalysis, Session, TradeResult, TradeSide } from './types';

const MAX_HISTORY = 50;
export const LOSS_STREAK_THRESHOLD = 2;

/** Catat hasil trade tertutup ke session (cap MAX_HISTORY). */
export function recordTradeOutcome(
  session: Session,
  r: { symbol: string; side: TradeSide; net: number; reason: string; closedAt?: number },
): void {
  if (!session.tradeHistory) session.tradeHistory = [];
  session.tradeHistory.push({
    symbol: r.symbol.toUpperCase(),
    side: r.side,
    net: r.net,
    reason: r.reason,
    closedAt: r.closedAt ?? Date.now(),
  });
  if (session.tradeHistory.length > MAX_HISTORY) {
    session.tradeHistory = session.tradeHistory.slice(-MAX_HISTORY);
  }
}

/**
 * Analisa rugi beruntun TERBARU untuk satu simbol (sisi sama).
 * Hanya menghitung deret rugi paling akhir; menang/sisi berbeda menghentikan hitungan.
 */
export function analyzeRecentOutcomes(
  history: TradeResult[] | undefined,
  symbol: string,
  threshold = LOSS_STREAK_THRESHOLD,
): AdaptiveAnalysis {
  const sym = symbol.toUpperCase();
  const h = (history ?? []).filter(t => t.symbol === sym);
  let streak = 0;
  let side: TradeSide | undefined;
  for (let i = h.length - 1; i >= 0; i--) {
    const t = h[i];
    if (t.net < 0 && (side === undefined || t.side === side)) {
      side = t.side;
      streak++;
    } else {
      break; // menang atau ganti sisi → stop
    }
  }
  const recommendFlip = streak >= threshold && side !== undefined;
  const note = streak >= threshold
    ? `${side} rugi ${streak}x beruntun di ${sym} → pertimbangkan arah berlawanan`
    : streak > 0
      ? `${side} rugi ${streak}x terakhir di ${sym}`
      : 'tidak ada rugi beruntun';
  return { lossStreak: streak, streakSide: side, recommendFlip, note };
}

export function flipSide(side: TradeSide): TradeSide {
  return side === 'LONG' ? 'SHORT' : 'LONG';
}

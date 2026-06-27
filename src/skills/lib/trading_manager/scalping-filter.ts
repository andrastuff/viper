// ============================================================
// TRADING MANAGER — SCALPING FILTER (15m, high-winrate)
// ============================================================
// Filter no-trade deterministik SEBELUM risk-manager menyetujui entry.
// stable  = selektif (winrate tinggi): tolak regime hot, RSI ekstrem, candle lebar.
// volatile = boleh hot tapi BUKAN lebih ceroboh: hanya RSI sangat ekstrem yang ditolak,
//            plus penalti keyakinan saat hot. MURNI & testable.
// ============================================================

import type { MarketMode, MarketSnapshot, TradeSide } from './types';

export interface ScalpingFilterInput {
  side: TradeSide;
  snapshot: MarketSnapshot;
  marketMode: MarketMode;
}

export interface ScalpingFilterDecision {
  ok: boolean;
  reason: string;
  confidencePenalty: number;
}

export function evaluateScalpingFilter(input: ScalpingFilterInput): ScalpingFilterDecision {
  const { side, snapshot, marketMode } = input;
  const rsi = snapshot.indicators.rsi ?? 50;
  const regime = snapshot.regime;
  const rangePct = regime?.lastCandleRangePct ?? 0;

  if (marketMode === 'stable') {
    if (regime?.mode === 'hot') return { ok: false, reason: `stable: regime hot (${regime.reason.join(',')})`, confidencePenalty: 0 };
    if (side === 'LONG' && rsi >= 68) return { ok: false, reason: `stable: RSI ${rsi.toFixed(0)} ≥68 (overbought)`, confidencePenalty: 0 };
    if (side === 'SHORT' && rsi <= 32) return { ok: false, reason: `stable: RSI ${rsi.toFixed(0)} ≤32 (oversold)`, confidencePenalty: 0 };
    if (rangePct >= 1.2) return { ok: false, reason: `stable: candle terlalu lebar (${rangePct.toFixed(2)}%)`, confidencePenalty: 0 };
    return { ok: true, reason: 'stable: kondisi bersih', confidencePenalty: 0 };
  }

  // volatile
  if (side === 'LONG' && rsi >= 78) return { ok: false, reason: `volatile: RSI ${rsi.toFixed(0)} ≥78 (ekstrem)`, confidencePenalty: 0 };
  if (side === 'SHORT' && rsi <= 22) return { ok: false, reason: `volatile: RSI ${rsi.toFixed(0)} ≤22 (ekstrem)`, confidencePenalty: 0 };
  const penalty = regime?.mode === 'hot' ? 0.03 : 0;
  return { ok: true, reason: `volatile: lolos${penalty ? ' (regime hot, penalti 0.03)' : ''}`, confidencePenalty: penalty };
}

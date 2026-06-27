// ============================================================
// TRADING MANAGER — PRE-FILTER (Phase 6)
// ============================================================
// Filter deterministik MURAH: hanya snapshot "menarik" yang diteruskan ke LLM.
// Membatasi biaya/latensi LLM. Tanpa LLM, tanpa jaringan.
// ============================================================

import type { MarketSnapshot } from './types';

export interface PrefilterResult {
  ok: boolean;
  reason?: string;
}

export function passesPrefilter(s: MarketSnapshot): PrefilterResult {
  if (s.candles.length < 20) return { ok: false, reason: 'insufficient_candles' };
  if (!(s.lastPrice > 0)) return { ok: false, reason: 'no_price' };
  const atr = s.indicators.atr ?? 0;
  if (!(atr > 0)) return { ok: false, reason: 'no_volatility' };
  // butuh volatilitas cukup: ATR ≥ 0.1% dari harga (pasar terlalu sepi → skip)
  if (atr / s.lastPrice < 0.001) return { ok: false, reason: 'too_quiet' };
  return { ok: true };
}

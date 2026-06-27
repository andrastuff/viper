// ============================================================
// TRADING MANAGER — MARKET SNAPSHOT (Phase 6)
// ============================================================
// Bangun snapshot pasar deterministik (OHLC + indikator) untuk dikirim ke LLM.
// Indikator MURNI (EMA/RSI/ATR) — testable tanpa jaringan.
// ============================================================

import type { Candle, MarketSnapshot, PositioningContext, MtfTrend, MarketRegime } from './types';

export function ema(values: number[], period: number): number {
  if (values.length === 0) return NaN;
  const k = 2 / (period + 1);
  let e = values[0];
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}

export function rsi(closes: number[], period = 14): number {
  if (closes.length < period + 1) return 50; // netral bila data kurang
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff; else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function atr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const window = trs.slice(-period);
  return window.reduce((a, b) => a + b, 0) / window.length;
}

/** Deteksi regime volatilitas 15m (deterministik) untuk filter scalping. */
export function detectMarketRegime(candles: Candle[], atrValue: number): MarketRegime {
  if (candles.length < 2) {
    return { mode: 'normal', atrPct: 0, lastCandleBodyPct: 0, lastCandleRangePct: 0, reason: ['insufficient_data'] };
  }
  const last = candles[candles.length - 1];
  const ref = last.open > 0 ? last.open : last.close;
  const lastClose = last.close > 0 ? last.close : ref;
  const atrPct = lastClose > 0 ? (atrValue / lastClose) * 100 : 0;
  const lastCandleBodyPct = ref > 0 ? (Math.abs(last.close - last.open) / ref) * 100 : 0;
  const lastCandleRangePct = ref > 0 ? ((last.high - last.low) / ref) * 100 : 0;

  const recent = candles.slice(-21, -1); // 20 candle sebelum yang terakhir
  const avgVol = recent.length ? recent.reduce((s, c) => s + c.volume, 0) / recent.length : 0;
  const volumeSpikeRatio = avgVol > 0 ? last.volume / avgVol : undefined;

  const reason: string[] = [];
  let mode: MarketRegime['mode'] = 'normal';
  if (atrPct >= 0.8) { mode = 'hot'; reason.push(`atrPct ${atrPct.toFixed(2)}≥0.8`); }
  else if (lastCandleRangePct >= 1.2) { mode = 'hot'; reason.push(`rangePct ${lastCandleRangePct.toFixed(2)}≥1.2`); }
  else if (volumeSpikeRatio != null && volumeSpikeRatio >= 2.5) { mode = 'hot'; reason.push(`volSpike ${volumeSpikeRatio.toFixed(2)}≥2.5`); }
  else if (atrPct <= 0.2 && (volumeSpikeRatio == null || volumeSpikeRatio <= 1.2)) { mode = 'calm'; reason.push(`atrPct ${atrPct.toFixed(2)}≤0.2`); }
  else { reason.push('normal'); }

  return { mode, atrPct, lastCandleBodyPct, lastCandleRangePct, volumeSpikeRatio, reason };
}

export interface BuildSnapshotInput {
  symbol: string;
  timeframe: string;
  candles: Candle[];
  lastPrice: number;
  markPrice: number;
  positioning?: PositioningContext; // Tahap 1: sentimen/posisi (opsional)
  mtf?: MtfTrend;                   // Tahap 2: tren TF tinggi (opsional)
}

export function buildSnapshot(input: BuildSnapshotInput): MarketSnapshot {
  const closes = input.candles.map(c => c.close);
  const atrValue = atr(input.candles);
  return {
    symbol: input.symbol,
    timeframe: input.timeframe,
    lastPrice: input.lastPrice,
    markPrice: input.markPrice,
    candles: input.candles.slice(-50), // window ringkas untuk prompt
    indicators: {
      ema: { '20': ema(closes, 20), '50': ema(closes, 50) },
      rsi: rsi(closes),
      atr: atrValue,
    },
    positioning: input.positioning,
    mtf: input.mtf,
    regime: detectMarketRegime(input.candles, atrValue),
    takenAt: Date.now(),
  };
}

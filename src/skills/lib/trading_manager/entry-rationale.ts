// ============================================================
// TRADING MANAGER — ENTRY RATIONALE (detail "kenapa open order")
// ============================================================
// Susun penjelasan lengkap di balik satu entry: arah/keyakinan, alasan strategi,
// indikator, tren TF tinggi, sentimen, catatan adaptif, dan parameter risiko.
// MURNI & testable. Hasilnya jadi order.reason + riskDecision.rationale → tampil
// saat user bertanya "kenapa kamu open?".
// ============================================================

import type { MarketSnapshot, TradeSignal } from './types';

export interface RationaleInput {
  snapshot: MarketSnapshot;
  signal: TradeSignal;      // SUDAH final (side/SL/TP/qty dari risk-manager)
  mtfReason?: string;       // hasil gate MTF
  adaptiveNote?: string;    // catatan pembelajaran (rugi beruntun / flip)
}

export function buildEntryRationale(input: RationaleInput): string[] {
  const { snapshot, signal } = input;
  const entry = signal.entryPrice ?? snapshot.lastPrice;
  const lines: string[] = [];

  lines.push(`Arah ${signal.side} • keyakinan ${Math.round(signal.confidence * 100)}%`);

  // Alasan strategi (dari LLM/strategi deterministik)
  for (const r of signal.rationale ?? []) lines.push(`Strategi: ${r}`);

  // Indikator harga
  const ind = snapshot.indicators;
  const ema20 = ind.ema?.['20'];
  const ema50 = ind.ema?.['50'];
  if (ema20 != null && ema50 != null) {
    lines.push(`Indikator: EMA20 ${ema20.toFixed(2)} ${ema20 >= ema50 ? '>' : '<'} EMA50 ${ema50.toFixed(2)} | RSI ${ind.rsi?.toFixed(0) ?? '-'} | ATR ${ind.atr?.toFixed(2) ?? '-'}`);
  }

  // Tren TF tinggi
  if (snapshot.mtf) {
    lines.push(`Tren TF tinggi: 5m=${snapshot.mtf.trendMid}, 15m=${snapshot.mtf.trendHigh}${input.mtfReason ? ` (${input.mtfReason})` : ''}`);
  }

  // Sentimen/posisi
  const p = snapshot.positioning;
  if (p) {
    const bits: string[] = [];
    if (p.fundingRate != null) bits.push(`funding ${(p.fundingRate * 100).toFixed(4)}%/8j`);
    if (p.openInterestChangePct != null) bits.push(`OIΔ ${p.openInterestChangePct >= 0 ? '+' : ''}${p.openInterestChangePct.toFixed(2)}%`);
    if (p.longShortAccountRatio != null) bits.push(`L/S ritel ${p.longShortAccountRatio.toFixed(2)}`);
    if (p.topTraderLongShortRatio != null) bits.push(`L/S top ${p.topTraderLongShortRatio.toFixed(2)}`);
    if (p.takerBuySellRatio != null) bits.push(`taker ${p.takerBuySellRatio.toFixed(2)}`);
    if (bits.length) lines.push(`Sentimen: ${bits.join(', ')}`);
  }

  // Catatan adaptif (pembelajaran)
  if (input.adaptiveNote) lines.push(`Adaptif: ${input.adaptiveNote}`);

  // Parameter risiko final
  const riskUSDT = Math.abs(entry - signal.stopLoss) * signal.quantity;
  const rewardUSDT = Math.abs(signal.takeProfit - entry) * signal.quantity;
  const rr = riskUSDT > 0 ? rewardUSDT / riskUSDT : 0;
  const stopPct = entry > 0 ? (Math.abs(entry - signal.stopLoss) / entry) * 100 : 0;
  lines.push(
    `Risk: entry ${entry.toFixed(2)}, SL ${signal.stopLoss.toFixed(2)} (${stopPct.toFixed(2)}%), ` +
    `TP ${signal.takeProfit.toFixed(2)}, qty ${signal.quantity}, lev ${signal.leverage}x, R:R ${rr.toFixed(2)}`,
  );

  return lines;
}

// ============================================================
// TRADING MANAGER — RISK MANAGER (Phase 5)
// ============================================================
// Penjaga uang. Mengubah usulan ADVISORY LLM (LlmSignal) menjadi TradeSignal
// FINAL yang aman — atau menolaknya. SEMUA angka uang (sizing, SL, TP) dihitung
// DI SINI secara deterministik. LLM TIDAK pernah menentukan angka uang.
//
// Hard guards (P5.1): max leverage, max notional, max concurrent, max trades/day.
// SL WAJIB (P5.2): tanpa SL valid → reject.
// ============================================================

import { RISK_DEFAULTS, type LlmSignal, type MarketMode, type OrderType, type RiskDecisionAudit, type Session, type StopReason, type TradeSignal } from './types';
import { checkStopConditions } from './pnl-monitor';

// ── Tuning per market mode (scalping) ──────────────────────
/** stable lebih selektif (winrate↑); volatile lebih longgar. */
export function confidenceThresholdFor(mode: MarketMode, aggression?: string): number {
  if (mode === 'volatile' && aggression === 'aggressive') return 0.40;
  return mode === 'volatile' ? 0.50 : 0.65;
}
/** Jarak SL berbasis ATR; volatile lebih lebar. */
export function atrStopMultiplierFor(mode: MarketMode): number { return mode === 'volatile' ? 2.0 : 1.5; }
/** Reward multiple (R) untuk TP; stable lebih dekat → winrate↑. */
export function rewardMultipleFor(mode: MarketMode, aggression?: string): number {
  if (mode === 'volatile' && aggression === 'aggressive') return 1.2;
  return mode === 'volatile' ? 1.5 : 1.3;
}
/** Pengali risiko per trade — semua mode pakai 1.0 (auto-scale dari goal sudah cukup). */
export function riskMultiplierFor(_mode: MarketMode, _aggression?: string): number {
  return 1.0;
}

/** Notional minimum default bursa (USD-M perp umumnya 5 USDT). Env override. */
const DEFAULT_MIN_NOTIONAL = Number(process.env.TRADING_MIN_NOTIONAL_USDT) || 5;

export type RejectReason =
  | 'no_signal'
  | 'low_confidence'
  | 'max_trades_reached'
  | 'max_concurrent'
  | 'no_valid_stop_loss'
  | 'invalid_size'
  | 'min_notional_exceeds_risk'
  | 'session_not_running';

export interface RiskDecision {
  approved: boolean;
  signal?: TradeSignal;      // hanya bila approved — FINAL & aman
  rejectReason?: RejectReason;
  detail?: string;
}

export interface EvaluateEntryInput {
  session: Session;
  llm: LlmSignal;
  symbol: string;
  price: number;             // harga acuan (mark/last)
  atr?: number;              // untuk jarak SL bila tak ada stopHint
  minNotionalUSDT?: number;  // notional minimum bursa utk simbol ini (default 5); per-simbol bila tersedia
}

/** Boleh buka posisi baru? (limit konkuren & jumlah trade). */
export function canOpenNewPosition(session: Session): { ok: boolean; reason?: RejectReason } {
  if (session.status !== 'running') return { ok: false, reason: 'session_not_running' };
  if (session.tradeCount >= session.risk.maxTradesPerDay) return { ok: false, reason: 'max_trades_reached' };
  if (session.positions.length >= session.risk.maxConcurrentPositions) return { ok: false, reason: 'max_concurrent' };
  return { ok: true };
}

/** Stop session? (target/loss/max-trades/expired). */
export function shouldStopSession(session: Session, now: number = Date.now()): StopReason | null {
  return checkStopConditions(session, now);
}

/**
 * Inti: usul LLM → TradeSignal final & aman, atau reject.
 * SL & quantity dihitung deterministik agar kerugian per trade ≤ riskPerTradeUSDT.
 */
export function evaluateEntry(input: EvaluateEntryInput): RiskDecision {
  const { session, llm, symbol, price, atr } = input;
  const risk = session.risk;
  const marketMode = risk.marketMode; // undefined = legacy
  const aggression = risk.entryAggression;
  // Tuning per mode; tanpa marketMode → angka legacy (kompatibel sesi/test lama).
  const confThreshold = marketMode ? confidenceThresholdFor(marketMode, aggression) : RISK_DEFAULTS.confidenceThreshold;
  const atrMult = marketMode ? atrStopMultiplierFor(marketMode) : 1.5;
  const rewardMult = marketMode ? rewardMultipleFor(marketMode, aggression) : 2.0;
  const riskMult = marketMode ? riskMultiplierFor(marketMode, aggression) : 1.0;

  if (llm.side === 'WAIT') return { approved: false, rejectReason: 'no_signal' };
  if (!(llm.confidence >= confThreshold)) {
    return { approved: false, rejectReason: 'low_confidence', detail: `confidence ${llm.confidence} < ${confThreshold}${marketMode ? ` (${marketMode}${aggression ? `/${aggression}` : ''})` : ''}` };
  }

  const limit = canOpenNewPosition(session);
  if (!limit.ok) return { approved: false, rejectReason: limit.reason };

  const side = llm.side; // LONG | SHORT
  if (!(price > 0)) return { approved: false, rejectReason: 'invalid_size', detail: 'harga tidak valid' };

  // ── Entry type & entry price ──
  const entryType: OrderType = llm.entryType ?? 'MARKET';
  let entryPrice: number;
  if (entryType === 'LIMIT' && llm.limitPriceHint != null && llm.limitPriceHint > 0) {
    if (side === 'LONG' && llm.limitPriceHint < price) {
      entryPrice = llm.limitPriceHint;  // beli di bawah harga pasar
    } else if (side === 'SHORT' && llm.limitPriceHint > price) {
      entryPrice = llm.limitPriceHint;  // jual di atas harga pasar
    } else {
      return { approved: false, rejectReason: 'invalid_size', detail: `LIMIT ${llm.limitPriceHint} tidak valid — harus ${side === 'LONG' ? '<' : '>'} ${price}` };
    }
  } else {
    entryPrice = price;
  }

  // ── Stop loss FINAL (deterministik) ──
  const slDistanceDefault = atr && atr > 0 ? atrMult * atr : entryPrice * 0.01; // 1% fallback
  let stopLoss: number;
  if (side === 'LONG') {
    // pakai hint hanya bila di sisi benar (di bawah harga entry) & jaraknya wajar
    stopLoss = (llm.stopHint != null && llm.stopHint > 0 && llm.stopHint < entryPrice)
      ? llm.stopHint
      : entryPrice - slDistanceDefault;
    // Guard: mencegah SL negatif pada token harga rendah dengan ATR besar vs entryPrice
    if (!(stopLoss > 0 && stopLoss < entryPrice)) return { approved: false, rejectReason: 'no_valid_stop_loss', detail: `LONG stopLoss=${stopLoss} tidak valid (entryPrice=${entryPrice})` };
  } else {
    stopLoss = (llm.stopHint != null && llm.stopHint > entryPrice)
      ? llm.stopHint
      : entryPrice + slDistanceDefault;
    if (!(stopLoss > entryPrice)) return { approved: false, rejectReason: 'no_valid_stop_loss' };
  }

  const riskPerUnit = Math.abs(entryPrice - stopLoss);
  if (!(riskPerUnit > 0)) return { approved: false, rejectReason: 'no_valid_stop_loss' };

  // ── Sizing FINAL: kerugian per trade ≤ riskPerTradeUSDT (×pengali mode) ──
  let quantity = (risk.riskPerTradeUSDT * riskMult) / riskPerUnit;
  // cap oleh max notional
  const maxQtyByNotional = risk.maxNotionalUSDT / entryPrice;
  quantity = Math.min(quantity, maxQtyByNotional);
  // pembulatan konservatif (8 desimal)
  quantity = Math.floor(quantity * 1e8) / 1e8;
  if (!(quantity > 0)) return { approved: false, rejectReason: 'invalid_size' };

  // ── Min-notional: bursa menolak order di bawah notional minimum (umumnya 5 USDT) ──
  // Disadari DI SINI (bukan diam-diam di eksekusi) agar risiko per-trade tetap terjaga.
  const sizingNotes: string[] = [];
  const minNotional = input.minNotionalUSDT ?? DEFAULT_MIN_NOTIONAL;
  if (minNotional > 0 && entryPrice * quantity < minNotional) {
    const bumpedQty = Math.ceil((minNotional / entryPrice) * 1e8) / 1e8; // ceil → notional ≥ minNotional
    const bumpedRisk = bumpedQty * riskPerUnit;
    // Satu trade TIDAK boleh berisiko melebihi batas rugi harian.
    if (bumpedRisk > risk.maxDailyLossUSDT) {
      return {
        approved: false, rejectReason: 'min_notional_exceeds_risk',
        detail: `min-notional ${minNotional} USDT memaksa risiko ${bumpedRisk.toFixed(2)} > max loss ${risk.maxDailyLossUSDT} USDT — simbol terlalu volatil untuk budget ini`,
      };
    }
    quantity = bumpedQty;
    sizingNotes.push(`Sizing: di-bump ke min-notional ${minNotional} USDT → risiko/trade ~${bumpedRisk.toFixed(2)} USDT (budget ${(risk.riskPerTradeUSDT * riskMult).toFixed(2)})`);
  }

  // ── Take profit (R:R 2:1, atau hint valid) ──
  const fixedRewardDistance = risk.takeProfitPerTradeUSDT && risk.takeProfitPerTradeUSDT > 0
    ? risk.takeProfitPerTradeUSDT / quantity
    : null;
  const tpDistance = fixedRewardDistance ?? (rewardMult * riskPerUnit);
  let takeProfit: number;
  if (side === 'LONG') {
    takeProfit = fixedRewardDistance
      ? entryPrice + fixedRewardDistance
      : (llm.takeProfitHint != null && llm.takeProfitHint > entryPrice) ? llm.takeProfitHint : entryPrice + tpDistance;
  } else {
    takeProfit = fixedRewardDistance
      ? entryPrice - fixedRewardDistance
      : (llm.takeProfitHint != null && llm.takeProfitHint > 0 && llm.takeProfitHint < entryPrice) ? llm.takeProfitHint : entryPrice - tpDistance;
    // Guard: mencegah TP negatif pada token harga rendah dengan ATR besar vs entryPrice
    if (!(takeProfit > 0 && takeProfit < entryPrice)) return { approved: false, rejectReason: 'invalid_size', detail: `SHORT takeProfit=${takeProfit} tidak valid (entryPrice=${entryPrice})` };
  }

  const leverage = Math.min(risk.maxLeverage, RISK_DEFAULTS.maxLeverage);

  // ── Partial take-profit (scale out) ──
  let partialTakeProfits: { price: number; closeFraction: number }[] | undefined;
  const ptp = risk.partialTakeProfit;
  if (ptp?.enabled && ptp.levels.length > 0) {
    const totalFraction = ptp.levels.reduce((s, l) => s + l.closeFraction, 0);
    if (totalFraction <= 1) {
      partialTakeProfits = ptp.levels.map(l => ({
        price: side === 'LONG' ? entryPrice + l.rMultiple * riskPerUnit : entryPrice - l.rMultiple * riskPerUnit,
        closeFraction: l.closeFraction,
      })).filter(l => l.price > 0); // guard minimal
    }
  }

  const signal: TradeSignal = {
    symbol,
    side,
    entryType,
    entryPrice,
    stopLoss,
    takeProfit,
    quantity,
    leverage,
    confidence: llm.confidence,
    rationale: [...(llm.rationale || []), ...sizingNotes],
    partialTakeProfits,
  };

  return { approved: true, signal };
}

export function buildRiskDecisionAudit(signal: TradeSignal, fillPrice?: number, createdAt = Date.now()): RiskDecisionAudit {
  const entryPrice = fillPrice && fillPrice > 0 ? fillPrice : signal.entryPrice || 0;
  const riskPerUnit = Math.abs(entryPrice - signal.stopLoss);
  const rewardPerUnit = Math.abs(signal.takeProfit - entryPrice);
  const riskUSDT = riskPerUnit * signal.quantity;
  const rewardUSDT = rewardPerUnit * signal.quantity;
  const notionalUSDT = entryPrice * signal.quantity;

  return {
    source: 'risk_manager',
    approved: true,
    symbol: signal.symbol,
    side: signal.side,
    confidence: signal.confidence,
    entryPrice,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    quantity: signal.quantity,
    leverage: signal.leverage,
    riskPerUnit,
    riskUSDT,
    rewardUSDT,
    riskRewardRatio: riskUSDT > 0 ? rewardUSDT / riskUSDT : 0,
    notionalUSDT,
    stopDistancePct: entryPrice > 0 ? (riskPerUnit / entryPrice) * 100 : 0,
    takeProfitDistancePct: entryPrice > 0 ? (rewardPerUnit / entryPrice) * 100 : 0,
    rationale: signal.rationale || [],
    createdAt,
  };
}

/** Apakah harus pause karena feed stale (P5.4)? */
export function shouldPauseForStaleFeed(symbols: string[], isStale: (symbol: string) => boolean): boolean {
  // pause bila SEMUA simbol aktif stale (feed mati total)
  return symbols.length > 0 && symbols.every(s => isStale(s));
}

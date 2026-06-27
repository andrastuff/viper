// ============================================================
// TRADING MANAGER — TRAILING STOP (Breakeven + ATR Trail)
// ============================================================
// Pure deterministic logic: geser SL saat harga bergerak menguntungkan.
// Fase 1: breakeven — saat harga capai entry + breakevenAtR × riskPerUnit, SL → entry.
// Fase 2: ATR trailing — setelah trailAtR tercapai, SL mengikuti harga terbaik
//         dengan jarak trailAtrMult × ATR.
// MURNI & testable — state disimpan di Position.trailingStop.
// ============================================================

import type { Position, TrailingStopConfig, TrailingStopState } from './types';

export const TRAILING_DEFAULTS: TrailingStopConfig = {
  enabled: false,
  breakevenAtR: 0.5,
  trailAtR: 1.0,
  trailAtrMult: 2.0,
};

export interface TrailingResult {
  /** Stop loss baru (hanya berbeda bila trailing menggeser). */
  newStopLoss: number | null;
  /** State trailing yang sudah dimutasi. */
  state: TrailingStopState;
}

/**
 * Hitung SL trailing baru berdasarkan harga terbaru & ATR.
 * Hanya menggeser ke arah yang lebih aman (SL tidak pernah mundur).
 *
 * @param pos        posisi aktif (state trailing disimpan di pos.trailingStop)
 * @param price      harga terkini (last/mark)
 * @param atr        ATR terbaru (untuk jarak trailing fase 2; fallback ke % harga)
 * @param config     konfigurasi trailing (dari RiskPolicy)
 * @param riskPerUnit jarak SL awal dari entry (untuk threshold R)
 */
export function computeTrailingStop(
  pos: Position,
  price: number,
  atr: number | undefined,
  config: TrailingStopConfig | undefined,
  riskPerUnit: number,
): TrailingResult {
  const cfg = config ?? TRAILING_DEFAULTS;
  const curState = pos.trailingStop ?? freshState();
  const state: TrailingStopState = { ...curState };

  if (!cfg.enabled) return { newStopLoss: null, state };

  const isLong = pos.side === 'LONG';
  const entryPrice = pos.entryPrice;
  const currentSl = pos.stopLoss;

  // Jarak trailing: ATR-based, fallback ke 0.5% harga bila ATR tidak tersedia.
  const trailDistance = (atr && atr > 0) ? cfg.trailAtrMult * atr : price * 0.005;

  // ── Fase 1: breakeven ──
  if (!state.breakevenReached && riskPerUnit > 0) {
    const breakevenPrice = isLong
      ? entryPrice + cfg.breakevenAtR * riskPerUnit
      : entryPrice - cfg.breakevenAtR * riskPerUnit;
    const reached = isLong ? price >= breakevenPrice : price <= breakevenPrice;
    if (reached) {
      state.breakevenReached = true;
      state.activated = true;
      state.trailPrice = entryPrice;
    }
  }

  // ── Fase 2: ATR trailing ──
  if (state.breakevenReached && riskPerUnit > 0) {
    const trailThreshold = isLong
      ? entryPrice + cfg.trailAtR * riskPerUnit
      : entryPrice - cfg.trailAtR * riskPerUnit;
    if (isLong ? price >= trailThreshold : price <= trailThreshold) {
      state.trailActive = true;
      const prevBest = state.bestPrice;
      state.bestPrice = isLong
        ? Math.max(prevBest ?? price, price)
        : Math.min(prevBest ?? price, price);
      // SL = bestPrice ∓ trailDistance (tapi jangan mundur dari SL saat ini)
      const rawTrailSl = isLong
        ? state.bestPrice - trailDistance
        : state.bestPrice + trailDistance;
      const bestSl = isLong
        ? Math.max(currentSl, rawTrailSl)
        : Math.min(currentSl, rawTrailSl);
      state.trailPrice = bestSl;
    }
  }

  const newStopLoss = state.trailPrice ?? (state.breakevenReached ? entryPrice : null);
  if (newStopLoss == null) return { newStopLoss: null, state };

  // Hanya geser ke arah yang menguntungkan (SL tidak boleh mundur).
  const improved = isLong
    ? newStopLoss > currentSl
    : newStopLoss < currentSl;
  if (!improved) return { newStopLoss: null, state };

  return { newStopLoss, state };
}

function freshState(): TrailingStopState {
  return { activated: false, breakevenReached: false, trailActive: false };
}
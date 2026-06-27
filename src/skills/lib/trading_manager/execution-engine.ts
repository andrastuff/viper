// ============================================================
// TRADING MANAGER — EXECUTION ENGINE (Phase 4: paper)
// ============================================================
// Eksekusi PAPER: simulasi entry/exit dari price feed. NOL order nyata.
// Memutasi objek Session (orders/positions/realizedPnl/tradeCount). Deterministik.
//
// Mode testnet/live (signed orders) = Phase 8. Sizing & SL final berasal dari
// TradeSignal yang sudah disetujui risk-manager (Phase 5) — engine TIDAK menghitungnya.
// ============================================================

import { randomUUID } from 'node:crypto';
import { feeFor, grossPnl, unrealizedPnl, updateRealizedPnl } from './pnl-monitor';
import { buildRiskDecisionAudit } from './risk-manager';
import { recordTradeOutcome } from './trade-history';
import { computeTrailingStop } from './trailing-stop';
import type { Order, PartialTpState, Position, Session, TradeSignal } from './types';

export interface PaperFillResult {
  order: Order;
  position: Position;
}

function makeOrder(session: Session, signal: Pick<TradeSignal, 'symbol' | 'side' | 'entryType'>, fillPrice: number, qty: number, sl?: number, tp?: number, reason?: string): Order {
  const now = Date.now();
  return {
    id: `ord_${randomUUID()}`,
    sessionId: session.id,
    symbol: signal.symbol,
    side: signal.side,
    type: signal.entryType,
    price: fillPrice,
    quantity: qty,
    status: 'filled',
    stopLoss: sl,
    takeProfit: tp,
    filledQty: qty,
    avgFillPrice: fillPrice,
    reason,
    createdAt: now,
    updatedAt: now,
  };
}

/** Buka posisi paper pada `fillPrice`. Memotong entry fee dari realizedPnl. */
export function openPaperPosition(session: Session, signal: TradeSignal, fillPrice: number): PaperFillResult {
  const now = Date.now();
  const qty = signal.quantity;
  const fee = feeFor(fillPrice * qty);
  const riskDecision = buildRiskDecisionAudit(signal, fillPrice, now);

  const order = makeOrder(session, signal, fillPrice, qty, signal.stopLoss, signal.takeProfit, signal.rationale?.join('; '));
  order.riskDecision = riskDecision;
  const position: Position = {
    symbol: signal.symbol,
    side: signal.side,
    entryPrice: fillPrice,
    quantity: qty,
    leverage: signal.leverage,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    unrealizedPnlUSDT: 0,
    riskDecision,
    openedAt: now,
  };

  session.orders.push(order);
  session.positions.push(position);
  session.tradeCount += 1;
  updateRealizedPnl(session, -fee);  // fee entry langsung realized
  session.updatedAt = now;

  // Init partial TP state bila signal punya partialTakeProfits
  if (signal.partialTakeProfits && signal.partialTakeProfits.length > 0) {
    position.partialTp = {
      levels: signal.partialTakeProfits.map(l => ({ ...l, hit: false })),
      remainingQuantity: qty,
    };
  }

  return { order, position };
}

export type ExitHit = 
  | { type: 'tp' }
  | { type: 'sl' }
  | { type: 'partial_tp'; level: number; closeFraction: number; price: number }
  | null;

/** Cek apakah TP/SL atau partial TP kena pada harga sekarang. */
export function checkExit(pos: Position, price: number): ExitHit {
  // Partial TP levels (dicek sebelum full TP/SL)
  if (pos.partialTp?.levels) {
    for (let i = 0; i < pos.partialTp.levels.length; i++) {
      const lvl = pos.partialTp.levels[i];
      if (lvl.hit) continue;
      const hit = pos.side === 'LONG' ? price >= lvl.price : price <= lvl.price;
      if (hit) return { type: 'partial_tp', level: i, closeFraction: lvl.closeFraction, price: lvl.price };
    }
  }
  // Full TP/SL
  if (pos.side === 'LONG') {
    if (price <= pos.stopLoss) return { type: 'sl' };
    if (price >= pos.takeProfit) return { type: 'tp' };
  } else {
    if (price >= pos.stopLoss) return { type: 'sl' };
    if (price <= pos.takeProfit) return { type: 'tp' };
  }
  return null;
}

/** Tutup posisi paper pada `exitPrice`. Mengembalikan PnL net (gross - fee). */
export function closePaperPosition(session: Session, pos: Position, exitPrice: number, reason: string): number {
  const gross = grossPnl(pos.side, pos.entryPrice, exitPrice, pos.quantity);
  const fee = feeFor(exitPrice * pos.quantity);
  const net = gross - fee;

  updateRealizedPnl(session, net);
  session.positions = session.positions.filter(p => p !== pos);
  session.unrealizedPnlUSDT = session.positions.reduce((sum, p) => sum + (p.unrealizedPnlUSDT || 0), 0);
  session.orders.push(
    makeOrder(
      session,
      { symbol: pos.symbol, side: pos.side === 'LONG' ? 'SHORT' : 'LONG', entryType: 'MARKET' },
      exitPrice,
      pos.quantity,
      undefined,
      undefined,
      `close:${reason}`,
    ),
  );
  recordTradeOutcome(session, { symbol: pos.symbol, side: pos.side, net, reason }); // Tahap 3
  session.updatedAt = Date.now();
  return net;
}

export interface ExitEvent {
  symbol: string;
  reason: 'tp' | 'sl' | 'partial_tp';
  net: number;
  closeFraction?: number;
}

/** Tutup SEBAGIAN posisi paper pada satu level partial TP. */
export function closePartialPaperPosition(
  session: Session,
  pos: Position,
  exitPrice: number,
  fraction: number,
): number {
  const closeQty = pos.partialTp!.remainingQuantity * fraction;
  const gross = grossPnl(pos.side, pos.entryPrice, exitPrice, closeQty);
  const fee = feeFor(exitPrice * closeQty);
  const net = gross - fee;

  updateRealizedPnl(session, net);
  pos.partialTp!.remainingQuantity -= closeQty;
  pos.quantity = pos.partialTp!.remainingQuantity; // quantity aktif tersisa

  session.orders.push(
    makeOrder(
      session,
      { symbol: pos.symbol, side: pos.side === 'LONG' ? 'SHORT' : 'LONG', entryType: 'MARKET' },
      exitPrice,
      closeQty,
      undefined,
      undefined,
      `close:partial_tp`,
    ),
  );
  recordTradeOutcome(session, { symbol: pos.symbol, side: pos.side, net, reason: `partial_tp` });
  session.updatedAt = Date.now();
  return net;
}

/**
 * Evaluasi semua posisi terhadap feed harga: tutup yang kena TP/SL/partial_tp,
 * update unrealized untuk yang masih terbuka. Trailing stop digeser bila perlu.
 * Mengembalikan daftar posisi yang ditutup (sebagian atau penuh).
 */
export function evaluatePaperExits(
  session: Session,
  priceOf: (symbol: string) => number | undefined,
  atrOf?: (symbol: string) => number | undefined,
): ExitEvent[] {
  const closed: ExitEvent[] = [];
  for (const pos of [...session.positions]) {
    const price = priceOf(pos.symbol);
    if (price == null) continue;

    // ── Trailing stop: geser SL bila harga bergerak menguntungkan ──
    const riskPerUnit = Math.abs(pos.entryPrice - pos.stopLoss);
    const atr = atrOf?.(pos.symbol);
    const trail = computeTrailingStop(pos, price, atr, session.risk.trailingStop, riskPerUnit);
    if (trail.newStopLoss != null) {
      pos.stopLoss = trail.newStopLoss;
      pos.trailingStop = trail.state;
    }

    const hit = checkExit(pos, price);
    if (!hit) {
      pos.unrealizedPnlUSDT = unrealizedPnl(pos, price);
      continue;
    }

    if (hit.type === 'partial_tp') {
      // Tandai level → partial close
      pos.partialTp!.levels[hit.level].hit = true;
      const net = closePartialPaperPosition(session, pos, price, hit.closeFraction);
      closed.push({ symbol: pos.symbol, reason: 'partial_tp', net, closeFraction: hit.closeFraction });
      // Breakeven: geser SL ke entry setelah TP pertama kena
      if (session.risk.partialTakeProfit?.breakevenAfterFirstTp && pos.stopLoss !== pos.entryPrice) {
        const improved = pos.side === 'LONG'
          ? pos.entryPrice > pos.stopLoss
          : pos.entryPrice < pos.stopLoss;
        if (improved) pos.stopLoss = pos.entryPrice;
      }
    } else {
      // Full close (tp/sl)
      const net = closePaperPosition(session, pos, price, hit.type);
      closed.push({ symbol: pos.symbol, reason: hit.type, net });
    }
  }
  return closed;
}

/** Tutup semua posisi paper (emergency / stop). */
export function closeAllPaper(session: Session, priceOf: (symbol: string) => number | undefined, reason: string): ExitEvent[] {
  const closed: ExitEvent[] = [];
  for (const pos of [...session.positions]) {
    const price = priceOf(pos.symbol) ?? pos.entryPrice;
    const net = closePaperPosition(session, pos, price, reason);
    closed.push({ symbol: pos.symbol, reason: 'sl', net });
  }
  session.unrealizedPnlUSDT = 0;
  return closed;
}

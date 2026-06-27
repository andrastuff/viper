// ============================================================
// TRADING MANAGER — TESTNET EXECUTION (Phase 8)
// ============================================================
// Eksekusi order TERTANDA-TANGAN di Binance Futures testnet (uang palsu).
// Memakai TradeSignal yang SUDAH disetujui risk-manager (sizing/SL/TP final).
// Klien di-inject (interface) agar testable dengan mock; tanpa jaringan saat test.
// ============================================================

import { randomUUID } from 'node:crypto';
import { buildRiskDecisionAudit } from './risk-manager';
import type { Order, Position, Session, TradeSignal } from './types';
import type { OrderSide } from './binance-futures-client';
import { appLogger } from '../../../utils/logger.util';

/** Subset klien yang dipakai engine — memudahkan mock. */
export interface ExchangeClient {
  setLeverage(symbol: string, leverage: number): Promise<any>;
  placeMarketOrder(symbol: string, side: OrderSide, quantity: number, reduceOnly?: boolean, referencePrice?: number): Promise<any>;
  placeStopLoss(symbol: string, side: OrderSide, stopPrice: number, quantity: number): Promise<any>;
  placeTakeProfit(symbol: string, side: OrderSide, stopPrice: number, quantity: number): Promise<any>;
  cancelAllOpenOrders(symbol: string): Promise<any>;
  getPositionRisk(symbol?: string): Promise<any>;
  /** Riwayat fill (opsional) — utk rekonsiliasi realized PnL + komisi presisi. */
  getUserTrades?(symbol?: string, limit?: number): Promise<any[]>;
}

/**
 * Rekonsiliasi realized PnL NYATA dari bursa untuk satu simbol sejak `sinceMs`.
 * net = Σ realizedPnl − Σ commission (komisi = biaya, positif). null bila tak tersedia/gagal.
 * Asumsi: 1 posisi per simbol → fill sejak open = entry+exit posisi itu.
 */
export async function reconcileRealizedPnl(client: ExchangeClient, symbol: string, sinceMs: number): Promise<number | null> {
  if (!client.getUserTrades) return null;
  try {
    const trades = await client.getUserTrades(symbol.toUpperCase(), 100);
    const since = (Array.isArray(trades) ? trades : []).filter(t => Number(t?.time) >= sinceMs);
    if (!since.length) return null;
    const realized = since.reduce((s, t) => s + (Number(t?.realizedPnl) || 0), 0);
    const commission = since.reduce((s, t) => s + Math.abs(Number(t?.commission) || 0), 0);
    return realized - commission;
  } catch {
    return null;
  }
}

function entrySide(signal: Pick<TradeSignal, 'side'>): OrderSide {
  return signal.side === 'LONG' ? 'BUY' : 'SELL';
}
function exitSide(side: Position['side']): OrderSide {
  return side === 'LONG' ? 'SELL' : 'BUY';
}

export interface TestnetOpenResult {
  order: Order;
  position: Position;
}

/**
 * Buka posisi di testnet: set leverage → market entry → pasang SL & TP (reduce-only).
 * Mengembalikan order+position dan mencatatnya di session. Throw bila entry gagal.
 */
export async function openTestnetPosition(client: ExchangeClient, session: Session, signal: TradeSignal): Promise<TestnetOpenResult> {
  const symbol = signal.symbol.toUpperCase();
  const side = entrySide(signal);
  const reduce = exitSide(signal.side);
  const now = Date.now();

  appLogger.info('[TradingExecution][testnet] open.start', {
    sessionId: session.id,
    symbol,
    side,
    tradeSide: signal.side,
    quantity: signal.quantity,
    leverage: signal.leverage,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
  });
  await client.setLeverage(symbol, signal.leverage);
  appLogger.info('[TradingExecution][testnet] leverage.set', { sessionId: session.id, symbol, leverage: signal.leverage });
  const fill = await client.placeMarketOrder(symbol, side, signal.quantity, false, signal.entryPrice);
  const filledQty = Number(fill?.executedQty) || signal.quantity;
  appLogger.info('[TradingExecution][testnet] market_order.filled', {
    sessionId: session.id,
    symbol,
    orderId: fill?.orderId,
    side,
    requestedQty: signal.quantity,
    filledQty,
    avgPrice: fill?.avgPrice,
    price: fill?.price,
  });

  // SL & TP best-effort — bila salah satu gagal, posisi sudah terbuka → caller harus
  // segera menutup/menjaga. Di sini kita pasang keduanya; error dilempar agar runner sadar.
  try {
    await client.placeStopLoss(symbol, reduce, signal.stopLoss, filledQty);
    if (signal.partialTakeProfits && signal.partialTakeProfits.length > 0) {
      // Partial TP dikelola AKTIF oleh runner (reduce-only market saat level kena),
      // jadi JANGAN pre-place TP parsial → hindari order hantu/duplikat. SL = jaring crash,
      // TP final juga dieksekusi runner via closeTestnetPosition.
    } else {
      await client.placeTakeProfit(symbol, reduce, signal.takeProfit, filledQty);
    }
  } catch (err: any) {
    appLogger.error('[TradingExecution][testnet] protective_order.failed', {
      sessionId: session.id,
      symbol,
      reduceSide: reduce,
      filledQty,
      stopLoss: signal.stopLoss,
      takeProfit: signal.takeProfit,
      error: String(err?.message ?? err),
    });
    try { await client.placeMarketOrder(symbol, reduce, filledQty, true); } catch { /* emergency close best-effort */ }
    try { await client.cancelAllOpenOrders(symbol); } catch { /* cleanup best-effort */ }
    throw new Error(`protective_order_failed_position_closed: ${String(err?.message ?? err)}`);
  }
  appLogger.info('[TradingExecution][testnet] protective_order.placed', {
    sessionId: session.id,
    symbol,
    reduceSide: reduce,
    filledQty,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
  });

  const avgPrice = Number(fill?.avgPrice) || Number(fill?.price) || signal.entryPrice || 0;
  const riskDecision = buildRiskDecisionAudit(signal, avgPrice || signal.entryPrice, now);
  const order: Order = {
    id: String(fill?.orderId ?? `ord_${randomUUID()}`),
    sessionId: session.id,
    symbol,
    side: signal.side,
    type: 'MARKET',
    price: avgPrice || undefined,
    quantity: filledQty,
    status: 'filled',
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    filledQty,
    avgFillPrice: avgPrice || undefined,
    reason: signal.rationale?.join('; '),
    riskDecision,
    createdAt: now,
    updatedAt: now,
  };
  const position: Position = {
    symbol,
    side: signal.side,
    entryPrice: avgPrice || signal.entryPrice || 0,
    quantity: filledQty,
    leverage: signal.leverage,
    stopLoss: signal.stopLoss,
    takeProfit: signal.takeProfit,
    unrealizedPnlUSDT: 0,
    riskDecision,
    openedAt: now,
  };

  // Init partial TP state bila signal punya partialTakeProfits
  if (signal.partialTakeProfits && signal.partialTakeProfits.length > 0) {
    position.partialTp = {
      levels: signal.partialTakeProfits.map(l => ({ ...l, hit: false })),
      remainingQuantity: filledQty,
    };
  }

  session.orders.push(order);
  session.positions.push(position);
  session.tradeCount += 1;
  session.updatedAt = now;
  return { order, position };
}

/**
 * Tutup SEBAGIAN posisi di testnet: market reduce-only utk fraksi qty tersisa.
 * Mengembalikan {fillPrice, closedQty} dari fill NYATA. Memutasi remaining qty.
 */
export async function closePartialTestnetPosition(
  client: ExchangeClient, pos: Position, fraction: number,
): Promise<{ fillPrice: number; closedQty: number }> {
  const symbol = pos.symbol.toUpperCase();
  const base = pos.partialTp?.remainingQuantity ?? pos.quantity;
  const closeQty = base * fraction;
  const fill = await client.placeMarketOrder(symbol, exitSide(pos.side), closeQty, true);
  const fillPrice = Number(fill?.avgPrice) || Number(fill?.price) || 0;
  if (pos.partialTp) pos.partialTp.remainingQuantity -= closeQty;
  pos.quantity = pos.partialTp ? pos.partialTp.remainingQuantity : pos.quantity - closeQty;
  return { fillPrice, closedQty: closeQty };
}

/** Tutup posisi di testnet: market reduce-only + cancel sisa SL/TP. Mengembalikan avg fill price. */
export async function closeTestnetPosition(client: ExchangeClient, session: Session, pos: Position): Promise<number> {
  const symbol = pos.symbol.toUpperCase();
  const fill = await client.placeMarketOrder(symbol, exitSide(pos.side), pos.quantity, true);
  try { await client.cancelAllOpenOrders(symbol); } catch { /* best-effort */ }
  session.positions = session.positions.filter(p => p !== pos);
  session.updatedAt = Date.now();
  return Number(fill?.avgPrice) || Number(fill?.price) || 0;
}

export async function closeAllTestnet(client: ExchangeClient, session: Session): Promise<void> {
  for (const pos of [...session.positions]) {
    try { await closeTestnetPosition(client, session, pos); } catch { /* lanjut tutup lainnya */ }
  }
}

/**
 * Sinkronkan state posisi dari testnet.
 * - Update unrealized PnL dari positionRisk
 * - Deteksi posisi tertutup (SL/TP kena di bursa) → hapus dari state
 * - Deteksi partial fill (TP parsial di bursa) → update qty
 *
 * CATATAN: PnL realized TIDAK direkonsiliasi di sini.
 * Full close sudah akurat dari fill price closeTestnetPosition.
 * Partial TP sudah diestimasi di reconcile (error < 0.5% — cukup untuk akuntansi sesi).
 */
export async function syncTestnetPositions(client: ExchangeClient, session: Session): Promise<void> {
  const risk = await client.getPositionRisk();
  const list: any[] = Array.isArray(risk) ? risk : [risk];
  const bySymbol = new Map(list.map(r => [String(r.symbol).toUpperCase(), r]));

  const toRemove: Position[] = [];

  for (const pos of session.positions) {
    const r = bySymbol.get(pos.symbol.toUpperCase());
    if (!r) continue;
    pos.unrealizedPnlUSDT = Number(r.unRealizedProfit) || pos.unrealizedPnlUSDT;
    const amt = Number(r.positionAmt);
    if (!Number.isFinite(amt)) continue;

    if (amt === 0) {
      // Posisi sudah tertutup di bursa (SL/TP algo order kena)
      toRemove.push(pos);
    } else if (pos.partialTp && Math.abs(amt) < pos.partialTp.remainingQuantity) {
      // Partial fill di bursa — update remaining quantity
      pos.partialTp.remainingQuantity = Math.abs(amt);
      pos.quantity = Math.abs(amt);
    }
  }

  if (toRemove.length) {
    session.positions = session.positions.filter(p => !toRemove.includes(p));
  }

  session.unrealizedPnlUSDT = session.positions.reduce((s, p) => s + (p.unrealizedPnlUSDT || 0), 0);
  session.updatedAt = Date.now();
}

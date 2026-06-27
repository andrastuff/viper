// ============================================================
// TRADING MANAGER — PnL MONITOR (Phase 4)
// ============================================================
// Matematika PnL futures + progress goal + kondisi stop. MURNI & deterministik.
// USD-M Futures: quantity dalam base asset; PnL USDT = selisih harga × qty.
// ============================================================

import type { Position, Session, StopReason, TradeResult, TradeSide } from './types';

/** Taker fee Binance Futures ~0.04% per sisi (konservatif). */
export const TAKER_FEE_RATE = 0.0004;

export function feeFor(notionalUSDT: number): number {
  return Math.abs(notionalUSDT) * TAKER_FEE_RATE;
}

/** PnL kotor (sebelum fee) untuk satu posisi. */
export function grossPnl(side: TradeSide, entry: number, exit: number, qty: number): number {
  const diff = side === 'LONG' ? exit - entry : entry - exit;
  return diff * qty;
}

export function unrealizedPnl(pos: Position, markPrice: number): number {
  return grossPnl(pos.side, pos.entryPrice, markPrice, pos.quantity);
}

/** Total unrealized PnL sesi dari feed harga. */
export function sessionUnrealized(session: Session, priceOf: (symbol: string) => number | undefined): number {
  return session.positions.reduce((sum, p) => {
    const mp = priceOf(p.symbol);
    return sum + (mp != null ? unrealizedPnl(p, mp) : (p.unrealizedPnlUSDT || 0));
  }, 0);
}

export function totalSessionPnl(session: Session): number {
  return (session.realizedPnlUSDT || 0) + (session.unrealizedPnlUSDT || 0);
}

/**
 * Kondisi stop (hard). Target/loss memakai total PnL agar floating profit/loss
 * yang sudah menyentuh batas langsung dikunci dengan closeAll oleh runner.
 * Mengembalikan alasan stop pertama yang terpenuhi, atau null.
 */
export function checkStopConditions(session: Session, now: number = Date.now()): StopReason | null {
  const g = session.goal;
  const totalPnl = totalSessionPnl(session);
  if (g.stopWhenTargetHit && totalPnl >= g.targetProfitUSDT) return 'target_hit';
  if (g.stopWhenLossHit && totalPnl <= -g.maxDailyLossUSDT) return 'loss_limit';
  // Drawdown dari PnL peak: stop bila turun > N% dari titik tertinggi
  const ddPct = session.goal.maxDrawdownFromPeakPct ?? session.risk.maxDrawdownFromPeakPct;
  if (ddPct && ddPct > 0 && session.peakRealizedPnlUSDT > 0) {
    const drawdownThreshold = session.peakRealizedPnlUSDT * (1 - ddPct / 100);
    if (session.realizedPnlUSDT <= drawdownThreshold) return 'drawdown_limit';
  }
  // Max trades: hanya stop bila rugi (safety net). Kalau profit → auto-extend.
  if (session.tradeCount >= g.maxTradesPerDay) {
    if (session.realizedPnlUSDT < 0) return 'max_trades';
    // Profit tapi trade limit tercapai → perpanjang 50% (cap 500)
    const extension = Math.max(10, Math.ceil(g.maxTradesPerDay * 0.5));
    const newLimit = Math.min(g.maxTradesPerDay + extension, 500);
    if (newLimit > g.maxTradesPerDay) {
      g.maxTradesPerDay = newLimit;
      session.risk.maxTradesPerDay = newLimit;
    }
  }
  if (g.expiresAt && new Date(g.expiresAt).getTime() <= now) return 'expired';
  return null;
}

export interface GoalProgress {
  realizedPnlUSDT: number;
  targetProfitUSDT: number;
  maxDailyLossUSDT: number;
  progressPct: number;       // realized/target × 100
  lossUsedPct: number;       // -realized/maxLoss × 100 (bila merugi)
  tradeCount: number;
  maxTrades: number;
}

export function goalProgress(session: Session): GoalProgress {
  const r = totalSessionPnl(session);
  const g = session.goal;
  return {
    realizedPnlUSDT: r,
    targetProfitUSDT: g.targetProfitUSDT,
    maxDailyLossUSDT: g.maxDailyLossUSDT,
    progressPct: g.targetProfitUSDT > 0 ? (r / g.targetProfitUSDT) * 100 : 0,
    lossUsedPct: r < 0 && g.maxDailyLossUSDT > 0 ? (-r / g.maxDailyLossUSDT) * 100 : 0,
    tradeCount: session.tradeCount,
    maxTrades: g.maxTradesPerDay,
  };
}

/** Update realized PnL & peak: panggil setiap kali realized PnL berubah. */
export function updateRealizedPnl(session: Session, delta: number): void {
  session.realizedPnlUSDT += delta;
  if (session.realizedPnlUSDT > session.peakRealizedPnlUSDT) {
    session.peakRealizedPnlUSDT = session.realizedPnlUSDT;
  }
}

export interface WinRateStats {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;          // 0..1
  avgWinUSDT: number;
  avgLossUSDT: number;
  profitFactor: number;     // totalWin / |totalLoss|
  consecutiveWins: number;
  consecutiveLosses: number;
  bestWinUSDT: number;
  worstLossUSDT: number;
}

export function computeWinRate(history: TradeResult[] | undefined): WinRateStats {
  const trades = history ?? [];
  const wins = trades.filter(t => t.net > 0);
  const losses = trades.filter(t => t.net < 0);
  const totalWins = wins.reduce((s, t) => s + t.net, 0);
  const totalLosses = Math.abs(losses.reduce((s, t) => s + t.net, 0));

  let consecutiveWins = 0, consecutiveLosses = 0;
  for (let i = trades.length - 1; i >= 0; i--) {
    if (trades[i].net > 0) consecutiveWins++;
    else break;
  }
  for (let i = trades.length - 1; i >= 0; i--) {
    if (trades[i].net < 0) consecutiveLosses++;
    else break;
  }

  return {
    totalTrades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length > 0 ? wins.length / trades.length : 0,
    avgWinUSDT: wins.length > 0 ? totalWins / wins.length : 0,
    avgLossUSDT: losses.length > 0 ? totalLosses / losses.length : 0,
    profitFactor: totalLosses > 0 ? totalWins / totalLosses : (totalWins > 0 ? Infinity : 0),
    consecutiveWins,
    consecutiveLosses,
    bestWinUSDT: wins.length > 0 ? Math.max(...wins.map(t => t.net)) : 0,
    worstLossUSDT: losses.length > 0 ? Math.min(...losses.map(t => t.net)) : 0,
  };
}

// ============================================================
// TRADING MANAGER — BACKTEST HARNESS
// ============================================================
// Ukur EDGE strategi pada data historis. Memakai ULANG pipeline entry asli
// (snapshot → scalping filter → MTF gate → risk-manager) supaya hasil ≈ live.
// Exit disimulasikan INTRA-CANDLE (high/low) + fee taker dua sisi → jujur (tak
// optimistic seperti close-to-close yang melewatkan wick SL).
//
// Catatan keterbatasan (sengaja, V1):
//   - Trailing stop & partial TP BELUM disimulasikan (hanya SL/TP penuh).
//   - MTF 5m/15m diturunkan dgn RESAMPLE candle 1m (bukan 1h/4h long-term).
//   - Sentimen/positioning = none. Strategi default = deterministik (simple-strategy);
//     untuk strategi LLM, backtest perlu jalur terpisah (mahal/lambat).
// ============================================================

import type { Candle, LlmSignal, MarketMode, MtfTrend, Session, TradeResult, TradeSide } from './types';
import { buildSnapshot } from './market-snapshot';
import { trendFromCandles } from './mtf-trend';
import { evaluateScalpingFilter } from './scalping-filter';
import { evaluateScalpingMtfAlignment } from './mtf-trend';
import { evaluateEntry } from './risk-manager';
import { grossPnl, feeFor, computeWinRate } from './pnl-monitor';
import { parseGoal, buildRiskPolicy } from './goal';
import { simpleStrategyClient } from './simple-strategy';

export interface StrategyJudge { judge(snapshot: ReturnType<typeof buildSnapshot>): Promise<LlmSignal>; }

export interface BacktestInput {
  symbol: string;
  candles: Candle[];
  goalParams: Record<string, unknown>;     // {target_profit, max_loss, market, leverage, ...}
  strategy?: StrategyJudge;                 // default: simpleStrategyClient (deterministik)
  warmup?: number;                          // candle minimum sebelum mulai (default 60)
  timeframe?: string;                       // label saja (default '1m')
  mtf?: { midFactor: number; highFactor: number }; // resample base→mid/high (default 5/15 ⇒ 5m/15m dari 1m)
  stopAtGoal?: boolean;                     // true = stop saat target/loss (1 sesi); false = ukur seluruh seri
  minNotionalUSDT?: number;
}

export interface BacktestReport {
  symbol: string;
  timeframe: string;
  candlesTested: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  totalPnlUSDT: number;
  expectancyPerTradeUSDT: number;
  profitFactor: number;
  avgWinUSDT: number;
  avgLossUSDT: number;
  maxDrawdownUSDT: number;
  feesPaidUSDT: number;
  endedReason: 'data_end' | 'target_hit' | 'loss_limit';
}

interface OpenPos {
  side: TradeSide;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  quantity: number;
}

/** Agregasi `factor` candle berurutan → 1 candle (OHLCV) untuk meniru TF lebih tinggi. */
function resample(candles: Candle[], factor: number): Candle[] {
  if (factor <= 1) return candles;
  const out: Candle[] = [];
  for (let i = 0; i + factor <= candles.length; i += factor) {
    const grp = candles.slice(i, i + factor);
    out.push({
      open: grp[0].open,
      close: grp[grp.length - 1].close,
      high: Math.max(...grp.map(c => c.high)),
      low: Math.min(...grp.map(c => c.low)),
      volume: grp.reduce((s, c) => s + c.volume, 0),
      closeTime: grp[grp.length - 1].closeTime,
    });
  }
  return out;
}

/** Tren konteks 5m/15m via resample candle base (1m). Window dibatasi agar O(n) terkendali. */
function proxyMtf(candles: Candle[], i: number, midFactor: number, highFactor: number): MtfTrend {
  const upto = candles.slice(Math.max(0, i + 1 - highFactor * 80), i + 1); // cukup utk EMA50 @ TF-high
  const mid = trendFromCandles(resample(upto, midFactor));
  const high = trendFromCandles(resample(upto, highFactor));
  return { symbol: 'BT', trendMid: mid.dir, trendHigh: high.dir, takenAt: 0 };
}

export async function runBacktest(input: BacktestInput): Promise<BacktestReport> {
  const candles = input.candles;
  const symbol = input.symbol.toUpperCase();
  const timeframe = input.timeframe ?? '1m';
  const warmup = Math.max(input.warmup ?? 60, 51);
  const midFactor = input.mtf?.midFactor ?? 5;   // 1m → 5m
  const highFactor = input.mtf?.highFactor ?? 15; // 1m → 15m
  const strategy = input.strategy ?? simpleStrategyClient;

  const parsed = parseGoal({ params: { ...input.goalParams, symbols: [symbol] } });
  if (!parsed.goal) throw new Error(`goal invalid: ${parsed.errors.join(', ')}`);
  const goal = parsed.goal;
  const session = {
    id: 'bt', userId: 'bt', appName: 'bt', mode: 'paper', status: 'running',
    goal, risk: buildRiskPolicy(goal), positions: [], orders: [], tradeHistory: [],
    realizedPnlUSDT: 0, peakRealizedPnlUSDT: 0, unrealizedPnlUSDT: 0, tradeCount: 0,
    createdAt: 0, updatedAt: 0,
  } as unknown as Session;
  const marketMode: MarketMode | undefined = goal.marketMode;

  const trades: TradeResult[] = [];
  let realized = 0;
  let peak = 0;
  let maxDD = 0;
  let fees = 0;
  let open: OpenPos | null = null;
  let endedReason: BacktestReport['endedReason'] = 'data_end';

  const bookExit = (exitPrice: number, reason: 'tp' | 'sl') => {
    const gross = grossPnl(open!.side, open!.entryPrice, exitPrice, open!.quantity);
    const fee = feeFor(exitPrice * open!.quantity);
    fees += fee;
    const net = gross - fee;
    realized += net;
    trades.push({ symbol, side: open!.side, net, reason, closedAt: 0 });
    open = null;
    if (realized > peak) peak = realized;
    if (peak - realized > maxDD) maxDD = peak - realized;
  };

  for (let i = warmup; i < candles.length; i++) {
    const c = candles[i];

    // 1) Exit posisi terbuka — intra-candle (SL dicek dulu = konservatif)
    if (open) {
      if (open.side === 'LONG') {
        if (c.low <= open.stopLoss) bookExit(open.stopLoss, 'sl');
        else if (c.high >= open.takeProfit) bookExit(open.takeProfit, 'tp');
      } else {
        if (c.high >= open.stopLoss) bookExit(open.stopLoss, 'sl');
        else if (c.low <= open.takeProfit) bookExit(open.takeProfit, 'tp');
      }
      if (input.stopAtGoal) {
        if (realized >= goal.targetProfitUSDT) { endedReason = 'target_hit'; break; }
        if (realized <= -goal.maxDailyLossUSDT) { endedReason = 'loss_limit'; break; }
      }
    }

    // 2) Entry bila tak ada posisi
    if (open) continue;
    const window = candles.slice(0, i + 1).slice(-150);
    if (window.length < 20) continue;
    const price = c.close;
    const mtf = proxyMtf(candles, i, midFactor, highFactor);
    const snapshot = buildSnapshot({ symbol, timeframe, candles: window, lastPrice: price, markPrice: price, mtf });
    (snapshot as { marketMode?: MarketMode }).marketMode = marketMode;

    const strat = await strategy.judge(snapshot);
    if (strat.side === 'WAIT') continue;
    const side = strat.side as TradeSide;

    let signal = { ...strat } as LlmSignal;
    if (marketMode) {
      const filter = evaluateScalpingFilter({ side, snapshot, marketMode });
      if (!filter.ok) continue;
      const mtfGate = evaluateScalpingMtfAlignment(side, snapshot.mtf, marketMode);
      if (!mtfGate.aligned) continue;
      const penalty = filter.confidencePenalty + mtfGate.confidencePenalty;
      if (penalty > 0) signal = { ...signal, confidence: Math.max(0, signal.confidence - penalty) };
    }

    session.positions = [];
    const decision = evaluateEntry({ session, llm: signal, symbol, price, atr: snapshot.indicators.atr, minNotionalUSDT: input.minNotionalUSDT });
    if (!decision.approved || !decision.signal) continue;

    const sig = decision.signal;
    // fee entry langsung dibukukan (seperti live)
    const entryFee = feeFor(price * sig.quantity);
    fees += entryFee;
    realized -= entryFee;
    open = { side: sig.side, entryPrice: price, stopLoss: sig.stopLoss, takeProfit: sig.takeProfit, quantity: sig.quantity };
    session.tradeCount += 1;
  }

  // Tutup posisi sisa pada harga terakhir (mark)
  if (open) {
    const last = candles[candles.length - 1].close;
    const reason = (open.side === 'LONG' ? last >= open.entryPrice : last <= open.entryPrice) ? 'tp' : 'sl';
    bookExit(last, reason);
  }

  const wr = computeWinRate(trades);
  return {
    symbol,
    timeframe,
    candlesTested: Math.max(0, candles.length - warmup),
    trades: wr.totalTrades,
    wins: wr.wins,
    losses: wr.losses,
    winRatePct: wr.winRate * 100,
    totalPnlUSDT: realized,
    expectancyPerTradeUSDT: wr.totalTrades > 0 ? realized / wr.totalTrades : 0,
    profitFactor: wr.profitFactor,
    avgWinUSDT: wr.avgWinUSDT,
    avgLossUSDT: wr.avgLossUSDT,
    maxDrawdownUSDT: maxDD,
    feesPaidUSDT: fees,
    endedReason,
  };
}

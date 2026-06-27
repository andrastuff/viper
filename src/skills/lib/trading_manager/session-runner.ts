// ============================================================
// TRADING MANAGER — SESSION RUNNER (Phase 7)
// ============================================================
// Loop background yang merangkai: market-data → strategy → risk → execution(paper)
// → pnl-monitor. Singleton di proses Node. `runTick` murni-injectable (testable
// tanpa timer/jaringan/LLM); `SessionRunner` mengikat deps nyata + setInterval.
//
// Auto-pause saat restart (P7.4): sesi 'running' tanpa timer → di-pause (paper aman).
// ============================================================

import type { LlmSignal, MarketSnapshot, Session, StopReason, TradeSide } from './types';
import { paperAdapter, type ExecutionAdapter, type ExitEvent } from './execution-adapter';
import { checkStopConditions } from './pnl-monitor';
import { canOpenNewPosition, evaluateEntry, shouldPauseForStaleFeed } from './risk-manager';
import { isUntradeable, markUntradeable, isUntradeableError } from './tradeability';
import { evaluateMtfAlignment, evaluateScalpingMtfAlignment } from './mtf-trend';
import { evaluateScalpingFilter } from './scalping-filter';
import { analyzeRecentOutcomes, flipSide } from './trade-history';
import { buildEntryRationale } from './entry-rationale';
import type { StrategyResult } from './strategy-engine';
import type { TradingNotifier } from './notifier';
import { silentNotifier } from './notifier';
import { sessionStore, type SessionStore } from './session-store';
import { appLogger } from '../../../utils/logger.util';

export interface RunnerDeps {
  priceOf: (symbol: string) => number | undefined;
  /** #5 Mark price per simbol (opsional) — trigger SL/TP & unrealized selaras Binance. */
  markOf?: (symbol: string) => number | undefined;
  isStale: (symbol: string) => boolean;
  snapshotOf: (symbol: string) => MarketSnapshot | null;
  evaluateStrategy: (snapshot: MarketSnapshot) => Promise<StrategyResult>;
  /** Adapter eksekusi (paper/testnet). Default: paperAdapter (aman, simulasi). */
  execution?: ExecutionAdapter;
  notifier?: TradingNotifier;
  now?: () => number;
}

export interface TickOutcome {
  paused: boolean;
  stopped: StopReason | null;
  exits: ExitEvent[];
  entries: number;
}

const SKIP_NOTIFY_TTL_MS = Number(process.env.TRADING_SKIP_NOTIFY_TTL_MS) || 60_000;
const skipNotifyAt = new Map<string, number>();

function shouldNotifySkip(sessionId: string, symbol: string, reason: string, now: number): boolean {
  const key = `${sessionId}:${symbol}:${reason}`;
  const last = skipNotifyAt.get(key) || 0;
  if (now - last < SKIP_NOTIFY_TTL_MS) return false;
  skipNotifyAt.set(key, now);
  return true;
}

function aggressiveReversalSignal(snapshot: MarketSnapshot): LlmSignal | null {
  if (snapshot.marketMode !== 'volatile' || snapshot.entryAggression !== 'aggressive') return null;

  const rsi = snapshot.indicators.rsi ?? 50;
  const trendMid = snapshot.mtf?.trendMid;
  const trendHigh = snapshot.mtf?.trendHigh;
  let side: TradeSide | null = null;
  let reason = '';

  if (rsi >= 75) {
    if (trendMid === 'up' && trendHigh === 'up') return null;
    side = 'SHORT';
    reason = `aggressive reversal: RSI ${rsi.toFixed(1)} overbought`;
  } else if (rsi <= 25) {
    if (trendMid === 'down' && trendHigh === 'down') return null;
    side = 'LONG';
    reason = `aggressive reversal: RSI ${rsi.toFixed(1)} oversold`;
  }

  if (!side) return null;
  return {
    side,
    confidence: 0.58,
    rationale: [
      reason,
      `MTF 1h=${trendMid ?? 'none'}, 4h=${trendHigh ?? 'none'}; size diperkecil aggressive`,
    ],
  };
}

/**
 * Satu iterasi loop. Memutasi `session`. Urutan: stale-guard → exits TP/SL →
 * stop-conditions → entry (jika boleh). Re-cek stop setelah entry.
 */
export async function runTick(session: Session, deps: RunnerDeps): Promise<TickOutcome> {
  const now = deps.now ? deps.now() : Date.now();
  const exec = deps.execution ?? paperAdapter;
  const notifier = deps.notifier ?? silentNotifier;
  const emit = (type: any, data?: Record<string, unknown>) => notifier.emit({ type, sessionId: session.id, at: now, data });

  const finalizeStop = async (stop: StopReason, exits: ExitEvent[], entries: number): Promise<TickOutcome> => {
    await exec.closeAll(session, deps.priceOf, stop);
    session.status = 'stopped';
    session.stopReason = stop;
    session.stoppedAt = now;
    if (stop === 'target_hit') emit('goal.hit', { realizedPnl: session.realizedPnlUSDT });
    if (stop === 'loss_limit') emit('loss_limit.hit', { realizedPnl: session.realizedPnlUSDT });
    if (stop === 'drawdown_limit') emit('drawdown_limit.hit', { realizedPnl: session.realizedPnlUSDT, peakRealizedPnlUSDT: session.peakRealizedPnlUSDT });
    emit('session.stopped', { stopReason: stop, realizedPnl: session.realizedPnlUSDT });
    return { paused: false, stopped: stop, exits, entries };
  };

  // 1. Stale feed → pause (jangan stop)
  if (shouldPauseForStaleFeed(session.goal.allowedSymbols, deps.isStale)) {
    session.status = 'paused';
    emit('session.updated', { reason: 'stale_feed_paused' });
    return { paused: true, stopped: null, exits: [], entries: 0 };
  }

  // 2. Exits TP/SL
  const atrOf = (symbol: string) => deps.snapshotOf(symbol)?.indicators.atr;
  const exits = await exec.reconcile(session, { priceOf: deps.priceOf, atrOf, markOf: deps.markOf });
  if (exits.length) emit('position.updated', { exits });

  // 3. Stop conditions (target/loss/max-trades/expired)
  let stop = checkStopConditions(session, now);
  if (stop) return await finalizeStop(stop, exits, 0);

  // 4. Entry — hanya bila boleh & belum ada posisi di simbol itu
  let entries = 0;
  let maxConcurrentSkipLogged = false;
  for (const symbol of session.goal.allowedSymbols) {
    const canOpen = canOpenNewPosition(session);
    if (!canOpen.ok) {
      if (!maxConcurrentSkipLogged && canOpen.reason === 'max_concurrent') {
        appLogger.info('[TradingRunner] skipped.max_positions', {
          sessionId: session.id,
          positions: session.positions.length,
          max: session.risk.maxConcurrentPositions,
        });
        maxConcurrentSkipLogged = true;
      }
      break; // stop iterasi simbol baru — tidak bisa buka posisi lagi
    }
    if (session.positions.some(p => p.symbol === symbol)) continue;
    if (isUntradeable(symbol)) continue; // book tipis di venue → cooldown, jangan coba lagi tiap tick

    const snapshot = deps.snapshotOf(symbol);
    if (!snapshot) {
      appLogger.info('[TradingRunner] skipped.no_snapshot', { sessionId: session.id, symbol });
      continue;
    }

    const marketMode = session.goal.marketMode; // undefined = legacy (non-scalping)
    snapshot.marketMode = marketMode; // konteks scalping utk LLM (bila ada)
    snapshot.entryAggression = session.goal.entryAggression;

    // Tahap 3: analisa rugi beruntun terbaru → konteks utk LLM (soft) + safety flip (hard).
    const adaptive = analyzeRecentOutcomes(session.tradeHistory, symbol);
    snapshot.recentOutcomes = adaptive;

    const strat = await deps.evaluateStrategy(snapshot);
    if (strat.signal.side === 'WAIT') {
      const fallback = aggressiveReversalSignal(snapshot);
      if (fallback) {
        appLogger.info('[TradingRunner] aggressive_reversal.override_wait', {
          sessionId: session.id,
          symbol,
          side: fallback.side,
          confidence: fallback.confidence,
          rationale: fallback.rationale,
        });
        strat.signal = fallback;
      } else {
      if (strat.skippedReason !== 'symbol_cooldown' && shouldNotifySkip(session.id, symbol, strat.skippedReason || 'strategy_wait', now)) {
        emit('session.updated', {
          skipped: 'strategy_wait',
          symbol,
          usedLlm: strat.usedLlm,
          reason: strat.skippedReason,
          confidence: strat.signal.confidence,
          rationale: strat.signal.rationale,
        });
      }
      appLogger.info('[TradingRunner] skipped.strategy_wait', {
        sessionId: session.id,
        symbol,
        usedLlm: strat.usedLlm,
        reason: strat.skippedReason,
      });
      continue;
      }
    }

    // Reverse mode: balik side LONG↔SHORT, reset hint agar dihitung ulang risk-manager
    if (strat.signal.side === 'WAIT') continue;
    if (session.goal.reverseEntry) {
      const flipped = flipSide(strat.signal.side);
      strat.signal = { side: flipped, confidence: strat.signal.confidence, rationale: [...strat.signal.rationale, `[REVERSE] ${strat.signal.side}→${flipped}`] };
    }

    // Adaptif (Tahap 3): bila sisi yang 2x rugi beruntun diulang strategi → balik arah (belajar).
    let adaptiveNote: string | undefined;
    const adaptiveOn = session.goal.adaptiveEntry !== false;
    if (adaptiveOn && adaptive.recommendFlip && strat.signal.side === adaptive.streakSide) {
      const flipped = flipSide(strat.signal.side);
      adaptiveNote = `${adaptive.streakSide} rugi ${adaptive.lossStreak}x beruntun → dibalik ke ${flipped}`;
      strat.signal = { side: flipped, confidence: strat.signal.confidence, rationale: strat.signal.rationale };
    } else if (adaptive.lossStreak > 0) {
      adaptiveNote = `${adaptive.streakSide} rugi ${adaptive.lossStreak}x terakhir; strategi tetap ${strat.signal.side}`;
    }

    const side = strat.signal.side as Exclude<typeof strat.signal.side, 'WAIT'>; // sudah lolos cek WAIT

    // Gate arah + (untuk scalping) filter regime/RSI/candle. marketMode di-set → scalping; else legacy.
    let mtfReason: string;
    let penalty = 0;
    if (marketMode) {
      // Scalping filter (cheap, sebelum risk): stable selektif, volatile bukan ceroboh.
      const filter = evaluateScalpingFilter({ side, snapshot, marketMode });
      if (!filter.ok) {
        appLogger.info('[TradingRunner] skipped.scalping_filter', {
          sessionId: session.id,
          symbol,
          side,
          marketMode,
          reason: filter.reason,
        });
        if (shouldNotifySkip(session.id, symbol, `scalping_filter:${filter.reason}`, now)) {
          emit('session.updated', { skipped: 'scalping_filter', symbol, side, reason: filter.reason });
        }
        continue;
      }
      // Gerbang MTF scalping (ketat per mode): jangan lawan 4h; volatile wajib 1h&4h searah.
      const mtf = evaluateScalpingMtfAlignment(side, snapshot.mtf, marketMode);
      if (!mtf.aligned) {
        appLogger.info('[TradingRunner] skipped.mtf_scalping', {
          sessionId: session.id,
          symbol,
          side,
          marketMode,
          reason: mtf.reason,
        });
        if (shouldNotifySkip(session.id, symbol, `mtf:${mtf.reason}`, now)) {
          emit('session.updated', { skipped: 'mtf_counter_trend', symbol, side, reason: mtf.reason });
        }
        continue;
      }
      penalty = filter.confidencePenalty + mtf.confidencePenalty;
      if (penalty > 0) strat.signal = { ...strat.signal, confidence: Math.max(0, strat.signal.confidence - penalty) };
      mtfReason = `${mtf.reason}${penalty ? `; penalti ${penalty.toFixed(2)}` : ''}`;
    } else {
      // Legacy (Tahap 2): cukup gate "jangan lawan tren 4h".
      const mtf = evaluateMtfAlignment(side, snapshot.mtf);
      if (!mtf.aligned) {
        appLogger.info('[TradingRunner] skipped.mtf_legacy', {
          sessionId: session.id,
          symbol,
          side,
          reason: mtf.reason,
        });
        if (shouldNotifySkip(session.id, symbol, `mtf:${mtf.reason}`, now)) {
          emit('session.updated', { skipped: 'mtf_counter_trend', symbol, side, reason: mtf.reason });
        }
        continue;
      }
      mtfReason = mtf.reason;
    }

    const price = deps.priceOf(symbol);
    if (price == null) {
      appLogger.info('[TradingRunner] skipped.no_price', { sessionId: session.id, symbol });
      continue;
    }

    const decision = evaluateEntry({ session, llm: strat.signal, symbol, price, atr: snapshot.indicators.atr });
    if (!decision.approved || !decision.signal) {
      appLogger.info('[TradingRunner] skipped.risk_reject', {
        sessionId: session.id,
        symbol,
        side,
        rejectReason: decision.rejectReason,
        detail: decision.detail,
      });
      if (decision.rejectReason === 'low_confidence') {
        if (shouldNotifySkip(session.id, symbol, `risk:${decision.rejectReason}`, now)) {
          emit('session.updated', { skipped: 'low_confidence', symbol, side, reason: decision.detail });
        }
      }
      continue;
    }

    // Reason DETAIL "kenapa open" → jadi order.reason + riskDecision.rationale.
    decision.signal.rationale = buildEntryRationale({ snapshot, signal: decision.signal, mtfReason, adaptiveNote });

    try {
      appLogger.info('[TradingRunner] order.open_attempt', {
        sessionId: session.id,
        symbol,
        mode: exec.mode,
        side: decision.signal.side,
        confidence: decision.signal.confidence,
        price,
        quantity: decision.signal.quantity,
        stopLoss: decision.signal.stopLoss,
        takeProfit: decision.signal.takeProfit,
      });
      await exec.open(session, decision.signal, price);
    } catch (err: any) {
      // Jangan sembunyikan error eksekusi: emit + lanjut simbol lain (jangan crash loop).
      appLogger.error('[TradingRunner] order.open_failed', {
        sessionId: session.id,
        symbol,
        mode: exec.mode,
        side: decision.signal.side,
        message: String(err?.message ?? err),
      });
      const msg = String(err?.message ?? err);
      // Book tipis / PERCENT_PRICE di venue → tandai cooldown, berhenti coba simbol ini.
      if (isUntradeableError(msg)) markUntradeable(symbol, msg);
      emit('session.updated', { error: 'entry_failed', symbol, message: msg });
      continue;
    }
    const order = session.orders[session.orders.length - 1];
    entries++;
    appLogger.info('[TradingRunner] order.open_success', {
      sessionId: session.id,
      symbol: order?.symbol ?? symbol,
      mode: exec.mode,
      side: order?.side ?? decision.signal.side,
      orderId: order?.id,
      quantity: order?.quantity ?? decision.signal.quantity,
    });
    emit('signal.detected', { symbol, side: decision.signal.side, confidence: decision.signal.confidence });
    emit('order.created', {
      orderId: order?.id,
      symbol: order?.symbol ?? symbol,
      side: order?.side ?? decision.signal.side,
      qty: order?.quantity ?? decision.signal.quantity,
      reason: order?.reason ?? decision.signal.rationale.join('; '),
    });

    // re-cek stop (fee/trade count bisa memicu)
    stop = checkStopConditions(session, now);
    if (stop) return await finalizeStop(stop, exits, entries);
  }

  return { paused: false, stopped: null, exits, entries };
}

// ============================================================
// Singleton runner (timer per sesi)
// ============================================================

export class SessionRunner {
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private store: SessionStore,
    private buildDeps: (session: Session) => RunnerDeps,
  ) {}

  start(sessionId: string, intervalMs = 5000): void {
    if (this.timers.has(sessionId)) return;
    const tick = async () => {
      const session = this.store.get(sessionId);
      if (!session || session.status === 'stopped') { this.stop(sessionId); return; }
      if (session.status !== 'running') return; // paused → tahan timer, skip
      const outcome = await runTick(session, this.buildDeps(session));
      this.store.update(sessionId, session); // persist mutasi
      if (outcome.stopped) this.stop(sessionId);
    };
    const timer = setInterval(() => { tick().catch(() => { /* jangan crash loop */ }); }, intervalMs);
    this.timers.set(sessionId, timer);
  }

  stop(sessionId: string): void {
    const t = this.timers.get(sessionId);
    if (t) clearInterval(t);
    this.timers.delete(sessionId);
  }

  isRunning(sessionId: string): boolean {
    return this.timers.has(sessionId);
  }

  /** P7.4: saat boot, sesi 'running' tanpa timer → pause (paper aman, tak ada eksekusi liar). */
  pauseOrphanedSessions(userId: string, appName: string): number {
    let n = 0;
    for (const s of this.store.list(userId, appName, 'running')) {
      if (!this.timers.has(s.id)) { this.store.setStatus(s.id, 'paused'); n++; }
    }
    return n;
  }
}

/** Builder deps default (runtime) — diisi saat wiring market-data + strategy-engine. */
export function makeSessionRunner(buildDeps: (session: Session) => RunnerDeps): SessionRunner {
  return new SessionRunner(sessionStore, buildDeps);
}

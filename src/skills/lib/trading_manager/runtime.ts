// ============================================================
// TRADING MANAGER — RUNTIME WIRING
// ============================================================
// Mengikat runner background dengan deps NYATA:
//   market-data (harga/candle testnet live) → snapshot+indikator →
//   strategy (LLM bila TRADING_STRATEGY_MODEL di-set, else deterministik) →
//   risk-manager (sizing/SL final) → execution PAPER (simulasi) → notifier.
//
// V1: eksekusi PAPER memakai harga testnet live → nol API key, nol uang.
// Order signed nyata (testnet) = jalur terpisah (testnet-execution.ts) menyusul.
// ============================================================

import { buildSnapshot } from './market-snapshot';
import { marketData } from './market-data';
import { marketContext } from './market-context';
import { mtfTrend } from './mtf-trend';
import { symbolSelector } from './symbol-selector';
import { UserDataStream } from './user-data-stream';
import { chatWsService, WS_MESSAGE_TYPE } from '../../../services/chat-ws.service';
import { StrategyEngine } from './strategy-engine';
import { createLlmStrategyClient, type LlmStrategyClient } from './llm-strategy-client';
import { simpleStrategyClient } from './simple-strategy';
import { makeSessionRunner, type RunnerDeps, type SessionRunner } from './session-runner';
import { paperAdapter, makeTestnetAdapter, type ExecutionAdapter } from './execution-adapter';
import { BinanceFuturesClient } from './binance-futures-client';
import { makeChatNotifier } from './chat-notifier';
import { sessionStore } from './session-store';
import type { Session } from './types';
import { appLogger } from '../../../utils/logger.util';

const TIMEFRAME = '1m';

function strategyClient(): LlmStrategyClient {
  // LLM cerdas bila model di-set; selain itu strategi deterministik (gratis, testable).
  return process.env.TRADING_STRATEGY_MODEL ? createLlmStrategyClient() : simpleStrategyClient;
}

let _engine: StrategyEngine | null = null;
function engine(): StrategyEngine {
  if (!_engine) _engine = new StrategyEngine(strategyClient());
  return _engine;
}

/** Klien testnet bila kredensial tersedia; null → caller fallback ke paper (aman). */
function testnetClient(): BinanceFuturesClient | null {
  const apiKey = process.env.BINANCE_FUTURES_TESTNET_API_KEY;
  const apiSecret = process.env.BINANCE_FUTURES_TESTNET_API_SECRET;
  if (!apiKey || !apiSecret) return null;
  return new BinanceFuturesClient({ credentials: { apiKey, apiSecret } });
}

/** Klien LIVE (uang ASLI) — HANYA bila gate env aktif + kredensial live ada. null → fallback paper. */
function liveClient(): BinanceFuturesClient | null {
  if (process.env.TRADING_LIVE_ENABLED !== 'true') return null;
  const apiKey = process.env.BINANCE_FUTURES_LIVE_API_KEY;
  const apiSecret = process.env.BINANCE_FUTURES_LIVE_API_SECRET;
  if (!apiKey || !apiSecret) return null;
  return new BinanceFuturesClient({
    baseUrl: process.env.BINANCE_FUTURES_LIVE_REST || 'https://fapi.binance.com',
    credentials: { apiKey, apiSecret },
  });
}

/**
 * Pilih eksekusi sesuai mode sesi. Tanpa kredensial/gate → fallback paper (JUJUR, tak diam-diam).
 * live: butuh TRADING_LIVE_ENABLED=true + kredensial live; selain itu turun ke paper.
 */
function adapterFor(session: Session): ExecutionAdapter {
  if (session.mode === 'live') {
    const client = liveClient();
    if (client) return makeTestnetAdapter(client, 'live'); // order signed ke mainnet (uang ASLI)
    // Gate/kred belum siap → JANGAN pura-pura live; pakai paper (dilaporkan downgraded).
  }
  if (session.mode === 'testnet') {
    const client = testnetClient();
    if (client) return makeTestnetAdapter(client, 'testnet');
  }
  return paperAdapter;
}

function buildDeps(session: Session): RunnerDeps {
  return {
    priceOf: (s) => marketData.getPrice(s),
    markOf: (s) => marketData.getMarkPrice(s), // #5: mark price utk SL/TP & unrealized
    isStale: (s) => marketData.isStale(s),
    snapshotOf: (s) => {
      const candles = marketData.getCandles(s);
      const price = marketData.getPrice(s);
      if (candles.length < 20 || price == null) return null; // belum cukup data → skip
      const markPrice = marketData.getMarkPrice(s) ?? price; // #5: mark nyata bila ada
      const positioning = marketContext.get(s); // sentimen futures (opsional, dari cache)
      const mtf = mtfTrend.get(s);              // tren TF tinggi (opsional, dari cache)
      return buildSnapshot({ symbol: s, timeframe: TIMEFRAME, candles, lastPrice: price, markPrice, positioning, mtf });
    },
    evaluateStrategy: (snap) => engine().evaluate(snap),
    execution: adapterFor(session),
    notifier: makeChatNotifier(session), // push tiap event trade ke chat user (WS)
  };
}

let _runner: SessionRunner | null = null;
export function getRunner(): SessionRunner {
  if (!_runner) _runner = makeSessionRunner(buildDeps);
  return _runner;
}

function getEngine(): StrategyEngine | null {
  return _engine;
}

export interface StartResult {
  /** Mode eksekusi EFEKTIF yang benar-benar jalan ('paper' | 'testnet' | 'live'). */
  effectiveMode: 'paper' | 'testnet' | 'live';
  /** true bila user minta testnet/live tapi gate/kredensial belum siap → diturunkan ke paper. */
  downgraded: boolean;
}

const VOLATILE_RERANK_MS = 5 * 60_000; // re-rank coin aktif tiap 5 menit
const VOLATILE_POOL_SIZE = Number(process.env.TRADING_VOLATILE_POOL_SIZE) || 12;
const VOLATILE_BATCH_SIZE = Number(process.env.TRADING_VOLATILE_BATCH_SIZE) || 6;
const VOLATILE_ANCHOR_SIZE = Number(process.env.TRADING_VOLATILE_ANCHOR_SIZE) || 3;
const rerankTimers = new Map<string, NodeJS.Timeout>();

/** Apakah daftar simbol berubah (urutan diabaikan). Murni. */
export function symbolsChanged(prev: string[], next: string[]): boolean {
  if (prev.length !== next.length) return true;
  const a = new Set(prev.map(s => s.toUpperCase()));
  return next.some(s => !a.has(s.toUpperCase()));
}

/** Set simbol yang harus di-stream: simbol entry + simbol yg masih punya posisi (exit aman). Murni. */
export function streamSetFor(allowedSymbols: string[], openSymbols: string[]): string[] {
  return Array.from(new Set([...allowedSymbols, ...openSymbols.map(s => s.toUpperCase())]));
}

// ── #4 Market feed per-venue (live/testnet) + hard-fail ────────────────────
const LIVE_REST = process.env.BINANCE_FUTURES_LIVE_REST || 'https://fapi.binance.com';
const LIVE_WS = process.env.BINANCE_FUTURES_LIVE_WS || 'wss://fstream.binance.com/stream';
const TESTNET_REST = process.env.BINANCE_FUTURES_TESTNET_REST || 'https://testnet.binancefuture.com';
const TESTNET_WS = process.env.BINANCE_FUTURES_TESTNET_WS || 'wss://stream.binancefuture.com/stream';

export function isTestnetHost(url: string): boolean { return /testnet/i.test(String(url || '')); }

/** Endpoint feed mengikuti VENUE EKSEKUSI efektif. live → mainnet; paper/testnet → testnet. Murni. */
export function feedEndpointsFor(effectiveMode: 'paper' | 'testnet' | 'live'): { rest: string; ws: string } {
  if (effectiveMode === 'live') return { rest: LIVE_REST, ws: LIVE_WS };
  return { rest: TESTNET_REST, ws: TESTNET_WS };
}

/** HARD-FAIL: live TIDAK BOLEH pakai feed testnet. Throw bila endpoint live masih testnet. Murni. */
export function assertLiveFeedSafe(rest: string, ws: string): void {
  if (isTestnetHost(rest) || isTestnetHost(ws)) {
    throw new Error('live_feed_unsafe: market data/candle masih testnet — set BINANCE_FUTURES_LIVE_REST & BINANCE_FUTURES_LIVE_WS ke mainnet sebelum menjalankan live');
  }
}

/**
 * Pasang endpoint feed sesuai venue eksekusi. Live → hard-fail bila feed testnet
 * (keputusan uang-asli di atas harga palsu dicegah).
 */
export function configureFeedsForMode(effectiveMode: 'paper' | 'testnet' | 'live'): void {
  const { rest, ws } = feedEndpointsFor(effectiveMode);
  if (effectiveMode === 'live') assertLiveFeedSafe(rest, ws);
  marketData.configure(rest, ws);
  mtfTrend.configure(rest);
  // Sentimen & scan coin (marketContext/symbolSelector) memakai mainnet publik (BINANCE_FUTURES_DATA_REST)
  // → sudah data nyata; cocok utk live maupun konteks paper/testnet.
}

/** Sambungkan feed (price/sentimen/MTF) untuk simbol entry; price tetap stream simbol yg masih punya posisi. */
function connectFeeds(session: Session): void {
  const streamSet = streamSetFor(session.goal.allowedSymbols, session.positions.map(p => p.symbol));
  marketData.start(streamSet, TIMEFRAME).catch(() => { /* runtime/network */ });
  marketContext.start(session.goal.allowedSymbols, 60_000);
  mtfTrend.start(session.goal.allowedSymbols, 180_000);
}

/** Re-rank simbol volatile. Mengembalikan true bila daftar berubah. */
async function rerankVolatile(session: Session): Promise<boolean> {
  const picked = await symbolSelector.volatileBatch(VOLATILE_POOL_SIZE, VOLATILE_BATCH_SIZE, VOLATILE_ANCHOR_SIZE);
  if (!picked.length) return false;
  appLogger.info('[TradingRuntime] volatile_batch.selected', {
    sessionId: session.id,
    poolSize: VOLATILE_POOL_SIZE,
    batchSize: VOLATILE_BATCH_SIZE,
    anchorSize: VOLATILE_ANCHOR_SIZE,
    symbols: picked,
  });
  if (!symbolsChanged(session.goal.allowedSymbols, picked)) return false;
  session.goal.allowedSymbols = picked;
  sessionStore.update(session.id, { goal: session.goal });
  connectFeeds(session); // stream simbol baru + simbol yg masih punya posisi (exit aman)
  // Bersihkan cooldown agar simbol baru langsung dievaluasi tanpa nunggu 25s
  const eng = getEngine();
  if (eng) eng.clearCooldowns();
  return true;
}

/** Mulai sesi: connect market-data (testnet public) + start loop runner. Non-blocking utk skill. */
export async function startTradingSession(session: Session): Promise<StartResult> {
  const effectiveMode = adapterFor(session).mode;
  const downgraded = (session.mode === 'testnet' || session.mode === 'live') && effectiveMode === 'paper';
  appLogger.info('[TradingRuntime] start_session', {
    sessionId: session.id,
    requestedMode: session.mode,
    effectiveMode,
    downgraded,
    marketMode: session.goal.marketMode,
    entryAggression: session.goal.entryAggression,
    symbols: session.goal.allowedSymbols,
    leverage: session.goal.maxLeverage,
    targetProfitUSDT: session.goal.targetProfitUSDT,
    maxDailyLossUSDT: session.goal.maxDailyLossUSDT,
    hasTestnetCredentials: !!process.env.BINANCE_FUTURES_TESTNET_API_KEY && !!process.env.BINANCE_FUTURES_TESTNET_API_SECRET,
  });

  // #4: pasang endpoint feed sesuai venue eksekusi + HARD-FAIL bila live-on-testnet.
  // (Throw → skill membatalkan start & melaporkan; sesi tak jalan di atas harga palsu.)
  configureFeedsForMode(effectiveMode);

  // Mode volatile: pilih top-3 coin paling aktif (scan seluruh pasar) → jadi simbol sesi.
  if (session.goal.marketMode === 'volatile') {
    try { await rerankVolatile(session); } catch { /* gagal scan → pakai simbol default */ }
    // Re-rank periodik tiap 5 menit; rotasi simbol → notifikasi chat.
    if (!rerankTimers.has(session.id)) {
      const timer = setInterval(() => {
        const live = sessionStore.get(session.id);
        if (!live || live.status === 'stopped') { stopVolatileReranking(session.id); return; }
        if (live.status !== 'running') return; // paused → tahan
        rerankVolatile(live)
          .then(changed => { if (changed) makeChatNotifier(live).emit({ type: 'session.updated', sessionId: live.id, at: Date.now(), data: { rotated: true, symbols: live.goal.allowedSymbols } }); })
          .catch(() => { /* network */ });
      }, VOLATILE_RERANK_MS);
      rerankTimers.set(session.id, timer);
    }
  }

  connectFeeds(session);
  // #1/#7: User Data Stream Binance utk testnet/live (event akun nyata: SL/TP/likuidasi/close).
  if (effectiveMode === 'testnet' || effectiveMode === 'live') {
    startUserDataStream(session, effectiveMode);
  }
  // Runner mulai; tick awal akan "WAIT" sampai candle siap, lalu trading.
  getRunner().start(session.id, 5000);
  return { effectiveMode, downgraded };
}

// ── #1/#7 User Data Stream lifecycle ───────────────────────
const userStreams = new Map<string, UserDataStream>();

function signedClientFor(effectiveMode: 'testnet' | 'live'): BinanceFuturesClient | null {
  return effectiveMode === 'live' ? liveClient() : testnetClient();
}

function startUserDataStream(session: Session, effectiveMode: 'testnet' | 'live'): void {
  if (userStreams.has(session.id)) return;
  const client = signedClientFor(effectiveMode);
  if (!client) return;
  const { ws } = feedEndpointsFor(effectiveMode);
  const stream = new UserDataStream({
    client, wsBase: ws, sessionId: session.id,
    getSession: () => sessionStore.get(session.id),
    persist: (s) => { sessionStore.update(s.id, s); },
    broadcast: (text) => {
      try {
        chatWsService.broadcastToUser(session.userId, {
          type: WS_MESSAGE_TYPE.NOTIFICATION, source: 'trading_manager', sessionId: session.id,
          appName: session.appName, text, at: Date.now(),
        });
      } catch { /* WS opsional */ }
    },
  });
  userStreams.set(session.id, stream);
  stream.start().catch(() => { /* runtime/network */ });
}

function stopUserDataStream(sessionId: string): void {
  const s = userStreams.get(sessionId);
  if (s) s.stop();
  userStreams.delete(sessionId);
}

function stopVolatileReranking(sessionId: string): void {
  const t = rerankTimers.get(sessionId);
  if (t) clearInterval(t);
  rerankTimers.delete(sessionId);
}

export function stopTradingSession(sessionId: string): void {
  getRunner().stop(sessionId);
  stopVolatileReranking(sessionId);
  stopUserDataStream(sessionId);
}

export function isTradingSessionMonitoring(sessionId: string): boolean {
  return getRunner().isRunning(sessionId);
}

export function recoverTradingSessionsOnBoot(): number {
  let paused = 0;
  for (const session of sessionStore.listAll('running')) {
    stopTradingSession(session.id);
    const updated = sessionStore.update(session.id, {
      status: 'paused',
      stopReason: 'paused_restart',
    });
    if (updated) paused++;
  }
  return paused;
}

/** Backward-compatible scoped boot recovery. */
export function recoverOnBoot(userId: string, appName: string): number {
  let paused = 0;
  for (const session of sessionStore.list(userId, appName, 'running')) {
    stopTradingSession(session.id);
    const updated = sessionStore.update(session.id, {
      status: 'paused',
      stopReason: 'paused_restart',
    });
    if (updated) paused++;
  }
  return paused;
}

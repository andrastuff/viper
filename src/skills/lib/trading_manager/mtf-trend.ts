// ============================================================
// TRADING MANAGER — MULTI-TIMEFRAME TREND (Tahap 2)
// ============================================================
// Tren TF lebih tinggi (1h & 4h) sebagai FILTER "jangan lawan tren besar".
// Tren = EMA(fast) vs EMA(slow) pada klines TF tsb; netral bila beda < epsilon.
//
// Dipakai dua arah:
//   - SOFT: dimasukkan ke prompt LLM (konteks).
//   - HARD: `evaluateMtfAlignment` (MURNI) memblokir entry yang melawan tren 4h.
//
// Memakai venue EKSEKUSI (testnet) agar tren konsisten dgn seri harga yang ditrade.
// Cache sinkron diisi refresh periodik (start) — pola sama market-data/market-context.
// fetch & base injectable utk test.
// ============================================================

import { ema } from './market-snapshot';
import { MarketDataService } from './market-data';
import type { Candle, MarketMode, MtfTrend, TrendDir, TradeSide } from './types';

const TESTNET_REST = process.env.BINANCE_FUTURES_TESTNET_REST || 'https://testnet.binancefuture.com';
// TF konteks untuk scalper SHORT-TERM: bukan 1h/4h (long-term), tapi 5m/15m (env override).
// "mid" = sedikit di atas TF entry (1m); "high" = konfirmasi tren beberapa langkah di atas.
const TF_MID = process.env.TRADING_MTF_TF_MID || '5m';
const TF_HIGH = process.env.TRADING_MTF_TF_HIGH || '15m';
const DEFAULT_TTL_MS = 10 * 60_000; // 5m/15m berubah lebih cepat dari 1h/4h → valid 10 menit
const FAST = 20;
const SLOW = 50;
const NEUTRAL_EPS = 0.0005; // |fast-slow|/slow < 0.05% → netral

type FetchImpl = typeof fetch;

interface Entry { trend: MtfTrend; updatedAt: number; }

export interface MtfTrendOptions {
  baseUrl?: string;
  fetchImpl?: FetchImpl;
  klineLimit?: number;
}

/** Tren dari sederet candle: EMA20 vs EMA50 + ambang netral. */
export function trendFromCandles(candles: Candle[]): { dir: TrendDir; fast: number; slow: number } {
  const closes = candles.map(c => c.close);
  const fast = ema(closes, FAST);
  const slow = ema(closes, SLOW);
  if (!Number.isFinite(fast) || !Number.isFinite(slow) || !(slow > 0) || closes.length < SLOW) {
    return { dir: 'neutral', fast, slow };
  }
  const rel = (fast - slow) / slow;
  const dir: TrendDir = rel > NEUTRAL_EPS ? 'up' : rel < -NEUTRAL_EPS ? 'down' : 'neutral';
  return { dir, fast, slow };
}

/**
 * Gerbang deterministik (MURNI): apakah `side` selaras dengan tren TF tinggi (15m default)?
 * Aturan: JANGAN lawan tren TF-high. naik → blok SHORT; turun → blok LONG.
 * netral / data tak ada → diizinkan (gate tidak memblokir saat ragu).
 */
export function evaluateMtfAlignment(side: TradeSide, mtf?: MtfTrend): { aligned: boolean; reason: string } {
  if (!mtf) return { aligned: true, reason: 'no_mtf_data' };
  if (mtf.trendHigh === 'up' && side === 'SHORT') return { aligned: false, reason: `SHORT melawan tren ${TF_HIGH} (up)` };
  if (mtf.trendHigh === 'down' && side === 'LONG') return { aligned: false, reason: `LONG melawan tren ${TF_HIGH} (down)` };
  return { aligned: true, reason: `selaras tren ${TF_HIGH} (${mtf.trendHigh})` };
}

function oppFor(side: TradeSide): TrendDir { return side === 'LONG' ? 'down' : 'up'; }

/**
 * Gate MTF khusus scalping (lebih ketat) + penalti keyakinan. TF konteks = 5m/15m (default).
 * Umum: jangan lawan tren TF-high; tanpa data → izinkan + penalti 0.1.
 * stable: TF-mid berlawanan → blok; mid/high netral → izinkan + penalti kecil.
 * volatile balanced: blok hanya bila mid & high sama-sama melawan; selain itu izin + penalti.
 */
export function evaluateScalpingMtfAlignment(
  side: TradeSide,
  mtf: MtfTrend | undefined,
  marketMode: MarketMode,
): { aligned: boolean; reason: string; confidencePenalty: number } {
  if (!mtf) return { aligned: true, reason: 'no_mtf_data', confidencePenalty: 0.1 };

  if (marketMode === 'volatile') {
    const opposite = oppFor(side);
    if (mtf.trendMid === opposite && mtf.trendHigh === opposite) {
      return { aligned: false, reason: `volatile balanced: ${TF_MID} & ${TF_HIGH} sama-sama melawan ${side} (${TF_MID}=${mtf.trendMid}, ${TF_HIGH}=${mtf.trendHigh})`, confidencePenalty: 0 };
    }
    let penalty = 0;
    if (mtf.trendHigh === opposite) penalty += 0.1;
    else if (mtf.trendHigh === 'neutral') penalty += 0.03;
    if (mtf.trendMid === opposite) penalty += 0.05;
    else if (mtf.trendMid === 'neutral') penalty += 0.03;
    return { aligned: true, reason: `volatile balanced: ${TF_MID}=${mtf.trendMid}, ${TF_HIGH}=${mtf.trendHigh}, side=${side}`, confidencePenalty: penalty };
  }

  // stable
  // Hard: stable tetap jangan lawan TF-high.
  if (mtf.trendHigh === 'up' && side === 'SHORT') return { aligned: false, reason: `SHORT melawan ${TF_HIGH} (up)`, confidencePenalty: 0 };
  if (mtf.trendHigh === 'down' && side === 'LONG') return { aligned: false, reason: `LONG melawan ${TF_HIGH} (down)`, confidencePenalty: 0 };
  if (mtf.trendMid === oppFor(side)) return { aligned: false, reason: `stable: ${TF_MID} berlawanan (${mtf.trendMid})`, confidencePenalty: 0 };
  let penalty = 0;
  if (mtf.trendMid === 'neutral') penalty += 0.05;
  if (mtf.trendHigh === 'neutral') penalty += 0.1;
  return { aligned: true, reason: `stable selaras (${TF_MID}=${mtf.trendMid}, ${TF_HIGH}=${mtf.trendHigh})`, confidencePenalty: penalty };
}

export class MtfTrendService {
  private cache = new Map<string, Entry>();
  private baseUrl: string;
  private fetchImpl: FetchImpl;
  private klineLimit: number;
  private timer: NodeJS.Timeout | null = null;
  private symbols: string[] = [];

  constructor(opts: MtfTrendOptions = {}) {
    this.baseUrl = opts.baseUrl || TESTNET_REST;
    this.fetchImpl = opts.fetchImpl || fetch;
    this.klineLimit = opts.klineLimit ?? 100;
  }

  /** Set endpoint REST sesuai venue (live/testnet) — klines TF harus dari venue benar. */
  configure(restBase: string): void {
    if (restBase) this.baseUrl = restBase;
  }

  get(symbol: string, maxAgeMs = DEFAULT_TTL_MS): MtfTrend | undefined {
    const e = this.cache.get(symbol.toUpperCase());
    if (!e) return undefined;
    if (Date.now() - e.updatedAt > maxAgeMs) return undefined;
    return e.trend;
  }

  set(symbol: string, trend: MtfTrend): void {
    this.cache.set(symbol.toUpperCase(), { trend, updatedAt: Date.now() });
  }

  private async fetchKlines(symbol: string, interval: string): Promise<Candle[] | null> {
    try {
      const url = `${this.baseUrl}/fapi/v1/klines?symbol=${symbol.toUpperCase()}&interval=${interval}&limit=${this.klineLimit}`;
      const res = await this.fetchImpl(url);
      if (!res.ok) return null;
      const data = (await res.json()) as any[];
      if (!Array.isArray(data)) return null;
      return data.map(k => MarketDataService.normalizeKline(k));
    } catch {
      return null;
    }
  }

  async buildTrend(symbol: string): Promise<MtfTrend> {
    const sym = symbol.toUpperCase();
    const [cMid, cHigh] = await Promise.all([this.fetchKlines(sym, TF_MID), this.fetchKlines(sym, TF_HIGH)]);
    const t1 = cMid ? trendFromCandles(cMid) : null;
    const t4 = cHigh ? trendFromCandles(cHigh) : null;
    return {
      symbol: sym,
      trendMid: t1?.dir ?? 'neutral',
      trendHigh: t4?.dir ?? 'neutral',
      emaMid: t1 ? { fast: t1.fast, slow: t1.slow } : undefined,
      emaHigh: t4 ? { fast: t4.fast, slow: t4.slow } : undefined,
      takenAt: Date.now(),
    };
  }

  async refresh(symbol: string): Promise<void> {
    this.cache.set(symbol.toUpperCase(), { trend: await this.buildTrend(symbol), updatedAt: Date.now() });
  }

  async refreshAll(symbols: string[]): Promise<void> {
    await Promise.all(symbols.map(s => this.refresh(s).catch(() => { /* best-effort */ })));
  }

  /** Refresh periodik (default 3 menit; TF tinggi lambat berubah). Non-blocking. */
  start(symbols: string[], intervalMs = 180_000): void {
    this.symbols = symbols.map(s => s.toUpperCase());
    this.refreshAll(this.symbols).catch(() => { /* runtime/network */ });
    if (this.timer) return;
    this.timer = setInterval(() => { this.refreshAll(this.symbols).catch(() => {}); }, intervalMs);
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}

export const mtfTrend = new MtfTrendService();

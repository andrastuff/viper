// ============================================================
// TRADING MANAGER — MARKET CONTEXT (Tahap 1: positioning/sentiment)
// ============================================================
// Mengambil data futures yang TIDAK terlihat dari candle: funding rate, open
// interest (+trend), rasio long/short crowd & top-trader, serta taker buy/sell.
//
// Sumber = MAINNET PUBLIK (https://fapi.binance.com) — endpoint /futures/data/*
// TIDAK tersedia di testnet, dan sentimen hanya bermakna di pasar nyata. Read-only,
// tanpa API key. Eksekusi tetap di testnet; ini hanya KONTEKS untuk LLM.
//
// Cache sinkron (get) diisi oleh refresh periodik (start) — pola sama seperti
// market-data: snapshotOf membaca cache tanpa await. fetch injectable utk test.
// ============================================================

import type { PositioningContext } from './types';

const MAINNET_FUTURES = process.env.BINANCE_FUTURES_DATA_REST || 'https://fapi.binance.com';
const DEFAULT_PERIOD = '5m';
const DEFAULT_TTL_MS = 10 * 60_000; // konteks dianggap basi setelah 10 menit

type FetchImpl = typeof fetch;

interface Entry { ctx: PositioningContext; updatedAt: number; }

export interface MarketContextOptions {
  baseUrl?: string;
  fetchImpl?: FetchImpl;
  period?: string;     // window data agregat ('5m' | '15m' | '1h' ...)
}

export class MarketContextService {
  private cache = new Map<string, Entry>();
  private baseUrl: string;
  private fetchImpl: FetchImpl;
  private period: string;
  private timer: NodeJS.Timeout | null = null;
  private symbols: string[] = [];

  constructor(opts: MarketContextOptions = {}) {
    this.baseUrl = opts.baseUrl || MAINNET_FUTURES;
    this.fetchImpl = opts.fetchImpl || fetch;
    this.period = opts.period || DEFAULT_PERIOD;
  }

  /** Baca konteks dari cache (sinkron). undefined bila belum tersedia/terlalu basi. */
  get(symbol: string, maxAgeMs = DEFAULT_TTL_MS): PositioningContext | undefined {
    const e = this.cache.get(symbol.toUpperCase());
    if (!e) return undefined;
    if (Date.now() - e.updatedAt > maxAgeMs) return undefined;
    return e.ctx;
  }

  /** Set manual (dipakai test / seed). */
  set(symbol: string, ctx: PositioningContext): void {
    this.cache.set(symbol.toUpperCase(), { ctx, updatedAt: Date.now() });
  }

  // ── Fetch helpers (toleran error per-endpoint) ─────────────

  private async json(path: string): Promise<any | null> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  /** Susun PositioningContext dari beberapa endpoint. Sebagian gagal → field kosong, tetap dipakai. */
  async buildContext(symbol: string): Promise<PositioningContext> {
    const sym = symbol.toUpperCase();
    const p = this.period;
    const [premium, oiNow, oiHist, lsAccount, lsTop, taker] = await Promise.all([
      this.json(`/fapi/v1/premiumIndex?symbol=${sym}`),
      this.json(`/fapi/v1/openInterest?symbol=${sym}`),
      this.json(`/futures/data/openInterestHist?symbol=${sym}&period=${p}&limit=2`),
      this.json(`/futures/data/globalLongShortAccountRatio?symbol=${sym}&period=${p}&limit=1`),
      this.json(`/futures/data/topLongShortPositionRatio?symbol=${sym}&period=${p}&limit=1`),
      this.json(`/futures/data/takerlongshortRatio?symbol=${sym}&period=${p}&limit=1`),
    ]);

    const ctx: PositioningContext = { symbol: sym, takenAt: Date.now() };

    // Funding: lastFundingRate per 8 jam → disetahunkan ≈ rate * 3 * 365 * 100.
    const fr = num(premium?.lastFundingRate);
    if (fr != null) {
      ctx.fundingRate = fr;
      ctx.fundingAnnualizedPct = fr * 3 * 365 * 100;
    }

    // Open interest sekarang + %Δ dari hist (entri terlama→terbaru).
    const oi = num(oiNow?.openInterest);
    if (oi != null) ctx.openInterest = oi;
    if (Array.isArray(oiHist) && oiHist.length >= 2) {
      const first = num(oiHist[0]?.sumOpenInterest);
      const last = num(oiHist[oiHist.length - 1]?.sumOpenInterest);
      if (first != null && last != null && first > 0) {
        ctx.openInterestChangePct = ((last - first) / first) * 100;
      }
    }

    // Rasio long/short crowd & top trader.
    const lsa = num(pickLast(lsAccount)?.longShortRatio);
    if (lsa != null) ctx.longShortAccountRatio = lsa;
    const lst = num(pickLast(lsTop)?.longShortRatio);
    if (lst != null) ctx.topTraderLongShortRatio = lst;

    // Taker buy/sell ratio.
    const tk = num(pickLast(taker)?.buySellRatio);
    if (tk != null) ctx.takerBuySellRatio = tk;

    return ctx;
  }

  async refresh(symbol: string): Promise<void> {
    const ctx = await this.buildContext(symbol);
    this.cache.set(symbol.toUpperCase(), { ctx, updatedAt: Date.now() });
  }

  async refreshAll(symbols: string[]): Promise<void> {
    await Promise.all(symbols.map(s => this.refresh(s).catch(() => { /* best-effort */ })));
  }

  /** Mulai refresh periodik (default 60s). Non-blocking; aman dipanggil ganda. */
  start(symbols: string[], intervalMs = 60_000): void {
    this.symbols = symbols.map(s => s.toUpperCase());
    this.refreshAll(this.symbols).catch(() => { /* runtime/network */ });
    if (this.timer) return;
    this.timer = setInterval(() => { this.refreshAll(this.symbols).catch(() => {}); }, intervalMs);
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }
}

function num(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function pickLast(arr: any): any {
  return Array.isArray(arr) && arr.length ? arr[arr.length - 1] : null;
}

// Singleton — hidup selama proses (sama seperti marketData/runner).
export const marketContext = new MarketContextService();

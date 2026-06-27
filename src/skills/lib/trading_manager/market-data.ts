// ============================================================
// TRADING MANAGER — MARKET DATA (Phase 3)
// ============================================================
// Price cache Binance USD-M Futures (testnet): REST seed + WS stream.
// Logika cache/stale/normalisasi MURNI (testable tanpa jaringan); koneksi
// REST/WS hanya jalan saat runtime (server + network).
//
// Tidak ada indikator di sini (itu market-snapshot.ts, Phase 6).
// ============================================================

import WebSocket from 'ws';
import { RISK_DEFAULTS, type Candle } from './types';

const TESTNET_REST = process.env.BINANCE_FUTURES_TESTNET_REST || 'https://testnet.binancefuture.com';
const TESTNET_WS = process.env.BINANCE_FUTURES_TESTNET_WS || 'wss://stream.binancefuture.com/stream';
const DEFAULT_STALE_MS = 15_000;

interface PriceEntry {
  symbol: string;
  lastPrice: number;
  markPrice: number;
  candles: Candle[];
  updatedAt: number;
}

export class MarketDataService {
  private cache = new Map<string, PriceEntry>();
  private ws: WebSocket | null = null;
  private symbols: string[] = [];
  private interval = '1m';
  private maxCandles = 150;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private started = false;
  // Endpoint per-venue (mode-aware). Default testnet; runtime memanggil configure() utk live.
  private restBase = TESTNET_REST;
  private wsBase = TESTNET_WS;

  /** Set endpoint feed sesuai venue (live/testnet) SEBELUM start. */
  configure(restBase: string, wsBase: string): void {
    if (restBase) this.restBase = restBase;
    if (wsBase) this.wsBase = wsBase;
  }

  /** Host REST aktif (utk validasi/diagnostik). */
  restHost(): string { return this.restBase; }

  // ── Pure cache logic (testable) ───────────────────────────

  private entry(symbol: string): PriceEntry {
    const s = symbol.toUpperCase();
    let e = this.cache.get(s);
    if (!e) {
      e = { symbol: s, lastPrice: 0, markPrice: 0, candles: [], updatedAt: 0 };
      this.cache.set(s, e);
    }
    return e;
  }

  setTicker(symbol: string, lastPrice: number, markPrice?: number): void {
    const e = this.entry(symbol);
    if (Number.isFinite(lastPrice) && lastPrice > 0) e.lastPrice = lastPrice;
    if (markPrice != null && Number.isFinite(markPrice) && markPrice > 0) e.markPrice = markPrice;
    e.updatedAt = Date.now();
  }

  /** Tambah/replace candle (dedupe by closeTime), jaga window maxCandles. */
  setKline(symbol: string, candle: Candle): void {
    const e = this.entry(symbol);
    const idx = e.candles.findIndex(c => c.closeTime === candle.closeTime);
    if (idx >= 0) e.candles[idx] = candle;
    else e.candles.push(candle);
    e.candles.sort((a, b) => a.closeTime - b.closeTime);
    if (e.candles.length > this.maxCandles) e.candles = e.candles.slice(-this.maxCandles);
    if (candle.close > 0) e.lastPrice = candle.close;
    e.updatedAt = Date.now();
  }

  seedCandles(symbol: string, candles: Candle[]): void {
    const e = this.entry(symbol);
    e.candles = [...candles].sort((a, b) => a.closeTime - b.closeTime).slice(-this.maxCandles);
    if (e.candles.length) e.lastPrice = e.candles[e.candles.length - 1].close;
    e.updatedAt = Date.now();
  }

  /** Set mark price (dari stream markPriceUpdate). Tidak menyentuh lastPrice. */
  setMarkPrice(symbol: string, markPrice: number): void {
    const e = this.entry(symbol);
    if (Number.isFinite(markPrice) && markPrice > 0) e.markPrice = markPrice;
    e.updatedAt = Date.now();
  }

  getPrice(symbol: string): number | undefined {
    const e = this.cache.get(symbol.toUpperCase());
    return e && e.lastPrice > 0 ? e.lastPrice : undefined;
  }

  /** Mark price (#5: untuk risk/unrealized/SL-TP). Fallback ke last price bila belum ada. */
  getMarkPrice(symbol: string): number | undefined {
    const e = this.cache.get(symbol.toUpperCase());
    if (!e) return undefined;
    return e.markPrice > 0 ? e.markPrice : (e.lastPrice > 0 ? e.lastPrice : undefined);
  }

  getCandles(symbol: string): Candle[] {
    return this.cache.get(symbol.toUpperCase())?.candles ?? [];
  }

  getEntry(symbol: string): PriceEntry | undefined {
    return this.cache.get(symbol.toUpperCase());
  }

  /** True bila data simbol kedaluwarsa (feed mati) → runner harus pause. */
  isStale(symbol: string, maxAgeMs = DEFAULT_STALE_MS): boolean {
    const e = this.cache.get(symbol.toUpperCase());
    if (!e || e.updatedAt === 0) return true;
    return Date.now() - e.updatedAt > maxAgeMs;
  }

  /** Normalisasi kline array Binance → Candle. */
  static normalizeKline(raw: any[]): Candle {
    return {
      open: parseFloat(raw[1]),
      high: parseFloat(raw[2]),
      low: parseFloat(raw[3]),
      close: parseFloat(raw[4]),
      volume: parseFloat(raw[5]),
      closeTime: Number(raw[6]),
    };
  }

  /** Simbol yang diizinkan (P3.4) — fixed allowlist konservatif. */
  allowedSymbols(): string[] {
    return [...RISK_DEFAULTS.allowedSymbols];
  }

  // ── REST seed (runtime) ───────────────────────────────────

  async fetchKlines(symbol: string, interval = this.interval, limit = 100): Promise<Candle[]> {
    const url = `${this.restBase}/fapi/v1/klines?symbol=${symbol.toUpperCase()}&interval=${interval}&limit=${limit}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`klines ${symbol} ${res.status}`);
    const data = (await res.json()) as any[];
    return data.map(k => MarketDataService.normalizeKline(k));
  }

  async fetchMarkPrice(symbol: string): Promise<number> {
    const url = `${this.restBase}/fapi/v1/premiumIndex?symbol=${symbol.toUpperCase()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`markPrice ${symbol} ${res.status}`);
    const data = (await res.json()) as any;
    return parseFloat(data.markPrice);
  }

  async fetchExchangeInfo(): Promise<any> {
    const res = await fetch(`${this.restBase}/fapi/v1/exchangeInfo`);
    if (!res.ok) throw new Error(`exchangeInfo ${res.status}`);
    return res.json();
  }

  // ── WS stream (runtime) ───────────────────────────────────

  async start(symbols?: string[], interval = '1m'): Promise<void> {
    this.symbols = (symbols && symbols.length ? symbols : this.allowedSymbols()).map(s => s.toUpperCase());
    this.interval = interval;
    this.started = true;

    // Seed candles via REST (best-effort).
    await Promise.all(this.symbols.map(async sym => {
      try { this.seedCandles(sym, await this.fetchKlines(sym, interval, 100)); } catch { /* runtime/network */ }
    }));

    this.connect();
  }

  stop(): void {
    this.started = false;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.disposeSocket(this.ws);
    this.ws = null;
  }

  private connect(): void {
    if (!this.started || this.symbols.length === 0) return;
    // Tutup koneksi lama (mis. saat re-rank simbol) — lepas listener agar tak memicu reconnect-loop.
    if (this.ws) { this.disposeSocket(this.ws); this.ws = null; }
    const streams = this.symbols.flatMap(s => [`${s.toLowerCase()}@ticker`, `${s.toLowerCase()}@markPrice@1s`, `${s.toLowerCase()}@kline_${this.interval}`]).join('/');
    const url = `${this.wsBase}?streams=${streams}`;

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
      this.ws = socket;
    } catch {
      this.scheduleReconnect();
      return;
    }

    socket.on('message', (buf: WebSocket.RawData) => this.handleMessage(buf.toString()));
    socket.on('close', () => {
      if (this.ws === socket) this.ws = null;
      this.scheduleReconnect();
    });
    socket.on('error', () => {
      if (this.ws === socket) this.ws = null;
      this.disposeSocket(socket);
      this.scheduleReconnect();
    });
  }

  private disposeSocket(socket: WebSocket | null): void {
    if (!socket) return;
    try {
      socket.removeAllListeners();
      socket.on('error', () => { /* swallow shutdown errors */ });
      if (socket.readyState === WebSocket.OPEN) socket.close();
      else if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.CLOSING) socket.terminate();
    } catch { /* noop */ }
  }

  private handleMessage(raw: string): void {
    try {
      const msg = JSON.parse(raw);
      const data = msg?.data ?? msg;
      const evt = data?.e;
      const symbol = data?.s;
      if (!symbol) return;
      if (evt === '24hrTicker') {
        this.setTicker(symbol, parseFloat(data.c));
      } else if (evt === 'markPriceUpdate') {
        // #5: mark price terpisah (untuk risk/unrealized/SL-TP, selaras Binance)
        this.setMarkPrice(symbol, parseFloat(data.p));
      } else if (evt === 'kline' && data.k?.x === true) {
        // hanya candle yang sudah close
        this.setKline(symbol, {
          open: parseFloat(data.k.o), high: parseFloat(data.k.h), low: parseFloat(data.k.l),
          close: parseFloat(data.k.c), volume: parseFloat(data.k.v), closeTime: Number(data.k.T),
        });
      }
    } catch { /* abaikan pesan rusak */ }
  }

  private scheduleReconnect(): void {
    if (!this.started || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 3000);
  }
}

// Singleton — hidup selama proses (sama seperti runner).
export const marketData = new MarketDataService();

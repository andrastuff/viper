// ============================================================
// TRADING MANAGER — SYMBOL SELECTOR (mode volatile)
// ============================================================
// Mode volatile = "cari coin aktif". Scan SELURUH perpetual USDT di Binance
// (mainnet publik, read-only), ranking by |priceChange%| dengan LANTAI likuiditas
// (quoteVolume) agar tidak kena coin tipis/tak tradeable. Pilih top-N.
//
// Catatan jujur: scan dari mainnet (sentimen pasar nyata). Di paper/testnet, coin
// yang tak ada di venue eksekusi akan gagal ambil candle → otomatis tak ditrade
// (degradasi aman). Di live, seluruhnya tersedia.
// fetch & base injectable utk test.
// ============================================================

import { isUntradeable } from './tradeability';

const MAINNET_FUTURES = process.env.BINANCE_FUTURES_DATA_REST || 'https://fapi.binance.com';
// Lantai likuiditas default: abaikan coin dgn quoteVolume 24j < nilai ini (anti micro-cap).
// Lantai likuiditas: hindari coin tipis (book kosong → market order ditolak filter PERCENT_PRICE -4131).
const DEFAULT_MIN_QUOTE_VOLUME = Number(process.env.TRADING_VOLATILE_MIN_QUOTE_VOLUME) || 200_000_000;

type FetchImpl = typeof fetch;

export interface SymbolScore {
  symbol: string;
  priceChangePct: number;
  quoteVolume: number;
}

export interface SymbolSelectorOptions {
  baseUrl?: string;
  fetchImpl?: FetchImpl;
  minQuoteVolume?: number;
}

export class SymbolSelectorService {
  private baseUrl: string;
  private fetchImpl: FetchImpl;
  private minQuoteVolume: number;

  constructor(opts: SymbolSelectorOptions = {}) {
    this.baseUrl = opts.baseUrl || MAINNET_FUTURES;
    this.fetchImpl = opts.fetchImpl || fetch;
    this.minQuoteVolume = opts.minQuoteVolume ?? DEFAULT_MIN_QUOTE_VOLUME;
  }

  /** Hanya perpetual USDT murni (buang delivery futures 'BTCUSDT_240628', bukan-USDT). */
  private isTradablePerp(symbol: string): boolean {
    return /^[A-Z0-9]+USDT$/.test(symbol) && !symbol.includes('_');
  }

  /** Ranking dari array ticker 24h → top-N by |priceChange%| dgn lantai likuiditas. (Murni, testable.) */
  rank(tickers: any[], limit: number): SymbolScore[] {
    const scored: SymbolScore[] = [];
    for (const t of tickers || []) {
      const symbol = String(t?.symbol || '').toUpperCase();
      if (!this.isTradablePerp(symbol)) continue;
      if (isUntradeable(symbol)) continue; // terbukti book tipis di venue → jangan dipilih ulang
      const quoteVolume = Number(t?.quoteVolume);
      const priceChangePct = Number(t?.priceChangePercent);
      if (!Number.isFinite(quoteVolume) || !Number.isFinite(priceChangePct)) continue;
      if (quoteVolume < this.minQuoteVolume) continue;
      scored.push({ symbol, priceChangePct, quoteVolume });
    }
    scored.sort((a, b) => Math.abs(b.priceChangePct) - Math.abs(a.priceChangePct));
    return scored.slice(0, Math.max(1, limit));
  }

  /** Ambil ticker 24h seluruh pasar lalu pilih top-N teraktif. Gagal → []. */
  async topVolatile(limit = 3): Promise<string[]> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/fapi/v1/ticker/24hr`);
      if (!res.ok) return [];
      const data = (await res.json()) as any[];
      return this.rank(data, limit).map(s => s.symbol);
    } catch {
      return [];
    }
  }

  async volatileBatch(poolLimit = 12, batchSize = 6, anchorSize = 3): Promise<string[]> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/fapi/v1/ticker/24hr`);
      if (!res.ok) return [];
      const data = (await res.json()) as any[];
      const pool = this.rank(data, Math.max(poolLimit, batchSize)).map(s => s.symbol);
      if (pool.length <= batchSize) return pool;
      const anchors = pool.slice(0, Math.max(0, Math.min(anchorSize, batchSize)));
      const rest = this.shuffle(pool.slice(anchors.length));
      return Array.from(new Set([...anchors, ...rest])).slice(0, batchSize);
    } catch {
      return [];
    }
  }

  private shuffle<T>(items: T[]): T[] {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

export const symbolSelector = new SymbolSelectorService();

// ============================================================
// TRADING MANAGER — BINANCE FUTURES SIGNED CLIENT (Phase 8)
// ============================================================
// Klien REST tertanda-tangan untuk Binance USD-M Futures (testnet by default).
// `sign`/`buildSignedQuery` MURNI & testable. Network (signedRequest) runtime-only.
// LIVE tetap di belakang gate Phase 9; default testnet.
// ============================================================

import crypto from 'node:crypto';

export interface BinanceCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface BinanceClientConfig {
  baseUrl?: string;       // default testnet
  credentials: BinanceCredentials;
  recvWindow?: number;
}

export type OrderSide = 'BUY' | 'SELL';

const TESTNET_REST = 'https://testnet.binancefuture.com';

interface SymbolRules {
  symbol: string;
  quantityStep: number;
  minQty: number;
  priceTick: number;
  minNotional: number;
}

export class BinanceFuturesClient {
  private baseUrl: string;
  private recvWindow: number;
  private rulesCache = new Map<string, SymbolRules>();
  private timeOffsetMs = 0;
  private lastTimeSyncAt = 0;

  constructor(private cfg: BinanceClientConfig) {
    this.baseUrl = cfg.baseUrl || process.env.BINANCE_FUTURES_TESTNET_REST || TESTNET_REST;
    this.recvWindow = cfg.recvWindow ?? 5000;
  }

  // ── Signing (pure, testable) ───────────────────────────────

  sign(query: string): string {
    return crypto.createHmac('sha256', this.cfg.credentials.apiSecret).update(query).digest('hex');
  }

  buildSignedQuery(params: Record<string, string | number | boolean>, now: number = Date.now() + this.timeOffsetMs): string {
    const merged: Record<string, string | number | boolean> = { ...params, timestamp: now, recvWindow: this.recvWindow };
    const qs = Object.entries(merged)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');
    return `${qs}&signature=${this.sign(qs)}`;
  }

  // ── Network (runtime) ──────────────────────────────────────

  private async publicRequest(path: string, params: Record<string, string | number | boolean> = {}): Promise<any> {
    const qs = Object.entries(params)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join('&');
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`GET ${path} ${res.status}: ${await res.text()}`);
    return res.json();
  }

  private async syncServerTime(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.lastTimeSyncAt < 60_000) return;
    const started = Date.now();
    const data = await this.publicRequest('/fapi/v1/time');
    const serverTime = Number(data?.serverTime);
    if (!Number.isFinite(serverTime) || !(serverTime > 0)) return;
    const localMidpoint = Math.floor((started + Date.now()) / 2);
    this.timeOffsetMs = serverTime - localMidpoint;
    this.lastTimeSyncAt = Date.now();
  }

  private async signedRequest(method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string | number | boolean>, retry = true): Promise<any> {
    await this.syncServerTime();
    const query = this.buildSignedQuery(params);
    const url = `${this.baseUrl}${path}?${query}`;
    const res = await fetch(url, { method, headers: { 'X-MBX-APIKEY': this.cfg.credentials.apiKey } });
    if (!res.ok) {
      const body = await res.text();
      if (retry && body.includes('"code":-1021')) {
        await this.syncServerTime(true);
        return this.signedRequest(method, path, params, false);
      }
      throw new Error(`${method} ${path} ${res.status}: ${body}`);
    }
    return res.json();
  }

  // ── User Data Stream (listenKey: header API-key, TANPA signature) ──
  private async apiKeyRequest(method: 'POST' | 'PUT' | 'DELETE', path: string): Promise<any> {
    const res = await fetch(`${this.baseUrl}${path}`, { method, headers: { 'X-MBX-APIKEY': this.cfg.credentials.apiKey } });
    if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  /** Buat listenKey utk user data stream. */
  async createListenKey(): Promise<string> {
    const d = await this.apiKeyRequest('POST', '/fapi/v1/listenKey');
    return String(d?.listenKey || '');
  }
  /** Perpanjang listenKey (panggil tiap ~30 menit; kedaluwarsa 60 menit). */
  keepAliveListenKey(): Promise<any> { return this.apiKeyRequest('PUT', '/fapi/v1/listenKey'); }
  /** Tutup listenKey saat sesi berhenti. */
  closeListenKey(): Promise<any> { return this.apiKeyRequest('DELETE', '/fapi/v1/listenKey'); }

  private async getSymbolRules(symbol: string): Promise<SymbolRules> {
    const normalized = symbol.toUpperCase();
    const cached = this.rulesCache.get(normalized);
    if (cached) return cached;

    const info = await this.publicRequest('/fapi/v1/exchangeInfo');
    const item = Array.isArray(info?.symbols)
      ? info.symbols.find((s: any) => String(s?.symbol).toUpperCase() === normalized)
      : null;

    if (!item) throw new Error(`Symbol rules not found for ${normalized}`);

    const lot = item.filters?.find((f: any) => f.filterType === 'LOT_SIZE');
    const price = item.filters?.find((f: any) => f.filterType === 'PRICE_FILTER');
    const notional = item.filters?.find((f: any) => f.filterType === 'MIN_NOTIONAL' || f.filterType === 'NOTIONAL');
    const rules: SymbolRules = {
      symbol: normalized,
      quantityStep: Number(lot?.stepSize) || 0,
      minQty: Number(lot?.minQty) || 0,
      priceTick: Number(price?.tickSize) || 0,
      minNotional: Number(notional?.notional ?? notional?.minNotional) || 5,
    };

    if (!(rules.quantityStep > 0) || !(rules.priceTick > 0)) {
      throw new Error(`Invalid symbol precision rules for ${normalized}`);
    }

    this.rulesCache.set(normalized, rules);
    return rules;
  }

  private decimalsFromStep(step: number): number {
    const text = step.toString();
    if (text.includes('e-')) return Number(text.split('e-')[1]) || 0;
    const fraction = text.split('.')[1] || '';
    return fraction.replace(/0+$/, '').length;
  }

  private formatByStep(value: number, step: number, mode: 'floor' | 'round'): string {
    if (!Number.isFinite(value) || !(value > 0)) {
      throw new Error(`Invalid order value: ${value}`);
    }

    const ratio = value / step;
    const adjusted = mode === 'floor'
      ? Math.floor(ratio + 1e-10) * step
      : Math.round(ratio) * step;
    const decimals = this.decimalsFromStep(step);
    return adjusted.toFixed(decimals);
  }

  private async formatQuantity(symbol: string, quantity: number): Promise<string> {
    const rules = await this.getSymbolRules(symbol);
    const formatted = this.formatByStep(quantity, rules.quantityStep, 'floor');
    const numeric = Number(formatted);
    if (!(numeric >= rules.minQty) || !(numeric > 0)) {
      throw new Error(`Quantity ${quantity} is below minQty ${rules.minQty} for ${rules.symbol}`);
    }
    return formatted;
  }

  private async formatMarketQuantity(symbol: string, quantity: number, referencePrice?: number): Promise<string> {
    const rules = await this.getSymbolRules(symbol);
    let targetQty = quantity;
    if (referencePrice && referencePrice > 0 && rules.minNotional > 0 && rules.quantityStep > 0) {
      // Ceil to step boundary so flooring in formatQuantity can't drop notional below minNotional.
      const minQtyByNotional = Math.ceil(rules.minNotional / (referencePrice * rules.quantityStep)) * rules.quantityStep;
      targetQty = Math.max(targetQty, minQtyByNotional);
    }
    return this.formatQuantity(symbol, targetQty);
  }

  private async formatPrice(symbol: string, price: number): Promise<string> {
    const rules = await this.getSymbolRules(symbol);
    return this.formatByStep(price, rules.priceTick, 'round');
  }

  setLeverage(symbol: string, leverage: number): Promise<any> {
    return this.signedRequest('POST', '/fapi/v1/leverage', { symbol: symbol.toUpperCase(), leverage });
  }

  /** Best bid/ask (book ticker) — publik. */
  async getBookTicker(symbol: string): Promise<{ bid: number; ask: number }> {
    const d = await this.publicRequest('/fapi/v1/ticker/bookTicker', { symbol: symbol.toUpperCase() });
    return { bid: Number(d?.bidPrice), ask: Number(d?.askPrice) };
  }

  /**
   * Preflight likuiditas: tolak entry bila SPREAD bid/ask terlalu lebar (book tipis).
   * Mencegah -4131 (PERCENT_PRICE) sekaligus fill buruk. Fail-OPEN: jika cek gagal/tak ada
   * data → tidak memblok (biar order tetap dicoba; -4131 ditangani anggun bila terjadi).
   */
  async assertTradableSpread(symbol: string): Promise<void> {
    const maxSpreadPct = Number(process.env.TRADING_MAX_SPREAD_PCT) || 0.4;
    let book: { bid: number; ask: number };
    try { book = await this.getBookTicker(symbol); } catch { return; /* fail-open */ }
    const { bid, ask } = book;
    if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return; // fail-open
    const mid = (bid + ask) / 2;
    const spreadPct = ((ask - bid) / mid) * 100;
    if (spreadPct > maxSpreadPct) {
      throw new Error(`thin_book: spread ${spreadPct.toFixed(3)}% > ${maxSpreadPct}% (${symbol.toUpperCase()}) — book terlalu tipis`);
    }
  }

  async placeMarketOrder(symbol: string, side: OrderSide, quantity: number, reduceOnly = false, referencePrice?: number): Promise<any> {
    const normalized = symbol.toUpperCase();
    // Guard spread HANYA untuk entry (reduce-only/closing harus selalu jalan).
    if (!reduceOnly) await this.assertTradableSpread(normalized);
    return this.signedRequest('POST', '/fapi/v1/order', {
      symbol: normalized,
      side,
      type: 'MARKET',
      quantity: reduceOnly
        ? await this.formatQuantity(normalized, quantity)
        : await this.formatMarketQuantity(normalized, quantity, referencePrice),
      reduceOnly,
    });
  }

  /**
   * Pasang order proteksi terkondisi (STOP_MARKET / TAKE_PROFIT_MARKET).
   * Coba endpoint STANDAR /fapi/v1/order + stopPrice (benar di mainnet/live). Bila venue
   * menolak dgn -4120 ("use the Algo Order API"), FALLBACK ke /fapi/v1/algoOrder + triggerPrice.
   * Jadi robust di mainnet maupun testnet/simbol yg mewajibkan Algo API.
   */
  private conditionalEndpoint: 'order' | 'algo' = 'order'; // diingat per-venue setelah probe -4120

  private placeAlgoConditional(symbol: string, side: OrderSide, type: string, triggerPrice: string, quantity: string): Promise<any> {
    return this.signedRequest('POST', '/fapi/v1/algoOrder', {
      algoType: 'CONDITIONAL', symbol, side, type, triggerPrice, quantity, reduceOnly: true,
    });
  }

  private async placeConditional(symbol: string, side: OrderSide, type: 'STOP_MARKET' | 'TAKE_PROFIT_MARKET', triggerPrice: number, quantity: number): Promise<any> {
    const normalized = symbol.toUpperCase();
    const price = await this.formatPrice(normalized, triggerPrice);
    const qty = await this.formatQuantity(normalized, quantity);
    // Venue sudah terbukti butuh Algo API → langsung, tanpa probe lagi.
    if (this.conditionalEndpoint === 'algo') return this.placeAlgoConditional(normalized, side, type, price, qty);
    try {
      return await this.signedRequest('POST', '/fapi/v1/order', {
        symbol: normalized, side, type, stopPrice: price, quantity: qty, reduceOnly: true, workingType: 'MARK_PRICE',
      });
    } catch (err: any) {
      if (String(err?.message ?? err).includes('-4120')) {
        this.conditionalEndpoint = 'algo'; // ingat utk order berikutnya
        return this.placeAlgoConditional(normalized, side, type, price, qty);
      }
      throw err;
    }
  }

  placeStopLoss(symbol: string, side: OrderSide, stopPrice: number, quantity: number): Promise<any> {
    return this.placeConditional(symbol, side, 'STOP_MARKET', stopPrice, quantity);
  }

  placeTakeProfit(symbol: string, side: OrderSide, stopPrice: number, quantity: number): Promise<any> {
    return this.placeConditional(symbol, side, 'TAKE_PROFIT_MARKET', stopPrice, quantity);
  }

  // Batalkan order reguler DAN algo (order proteksi bisa ada di salah satu sistem,
  // tergantung apakah fallback Algo API terpakai). Algo cancel best-effort.
  async cancelAllOpenOrders(symbol: string): Promise<any> {
    const normalized = symbol.toUpperCase();
    const regular = await this.signedRequest('DELETE', '/fapi/v1/allOpenOrders', { symbol: normalized });
    let algo: any = null;
    try { algo = await this.signedRequest('DELETE', '/fapi/v1/algoOpenOrders', { symbol: normalized }); }
    catch { /* endpoint algo mungkin tak tersedia di venue ini → abaikan */ }
    return { regular, algo };
  }

  /** Ambil riwayat fill (user trades) — untuk rekonsiliasi PnL presisi. */
  async getUserTrades(symbol?: string, limit = 50): Promise<any[]> {
    const params: Record<string, string | number | boolean> = { limit };
    if (symbol) params.symbol = symbol.toUpperCase();
    return this.signedRequest('GET', '/fapi/v1/userTrades', params);
  }

  getPositionRisk(symbol?: string): Promise<any> {
    return this.signedRequest('GET', '/fapi/v2/positionRisk', symbol ? { symbol: symbol.toUpperCase() } : {});
  }
}

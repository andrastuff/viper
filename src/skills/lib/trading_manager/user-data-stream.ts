// ============================================================
// TRADING MANAGER — BINANCE USER DATA STREAM (#1/#7)
// ============================================================
// Dengar event AKUN langsung dari Binance (listenKey WS): order FILLED/CANCELED,
// SL/TP trigger sisi-bursa, posisi tertutup exchange, likuidasi.
//
// Memperbaiki #2: bila BINANCE yang menutup posisi (SL/TP exchange / manual /
// likuidasi), realized PnL dibukukan dari event NYATA (o.rp − komisi) — bukan
// hilang. ANTI DOUBLE-COUNT: hanya membukukan bila posisi lokal MASIH ada
// (kalau sudah ditutup runner, runner yang membukukan → di sini di-skip).
//
// applyUserEvent MURNI & testable. Kelas UserDataStream = lifecycle WS/keepalive.
// ============================================================

import WebSocket from 'ws';
import { updateRealizedPnl } from './pnl-monitor';
import { recordTradeOutcome } from './trade-history';
import { appLogger } from '../../../utils/logger.util';
import type { Session } from './types';

export interface UserEventOutcome {
  messages: string[]; // teks utk broadcast ke chat
  changed: boolean;   // session bermutasi → perlu persist
}

/** Reducer MURNI: terapkan satu event user-stream ke session. Tidak ada I/O. */
export function applyUserEvent(session: Session, ev: any): UserEventOutcome {
  const messages: string[] = [];
  let changed = false;
  const type = ev?.e;

  if (type === 'ORDER_TRADE_UPDATE') {
    const o = ev.o || {};
    const symbol = String(o.s || '').toUpperCase();
    const status = String(o.X || '');
    if (status !== 'FILLED' && status !== 'PARTIALLY_FILLED') return { messages, changed };

    const pos = session.positions.find(p => p.symbol.toUpperCase() === symbol);
    // ANTI DOUBLE-COUNT: tak ada posisi lokal → runner sudah menutup & membukukan. Skip.
    if (!pos) return { messages, changed };

    const exitSide = pos.side === 'LONG' ? 'SELL' : 'BUY';
    const isClose = o.R === true || String(o.S || '') === exitSide;
    if (!isClose) return { messages, changed }; // fill ENTRY (sudah dibukukan saat open) → skip

    const realized = Number(o.rp) || 0;          // realized profit dari Binance
    const commission = Math.abs(Number(o.n) || 0);
    const net = realized - commission;
    const orderType = String(o.ot || o.o || '');
    const liquidation = /LIQUIDATION/i.test(orderType) || /LIQUIDATION/i.test(String(ev.e2 || ''));
    const reason = liquidation ? 'liquidation'
      : /STOP/i.test(orderType) ? 'sl'
        : /TAKE_PROFIT/i.test(orderType) ? 'tp'
          : 'exchange_close';

    updateRealizedPnl(session, net);
    recordTradeOutcome(session, { symbol, side: pos.side, net, reason });
    session.positions = session.positions.filter(p => p !== pos);
    session.updatedAt = Date.now();
    changed = true;

    const tag = liquidation ? '🛑 LIKUIDASI' : reason === 'sl' ? '🔻 SL (Binance)' : reason === 'tp' ? '✅ TP (Binance)' : '🔔 Tutup (Binance)';
    messages.push(`${tag} ${symbol}: posisi ditutup oleh bursa. PnL final ${net >= 0 ? '+' : ''}${net.toFixed(2)} USDT.`);
    return { messages, changed };
  }

  if (type === 'ACCOUNT_UPDATE') {
    const positions = ev.a?.P || [];
    for (const p of positions) {
      const symbol = String(p.s || '').toUpperCase();
      const amt = Number(p.pa);
      const pos = session.positions.find(x => x.symbol.toUpperCase() === symbol);
      if (!pos) continue;
      if (Number.isFinite(amt) && amt === 0) {
        // Posisi flat di bursa tapi event ORDER terlewat → buang (sync). PnL tak di-book di sini.
        session.positions = session.positions.filter(x => x !== pos);
        changed = true;
      } else if (Number.isFinite(Number(p.up))) {
        pos.unrealizedPnlUSDT = Number(p.up);
      }
    }
    if (changed) session.updatedAt = Date.now();
    return { messages, changed };
  }

  if (type === 'listenKeyExpired') {
    messages.push('⚠️ User data stream Binance kedaluwarsa — menyambung ulang.');
    return { messages, changed };
  }

  return { messages, changed };
}

// ── Lifecycle (runtime) ────────────────────────────────────

interface ListenKeyClient {
  createListenKey(): Promise<string>;
  keepAliveListenKey(): Promise<any>;
  closeListenKey(): Promise<any>;
}

export interface UserDataStreamOptions {
  client: ListenKeyClient;
  wsBase: string;                       // base WS venue (live/testnet)
  sessionId: string;
  getSession: () => Session | undefined;
  broadcast: (text: string) => void;    // push teks ke chat user
  persist: (session: Session) => void;  // simpan mutasi
  wsFactory?: (url: string) => WebSocket; // injeksi utk test
  keepAliveMs?: number;
}

const KEEPALIVE_MS = 30 * 60_000;

export class UserDataStream {
  private ws: WebSocket | null = null;
  private listenKey = '';
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private started = false;
  private opts: Required<Pick<UserDataStreamOptions, 'keepAliveMs'>> & UserDataStreamOptions;

  constructor(opts: UserDataStreamOptions) {
    this.opts = { keepAliveMs: KEEPALIVE_MS, ...opts };
  }

  async start(): Promise<void> {
    this.started = true;
    try {
      this.listenKey = await this.opts.client.createListenKey();
    } catch (err) {
      appLogger.warn('[UserDataStream] createListenKey gagal', { sessionId: this.opts.sessionId, error: String((err as Error)?.message ?? err) });
      return;
    }
    if (!this.listenKey) return;
    this.connect();
    this.keepAliveTimer = setInterval(() => {
      this.opts.client.keepAliveListenKey().catch(() => { /* best-effort */ });
    }, this.opts.keepAliveMs);
  }

  stop(): void {
    this.started = false;
    if (this.keepAliveTimer) { clearInterval(this.keepAliveTimer); this.keepAliveTimer = null; }
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    try { this.ws?.removeAllListeners(); this.ws?.close(); } catch { /* noop */ }
    this.ws = null;
    this.opts.client.closeListenKey().catch(() => { /* best-effort */ });
  }

  private connect(): void {
    if (!this.started || !this.listenKey) return;
    const url = `${this.opts.wsBase.replace(/\/stream$/, '')}/ws/${this.listenKey}`;
    let socket: WebSocket;
    try {
      socket = this.opts.wsFactory ? this.opts.wsFactory(url) : new WebSocket(url);
      this.ws = socket;
    } catch {
      this.scheduleReconnect();
      return;
    }
    socket.on('message', (buf: WebSocket.RawData) => this.onMessage(buf.toString()));
    socket.on('close', () => { if (this.ws === socket) this.ws = null; this.scheduleReconnect(); });
    socket.on('error', () => { try { socket.close(); } catch { /* noop */ } });
  }

  /** Diekspos utk test: proses satu pesan mentah. */
  onMessage(raw: string): void {
    let ev: any;
    try { ev = JSON.parse(raw); } catch { return; }
    const session = this.opts.getSession();
    if (!session) return;
    const { messages, changed } = applyUserEvent(session, ev);
    if (changed) this.opts.persist(session);
    for (const m of messages) this.opts.broadcast(m);
    if (ev?.e === 'listenKeyExpired') { this.listenKey = ''; this.start().catch(() => {}); }
  }

  private scheduleReconnect(): void {
    if (!this.started || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(); }, 3000);
  }
}

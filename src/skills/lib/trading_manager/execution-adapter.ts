// ============================================================
// TRADING MANAGER — EXECUTION ADAPTER
// ============================================================
// Satu antarmuka eksekusi yang dipakai runner, dua implementasi:
//   - paperAdapter   : simulasi lokal (NOL order nyata).
//   - testnetAdapter : order TERTANDA-TANGAN ke Binance Futures testnet (uang palsu).
//
// Desain: "runner = otak, bursa = tangan". Runner tetap memantau feed harga dan
// memutuskan exit (checkExit) lalu mengirim market reduce-only ke bursa; SL/TP yang
// dipasang di bursa (openTestnet) berfungsi sebagai JARING PENGAMAN bila server mati.
// Realized PnL dibukukan lokal (entry/exit price) agar stop target/loss konsisten
// dengan paper. CATATAN JUJUR: realized PnL adalah perkiraan dari harga feed, bukan
// rekonsiliasi fill/komisi presisi dari akun bursa (itu butuh income/userTrades — V2).
// ============================================================

import {
  evaluatePaperExits, openPaperPosition, closeAllPaper, checkExit,
  closePartialPaperPosition, type ExitEvent, type ExitHit,
} from './execution-engine';
import {
  openTestnetPosition, closeTestnetPosition, closePartialTestnetPosition, syncTestnetPositions,
  reconcileRealizedPnl,
  type ExchangeClient,
} from './testnet-execution';
import { grossPnl, feeFor, unrealizedPnl, updateRealizedPnl } from './pnl-monitor';
import { recordTradeOutcome } from './trade-history';
import { computeTrailingStop } from './trailing-stop';
import type { Session, TradeSignal } from './types';

export type { ExitEvent };

export interface ReconcileContext {
  priceOf: (symbol: string) => number | undefined;
  /** ATR terbaru per simbol — untuk trailing stop. */
  atrOf?: (symbol: string) => number | undefined;
  /** #5 Mark price per simbol — untuk trigger SL/TP, trailing, & unrealized (selaras Binance). */
  markOf?: (symbol: string) => number | undefined;
}

export interface ExecutionAdapter {
  /** Mode label untuk notifikasi/log ('paper' | 'testnet' | 'live'). */
  readonly mode: 'paper' | 'testnet' | 'live';
  /** Rekonsiliasi posisi terbuka vs harga sekarang → tutup yang kena TP/SL/trailing. */
  reconcile(session: Session, ctx: ReconcileContext): Promise<ExitEvent[]>;
  /** Buka posisi dari sinyal yang SUDAH disetujui risk-manager. */
  open(session: Session, signal: TradeSignal, price: number): Promise<void>;
  /** Tutup semua posisi (stop/emergency). */
  closeAll(session: Session, priceOf: (s: string) => number | undefined, reason: string): Promise<void>;
}

// ── PAPER (simulasi murni) ─────────────────────────────────
export const paperAdapter: ExecutionAdapter = {
  mode: 'paper',
  async reconcile(session, ctx) { return evaluatePaperExits(session, ctx.priceOf, ctx.atrOf); },
  async open(session, signal, price) { openPaperPosition(session, signal, price); },
  async closeAll(session, priceOf, reason) { closeAllPaper(session, priceOf, reason); },
};

// ── SIGNED (order tertanda-tangan: testnet=uang palsu, live=uang ASLI) ─────
// Adapter sama; perbedaan venue ada di base URL klien. Label mode utk notifikasi.
export function makeTestnetAdapter(client: ExchangeClient, modeLabel: 'testnet' | 'live' = 'testnet'): ExecutionAdapter {
  return {
    mode: modeLabel,
    async reconcile(session, ctx) {
      const priceOf = ctx.priceOf;
      const atrOf = ctx.atrOf;
      const closed: ExitEvent[] = [];
      const markOf = ctx.markOf;
      for (const pos of [...session.positions]) {
        const price = priceOf(pos.symbol);
        if (price == null) continue;
        // #5: trigger SL/TP, trailing & unrealized pakai MARK price (selaras Binance); fill estimate tetap last.
        const markPrice = markOf?.(pos.symbol) ?? price;

        // ── Trailing stop: geser SL bila harga bergerak menguntungkan ──
        const riskPerUnit = Math.abs(pos.entryPrice - pos.stopLoss);
        const atr = atrOf?.(pos.symbol);
        const trail = computeTrailingStop(pos, markPrice, atr, session.risk.trailingStop, riskPerUnit);
        if (trail.newStopLoss != null) {
          const oldSl = pos.stopLoss;
          pos.stopLoss = trail.newStopLoss;
          pos.trailingStop = trail.state;
          // Update SL order di bursa (jaring pengaman)
          const reduceSide = pos.side === 'LONG' ? 'SELL' : 'BUY';
          try {
            await client.cancelAllOpenOrders(pos.symbol); // cancel SL/TP lama
            await client.placeStopLoss(pos.symbol.toUpperCase(), reduceSide, pos.stopLoss, pos.quantity);
            // pasang ulang TP (tetap sama)
            await client.placeTakeProfit(pos.symbol.toUpperCase(), reduceSide, pos.takeProfit, pos.quantity);
          } catch (err) {
            // best-effort: SL bursa gagal diupdate → biarkan yg lama; SL lokal tetap digeser
            // sehingga checkExit di bawah tetap pakai SL baru.
          }
        }

        const hit = checkExit(pos, markPrice);
        if (!hit) {
          pos.unrealizedPnlUSDT = unrealizedPnl(pos, markPrice);
          continue;
        }

        if (hit.type === 'partial_tp') {
          // Partial TP AKTIF: kirim reduce-only market NYATA, book dari fill bursa.
          // (Bukan asumsi fill — supaya chat = kenyataan di Binance.)
          try {
            const { fillPrice, closedQty } = await closePartialTestnetPosition(client, pos, hit.closeFraction);
            const px = fillPrice > 0 ? fillPrice : price;
            const net = grossPnl(pos.side, pos.entryPrice, px, closedQty) - feeFor(px * closedQty);
            updateRealizedPnl(session, net);
            pos.partialTp!.levels[hit.level].hit = true;
            recordTradeOutcome(session, { symbol: pos.symbol, side: pos.side, net, reason: 'partial_tp' });
            closed.push({ symbol: pos.symbol, reason: 'partial_tp', net, closeFraction: hit.closeFraction });
            // Breakeven: geser SL ke entry setelah TP pertama kena
            if (session.risk.partialTakeProfit?.breakevenAfterFirstTp && pos.stopLoss !== pos.entryPrice) {
              const improved = pos.side === 'LONG' ? pos.entryPrice > pos.stopLoss : pos.entryPrice < pos.stopLoss;
              if (improved) {
                pos.stopLoss = pos.entryPrice;
                const reduceSide = pos.side === 'LONG' ? 'SELL' : 'BUY';
                try {
                  await client.cancelAllOpenOrders(pos.symbol);
                  await client.placeStopLoss(pos.symbol.toUpperCase(), reduceSide, pos.stopLoss, pos.quantity);
                } catch { /* best-effort */ }
              }
            }
          } catch {
            /* gagal partial close di bursa → JANGAN tandai hit; coba lagi tick berikut */
          }
        } else {
          // Full close (tp/sl) — pakai fill price dari bursa
          try {
            const openedAt = pos.openedAt;
            const exitPrice = await closeTestnetPosition(client, session, pos);
            const actualPrice = exitPrice > 0 ? exitPrice : price;
            // #3 Rekonsiliasi: pakai realized PnL + komisi NYATA dari bursa bila tersedia;
            // selain itu fallback ke estimasi feed (jujur — estimasi bukan kebohongan, tapi akurat bila ada).
            const estimate = grossPnl(pos.side, pos.entryPrice, actualPrice, pos.quantity) - feeFor(actualPrice * pos.quantity);
            const reconciled = await reconcileRealizedPnl(client, pos.symbol, openedAt);
            const net = reconciled != null ? reconciled : estimate;
            updateRealizedPnl(session, net);
            recordTradeOutcome(session, { symbol: pos.symbol, side: pos.side, net, reason: hit.type });
            closed.push({ symbol: pos.symbol, reason: hit.type, net });
          } catch {
            /* gagal tutup di bursa → biarkan posisi; coba lagi tick berikut (SL bursa tetap jaga) */
          }
        }
      }
      try { await syncTestnetPositions(client, session); } catch { /* best-effort */ }
      return closed;
    },
    async open(session, signal, price) {
      await openTestnetPosition(client, session, signal); // set leverage → market → SL+TP di bursa
      updateRealizedPnl(session, -feeFor(price * signal.quantity)); // mirror fee entry utk akuntansi stop
    },
    async closeAll(session, priceOf, reason) {
      // #3: tutup NYATA dulu, lalu rekonsiliasi realized+komisi dari bursa (userTrades);
      // estimasi feed hanya fallback. closeTestnetPosition mengirim market reduce-only,
      // cancel SL/TP, dan menghapus posisi → event user-stream utk close ini akan di-skip
      // (anti double-count, karena posisi lokal sudah tiada saat eventnya tiba).
      for (const pos of [...session.positions]) {
        const openedAt = pos.openedAt;
        const fallbackPrice = priceOf(pos.symbol) ?? pos.entryPrice;
        const estimate = grossPnl(pos.side, pos.entryPrice, fallbackPrice, pos.quantity) - feeFor(fallbackPrice * pos.quantity);
        let exitPrice = 0;
        try {
          exitPrice = await closeTestnetPosition(client, session, pos); // market reduce-only + cancel; hapus pos
        } catch {
          /* gagal tutup → SL bursa tetap jaga; tetap bukukan estimasi agar stop konsisten */
        }
        const reconciled = await reconcileRealizedPnl(client, pos.symbol, openedAt);
        const net = reconciled != null
          ? reconciled
          : (exitPrice > 0 ? grossPnl(pos.side, pos.entryPrice, exitPrice, pos.quantity) - feeFor(exitPrice * pos.quantity) : estimate);
        updateRealizedPnl(session, net);
        recordTradeOutcome(session, { symbol: pos.symbol, side: pos.side, net, reason: String(reason) });
      }
      session.positions = [];
      session.unrealizedPnlUSDT = 0;
    },
  };
}

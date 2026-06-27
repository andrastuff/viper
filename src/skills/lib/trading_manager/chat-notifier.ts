// ============================================================
// TRADING MANAGER — CHAT NOTIFIER
// ============================================================
// Runner berjalan TANPA konteks request. Notifier ini mendorong event trade
// (entry/exit/goal/stop) sebagai NOTIFICATION via WebSocket ke chat user —
// jadi setiap aksi bot "masuk" sebagai pesan, tanpa user harus polling.
//
// Jika WS user sedang terputus, chatWsService MENGANTRE pesan & mengirim saat
// reconnect (lihat queueMessage/MAX_QUEUE_SIZE). Best-effort: TIDAK boleh meng-crash
// runner — semua dibungkus try/catch dan tetap nge-log lewat defaultNotifier.
// ============================================================

import type { Session, TradingEvent } from './types';
import type { TradingNotifier } from './notifier';
import { defaultNotifier } from './notifier';
import { chatWsService, WS_MESSAGE_TYPE } from '../../../services/chat-ws.service';

const compact = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

function formatOrderCreatedMessage(d: Record<string, any>, s: Session): string {
  const reasonParts = String(d.reason ?? '')
    .split(/\s*;\s*/)
    .map(compact)
    .filter(Boolean);

  const direction = reasonParts.find(item => /^Arah\b/i.test(item));
  const strategies = reasonParts.filter(item => /^Strategi:/i.test(item)).map(item => item.replace(/^Strategi:\s*/i, ''));
  const indicator = reasonParts.find(item => /^Indikator:/i.test(item))?.replace(/^Indikator:\s*/i, '');
  const trend = reasonParts.find(item => /^Tren TF tinggi:/i.test(item))?.replace(/^Tren TF tinggi:\s*/i, '');
  const sentiment = reasonParts.find(item => /^Sentimen:/i.test(item))?.replace(/^Sentimen:\s*/i, '');
  const adaptive = reasonParts.find(item => /^Adaptif:/i.test(item))?.replace(/^Adaptif:\s*/i, '');
  const risk = reasonParts.find(item => /^Risk:/i.test(item))?.replace(/^Risk:\s*/i, '');
  const other = reasonParts.filter(item =>
    !/^Arah\b/i.test(item) &&
    !/^Strategi:/i.test(item) &&
    !/^Indikator:/i.test(item) &&
    !/^Tren TF tinggi:/i.test(item) &&
    !/^Sentimen:/i.test(item) &&
    !/^Adaptif:/i.test(item) &&
    !/^Risk:/i.test(item)
  );

  const lines: string[] = [
    `🟢 Buka posisi ${d.side} ${d.symbol}`,
    `Mode: ${s.mode}`,
    `Qty: ${d.qty}`,
  ];

  if (direction) lines.push(`Sinyal: ${direction}`);

  if (strategies.length) {
    lines.push('', 'Strategi:');
    for (const item of strategies.slice(0, 4)) lines.push(`- ${item}`);
  }

  if (indicator) lines.push('', `Indikator: ${indicator}`);
  if (trend) lines.push(`Tren: ${trend}`);
  if (sentiment) lines.push(`Sentimen: ${sentiment}`);
  if (adaptive) lines.push(`Adaptif: ${adaptive}`);
  if (risk) lines.push('', `Risk: ${risk}`);

  if (other.length) {
    lines.push('', 'Catatan:');
    for (const item of other.slice(0, 3)) lines.push(`- ${item}`);
  }

  return lines.join('\n');
}

const f = (n: unknown): string => {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(2) : '—';
};

/** Render event → teks chat ramah-manusia. null = event internal, jangan kirim ke chat. */
export function renderTradingEvent(ev: TradingEvent, s: Session): string | null {
  const d = ev.data ?? {};
  const eventType = ev.type as string;
  if (ev.type === 'session.updated' && d.skipped) {
    if (d.skipped === 'strategy_wait') {
      const reason = String(d.reason || 'WAIT').replace(/_/g, ' ');
      const rationale = Array.isArray(d.rationale) ? d.rationale.map(String).filter(Boolean).slice(0, 2) : [];
      const detail = rationale.length ? ` Alasan: ${rationale.join('; ')}` : '';
      if (d.reason === 'rate_limited') return `Bot belum entry ${d.symbol}: limit evaluasi LLM tercapai, menunggu jatah berikutnya.`;
      if (rationale.includes('invalid_json_response')) return `Bot belum entry ${d.symbol}: output strategi LLM tidak valid/terpotong, dianggap WAIT demi keamanan.`;
      return `Bot belum entry ${d.symbol}: strategi memilih WAIT (${reason}).${detail}`;
    }
    if (d.skipped === 'scalping_filter') return `Bot skip ${d.symbol}: filter scalping menolak entry ${d.side ?? ''}. Alasan: ${d.reason}`;
    if (d.skipped === 'mtf_counter_trend') return `Bot skip ${d.symbol}: arah ${d.side ?? ''} tidak lolos filter tren. ${d.reason}`;
    if (d.skipped === 'low_confidence') return `Bot skip ${d.symbol}: confidence belum cukup. ${d.reason ?? ''}`;
  }
  if (eventType === 'order.created') {
    return formatOrderCreatedMessage(d, s);
  }
  switch (ev.type) {
    case 'signal.detected':
      return `📡 Sinyal ${d.side} ${d.symbol} (keyakinan ${Math.round(Number(d.confidence) * 100)}%) — menyiapkan order.`;
    case 'order.created': {
      const head = `🟢 Buka posisi ${d.side} ${d.symbol}, qty ${d.qty}. Mode ${s.mode}.`;
      const reason = String(d.reason ?? '').trim();
      if (!reason) return head;
      // Tampilkan reason detail sebagai daftar (alasan dipisah '; ').
      const bullets = reason.split(/\s*;\s*/).filter(Boolean).map(r => `   • ${r}`).join('\n');
      return `${head}\nKenapa open:\n${bullets}`;
    }
    case 'position.updated': {
      const exits = Array.isArray(d.exits) ? d.exits : [];
      if (!exits.length) return null;
      return exits.map((e: any) => {
        const label = e.reason === 'partial_tp' ? 'PARTIAL TP' : (e.reason?.toUpperCase() ?? '');
        const frac = e.closeFraction ? ` (${Math.round(e.closeFraction * 100)}%)` : '';
        return `${e.net >= 0 ? '✅' : '🔻'} Tutup ${e.symbol} (${label}${frac}) PnL ${e.net >= 0 ? '+' : ''}${f(e.net)} USDT.`;
      }).join('\n');
    }
    case 'goal.hit':
      return `🎯 Target tercapai! Realized PnL +${f(d.realizedPnl)} USDT. Sesi dihentikan otomatis.`;
    case 'loss_limit.hit':
      return `🛑 Batas rugi tersentuh. Realized PnL ${f(d.realizedPnl)} USDT. Sesi dihentikan demi keamanan.`;
    case 'drawdown_limit.hit':
      return `📉 Drawdown limit tersentuh! Realized PnL turun ke ${f(d.realizedPnl)} USDT dari peak ${f(d.peakRealizedPnlUSDT)}. Sesi dihentikan.`;
    case 'session.stopped':
      return `⏹️ Sesi trading berhenti (${d.stopReason}). Realized PnL ${f(d.realizedPnl)} USDT.`;
    case 'session.updated':
      if (d.error === 'entry_failed') return `⚠️ Gagal buka posisi ${d.symbol}: ${d.message}`;
      if (d.reason === 'stale_feed_paused') return `⏸️ Feed harga macet — sesi dijeda sementara (posisi tetap dijaga).`;
      if (d.rotated) return `🔄 Rotasi coin volatile → target baru: ${Array.isArray(d.symbols) ? d.symbols.join(', ') : '-'} (posisi terbuka lama tetap dikelola sampai tutup).`;
      return null;
    default:
      return null;
  }
}

/** Notifier terikat user/app sesi: push WS NOTIFICATION + tetap log. */
export function makeChatNotifier(session: Session): TradingNotifier {
  return {
    emit(ev: TradingEvent): void {
      defaultNotifier.emit(ev); // selalu log (audit)
      try {
        const text = renderTradingEvent(ev, session);
        if (!text) return;
        chatWsService.broadcastToUser(session.userId, {
          type: WS_MESSAGE_TYPE.NOTIFICATION,
          source: 'trading_manager',
          sessionId: session.id,
          appName: session.appName,
          text,
          eventType: ev.type,
          data: ev.data ?? {},
          at: ev.at,
        });
      } catch {
        /* WS opsional — jangan pernah crash runner */
      }
    },
  };
}

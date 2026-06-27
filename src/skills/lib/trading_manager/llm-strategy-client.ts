// ============================================================
// TRADING MANAGER — LLM STRATEGY CLIENT (Phase 6)
// ============================================================
// Adapter ke LLM (model cerdas, mis. Sonnet/qwen) untuk USUL ARAH saja.
// Output JSON KETAT → LlmSignal advisory. LLM TIDAK menentukan angka uang.
// buildPrompt & parseLlmResponse MURNI (testable). Default client lazy-import
// LLM service agar modul ringan saat test.
// ============================================================

import type { LlmSignal, MarketSnapshot } from './types';
import { appLogger } from '../../../utils/logger.util';

export interface LlmStrategyClient {
  judge(snapshot: MarketSnapshot): Promise<LlmSignal>;
}

/** Fallback aman: tidak ada keputusan → tidak trade. */
export const WAIT_SIGNAL: LlmSignal = { side: 'WAIT', confidence: 0, rationale: ['no_decision'] };

/** Format blok sentimen/posisi futures untuk prompt. '' bila tak ada data. */
export function formatPositioning(snapshot: MarketSnapshot): string {
  const p = snapshot.positioning;
  if (!p) return '';
  const parts: string[] = [];
  if (p.fundingRate != null) parts.push(`funding ${(p.fundingRate * 100).toFixed(4)}%/8j (~${p.fundingAnnualizedPct?.toFixed(1)}%/th)`);
  if (p.openInterestChangePct != null) parts.push(`OI Δ ${p.openInterestChangePct >= 0 ? '+' : ''}${p.openInterestChangePct.toFixed(2)}%`);
  if (p.longShortAccountRatio != null) parts.push(`L/S akun ritel ${p.longShortAccountRatio.toFixed(2)}`);
  if (p.topTraderLongShortRatio != null) parts.push(`L/S top-trader ${p.topTraderLongShortRatio.toFixed(2)}`);
  if (p.takerBuySellRatio != null) parts.push(`taker buy/sell ${p.takerBuySellRatio.toFixed(2)}`);
  return parts.length ? `Posisi/Sentimen: ${parts.join(' | ')}` : '';
}

/** Format tren multi-timeframe untuk prompt. '' bila tak ada data. */
export function formatMtf(snapshot: MarketSnapshot): string {
  const m = snapshot.mtf;
  if (!m) return '';
  return `Tren TF tinggi: 5m=${m.trendMid} | 15m=${m.trendHigh} (hindari lawan tren 15m)`;
}

/** Format riwayat adaptif (rugi beruntun) untuk prompt. '' bila tak ada. */
export function formatRecentOutcomes(snapshot: MarketSnapshot): string {
  const a = snapshot.recentOutcomes;
  if (!a || a.lossStreak === 0) return '';
  return `Riwayat: ${a.note}${a.recommendFlip ? ' — kuat pertimbangkan arah berlawanan atau WAIT' : ''}`;
}

/** Format regime volatilitas 15m untuk prompt. '' bila tak ada. */
export function formatRegime(snapshot: MarketSnapshot): string {
  const r = snapshot.regime;
  if (!r) return '';
  const vol = r.volumeSpikeRatio != null ? ` | volSpike=${r.volumeSpikeRatio.toFixed(2)}` : '';
  return `Regime: ${r.mode} | atrPct=${r.atrPct.toFixed(2)} | candleRangePct=${r.lastCandleRangePct.toFixed(2)}${vol}`;
}

export function buildPrompt(snapshot: MarketSnapshot): { system: string; user: string } {
  const mm = snapshot.marketMode;
  const aggression = snapshot.entryAggression || (mm === 'volatile' ? 'balanced' : 'strict');
  const system = [
    'Kamu analis SCALPING futures 1m AGRESIF yang mencari peluang. PRIORITAS: jangan lewatkan entry valid.',
    mm === 'volatile'
      ? 'Market mode: VOLATILE — peluang lebih sering, sinyal tidak harus sempurna. Ambil keputusan TEGAS: LONG atau SHORT bila ada minimal 2 konfirmasi. WAIT hanya bila benar-benar tidak ada arah.'
      : 'Market mode: STABLE — hindari kondisi hot/choppy/spike; utamakan pullback bersih dengan dukungan MTF.',
    'JAWAB HANYA JSON valid tanpa teks lain:',
    '{"side":"LONG|SHORT|WAIT","confidence":0..1,"stopHint":number|null,"takeProfitHint":number|null,"rationale":["maks 2 alasan, tiap alasan <80 karakter"]}',
    mm === 'volatile'
      ? 'VOLATILE RULE: konflik 5m/15m itu BIASA — tetap entry kalau trigger 1m jelas. Minimal 1 TF tinggi searah sudah cukup. WAIT hanya jika SEMUA sinyal (1m, 5m, 15m, sentimen) melawan.'
      : '',
    aggression === 'aggressive'
      ? 'ENTRY AGGRESSION: AGGRESSIVE TESTNET. Confidence 0.40-0.55 sudah cukup. RSI ekstrem = reversal opportunity. Jangan ragu — lebih baik entry kecil daripada lewat.'
      : 'ENTRY: confidence 0.45+ sudah cukup untuk mode ini. Cari peluang walau sinyal tidak sempurna.',
    'Gabungkan minimal 2 sudut (konfluensi), jangan andalkan satu indikator:',
    '- Tren TF tinggi (5m/15m): prefer searah, tapi BOLEH entry lawan 5m kalau trigger 1m + sentimen kuat.',
    '- Tren/momentum: EMA & RSI. RSI>70 = momentum naik (long masih valid); RSI<30 = momentum turun (short masih valid).',
    '- Funding: sangat positif = LONG terlalu ramai (bias kontrarian SHORT); sangat negatif sebaliknya.',
    '- Open interest: OI naik + harga searah = tren didukung; OI naik tapi harga macet = risiko squeeze.',
    '- L/S akun ritel sering KONTRARIAN (crowd ramai satu sisi → waspada balik).',
    '- Taker buy/sell: >1 = tekanan beli agresif, <1 = jual agresif.',
    '- Riwayat (BELAJAR DARI KESALAHAN): jika entri searah terakhir RUGI beruntun, balik arah.',
    'WAIT hanya sebagai pilihan TERAKHIR — bila benar-benar tidak ada konfluensi sama sekali. Rationale WAJIB singkat. stopHint/takeProfitHint hanya SARAN harga (boleh null).',
    'Kamu TIDAK menentukan ukuran posisi/leverage — itu diatur sistem risiko.',
  ].join('\n');

  const ind = snapshot.indicators;
  const lastCloses = snapshot.candles.slice(-12).map(c => c.close);
  const user = [
    `Symbol: ${snapshot.symbol} | Timeframe: ${snapshot.timeframe}`,
    `Last: ${snapshot.lastPrice} | Mark: ${snapshot.markPrice}`,
    `EMA: ${JSON.stringify(ind.ema || {})} | RSI(14): ${ind.rsi ?? '-'} | ATR(14): ${ind.atr ?? '-'}`,
    `Close 12 candle terakhir: ${lastCloses.join(', ')}`,
    formatRegime(snapshot),
    formatMtf(snapshot),
    formatPositioning(snapshot),
    formatRecentOutcomes(snapshot),
  ].filter(Boolean).join('\n');

  return { system, user };
}

/** Parse + validasi JSON ketat → LlmSignal, atau null bila invalid. */
export function parseLlmResponse(raw: string): LlmSignal | null {
  try {
    const m = String(raw || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    const p = JSON.parse(m[0]);
    if (p.side !== 'LONG' && p.side !== 'SHORT' && p.side !== 'WAIT') return null;
    const confidence = Math.min(1, Math.max(0, Number(p.confidence) || 0));
    return {
      side: p.side,
      confidence,
      stopHint: typeof p.stopHint === 'number' && Number.isFinite(p.stopHint) ? p.stopHint : undefined,
      takeProfitHint: typeof p.takeProfitHint === 'number' && Number.isFinite(p.takeProfitHint) ? p.takeProfitHint : undefined,
      rationale: Array.isArray(p.rationale) ? p.rationale.map(String).slice(0, 5) : [],
    };
  } catch {
    return null;
  }
}

/**
 * Default client runtime — panggil LLM service. Lazy import agar import modul ini
 * tidak menyeret service berat saat test. Error/timeout/JSON invalid → WAIT (no-trade).
 */
export function createLlmStrategyClient(model?: string): LlmStrategyClient {
  const resolvedModel = model || process.env.TRADING_STRATEGY_MODEL || undefined;
  return {
    async judge(snapshot: MarketSnapshot): Promise<LlmSignal> {
      const { system, user } = buildPrompt(snapshot);
      const startedAt = Date.now();
      appLogger.info('[TradingStrategy][LLM] judge.start', {
        model: resolvedModel || 'default',
        symbol: snapshot.symbol,
        timeframe: snapshot.timeframe,
        marketMode: snapshot.marketMode,
        entryAggression: snapshot.entryAggression,
        lastPrice: snapshot.lastPrice,
        rsi: snapshot.indicators.rsi,
        atr: snapshot.indicators.atr,
        regime: snapshot.regime?.mode,
        mtf: snapshot.mtf ? { trendMid: snapshot.mtf.trendMid, trendHigh: snapshot.mtf.trendHigh } : undefined,
      });
      try {
        const { openAiService } = await import('../../../services/llm/openAi.service');
        const raw = await openAiService.chatMessage(
          [{ role: 'system', content: system }, { role: 'user', content: user }],
          resolvedModel as any,
          { temperature: 0.2, num_predict: 450 },
        );
        const parsed = parseLlmResponse(raw);
        if (!parsed) {
          appLogger.warn('[TradingStrategy][LLM] judge.invalid_json', {
            model: resolvedModel || 'default',
            symbol: snapshot.symbol,
            latencyMs: Date.now() - startedAt,
            rawPreview: String(raw || '').slice(0, 500),
          });
          return { ...WAIT_SIGNAL, rationale: ['invalid_json_response'] };
        }
        appLogger.info('[TradingStrategy][LLM] judge.result', {
          model: resolvedModel || 'default',
          symbol: snapshot.symbol,
          latencyMs: Date.now() - startedAt,
          side: parsed.side,
          confidence: parsed.confidence,
          stopHint: parsed.stopHint,
          takeProfitHint: parsed.takeProfitHint,
          rationale: parsed.rationale,
        });
        return parsed;
      } catch (err: any) {
        return WAIT_SIGNAL; // LLM mati → aman: tidak trade
      }
    },
  };
}

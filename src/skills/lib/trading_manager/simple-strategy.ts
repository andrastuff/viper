// ============================================================
// TRADING MANAGER — SIMPLE DETERMINISTIC STRATEGY (fallback)
// ============================================================
// Strategi deterministik (EMA-crossover + RSI) yang mengimplementasikan kontrak
// LlmStrategyClient. Dipakai bila TRADING_STRATEGY_MODEL tidak di-set → bisa test
// loop trading TANPA biaya LLM. Output tetap ADVISORY (side/confidence/hint);
// risk-manager yang menghitung sizing/SL final.
// ============================================================

import type { LlmSignal, MarketSnapshot } from './types';
import type { LlmStrategyClient } from './llm-strategy-client';

export const simpleStrategyClient: LlmStrategyClient = {
  async judge(s: MarketSnapshot): Promise<LlmSignal> {
    const ema20 = s.indicators.ema?.['20'];
    const ema50 = s.indicators.ema?.['50'];
    const rsi = s.indicators.rsi ?? 50;

    if (ema20 == null || ema50 == null || !Number.isFinite(ema20) || !Number.isFinite(ema50)) {
      return { side: 'WAIT', confidence: 0, rationale: ['indikator belum siap'] };
    }

    // Uptrend (EMA20 > EMA50) & belum overbought → LONG
    if (ema20 > ema50 && rsi < 70) {
      return { side: 'LONG', confidence: 0.7, rationale: [`EMA20>EMA50, RSI ${rsi.toFixed(0)} (uptrend)`] };
    }
    // Downtrend (EMA20 < EMA50) & belum oversold → SHORT
    if (ema20 < ema50 && rsi > 30) {
      return { side: 'SHORT', confidence: 0.7, rationale: [`EMA20<EMA50, RSI ${rsi.toFixed(0)} (downtrend)`] };
    }
    return { side: 'WAIT', confidence: 0.4, rationale: ['tren belum jelas'] };
  },
};

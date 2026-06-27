// ============================================================
// TRADING MANAGER — STRATEGY ENGINE (Phase 6)
// ============================================================
// Orkestrasi: prefilter (murah) → rate-limit → LLM judge (candle close) →
// audit → threshold confidence. Output LlmSignal ADVISORY; risk-manager (P5)
// yang mengubahnya jadi TradeSignal final.
//
// LLM hanya dipanggil bila lolos prefilter & rate ok → biaya/latensi terkendali.
// ============================================================

import { RISK_DEFAULTS, type LlmSignal, type MarketSnapshot } from './types';
import { passesPrefilter } from './prefilter';
import { WAIT_SIGNAL, type LlmStrategyClient } from './llm-strategy-client';
import { appLogger } from '../../../utils/logger.util';

export interface StrategyResult {
  signal: LlmSignal;        // WAIT bila tak ada keputusan aman
  usedLlm: boolean;
  skippedReason?: string;
}

export interface AuditEntry {
  at: number;
  symbol: string;
  context: { last: number; rsi?: number; atr?: number };
  signal: LlmSignal;
}

export interface StrategyEngineOptions {
  maxCallsPerMin?: number;
  symbolCooldownMs?: number;
}

export class StrategyEngine {
  private callTimestamps: number[] = [];
  private maxCallsPerMin: number;
  private symbolCooldownMs: number;
  private lastEvaluatedAt = new Map<string, number>();
  private auditLog: AuditEntry[] = [];

  constructor(private client: LlmStrategyClient, opts: StrategyEngineOptions = {}) {
    this.maxCallsPerMin = opts.maxCallsPerMin ?? (Number(process.env.TRADING_LLM_MAX_CALLS_PER_MIN) || 72);
    this.symbolCooldownMs = opts.symbolCooldownMs ?? (Number(process.env.TRADING_LLM_SYMBOL_COOLDOWN_MS) || 15_000);
  }

  private rateOk(now: number): boolean {
    this.callTimestamps = this.callTimestamps.filter(t => now - t < 60_000);
    return this.callTimestamps.length < this.maxCallsPerMin;
  }

  async evaluate(snapshot: MarketSnapshot): Promise<StrategyResult> {
    // 1. Pre-filter deterministik (tanpa LLM)
    const pf = passesPrefilter(snapshot);
    if (!pf.ok) {
      appLogger.info('[TradingStrategy] skipped.prefilter', {
        symbol: snapshot.symbol,
        reason: pf.reason,
        lastPrice: snapshot.lastPrice,
        rsi: snapshot.indicators.rsi,
        atr: snapshot.indicators.atr,
      });
      return { signal: WAIT_SIGNAL, usedLlm: false, skippedReason: pf.reason };
    }

    // 2. Rate-limit (cost guard)
    const now = Date.now();
    const cooldownKey = `${snapshot.symbol}:${snapshot.marketMode || 'legacy'}:${snapshot.entryAggression || 'default'}`;
    const lastSymbolEval = this.lastEvaluatedAt.get(cooldownKey) || 0;
    if (now - lastSymbolEval < this.symbolCooldownMs) {
      appLogger.info('[TradingStrategy] skipped.symbol_cooldown', {
        symbol: snapshot.symbol,
        cooldownMs: this.symbolCooldownMs,
        ageMs: now - lastSymbolEval,
      });
      return { signal: WAIT_SIGNAL, usedLlm: false, skippedReason: 'symbol_cooldown' };
    }
    if (!this.rateOk(now)) {
      appLogger.info('[TradingStrategy] skipped.rate_limited', {
        symbol: snapshot.symbol,
        callsLastMinute: this.callTimestamps.length,
        maxCallsPerMin: this.maxCallsPerMin,
      });
      return { signal: WAIT_SIGNAL, usedLlm: false, skippedReason: 'rate_limited' };
    }
    this.callTimestamps.push(now);
    this.lastEvaluatedAt.set(cooldownKey, now);

    // 3. LLM judge (fallback WAIT bila error/invalid)
    const signal = await this.client.judge(snapshot);

    // 4. Audit (P6.8)
    this.auditLog.push({
      at: now,
      symbol: snapshot.symbol,
      context: { last: snapshot.lastPrice, rsi: snapshot.indicators.rsi, atr: snapshot.indicators.atr },
      signal,
    });
    if (this.auditLog.length > 200) this.auditLog = this.auditLog.slice(-200);

    // 5. Threshold confidence (P6.6) → di bawah ambang = no-trade
    const confidenceThreshold = snapshot.marketMode === 'volatile' && snapshot.entryAggression === 'aggressive'
      ? 0.40
      : snapshot.marketMode === 'volatile'
        ? 0.50
        : RISK_DEFAULTS.confidenceThreshold;
    if (signal.side === 'WAIT' || !(signal.confidence >= confidenceThreshold)) {
      appLogger.info('[TradingStrategy] skipped.low_confidence_or_wait', {
        symbol: snapshot.symbol,
        side: signal.side,
        confidence: signal.confidence,
        threshold: confidenceThreshold,
        rationale: signal.rationale,
      });
      return { signal: signal.side === 'WAIT' ? signal : WAIT_SIGNAL, usedLlm: true, skippedReason: 'low_confidence_or_wait' };
    }

    appLogger.info('[TradingStrategy] signal.accepted_by_strategy', {
      symbol: snapshot.symbol,
      side: signal.side,
      confidence: signal.confidence,
      rationale: signal.rationale,
    });
    return { signal, usedLlm: true };
  }

  getAudit(): AuditEntry[] {
    return [...this.auditLog];
  }

  /** Clear semua cooldown simbol — dipanggil setelah rotasi volatile agar simbol baru langsung dievaluasi. */
  clearCooldowns(): void {
    this.lastEvaluatedAt.clear();
  }
}

// ============================================================
// TRADING MANAGER — GOAL PARSER & VALIDATION (Phase 1)
// ============================================================
// Normalisasi goal dari param (hasil paramSchema/slot-filling pipeline) dengan
// fallback ekstraksi angka dari teks. Deterministik, tanpa LLM.
//
// Keamanan: target & max-loss WAJIB. Live TIDAK pernah lolos lewat parser ini
// (live di belakang gate Phase 9).
// ============================================================

import {
  RISK_DEFAULTS,
  type TradingGoal,
  type TradingMode,
  type MarketMode,
  type EntryAggression,
  type RiskPolicy,
  type GoalValidationError,
  type TrailingStopConfig,
  type PartialTakeProfitConfig,
} from './types';
import { TRAILING_DEFAULTS } from './trailing-stop';

const DEFAULT_LEVERAGE = 5;

/** Default partial TP: 50% @ 1R, 50% @ 2R. */
export const PARTIAL_TP_DEFAULTS: PartialTakeProfitConfig = {
  enabled: true,
  levels: [{ rMultiple: 1.0, closeFraction: 0.5 }, { rMultiple: 2.0, closeFraction: 0.5 }],
  breakevenAfterFirstTp: true,
};

/** Batas leverage keras per mode. Paper/testnet permisif (custom 25x/30x jalan); live ketat via env. */
export function maxLeverageFor(mode: TradingMode): number {
  if (mode === 'live') return Number(process.env.TRADING_LIVE_MAX_LEVERAGE) || 10;
  return Number(process.env.TRADING_MAX_LEVERAGE_CAP) || 50; // paper & testnet
}

export interface ParseGoalInput {
  params?: Record<string, unknown>;
  text?: string;
  now?: Date;
}

export interface ParseGoalResult {
  goal: TradingGoal | null;
  errors: GoalValidationError[];
}

// ── Helpers ──────────────────────────────────────────────────

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/[^0-9.,-]/g, '').replace(/,/g, '.');
    const n = parseFloat(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

/** Ekstrak angka di dekat salah satu keyword (fallback bila param kosong). */
function extractNumberNear(text: string, keywords: string[]): number | undefined {
  const t = String(text || '').toLowerCase();
  for (const kw of keywords) {
    // angka SETELAH keyword: "target 10 usdt"
    const after = new RegExp(`${kw}\\D{0,12}(\\d+(?:[.,]\\d+)?)`).exec(t);
    if (after) return toNumber(after[1]);
    // angka SEBELUM keyword: "10 usdt target"
    const before = new RegExp(`(\\d+(?:[.,]\\d+)?)\\D{0,12}${kw}`).exec(t);
    if (before) return toNumber(before[1]);
  }
  return undefined;
}

function extractTakeProfitPerTrade(text: string): number | undefined {
  const t = String(text || '').toLowerCase();
  const patterns = [
    /\b(?:tp|take\s*profit)\D{0,12}(\d+(?:[.,]\d+)?)\D{0,18}(?:per\s*(?:open|posisi|trade|entry)|tiap\s*(?:open|posisi|trade|entry))/,
    /\b(?:per\s*(?:open|posisi|trade|entry)|tiap\s*(?:open|posisi|trade|entry))\D{0,18}(?:tp|take\s*profit)\D{0,12}(\d+(?:[.,]\d+)?)/,
    /\b(?:target|profit|untung)\D{0,12}(\d+(?:[.,]\d+)?)\D{0,18}(?:per\s*(?:open|posisi|trade|entry)|tiap\s*(?:open|posisi|trade|entry))/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(t);
    if (match) return toNumber(match[1]);
  }
  return undefined;
}

function detectMode(params: Record<string, unknown>, text: string): TradingMode {
  const raw = String(params.mode ?? '').toLowerCase();
  if (raw === 'paper' || raw === 'testnet' || raw === 'live') return raw;
  const t = String(text || '').toLowerCase();
  if (t.includes('paper')) return 'paper';
  if (t.includes('live') || t.includes('real') || t.includes('sungguhan')) return 'live';
  return RISK_DEFAULTS.mode; // testnet
}

function detectReverseEntry(params: Record<string, unknown>, text: string): boolean {
  if (params.reverse_entry === true || params.reverseEntry === true || String(params.reverse_entry ?? '').toLowerCase() === 'true') return true;
  const t = String(text || '').toLowerCase();
  return /\b(?:reverse|kebalik|berlawanan|kontrarian|balik\s*(?:arah|posisi))\b/i.test(t);
}

/** Pembelajaran adaptif default ON; bisa dimatikan via param adaptive=false. */
function detectAdaptiveEntry(params: Record<string, unknown>): boolean {
  if (params.adaptive === false || params.adaptiveEntry === false) return false;
  if (String(params.adaptive ?? params.adaptiveEntry ?? '').toLowerCase() === 'false') return false;
  return true;
}

/** Deteksi marketMode (stable|volatile). undefined bila tak disebut → skill yang menanyakan. */
export function detectMarketMode(params: Record<string, unknown>, text: string): MarketMode | undefined {
  const norm = (v: string): MarketMode | undefined => {
    if (/\b(stable|stabil|stablecoin|low\s*volatil|volatilitas\s*rendah)\b/.test(v)) return 'stable';
    if (/\b(volatile|volatil|high\s*volatil|volatilitas\s*tinggi|market\s*liar|pasar\s*liar)\b/.test(v)) return 'volatile';
    return undefined;
  };
  const raw = String(params.market_mode ?? params.marketMode ?? params.market ?? params.regime ?? params.volatility ?? '').toLowerCase().trim();
  if (raw) { const m = norm(raw); if (m) return m; }
  return norm(String(text || '').toLowerCase());
}

/** Ambil leverage dari teks: dukung "leverage 30", "lev 25", "30x". Pilih nilai TERBESAR (intent custom). */
function extractLeverageFromText(text: string): number | undefined {
  const t = String(text || '').toLowerCase();
  const vals: number[] = [];
  for (const m of t.matchAll(/(?:leverage|lev)\s*[:=]?\s*(\d+(?:[.,]\d+)?)/g)) vals.push(toNumber(m[1])!);
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*x\b/g)) vals.push(toNumber(m[1])!);
  const valid = vals.filter(n => Number.isFinite(n) && n > 0);
  return valid.length ? Math.max(...valid) : undefined;
}

function detectEntryAggression(
  params: Record<string, unknown>,
  text: string,
  marketMode: MarketMode | undefined,
  leverage: number,
): EntryAggression {
  const raw = String(params.entryAggression ?? params.entry_aggression ?? params.aggression ?? params.risk_profile ?? '').toLowerCase();
  const t = `${raw} ${String(text || '').toLowerCase()}`;
  if (/\b(strict|konservatif|conservative|aman)\b/.test(t)) return 'strict';
  if (/\b(aggressive|agresif|gas|aktif|active|scalp\s*aktif)\b/.test(t)) return 'aggressive';
  if (/\b(balanced|balance|seimbang|normal)\b/.test(t)) return 'balanced';
  if (marketMode === 'volatile' && leverage >= 20) return 'aggressive';
  return marketMode === 'volatile' ? 'balanced' : 'strict';
}

/** Deteksi trailing stop dari teks: "trailing stop" atau "trailing SL" mengaktifkan dengan default. */
function detectTrailingStop(params: Record<string, unknown>, text: string): TrailingStopConfig | undefined {
  if (params.trailing_stop === false || params.trailing === false || params.trailingStop === false) return undefined;
  const t = `${String(params.trailing_stop ?? params.trailing ?? '')} ${String(text || '')}`.toLowerCase();
  if (!/\b(trailing\s*(stop|sl)?|sl\s*trailing)\b/.test(t)) return undefined;

  const cfg: TrailingStopConfig = { ...TRAILING_DEFAULTS, enabled: true };
  // Support custom parameter overrides
  const breakevenAtR = toNumber(params.trailing_breakeven_r ?? params.breakevenAtR);
  if (breakevenAtR != null && breakevenAtR >= 0) cfg.breakevenAtR = breakevenAtR;
  const trailAtR = toNumber(params.trailing_activate_r ?? params.trailAtR);
  if (trailAtR != null && trailAtR > 0) cfg.trailAtR = trailAtR;
  const trailAtrMult = toNumber(params.trailing_atr_mult ?? params.trailAtrMult);
  if (trailAtrMult != null && trailAtrMult > 0) cfg.trailAtrMult = trailAtrMult;
  return cfg;
}

/** Deteksi partial take-profit dari teks: "partial tp", "scale out", "tp bertingkat". */
function detectPartialTakeProfit(params: Record<string, unknown>, text: string): PartialTakeProfitConfig | undefined {
  if (params.partial_tp === false || params.scale_out === false || params.partialTakeProfit === false) return undefined;
  const t = `${String(params.partial_tp ?? params.scale_out ?? params.partialTakeProfit ?? '')} ${String(text || '')}`.toLowerCase();
  if (!/\b(partial\s*t(?:ake)?\s*p(?:rofit)?|scale\s*out|tp\s*bertingkat|tp\s*parsial)\b/.test(t)) return undefined;
  return { ...PARTIAL_TP_DEFAULTS };
}

function endOfToday(now: Date): string {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

// ── Parser ───────────────────────────────────────────────────

export function parseGoal(input: ParseGoalInput): ParseGoalResult {
  const params = input.params || {};
  const text = input.text || '';
  const now = input.now || new Date();
  const errors: GoalValidationError[] = [];

  const targetProfitUSDT =
    toNumber(params.target_profit ?? params.targetProfitUSDT) ??
    extractNumberNear(text, ['target', 'profit', 'untung']);

  const maxDailyLossUSDT =
    toNumber(params.max_loss ?? params.maxDailyLossUSDT) ??
    extractNumberNear(text, ['max loss', 'maxloss', 'loss', 'rugi', 'kerugian']);

  const requestedLeverage =
    toNumber(params.leverage ?? params.maxLeverage) ??
    extractLeverageFromText(text) ??
    DEFAULT_LEVERAGE;

  const maxTradesPerDay =
    toNumber(params.max_trades ?? params.maxTradesPerDay);

  const riskPerTradeUSDT =
    toNumber(params.risk_per_trade ?? params.riskPerTradeUSDT);

  const takeProfitPerTradeUSDT =
    toNumber(params.take_profit_per_trade ?? params.tp_per_open ?? params.takeProfitPerTradeUSDT) ??
    extractTakeProfitPerTrade(text);

  const mode = detectMode(params, text);
  const leverageCap = maxLeverageFor(mode);
  const leverage = Math.min(requestedLeverage, leverageCap); // custom dihormati, di-cap aman

  // ── Auto-scale dari goal (hanya bila user TIDAK eksplisit set) ──
  // riskPerTradeUSDT: skala proposional ke target & max loss
  const autoRisk = targetProfitUSDT != null && maxDailyLossUSDT != null
    ? Math.max(1, Math.min(targetProfitUSDT / 10, maxDailyLossUSDT / 3))
    : RISK_DEFAULTS.riskPerTradeUSDT;
  const finalRiskPerTrade = riskPerTradeUSDT ?? autoRisk;

  // maxTradesPerDay: cukup buat capai target dengan win rate 50%
  const autoMaxTrades = targetProfitUSDT != null && finalRiskPerTrade > 0
    ? Math.max(10, Math.ceil(targetProfitUSDT / finalRiskPerTrade * 2.5))
    : RISK_DEFAULTS.maxTradesPerDay;
  const finalMaxTrades = maxTradesPerDay ?? autoMaxTrades;

  // takeProfitPerTradeUSDT: HANYA bila user eksplisit. Tanpa ini, risk-manager memakai
  // reward per market-mode (stable 1.3R utk winrate tinggi, volatile 2R). Jangan auto-override.
  const finalTakeProfit = takeProfitPerTradeUSDT;

  const reverseEntry = detectReverseEntry(params, text);
  const marketMode = detectMarketMode(params, text); // undefined → skill menanyakan
  const entryAggression = detectEntryAggression(params, text, marketMode, leverage);
  const trailingStop = detectTrailingStop(params, text);
  const partialTakeProfit = detectPartialTakeProfit(params, text);

  const maxDrawdownFromPeakPct =
    toNumber(params.max_drawdown ?? params.maxDrawdownFromPeakPct) ??
    extractNumberNear(text, ['max drawdown', 'maxdrawdown', 'drawdown limit', 'trailing loss', 'trailing stop loss pnl']);

  const allowedSymbols = Array.isArray(params.symbols) && params.symbols.length
    ? (params.symbols as unknown[]).map(String).map(s => s.toUpperCase())
    : [...RISK_DEFAULTS.allowedSymbols];

  // ── Validasi ──
  if (targetProfitUSDT == null || targetProfitUSDT <= 0) errors.push('missing_target_profit');
  if (maxDailyLossUSDT == null || maxDailyLossUSDT <= 0) errors.push('missing_max_loss');
  if (!(leverage > 0)) errors.push('invalid_leverage'); // over-cap tidak ditolak → di-cap diam-diam
  if (allowedSymbols.length === 0) errors.push('no_allowed_symbols');
  // Live di belakang env gate eksplisit; default tetap diblokir.
  if (mode === 'live' && process.env.TRADING_LIVE_ENABLED !== 'true') errors.push('live_not_allowed');

  if (errors.length > 0) {
    return { goal: null, errors };
  }

  const goal: TradingGoal = {
    targetProfitUSDT: targetProfitUSDT!,
    maxDailyLossUSDT: maxDailyLossUSDT!,
    maxTradesPerDay: finalMaxTrades,
    maxLeverage: leverage,
    allowedSymbols,
    mode,
    marketMode,
    entryAggression,
    reverseEntry: reverseEntry || undefined,
    adaptiveEntry: detectAdaptiveEntry(params),
    stopWhenTargetHit: true,
    stopWhenLossHit: true,
    riskPerTradeUSDT: finalRiskPerTrade,
    takeProfitPerTradeUSDT: finalTakeProfit,
    expiresAt: endOfToday(now),
    trailingStop,
    maxDrawdownFromPeakPct: maxDrawdownFromPeakPct && maxDrawdownFromPeakPct > 0 ? maxDrawdownFromPeakPct : undefined,
    partialTakeProfit,
  };

  return { goal, errors: [] };
}

/** Turunkan RiskPolicy efektif dari goal (sumber kebenaran semua guard). */
export function buildRiskPolicy(goal: TradingGoal): RiskPolicy {
  return {
    maxLeverage: goal.maxLeverage,
    maxNotionalUSDT: goal.maxLeverage * Math.max(goal.targetProfitUSDT, goal.maxDailyLossUSDT) * 10,
    maxConcurrentPositions: RISK_DEFAULTS.maxConcurrentPositions,
    maxTradesPerDay: goal.maxTradesPerDay,
    maxDailyLossUSDT: goal.maxDailyLossUSDT,
    targetProfitUSDT: goal.targetProfitUSDT,
    riskPerTradeUSDT: goal.riskPerTradeUSDT ?? RISK_DEFAULTS.riskPerTradeUSDT,
    takeProfitPerTradeUSDT: goal.takeProfitPerTradeUSDT,
    marketMode: goal.marketMode, // undefined = legacy (tuning lama dipertahankan)
    entryAggression: goal.entryAggression,
    requireStopLoss: true,
    trailingStop: goal.trailingStop,
    maxDrawdownFromPeakPct: goal.maxDrawdownFromPeakPct,
    partialTakeProfit: goal.partialTakeProfit,
  };
}

/** Pesan manusiawi untuk error validasi (dipakai skill saat menolak goal). */
export function describeGoalErrors(errors: GoalValidationError[]): string {
  const map: Record<GoalValidationError, string> = {
    missing_target_profit: 'target profit (mis. "target 10 usdt")',
    missing_max_loss: 'batas rugi maksimal (mis. "max loss 5 usdt") — WAJIB demi keamanan',
    invalid_leverage: `leverage valid (1–${RISK_DEFAULTS.maxLeverage}x)`,
    no_allowed_symbols: 'minimal satu simbol yang diizinkan',
    live_not_allowed: 'mode live belum diizinkan — gunakan testnet/paper dulu',
  };
  return errors.map(e => map[e]).join('; ');
}

// ============================================================
// TRADING MANAGER — TRADEABILITY REGISTRY
// ============================================================
// Simbol yang terbukti TAK BISA ditradingkan di venue eksekusi (book tipis /
// PERCENT_PRICE) di-cooldown sementara, supaya:
//   - runner berhenti mencoba entry tiap tick (tak spam chat / boros slot),
//   - selector volatile berhenti memilihnya berulang.
// In-memory (per proses), TTL default 30 menit (env override). Self-prune saat dibaca.
// ============================================================

const DEFAULT_COOLDOWN_MS = Number(process.env.TRADING_UNTRADEABLE_COOLDOWN_MS) || 30 * 60_000;

const registry = new Map<string, { until: number; reason: string }>();

export function markUntradeable(symbol: string, reason: string, ttlMs = DEFAULT_COOLDOWN_MS): void {
  registry.set(symbol.toUpperCase(), { until: Date.now() + ttlMs, reason });
}

export function isUntradeable(symbol: string): boolean {
  const e = registry.get(symbol.toUpperCase());
  if (!e) return false;
  if (Date.now() > e.until) { registry.delete(symbol.toUpperCase()); return false; }
  return true;
}

export function untradeableReason(symbol: string): string | undefined {
  return isUntradeable(symbol) ? registry.get(symbol.toUpperCase())?.reason : undefined;
}

/** Apakah pesan error eksekusi menandakan simbol tak-tradeable di venue (book tipis)? */
export function isUntradeableError(message: string): boolean {
  return /thin_book|-4131|PERCENT_PRICE/i.test(String(message || ''));
}

/** Util test. */
export function _resetTradeability(): void { registry.clear(); }

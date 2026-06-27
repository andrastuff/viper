// ============================================================
// Clarification Options (Phase 6 - UI Renderer)
// ============================================================
// Tipe & helper publik untuk metadata clarification select yang dikirim backend
// (lihat plan: Phase 3 metadata contract). UI HANYA convenience — backend tetap
// memvalidasi input manual ("1", "batal", dst). Tidak boleh ada paramsPatch/trace di sini.
// ============================================================

export interface ClarificationOption {
  index: number;
  label: string;
  value: string;
}

export interface ClarificationCancel {
  label: string;
  value: string;
}

export interface ClarificationOptions {
  type: 'active_offer_select';
  offerId: string;
  prompt: string;
  expiresAt: number;
  options: ClarificationOption[];
  cancel?: ClarificationCancel;
}

/**
 * Ambil clarificationOptions dari metadata message secara defensif.
 * Hanya kembalikan nilai valid untuk select offer (bukan boolean offer / metadata lain).
 */
export function getClarificationOptions(
  metadata?: Record<string, unknown> | null
): ClarificationOptions | null {
  const raw = metadata?.clarificationOptions as Partial<ClarificationOptions> | undefined;
  if (!raw || raw.type !== 'active_offer_select') return null;
  if (!Array.isArray(raw.options) || raw.options.length === 0) return null;

  const options = raw.options
    .filter(
      (o): o is ClarificationOption =>
        !!o && typeof o.label === 'string' && (typeof o.value === 'string' || typeof o.value === 'number')
    )
    .map((o) => ({ index: Number(o.index), label: String(o.label), value: String(o.value) }));

  if (options.length === 0) return null;

  return {
    type: 'active_offer_select',
    offerId: String(raw.offerId ?? ''),
    prompt: String(raw.prompt ?? ''),
    expiresAt: Number(raw.expiresAt ?? 0),
    options,
    cancel: raw.cancel
      ? { label: String(raw.cancel.label), value: String(raw.cancel.value) }
      : undefined,
  };
}

/** Expired bila expiresAt valid (>0) dan sudah terlewat. expiresAt=0/undefined → tidak pernah expired. */
export function isClarificationExpired(
  clarification: Pick<ClarificationOptions, 'expiresAt'>,
  now: number = Date.now()
): boolean {
  return typeof clarification.expiresAt === 'number' && clarification.expiresAt > 0 && now > clarification.expiresAt;
}

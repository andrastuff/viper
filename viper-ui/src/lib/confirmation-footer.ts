export interface ConfirmationAction {
  label: string;
  value: string;
  kind: 'confirm' | 'edit' | 'cancel';
}

export interface ConfirmationFooter {
  type: 'pending_confirmation';
  confirmationId: string;
  confirmationType: string;
  prompt: string;
  note?: string;
  expiresAt: number;
  actions: ConfirmationAction[];
}

export function getConfirmationFooter(
  metadata?: Record<string, unknown> | null
): ConfirmationFooter | null {
  const raw = metadata?.confirmationFooter as Partial<ConfirmationFooter> | undefined;
  if (!raw || raw.type !== 'pending_confirmation') return null;
  if (!Array.isArray(raw.actions) || raw.actions.length === 0) return null;

  const actions = raw.actions
    .filter((action): action is ConfirmationAction =>
      !!action &&
      typeof action.label === 'string' &&
      typeof action.value === 'string' &&
      ['confirm', 'edit', 'cancel'].includes(String(action.kind))
    )
    .map(action => ({
      label: String(action.label),
      value: String(action.value),
      kind: action.kind,
    }));

  if (actions.length === 0) return null;

  return {
    type: 'pending_confirmation',
    confirmationId: String(raw.confirmationId || ''),
    confirmationType: String(raw.confirmationType || ''),
    prompt: String(raw.prompt || 'Konfirmasi tindakan ini:'),
    note: raw.note ? String(raw.note) : undefined,
    expiresAt: Number(raw.expiresAt || 0),
    actions,
  };
}

export function isConfirmationFooterExpired(
  footer: Pick<ConfirmationFooter, 'expiresAt'>,
  now: number = Date.now()
): boolean {
  return typeof footer.expiresAt === 'number' && footer.expiresAt > 0 && now > footer.expiresAt;
}

export interface ActionFooterAction {
  id: string;
  label: string;
  kind: 'boolean_action' | 'open_selection';
  offerId?: string;
  expiresAt?: number;
}

export interface ActionFooter {
  type: 'action_footer';
  actions: ActionFooterAction[];
}

export function getActionFooter(
  metadata?: Record<string, unknown> | null
): ActionFooter | null {
  const raw = metadata?.actionFooter as Partial<ActionFooter> | undefined;
  if (!raw || raw.type !== 'action_footer') return null;
  if (!Array.isArray(raw.actions) || raw.actions.length === 0) return null;

  const actions = raw.actions
    .filter((action): action is ActionFooterAction =>
      !!action &&
      typeof action.id === 'string' &&
      typeof action.label === 'string' &&
      (action.kind === 'boolean_action' || action.kind === 'open_selection')
    )
    .map(action => ({
      id: String(action.id),
      label: String(action.label),
      kind: action.kind,
      offerId: action.offerId ? String(action.offerId) : undefined,
      expiresAt: typeof action.expiresAt === 'number' ? action.expiresAt : undefined,
    }));

  if (actions.length === 0) return null;

  return {
    type: 'action_footer',
    actions,
  };
}

export function isActionFooterActionExpired(
  action: Pick<ActionFooterAction, 'expiresAt'>,
  now: number = Date.now()
): boolean {
  return typeof action.expiresAt === 'number' && action.expiresAt > 0 && now > action.expiresAt;
}

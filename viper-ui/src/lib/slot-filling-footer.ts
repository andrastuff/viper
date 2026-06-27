export interface SlotFillingFooter {
  type: 'slot_filling_footer';
  prompt: string;
  examples?: string[];
}

export function getSlotFillingFooter(
  metadata?: Record<string, unknown> | null
): SlotFillingFooter | null {
  const raw = metadata?.slotFillingFooter as Partial<SlotFillingFooter> | undefined;
  if (!raw || raw.type !== 'slot_filling_footer') return null;
  if (typeof raw.prompt !== 'string' || !raw.prompt.trim()) return null;

  const examples = Array.isArray(raw.examples)
    ? raw.examples.map(item => String(item).trim()).filter(Boolean)
    : undefined;

  return {
    type: 'slot_filling_footer',
    prompt: raw.prompt.trim(),
    ...(examples?.length ? { examples } : {})
  };
}


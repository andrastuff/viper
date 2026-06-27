import type { ActiveOffer } from '../types/active-offer.types';
import type { PublicClarificationOptions } from '../types/response-contract.types';

export function buildClarificationOptionsFromOffer(
  offer?: ActiveOffer | null,
  now = Date.now()
): PublicClarificationOptions | undefined {
  if (!offer || offer.expectedAnswer !== 'select') return undefined;
  if (offer.expiresAt <= now) return undefined;
  if (!offer.selectionOptions?.length) return undefined;

  return {
    type: 'active_offer_select',
    offerId: offer.id,
    prompt: String(offer.suggestedText || offer.label || 'Pilih salah satu opsi.').trim(),
    expiresAt: offer.expiresAt,
    options: offer.selectionOptions.map((option, index) => {
      const optionIndex = option.index ?? index + 1;
      return {
        index: optionIndex,
        label: String(option.label || `Opsi ${optionIndex}`).trim(),
        value: String(optionIndex)
      };
    }),
    cancel: {
      label: 'Batalkan',
      value: 'batal'
    }
  };
}

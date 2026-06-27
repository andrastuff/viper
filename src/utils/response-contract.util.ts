import type { ActiveOffer } from '../types/active-offer.types';
import type { PublicActionFooter, ResponseContract } from '../types/response-contract.types';
import { buildClarificationOptionsFromOffer } from './clarification-options.util';

export function buildResponseContract(input: {
  naturalResponse: string;
  activeOffer?: ActiveOffer | null;
  actionFooter?: PublicActionFooter | null;
  metadata?: Record<string, unknown>;
}): ResponseContract {
  const answer = stripOfferText(input.naturalResponse, input.activeOffer);
  const contract: ResponseContract = {
    answer,
    metadata: input.metadata
  };
  if (input.actionFooter?.actions?.length) {
    contract.actionFooter = input.actionFooter;
  }

  const offer = input.activeOffer;
  if (!offer || offer.expiresAt <= Date.now()) {
    return contract;
  }

  if (offer.expectedAnswer === 'boolean') {
    const question = String(offer.suggestedText || offer.label || '').trim();
    if (question) {
      contract.footerOffer = {
        offerId: offer.id,
        type: 'boolean',
        question,
        expiresAt: offer.expiresAt
      };
    }
    return contract;
  }

  const clarificationOptions = buildClarificationOptionsFromOffer(offer);
  if (clarificationOptions) {
    contract.clarification = {
      type: 'select',
      offerId: clarificationOptions.offerId,
      prompt: clarificationOptions.prompt,
      expiresAt: clarificationOptions.expiresAt,
      options: clarificationOptions.options,
      cancel: clarificationOptions.cancel
    };
  }

  return contract;
}

export function renderResponseContract(contract: ResponseContract): string {
  const sections = [contract.answer.trim()];

  if (contract.footerOffer?.question) {
    sections.push(contract.footerOffer.question.trim());
  }

  return sections.filter(Boolean).join('\n\n');
}

function stripOfferText(text: string, offer?: ActiveOffer | null): string {
  let cleaned = String(text || '').trim();
  const candidates = [
    offer?.suggestedText,
    offer?.label
  ]
    .map(value => String(value || '').trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    cleaned = cleaned
      .replace(new RegExp(`\\s*${escapeRegex(candidate)}\\s*`, 'g'), ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\s+([?.!,])/g, '$1')
      .trim();
  }

  return cleaned;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

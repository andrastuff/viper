import type { PipelineInput } from '../types';
import type { ActiveOffer, OfferResolutionResult } from '../types/active-offer.types';
import { skillsRegistry } from '../services/skills-registry.service';

const SHORT_ACCEPT_MAX_AGE_MS = 2 * 60 * 1000;

export function prepareActiveOfferForStorage(offer: ActiveOffer, sourceText?: string): ActiveOffer | null {
  const scoped = inferOfferScope(offer);
  if (!isOfferTargetValid(scoped)) return null;
  if (scoped.safety.sideEffectLevel === 'external' && !scoped.safety.requiresConfirmation) return null;

  return {
    ...scoped,
    createdFromText: scoped.createdFromText || sourceText
  };
}

export function validateActiveOfferForExecution(
  input: PipelineInput,
  offer: ActiveOffer,
  acceptedText?: string
): OfferResolutionResult | null {
  if (!isOfferTargetValid(offer)) {
    return {
      isOfferResponse: true,
      accepted: true,
      offer,
      shouldExecute: false,
      message: 'Offer sebelumnya sudah tidak valid, jadi tidak saya jalankan. Silakan ulangi request utama.'
    };
  }

  const modeScopeError = validateOfferModeScope(input, inferOfferScope(offer));
  if (modeScopeError) return modeScopeError;

  if (isShortAcceptText(acceptedText || input.text) && isStaleGlobalOffer(offer)) {
    return {
      isOfferResponse: true,
      accepted: true,
      offer,
      shouldExecute: false,
      message: 'Offer sebelumnya sudah terlalu lama untuk dijawab singkat. Silakan ulangi request atau perintah yang ingin dijalankan.'
    };
  }

  return null;
}

export function inferOfferScope(offer: ActiveOffer): ActiveOffer {
  if (offer.scope === 'god-mode' && offer.requiredGodMode) return offer;

  if (offer.target?.resource === 'skill') {
    const skill = skillsRegistry.getSkillBySlug(offer.target.key);
    const requiredGodMode = skill?.capabilities?.requiredGodMode;
    if (skill?.capabilities?.modeOnly && requiredGodMode) {
      return {
        ...offer,
        scope: 'god-mode',
        requiredGodMode: requiredGodMode as ActiveOffer['requiredGodMode']
      };
    }
  }

  return {
    ...offer,
    scope: offer.scope || 'global'
  };
}

export function validateOfferModeScope(input: PipelineInput, offer: ActiveOffer): OfferResolutionResult | null {
  if (offer.scope !== 'god-mode' || !offer.requiredGodMode) return null;

  const attrs = input.attributes || {};
  const activeGodMode = typeof attrs.godModeName === 'string'
    ? attrs.godModeName
    : typeof attrs.activeGodMode === 'string'
      ? attrs.activeGodMode
      : null;

  if (activeGodMode === offer.requiredGodMode) return null;

  return {
    isOfferResponse: true,
    accepted: true,
    offer,
    shouldExecute: false,
    message: `Masuk dulu ke /${offer.requiredGodMode.replace(/_/g, ' ')} untuk melanjutkan.`
  };
}

function isOfferTargetValid(offer: ActiveOffer): boolean {
  if (!offer.target?.resource || !offer.target?.key) return false;
  if (offer.target.resource === 'skill') {
    if (skillsRegistry.getSkillCount() === 0) return true;
    return skillsRegistry.hasSkill(offer.target.key);
  }
  return true;
}

function isShortAcceptText(text: string): boolean {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return /^(ya|iya|iy|y|ok|oke|yes|sip|gas|deal|siap|mantap|setuju|acc|lanjut)$/.test(normalized);
}

function isStaleGlobalOffer(offer: ActiveOffer): boolean {
  if (offer.scope === 'god-mode') return false;
  return Date.now() - offer.createdAt > SHORT_ACCEPT_MAX_AGE_MS;
}

import type { ActiveOffer } from '../types/active-offer.types';
import type { PendingConfirmation } from '../types/confirmation.types';

export type ActionRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface ActionSafetyAssessment {
  riskLevel: ActionRiskLevel;
  requiresConfirmation: boolean;
  reason: string;
}

class ActionSafetyService {
  assessOffer(offer: ActiveOffer | null | undefined): ActionSafetyAssessment {
    if (!offer) {
      return { riskLevel: 'low', requiresConfirmation: false, reason: 'no_offer' };
    }

    const targetKey = String(offer.target?.key || '').toLowerCase();
    const params = offer.target?.paramsPatch && typeof offer.target.paramsPatch === 'object'
      ? offer.target.paramsPatch as Record<string, unknown>
      : {};
    const mode = String(params.mode || '').toLowerCase();

    if (targetKey === 'trading_manager' && mode === 'live') {
      return {
        riskLevel: 'critical',
        requiresConfirmation: true,
        reason: 'trading_live'
      };
    }

    if (offer.safety?.sideEffectLevel === 'external') {
      return {
        riskLevel: 'high',
        requiresConfirmation: true,
        reason: 'external_side_effect'
      };
    }

    if (offer.safety?.sideEffectLevel === 'write') {
      return {
        riskLevel: 'high',
        requiresConfirmation: true,
        reason: 'write_side_effect'
      };
    }

    return {
      riskLevel: offer.safety?.requiresConfirmation ? 'medium' : 'low',
      requiresConfirmation: offer.safety?.requiresConfirmation === true,
      reason: offer.safety?.requiresConfirmation ? 'explicit_confirmation_required' : 'read_or_none'
    };
  }

  isOfferAllowedToExecute(offer: ActiveOffer | null | undefined): { allowed: boolean; assessment: ActionSafetyAssessment; message?: string } {
    const assessment = this.assessOffer(offer);
    const declaredConfirmation = offer?.safety?.requiresConfirmation === true;

    if ((assessment.riskLevel === 'high' || assessment.riskLevel === 'critical') && !declaredConfirmation) {
      return {
        allowed: false,
        assessment,
        message: 'Aksi ini berisiko tinggi dan belum punya konfirmasi tersimpan yang valid, jadi tidak saya jalankan.'
      };
    }

    return { allowed: true, assessment };
  }

  assessConfirmation(confirmation: PendingConfirmation | null | undefined): ActionSafetyAssessment {
    if (!confirmation) {
      return { riskLevel: 'low', requiresConfirmation: false, reason: 'no_confirmation' };
    }

    if (confirmation.type === 'automation_job_delete') {
      return { riskLevel: 'high', requiresConfirmation: true, reason: 'delete_automation' };
    }

    if (confirmation.type === 'automation_job_create') {
      return { riskLevel: 'high', requiresConfirmation: true, reason: 'create_automation' };
    }

    if (confirmation.type === 'external_action') {
      return { riskLevel: 'high', requiresConfirmation: true, reason: 'external_action' };
    }

    if (confirmation.type === 'tool_write') {
      return { riskLevel: 'high', requiresConfirmation: true, reason: 'tool_write' };
    }

    return { riskLevel: 'medium', requiresConfirmation: true, reason: 'pending_confirmation' };
  }
}

export const actionSafetyService = new ActionSafetyService();

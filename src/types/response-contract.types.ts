export interface ResponseFooterOffer {
  offerId: string;
  type: 'boolean';
  question: string;
  expiresAt: number;
}

export interface ResponseClarificationOption {
  index: number;
  label: string;
  value: string;
}

export interface ResponseClarification {
  type: 'select';
  offerId: string;
  prompt: string;
  expiresAt: number;
  options: ResponseClarificationOption[];
  cancel?: {
    label: string;
    value: string;
  };
}

export interface PublicClarificationOptions {
  type: 'active_offer_select';
  offerId: string;
  prompt: string;
  expiresAt: number;
  options: ResponseClarificationOption[];
  cancel?: {
    label: string;
    value: string;
  };
}

export interface PublicConfirmationAction {
  label: string;
  value: string;
  kind: 'confirm' | 'edit' | 'cancel';
}

export interface PublicConfirmationFooter {
  type: 'pending_confirmation';
  confirmationId: string;
  confirmationType: string;
  prompt: string;
  note?: string;
  expiresAt: number;
  actions: PublicConfirmationAction[];
}

export interface PublicActionFooterAction {
  id: string;
  label: string;
  kind: 'boolean_action' | 'open_selection';
  offerId?: string;
  expiresAt?: number;
}

export interface PublicActionFooter {
  type: 'action_footer';
  actions: PublicActionFooterAction[];
}

export interface PublicSlotFillingFooter {
  type: 'slot_filling_footer';
  prompt: string;
  examples?: string[];
}

export interface ResponseContract {
  answer: string;
  footerOffer?: ResponseFooterOffer;
  clarification?: ResponseClarification;
  actionFooter?: PublicActionFooter;
  metadata?: Record<string, unknown>;
}

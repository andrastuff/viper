import type { UnderstandingFrame } from './understanding.types';

export type ResourceCandidateType = 'skill' | 'tool' | 'knowledge';
export type ResourceRiskLevel = 'none' | 'read' | 'write' | 'external' | 'financial';

export type CandidateEvidenceSource =
  | 'trigger'
  | 'example'
  | 'context'
  | 'action_type'
  | 'understanding_goal'
  | 'active_state'
  | 'parameter'
  | 'resource_match'
  | 'skill_policy'
  | 'continuation_target'
  | 'data_reference';

export interface CandidateEvidence {
  source: CandidateEvidenceSource;
  value: string;
  score: number;
}

export interface ResourceCandidateQuality {
  resource: ResourceCandidateType;
  key: string;
  label: string;
  confidence: number;
  riskLevel: ResourceRiskLevel;
  requiresData: boolean;
  evidence: CandidateEvidence[];
  whyThis: string[];
  whyNot: string[];
  missingEvidence: string[];
  semanticRole?: string;
  blockedByUnderstanding?: string[];
}

export interface ResourceCandidateQualityRejected {
  resource: ResourceCandidateType;
  key: string;
  reason: string;
  evidence: CandidateEvidence[];
}

export interface ResourceCandidateQualityResult {
  skills: ResourceCandidateQuality[];
  tools: ResourceCandidateQuality[];
  knowledge: ResourceCandidateQuality[];
  rejected: ResourceCandidateQualityRejected[];
}

export interface ResourceCandidateQualityInput {
  text: string;
  understanding?: UnderstandingFrame | null;
  activeState?: {
    hasPreviousResult?: boolean;
    hasActiveOffer?: boolean;
    hasActiveMode?: boolean;
    activeIntent?: string | null;
    activeTool?: string | null;
    activeSkill?: string | null;
  };
  skillSignal?: {
    candidates?: Array<{
      slug: string;
      name?: string;
      confidence: number;
      matchedBy?: string[];
      matchedText?: string[];
      category?: string;
    }>;
  };
  skillCandidates?: Array<{
    slug: string;
    name?: string;
    confidence: number;
    matchedTriggers?: string[];
  }>;
  /** Perception frame — untuk evidence continuation target */
  perceptionFrame?: {
    type?: string;
    target?: { resource?: string; key?: string };
    skillTarget?: { slug?: string; confidence?: number };
    confidence?: number;
  } | null;
  directMatches?: Array<{
    targetType: 'tool' | 'knowledge';
    targetKey: string;
    score: number;
    examples?: string[];
    source?: string;
  }>;
}

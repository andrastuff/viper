// ============================================================
// Perception Types — VIPER Perception & Intent Frame
// ============================================================

// ============================================================
// PerceptionIntentType — 6 core frame natures
// ============================================================
//
// V2 Design: perception classifies the NATURE of intent only.
// WHICH skill handles it lives in frame.skillTarget, resolved by SkillRouter.
//
// direct_task      — new operation, no prior context
// continuation     — follow-up on active context (refine, export, detail)
// comparison       — comparative analysis across dimensions
// offer_response   — accepting / rejecting a system offer
// general_chat     — social / conversational, no operational intent
// skill_request    — maps to a registered skill (via SkillRouter)

export type PerceptionIntentType =
  | 'direct_task'
  | 'continuation'
  | 'comparison'
  | 'offer_response'
  | 'general_chat'
  | 'skill_request';

// ============================================================
// PerceptionOperation — What operations are implied?
// ============================================================

export type PerceptionOperation =
  | 'recall'
  | 'select'
  | 'execute'
  | 'schedule'
  | 'monitor'
  | 'compare'
  | 'analyze'
  | 'export'
  | 'notify'
  | 'clarify';

// ============================================================
// SkillTarget — resolved by SkillRouter
// ============================================================

export interface SkillTarget {
  /** Registered skill slug (e.g. 'greeting', 'memory_recall', 'automation_manager') */
  slug: string;
  /** SkillRouter confidence for this match (0-1) */
  confidence: number;
  /** True when the user is replaying a previous task (memory_recall + replay signal) */
  isReplay?: boolean;
}

// ============================================================
// PerceptionFrame — Structured intent understanding
// ============================================================

export interface PerceptionFrame {
  /** Classified intent nature */
  type: PerceptionIntentType;

  /** Implied operations ordered by logical sequence */
  operations: PerceptionOperation[];

  /** Confidence in frame classification (0-1) */
  confidence: number;

  /** Human-readable reasoning chain for debugging */
  reasoning: string[];

  /** Resolved skill target (only when type = 'skill_request') */
  skillTarget?: SkillTarget;

  /** Temporal scope extracted from query */
  temporalScope?: {
    raw?: string;
    normalized?: string;
    startDate?: string;
    endDate?: string;
    relativeOffsetDays?: number;
  };

  /** Target resource for continuation frames */
  target?: {
    resource?: 'tool' | 'skill' | 'knowledge' | 'memory' | 'automation';
    key?: string;
    kind?: 'previous_task' | 'previous_topic' | 'current_context' | 'future_task';
  };

  /** Replay config — set when skill_request + isReplay */
  replay?: {
    requested: boolean;
    source: 'memory';
    autoExecuteIfSingle: boolean;
    clarifyIfMultiple: boolean;
  };

  /** Automation config — set when skill_request → automation_manager */
  automation?: {
    requested: boolean;
    kind?: 'reminder' | 'scheduled_workflow' | 'conditional_alert';
    futureTask: boolean;
  };

  /** Safety assessment */
  safety?: {
    requiresConfirmation?: boolean;
    sideEffectLevel?: 'none' | 'write' | 'external';
  };

  /** Emotional signal from user text */
  emotion?: import('../utils/emotion-detector.util').EmotionResult;

  /** Active context continuation details */
  activeContextContinuation?: import('../utils/active-context-continuation.util').ActiveContextContinuationResult;
}

// ============================================================
// PerceptionStage Input/Output
// ============================================================

import type { DecomposedQuery } from '../services/query-decomposition.service';
import type { WorkingMemoryData } from './working-memory.type';
import type { EpisodicMemory } from './episodic-memory.types';

export interface PerceptionStageInput {
  text: string;
  decomposition: DecomposedQuery;
  workingMemory?: WorkingMemoryData | null;
  episodicMemory?: EpisodicMemory | null;
}

export interface PerceptionStageResult {
  frame: PerceptionFrame;
  skipEmbedding?: boolean;
  /** Top skill candidates from SkillRouter (confidence ≥ 0.30) — passed to planner as cognitive signal */
  skillCandidates?: import('../services/cores/stages/skill-router.service').SkillRouteCandidate[];
}

import type { ToolParameterType, ToolParameterConfig } from '../database/models/Tools-parameter.model';

// ============================================================
// INTERNAL SKILL METADATA
// ============================================================

/**
 * Metadata untuk Internal Skill/Tool
 * Digunakan untuk auto-discovery dan documentation
 */
export interface InternalSkillMetadata {
  /** Display name */
  name: string;
  
  /** Unique slug identifier */
  slug: string;
  
  /** Description untuk user */
  description: string;
  
  /** Handler function key */
  handlerKey: string;

  capabilities?: {
    actionTypes: string[];      // ['export', 'detail', 'analyze', 'generate']
    outputFormats: string[];    // ['xlsx', 'csv', 'insight', 'analysis']
    triggers: string[];         // ['export', 'analisa', 'download']
    context?: string[];         // ['data_analysis', 'file_generation']
    priority?: number;          // 1-10, higher = more preferred
    requiresData?: boolean;     // Does this skill need previous result?
    modeOnly?: boolean;         // Only available through an active god/mode surface
    requiredGodMode?: string;    // Required god mode name, e.g. 'trading_manager'

    // ── Candidate Quality Layer v2 (self-describing skill) ──
    /** Contoh frasa POSITIF (untuk lexical/embedding match) — mis. greeting: ['makasih','selamat pagi']. */
    examplesPositive?: string[];
    /** Contoh frasa NEGATIF (penalti) — mis. data_analyzer: ['apa itu analisa']. */
    examplesNegative?: string[];
    /** Kapan dipakai → sumber whyThis. */
    whenToUse?: string[];
    /** Kapan TIDAK dipakai → sumber whyNot. */
    whenNotToUse?: string[];
    /** Bukti yang wajib ada (mis. data_analyzer butuh 'previous_result'). */
    requiredEvidence?: string[];
    /** Tingkat risiko (feed safety planner). */
    riskLevel?: 'none' | 'read' | 'write' | 'external' | 'financial';
    /** Kebijakan kandidat per-skill (ganti hardcode global). */
    candidatePolicy?: {
      minConfidence?: number;
      requiresDataEvidence?: boolean;
      allowOnCapabilityQuestion?: boolean;
      disallowOnCapabilityQuestion?: boolean;
      preferKnowledgeForHowTo?: boolean;
      stateful?: boolean;
      directExecutionPolicy?: 'allow' | 'planner_only' | 'never';
      capabilityQuestionBehavior?: 'answer_capability' | 'execute' | 'prefer_knowledge';
    };
  };
  
  /** Parameter schema */
  paramSchema: InternalSkillParam[];
  
  /** Version (semver) */
  version?: string;
  
  /** Tags untuk filtering */
  tags?: string[];
  
  /** Category untuk grouping */
  category?: string;
  
  /** Hide from user-facing lists */
  isHidden?: boolean;
}

// ============================================================
// INTERNAL SKILL PARAMETER
// ============================================================

/**
 * Parameter schema untuk Internal Skill
 * Mengikuti pattern ToolParameterModel untuk konsistensi
 */
export interface InternalSkillParam {
  /** Parameter name */
  name: string;
  
  /** Parameter type */
  type: ToolParameterType;
  
  /** Parameter description */
  description: string;
  
  /** Required or optional */
  isRequired: boolean;
  
  /** Default value */
  defaultValue?: any;
  
  /** Display label */
  label?: string;
  
  /** Config for validation/UI */
  config?: ToolParameterConfig;
  
  /** Display order */
  order?: number;

  /** Hide from user-facing prompt/slot extraction */
  isHidden?: boolean;
}

// ============================================================
// SKILL MODULE EXPORT
// ============================================================

/**
 * Default export format untuk auto-discovery
 * Setiap skill file harus export format ini
 */
export interface InternalSkillModule {
  metadata: InternalSkillMetadata;
  handler: ApiHandlerFn;
}

// ============================================================
// API HANDLER TYPE
// ============================================================

/**
 * Handler function signature
 * Menerima params dan context, mengembalikan Promise<any>
 */
export type ApiHandlerFn = (
  params: Record<string, any>,
  context?: any,
  data?: unknown
) => Promise<any>;

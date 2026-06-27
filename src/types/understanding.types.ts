// ============================================================
// Understanding Stage Types (low reasoning)
// ============================================================
// Kontrak "pemahaman maksud user" SEBELUM planner memilih resource. Tahap awal: low reasoning —
// sintesis dari evidence yang sudah ada (perception hipotesis, sinyal, kandidat vector/skill/
// knowledge, state). Nantinya bisa di-deep-reasoning. Frame ini observability-first: ditulis ke
// routingEvidence.understanding TANPA mengubah route dulu (shadow), lalu menjadi sumber route.
// Lihat scripts/dev-plan-v2/understanding-stage-low-reasoning-plan.md
// ============================================================

/** Maksud komunikatif user (apa yang user "lakukan" lewat pesan ini). */
export type UnderstandingIntent =
  | 'social'            // sapaan/obrolan sosial
  | 'answer_question'   // bertanya informasi/konsep
  | 'execute_action'    // memerintah eksekusi tool/skill
  | 'recall_memory'     // menanyakan riwayat percakapan
  | 'read_profile'      // menanyakan data profil dirinya
  | 'explain_viper'     // bertanya tentang Viper sendiri (identitas/kapabilitas/sistem)
  | 'continue_context'  // melanjutkan konteks aktif
  | 'select_offer'      // memilih opsi offer yang ditawarkan
  | 'clarify'           // butuh klarifikasi (maksud belum jelas)
  | 'correct_previous'  // mengoreksi/komplain hasil sebelumnya
  | 'unknown';

/** Goal operasional: apa yang sistem harus lakukan untuk memenuhi maksud itu. */
export type UnderstandingGoal =
  | 'smalltalk'
  | 'get_information'
  | 'run_tool'
  | 'run_skill'
  | 'read_knowledge'
  | 'replay_task'
  | 'modify_state'
  | 'inspect_result'
  | 'choose_option'
  | 'cancel';

export type UnderstandingResourceType = 'tool' | 'skill' | 'knowledge' | 'chat';
export type UnderstandingMode = 'single' | 'multi';
export type UnderstandingSemanticRole =
  | 'execute'
  | 'capability'
  | 'how_to'
  | 'why_explanation'
  | 'history_recall'
  | 'inspect_existing'
  | 'modify_existing'
  | 'smalltalk'
  | 'unknown';

export interface UnderstandingCandidate {
  key: string;
  score: number;
  reason: string;
  description?: string;
}

export interface UnderstandingPreferredResource {
  type: UnderstandingResourceType;
  key?: string;
  confidence: number;
  source: 'offer' | 'mode' | 'continuation' | 'skill_signal' | 'vector' | 'llm' | 'state';
}

/** "Thinking" kecil yang bisa dijelaskan kembali ke user ("kenapa anda menjalankan ini?"). */
export interface UnderstandingReason {
  summary: string;
  userGoal: string;
  whyThisIntent: string[];
  whyNotOthers?: string[];
  assumptions?: string[];
  confidenceFactors: Array<{
    source: 'llm' | 'vector' | 'skill_metadata' | 'state' | 'continuation' | 'signal';
    note: string;
    weight: 'high' | 'medium' | 'low';
  }>;
  llmUsed: boolean;
  model?: string;
  mode: 'low' | 'deep';
}

export interface UnderstandingSegment {
  id: string;
  textSpan: string;
  intent: UnderstandingIntent;
  goal: UnderstandingGoal;
  confidence: number;
  preferredResource?: UnderstandingPreferredResource;
  userWantsExecution: boolean;
  userWantsExplanation: boolean;
  needsFreshData: boolean;
  dataReference?: UnderstandingDataReference;
  safetyLevel: 'none' | 'read' | 'write' | 'external' | 'financial';
  semanticRole: UnderstandingSemanticRole;
  blockedResourceActions?: string[];
  reason: string;
}

export interface UnderstandingFrame {
  /** Transitional alias for primaryIntent while planner still consumes single-intent routing. */
  intent: UnderstandingIntent;
  /** Transitional alias for primaryGoal while planner still consumes single-intent routing. */
  goal: UnderstandingGoal;
  mode: UnderstandingMode;
  primaryIntent: UnderstandingIntent;
  primaryGoal: UnderstandingGoal;
  confidence: number;
  userWantsExecution: boolean;
  userWantsExplanation: boolean;
  isQuestion: boolean;
  isFollowUp: boolean;
  isTopicSwitch: boolean;
  needsFreshData: boolean;
  needsUserData: boolean;
  dataReference?: UnderstandingDataReference;
  safetyLevel: 'none' | 'read' | 'write' | 'external' | 'financial';
  semanticRole: UnderstandingSemanticRole;
  blockedResourceActions?: string[];
  preferredResource?: UnderstandingPreferredResource;
  candidates: {
    tools: UnderstandingCandidate[];
    skills: UnderstandingCandidate[];
    knowledge: UnderstandingCandidate[];
  };
  ambiguity?: {
    exists: boolean;
    reason?: string;
    options?: Array<{ label: string; resourceType: string; resourceKey: string }>;
  };
  reason: UnderstandingReason;
  evidence: string[];
  segments: UnderstandingSegment[];
}

export interface UnderstandingDataReference {
  exists: boolean;
  source: 'current_message' | 'previous_result' | 'tool_result' | 'ambiguous';
  confidence: number;
  reason: string;
}

/** Penjelasan planner kenapa task dipilih (untuk reason-replay "kenapa task ini dieksekusi"). */
export interface PlanningReason {
  selectedTasks: Array<{
    segmentId?: string;
    resource: 'tool' | 'skill' | 'knowledge';
    key: string;
    reason: string;
    dependsOn?: string[];
  }>;
  rejectedCandidates: Array<{
    resource: 'tool' | 'skill' | 'knowledge' | 'chat';
    key?: string;
    reason: string;
  }>;
  safetyNotes: string[];
  confidence: number;
}

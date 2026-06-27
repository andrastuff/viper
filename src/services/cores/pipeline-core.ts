// ============================================================
// Pipeline Core - Main Orchestrator
// ============================================================

import { intentRegistry } from '../intent-registry.service';
import { randomUUID } from 'node:crypto';
import { confidenceDecisionService } from '../confidence-decision.service';
import { vectorService } from '../llm/vector.service';
import { withTimeout } from '../../utils/async-helpers.util';
import { appLogger, routingEvidenceLogger } from '../../utils/logger.util';
import { config } from '../../config';
import { buildTemporalFollowUpResidue } from '../../utils/text-intent-cleanup.util';
import { containsWriteSuccessClaim, hasWriteProof, hasTinyGenericResult } from '../../utils/recovery-signal.util';
import { assessHonesty } from '../../utils/honesty/honesty-assessor.util';
import { understandingStage } from './stages/understanding.stage';
import { tokenizeRelevance, lexicalTiebreakBonus } from './stages/tool-relevance.util';
import { understandingLLMReasoner } from './stages/understanding-llm.reasoner';
import { buildResponseContract, renderResponseContract } from '../../utils/response-contract.util';
import { buildClarificationOptionsFromOffer } from '../../utils/clarification-options.util';

import { PlanValidator } from './validators/plan.validator';
import { TemporalInjector, EntityInjector } from './injectors';
import type { TemporalDetailWithDates } from './injectors/temporal.injector';
import { payloadExtractorService } from '../payload-extractor.service';

import {
  PreProcessingStage,
  EmbeddingStage,
  IntentMatchingStage,
  PlannerStage,
  ExecutionStage,
  type ExecutionResult,
  NaturalizationStage,
  ComparisonStage,
  FallbackMatchesStage,
  PerceptionStage,
  SelfCorrectionStage
} from './stages';
import { OfferGenerationStage } from './stages/offer-generation.stage';
import { skillSignalService, type SkillSignal } from '../skill-signal.service';
import { perceptionDisambiguationService } from '../perception-disambiguation.service';
import { memoryTaskReplayService } from '../memories/memory-task-replay.service';
import { emotionToneService } from '../emotion-tone.service';
import { selfCorrectionRecoveryService } from '../self-correction-recovery.service';
import { skillsRegistry } from '../skills-registry.service';
import { resourceCandidateQualityService } from '../resource-candidate-quality.service';
import { skillCandidateQualityService } from '../skill-candidate-quality.service';

import type { Agent } from '../../types/agent.types';
import type { EpisodicMemory } from '../../types/episodic-memory.types';
import type { WorkingMemoryData } from '../../types/working-memory.type';
import type {
  PipelineInput,
  PipelineResult,
  PipelineExecutedTaskDetail,
  Intent,
  IntentMatch,
  ToolMissingParams,
  ToolParam,
  ResourceMissingParams,
  ResourceParamOwner
} from '../../types';
import type { DirectResourceMatch } from '../llm/vector.service';
import type { PlannerOutput, PlannerTask } from '../../types/planner.types';
import type { ActiveOffer } from '../../types/active-offer.types';
import type { UserMessageSignals, DecomposedQuery } from '../query-decomposition.service';
import type { PerceptionFrame } from '../../types/perception.types';
import type { PlanningReason, UnderstandingCandidate, UnderstandingFrame } from '../../types/understanding.types';
import type { ResourceCandidateQualityResult } from '../../types/resource-candidate-quality.types';

const NON_REPLAYABLE_MEMORY_SKILLS = new Set([
  'memory_recall',
  'user_profile_recall',
  'greeting',
  'data_analyzer',
  'trend_analyzer',
  'xls_generator'
]);

const CANDIDATE_ARBITRATION_SKILLS = new Set([
  'memory_recall',
  'user_profile_recall'
]);

// ============================================================
// Types
// ============================================================

export interface PipelineCoreConfig {
  allowCrossIntent: boolean;
  maxIntentsPerQuery: number;
  defaultTimeout: number;
  plannerTimeout: number;
}

export interface PipelineExecutionContext {
  agent: Agent;
  input: PipelineInput;  // âœ… ADDED: For episodic memory lookup
  memoryContext: ContextMemory;
  startTotal: number;
}

export interface ContextMemory {
  workingMemory: WorkingMemoryData | null;
  episodicMemory: EpisodicMemory | null;
}

export interface PipelineBranchResult {
  matches: IntentMatch[];
  directMatches?: DirectResourceMatch[];
  source:
    | 'multi_intent'
    | 'single_intent'
    | 'memory_fallback'
    | 'context_continuation'
    | 'perception_skip'
    | 'planner_candidate_fallback'
    | 'general_chat_fallback'
    | 'matching_timeout_fallback';
}

interface ParamExtractionResult {
  params: Record<string, unknown>;
  missingResourceParams: ResourceMissingParams[];
  missingToolsParams: ToolMissingParams[];
  resourceParams: ResourceParamOwner[];
}

interface RoutingEvidence {
  originalText: string;
  rewrittenText?: string;
  preprocessedText?: string;
  branchSource?: PipelineBranchResult['source'];
  perception?: {
    type?: string;
    confidence?: number;
    operations?: string[];
    target?: { resource?: string; key?: string };
    skillTarget?: { slug?: string; confidence?: number };
    skipEmbedding?: boolean;
    reason?: string;
  };
  signals?: {
    actionHints?: string[];
    temporalHints?: string[];
    formatHints?: string[];
    entityHintsCount?: number;
    asksForFile?: boolean;
    asksForRealtimeData?: boolean;
    isQuestion?: boolean;
    comparison?: boolean;
    skill?: {
      recommendedSkill?: string;
      hasStrongSignal?: boolean;
      candidates?: Array<{ slug: string; confidence: number; matchedBy: string[] }>;
    };
  };
  candidates?: {
    vectorTop?: Array<{ slug: string; score: number }>;
    directTop?: Array<{ resource: string; key: string; score: number }>;
  };
  understanding?: {
    mode?: string;
    intent: string;
    goal: string;
    confidence: number;
    semanticRole?: import('../../types/understanding.types').UnderstandingSemanticRole;
    blockedResourceActions?: string[];
    preferredResource?: import('../../types/understanding.types').UnderstandingPreferredResource;
    isQuestion: boolean;
    needsFreshData: boolean;
    ambiguity?: import('../../types/understanding.types').UnderstandingFrame['ambiguity'];
    reason: import('../../types/understanding.types').UnderstandingReason;
    evidence: string[];
    segments?: Array<{
      id: string;
      intent: string;
      goal: string;
      confidence: number;
      preferredResource?: import('../../types/understanding.types').UnderstandingPreferredResource;
      reason: string;
    }>;
  };
  understandingShadow?: {
    source: 'llm' | 'baseline';
    accepted: boolean;
    rejectReason?: string;
    rawPreview?: string;
    mode?: string;
    primaryIntent?: string;
    primaryGoal?: string;
    confidence?: number;
    preferredResource?: import('../../types/understanding.types').UnderstandingPreferredResource;
    reason?: import('../../types/understanding.types').UnderstandingReason;
    segments?: Array<{
      id: string;
      intent: string;
      goal: string;
      confidence: number;
      preferredResource?: import('../../types/understanding.types').UnderstandingPreferredResource;
      reason: string;
    }>;
  };
  /** Phase 3.5: rekomendasi understanding vs route aktual (mengukur kelayakan reasoner). */
  understandingCompare?: {
    recommendedBy: 'llm' | 'baseline';
    recommended: { type?: string; key?: string; goal?: string };
    actual: { resource: string; key?: string; intent: string };
    resourceMatch: boolean;
    keyMatch: boolean;
    match: boolean;
  };
  planner?: {
    mode?: string;
    chat?: boolean;
    tasks?: Array<{ resource: string; key: string; confidence?: number; dependsOn?: string[] }>;
    needsClarification?: boolean;
    strategy?: string;
  };
  planning?: PlanningReason;
  resourceQuality?: ResourceCandidateQualityResult;
  confidence?: {
    action?: string;
    confidence?: number;
    recommendedResource?: string;
    resourceBreakdown?: unknown;
  };
  execution?: {
    executedTasks?: number;
    totalTasks?: number;
    failedTasks?: number;
    tasks?: PipelineExecutedTaskDetail[];
  };
  selfCorrection?: {
    action?: string;
    recoveryType?: string;
    reason?: string;
    confidence?: number;
  };
  final?: {
    intent: string;
    score: number;
    source: string;
  };
}

// ============================================================
// Constants
// ============================================================

const DEFAULT_CONFIG: PipelineCoreConfig = {
  allowCrossIntent: true,
  maxIntentsPerQuery: 3,
  defaultTimeout: 40000,
  plannerTimeout: 20000
};

// ============================================================
// Pipeline Core Class
// ============================================================

/**
 * PipelineCore - Main orchestrator for the AI intent pipeline
 * 
 * Coordinates all pipeline stages:
 * 1. Pre-processing (query decomposition)
 * 2. Embedding & Intent Matching
 * 3. Planning
 * 4. Confidence Decision
 * 5. Execution
 * 6. Naturalization
 */
export class PipelineCore {
  private config: PipelineCoreConfig;
  
  // Stages
  private preProcessingStage: PreProcessingStage;
  private embeddingStage: EmbeddingStage;
  private intentMatchingStage: IntentMatchingStage;
  private plannerStage: PlannerStage;
  private executionStage: ExecutionStage;
  private naturalizationStage: NaturalizationStage;
  private comparisonStage: ComparisonStage;
  private offerGenerationStage: OfferGenerationStage;
  private fallbackMatchesStage: FallbackMatchesStage;
  private perceptionStage: PerceptionStage;
  private selfCorrectionStage: SelfCorrectionStage;
  
  // Validators & Injectors
  private planValidator: PlanValidator;
  private temporalInjector: TemporalInjector;
  private entityInjector: EntityInjector;

  constructor(config?: Partial<PipelineCoreConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    
    // Initialize stages
    this.preProcessingStage = new PreProcessingStage();
    this.embeddingStage = new EmbeddingStage();
    this.intentMatchingStage = new IntentMatchingStage();
    this.plannerStage = new PlannerStage();
    this.executionStage = new ExecutionStage();
    this.naturalizationStage = new NaturalizationStage();
    this.comparisonStage = new ComparisonStage();
    this.offerGenerationStage = new OfferGenerationStage();
    this.fallbackMatchesStage = new FallbackMatchesStage();
    this.perceptionStage = new PerceptionStage();
    this.selfCorrectionStage = new SelfCorrectionStage();
    
    // Initialize validators & injectors
    this.planValidator = new PlanValidator();
    this.temporalInjector = new TemporalInjector();
    this.entityInjector = new EntityInjector();
    
    appLogger.info('[PipelineCore] Initialized', {
      config: this.config
    });
  }

  // ============================================================
  // MAIN PIPELINE ENTRY POINT
  // ============================================================

  /**
   * Execute the main pipeline flow
   *
   * @param input - Pipeline input with user query
   * @param context - Execution context with agent, memory, etc.
   * @returns Pipeline result with natural language response
   * @throws Error if agent context is invalid
   */
  async execute(
    context: PipelineExecutionContext
  ): Promise<PipelineResult> {
    
    const { agent, input, memoryContext, startTotal } = context;

    const { workingMemory, episodicMemory } = memoryContext;

    // C-001: Agent Context Validation
    if (!context) {
      const error = new Error('[PipelineCore] Execution context is null or undefined');
      appLogger.error('Pipeline execution failed: null context', {
        userId: input?.user_id,
        appName: input?.app_name
      });
      throw error;
    }

    // Validate agent exists
    if (!agent) {
      const error = new Error('[PipelineCore] Agent is null or undefined');
      appLogger.error('Pipeline execution failed: null agent', {
        userId: input.user_id,
        appName: input.app_name
      });
      throw error;
    }

    // Validate agent has valid id
    if (!agent.id) {
      const error = new Error('[PipelineCore] Agent ID is missing');
      appLogger.error('Pipeline execution failed: missing agent.id', {
        userId: input.user_id,
        appName: input.app_name,
        agentName: agent.name,
        agentSlug: agent.slug
      });
      throw error;
    }

    // C-009: Variables for memory cleanup in finally block
    let decompositionResult: any = null;
    let branchResult: any = null;
    let finalVectorHints: IntentMatch[] = [];
    let plannerOutput: PlannerOutput | null = null;
    let safePlan: PlannerOutput | null = null;
    let safeParams: Record<string, unknown> = {};
    let executionResult: any = null;
    let perceptionFrame: any = null;
    let understandingFinal: UnderstandingFrame | null = null;
    let understandingBaseline: UnderstandingFrame | null = null;
    let understandingLlmReject: { reason?: string; rawPreview?: string } | null = null;
    let selfCorrectionResult: import('../../types/self-correction.types').SelfCorrectionResult | null = null;
    let payloadFrame: import('../../types/payload-frame.types').PayloadFrame = { instruction: input.text, hasPayload: false };

    try {
      // ============================================================
      // STAGE 0: GET INTENTS
      // ============================================================
      const intents = intentRegistry.getAll({
        agentId: agent?.id
      });

      // ============================================================
      // STAGE 1: PAYLOAD EXTRACTION (pengganti query-rewrite)
      // ============================================================
      // Query-rewrite LLM dihapus. Sebagai gantinya, PISAHKAN instruksi (subject) dari lampiran
      // besar (object: CSV/kode/JSON/log/dokumen) supaya Understanding & Planner hanya menalar
      // INSTRUKSI, bukan 500 baris data mentah. Detektor deterministik menahan query normal agar
      // tak menyentuh LLM (gratis); LLM splitter hanya untuk campuran ambigu. Gagal apa pun ?
      // instruction=input.text (perilaku baseline). `enrichedUserQuery` = instruksi yang mengalir
      // ke downstream; payload diakses eksekusi via ref. Nama variabel dipertahankan agar
      // downstream (orchestrationInput, routingEvidence.rewrittenText) tetap kompatibel.
      try {
        payloadFrame = await withTimeout(
          payloadExtractorService.extractForPipeline(input.text),
          this.config.defaultTimeout,
          'payloadExtractorService.extract'
        );
      } catch {
        payloadFrame = { instruction: input.text, hasPayload: false };
      }
      const enrichedUserQuery = payloadFrame.instruction;

      if (payloadFrame.hasPayload) {
        appLogger.info('[PipelineCore] Payload extracted from input', {
          userId: input.user_id,
          appName: input.app_name,
          instruction: enrichedUserQuery.slice(0, 120),
          payloadRef: payloadFrame.payload?.ref,
          payloadChars: payloadFrame.payload?.content.length ?? 0
        });
      }

      const orchestrationInput: PipelineInput = {
        ...input,
        text: enrichedUserQuery
      };

      // ============================================================
      // STAGE 2: PRE-PROCESSING (query decomposition) - C-006 Timeout
      // ============================================================
      decompositionResult = await withTimeout(
        this.preProcessingStage.execute(enrichedUserQuery),
        this.config.defaultTimeout,
        'preProcessingStage.execute'
      );

      const { text: preprocessedText, hasMultipleIntents, signals } = decompositionResult;
      signals.skill = skillSignalService.detect(preprocessedText);

      // ============================================================
      // STAGE 2.5: PERCEPTION (intent frame detection) â€” NEW
      // ============================================================
      let perceptionResult: {
        frame: import('../../types/perception.types').PerceptionFrame;
        skipEmbedding?: boolean;
        skillCandidates?: import('../../services/cores/stages/skill-router.service').SkillRouteCandidate[];
      };
      try {
        perceptionResult = await withTimeout(
          this.perceptionStage.execute({
            text: preprocessedText,
            decomposition: decompositionResult,
            workingMemory,
            episodicMemory
          }),
          this.config.defaultTimeout,
          'perceptionStage.execute'
        );
      } catch (perceptionError) {
        appLogger.warn('[PipelineCore] Perception stage failed, defaulting to direct_task', {
          error: perceptionError instanceof Error ? perceptionError.message : perceptionError
        });
        perceptionResult = {
          frame: {
            type: 'direct_task',
            operations: ['execute'],
            confidence: 0.65,
            reasoning: ['Perception stage failed, defaulting to direct_task']
          },
          skipEmbedding: false
        };
      }

      perceptionFrame = perceptionResult.frame;

      const disambiguationResult = await perceptionDisambiguationService.refine({
        text: preprocessedText,
        skillSignal: signals.skill,
        perceptionFrame,
        signals
      });

      if (disambiguationResult.skillSignal) {
        signals.skill = disambiguationResult.skillSignal;
      }

      if (disambiguationResult.perceptionFrame) {
        perceptionFrame = disambiguationResult.perceptionFrame;
        perceptionResult = {
          ...perceptionResult,
          frame: perceptionFrame,
          skipEmbedding: this.shouldSkipEmbeddingAfterPerceptionRefine(
            perceptionResult,
            perceptionFrame
          )
        };
      }

      if (disambiguationResult.usedLlm) {
        appLogger.info('[PipelineCore] Perception disambiguation applied', {
          selectedSkill: disambiguationResult.selectedSkill,
          selectedFrameType: disambiguationResult.selectedFrameType,
          confidence: disambiguationResult.confidence,
          reason: disambiguationResult.reason
        });
      }

      // ============================================================
      // STAGE 2.55: GENERAL CHAT EARLY RETURN
      // ============================================================
      // Fast-path general_chat HANYA saat LLM understanding OFF (mode deterministik murni). Dengan
      // LLM ON, jangan kunci general_chat ke chat sebelum kandidat terkumpul � biar STAGE 3 +
      // understanding yang memutuskan (mis. "apa kamu bisa web crawling?" yang kadang dilabel
      // general_chat ? reasoner arahkan ke knowledge).
      if (
        !config.understanding.llm &&
        perceptionFrame.type === 'general_chat' &&
        perceptionFrame.confidence >= 0.65 &&
        perceptionResult.skipEmbedding === true
      ) {
        const routingEvidence = this.buildRoutingEvidence({
          originalText: input.text,
          rewrittenText: enrichedUserQuery,
          preprocessedText,
          decompositionResult,
          perceptionFrame,
          perceptionResult,
          finalIntent: 'general_chat',
          finalScore: perceptionFrame.confidence,
          finalSource: 'perception_general_chat'
        });
        this.logRoutingEvidence(input, routingEvidence);

        return {
          intent: 'general_chat',
          score: perceptionFrame.confidence,
          apiResult: null,
          naturalResponse: '',
          metadata: { totalTime: Date.now() - startTotal, routingEvidence }
        };
      }

      // ============================================================
      // STAGE 2.6: MEMORY TASK REPLAY BRANCH (Option B)
      // ============================================================
      if (perceptionFrame.type === 'skill_request' && perceptionFrame.skillTarget?.isReplay && perceptionFrame.confidence >= 0.65) {
        appLogger.info('[PipelineCore] Branching to MemoryTaskReplayService', {
          userId: input.user_id,
          appName: input.app_name
        });

        const replayResult = await memoryTaskReplayService.recallAndSelect({
          frame: perceptionFrame,
          input: orchestrationInput
        });

        if (replayResult.decision === 'clarify_multiple') {
          const candidates = replayResult.candidates.map(function(c, i) {
            return (i + 1) + '. "' + (c.memoryItem.topicLabel || c.memoryItem.summary) + '"';
          }).join('\n');
          const activeOffer = this.buildMemoryReplaySelectionOffer(replayResult.candidates, orchestrationInput);
          const clarificationOptions = buildClarificationOptionsFromOffer(activeOffer);
          const routingEvidence = this.buildRoutingEvidence({
            originalText: input.text,
            rewrittenText: enrichedUserQuery,
            preprocessedText,
            decompositionResult,
            perceptionFrame,
            perceptionResult,
            finalIntent: 'memory_replay_clarify',
            finalScore: perceptionFrame.confidence,
            finalSource: 'memory_replay'
          });
          this.logRoutingEvidence(input, routingEvidence);

          return {
            intent: 'memory_replay_clarify',
            score: perceptionFrame.confidence,
            apiResult: replayResult,
            naturalResponse: replayResult.reasoning + '\n\n' + candidates + '\n\nSilakan pilih nomor tugas yang ingin dijalankan ulang.',
            metadata: {
              flowStage: 'memory_replay_clarify',
              originalPerceptionFrame: perceptionFrame,
              routingEvidence,
              activeOffer,
              clarificationOptions
            }
          };
        }

        // no_rerunnable
        const routingEvidence = this.buildRoutingEvidence({
          originalText: input.text,
          rewrittenText: enrichedUserQuery,
          preprocessedText,
          decompositionResult,
          perceptionFrame,
          perceptionResult,
          finalIntent: 'memory_replay_none',
          finalScore: perceptionFrame.confidence,
          finalSource: 'memory_replay'
        });
        this.logRoutingEvidence(input, routingEvidence);

        return {
          intent: 'memory_replay_none',
          score: perceptionFrame.confidence,
          apiResult: replayResult,
          naturalResponse: replayResult.reasoning,
          metadata: {
            flowStage: 'memory_replay_none',
            originalPerceptionFrame: perceptionFrame,
            routingEvidence
          }
        };
      }

      // ============================================================
      // STAGE 3: EMBEDDING & INTENT MATCHING
      // ============================================================
      // R0 (Reduction Plan): JANGAN kunci route sebelum kandidat terkumpul. Untuk query non-state,
      // SELALU kumpulkan kandidat — `perceptionResult.skipEmbedding` TIDAK lagi memotong retrieval.
      // Perception menjadi hipotesis/evidence, bukan router. Hanya state PASTI (offer_response) yang
      // melewati retrieval (di sana kandidat = opsi offer, bukan vector). Ini menutup seluruh kelas
      // candidate-gap (mis. "kamu bisa apa") dan melepas ketergantungan pada keputusan skipEmbedding.
      const isPureStateFrame = perceptionFrame?.type === 'offer_response';
      if (isPureStateFrame) {
        finalVectorHints = [];
        branchResult = { matches: [], directMatches: [], source: 'perception_skip' };
      } else {
        try {
          branchResult = await withTimeout(
            this.executeMatchingBranch(
              hasMultipleIntents,
              decompositionResult,
              intents,
              agent,
              orchestrationInput,
              workingMemory
            ),
            this.config.defaultTimeout,
            'executeMatchingBranch'
          );
        } catch (matchingError) {
          appLogger.warn('[PipelineCore] Intent matching timed out, using recoverable fallback', {
            userId: input.user_id,
            appName: input.app_name,
            error: matchingError instanceof Error ? matchingError.message : String(matchingError),
            hasOperationalSignal: this.hasOperationalSignalForFallback(signals),
            skillSignal: (signals as any).skill
          });

          branchResult = this.buildMatchingTimeoutFallback(
            intents,
            agent,
            orchestrationInput,
            signals,
            matchingError
          );
        }

        finalVectorHints = branchResult.matches;

      }

      // Phase 3 (planner-centric): SOCIAL FAST-PATH DIHAPUS. Sapaan/sosial kini di-route perception
      // sebagai skill_request:greeting (greeting jadi candidate), dan general_chat lain mengalir ke
      // Understanding ? Planner. Tidak ada lagi short-circuit sosial sebelum planner.
      const understandingResult = await this.buildFinalUnderstanding({
        input,
        preprocessedText,
        decompositionResult,
        intents,
        agent,
        perceptionFrame,
        perceptionResult,
        branchResult,
        finalVectorHints,
        workingMemory
      });
      understandingFinal = understandingResult.frame;
      understandingBaseline = understandingResult.baseline;
      understandingLlmReject = understandingResult.reject;

      // Payload yang ditempel user = data reference dari current_message. Set di understanding agar
      // skill ber-requiredEvidence (mis. data_analyzer butuh data) lolos gate quality TANPA hardcode.
      // Understanding tetap hanya melihat INSTRUKSI; ini cuma menandai "ada data tersedia".
      if (payloadFrame.hasPayload && understandingFinal && !understandingFinal.dataReference?.exists) {
        understandingFinal = {
          ...understandingFinal,
          dataReference: {
            exists: true,
            source: 'current_message',
            confidence: 0.95,
            reason: 'User menempelkan payload/lampiran pada pesan ini.'
          }
        };
      }

      // THINKING (streaming): pancarkan penalaran "memahami maksud" ke UI sebagai panel thinking
      // SEBELUM jawaban. Hanya progress/observability � jawaban final tetap authoritative.
      // Toggle: aktif default; UI bisa mematikan via attributes.showThinking=false.
      if (input.streamContext?.stream && input.attributes?.showThinking !== false && understandingFinal?.reason) {
        const r = understandingFinal.reason;
        const why = (r.whyThisIntent || []).filter(Boolean);
        const text = [r.summary, why.length ? why.join('; ') : null].filter(Boolean).join(' � ');
        if (text) input.streamContext.emit({ type: 'reasoning', text, stage: 'routing' });
      }


      // ============================================================
      // STAGE 3.5: HONESTY — AMBIGUITY CLARIFY (Phase 2, konservatif, additive)
      // Bila dua kandidat resource benar-benar berdekatan & route murni bergantung pada
      // vector (perception generik), TANYA dulu alih-alih menebak lalu mengeksekusi salah.
      // ============================================================
      const ambiguityClarification = this.tryAmbiguityClarification({
        input,
        finalVectorHints,
        perceptionFrame,
        skipEmbedding: perceptionResult.skipEmbedding === true,
        workingMemory,
        signals,
        startTotal
      });
      if (ambiguityClarification) return ambiguityClarification;

      const plannerSkillSignal = this.buildPlannerSkillSignalFromUnderstanding(
        signals.skill,
        understandingFinal
      );
      let plannerSkillCandidates = this.buildPlannerSkillCandidatesFromUnderstanding(
        perceptionResult.skillCandidates,
        understandingFinal,
        preprocessedText || input.text,
        {
          hasPreviousResult: !!(workingMemory?.activeTool || workingMemory?.activeIntent),
          activeSkill: workingMemory?.activeSkill ?? undefined
        }
      );
      if (this.isContextFollowUpCandidate(input.text, understandingFinal) && workingMemory?.activeSkill) {
        const hasActiveSkill = (plannerSkillCandidates || []).some(candidate => candidate.slug === workingMemory.activeSkill);
        if (!hasActiveSkill) {
          plannerSkillCandidates = [
            ...(plannerSkillCandidates || []),
            {
              slug: workingMemory.activeSkill,
              name: workingMemory.activeSkill,
              confidence: 0.72,
              matchedTriggers: ['active_context_follow_up']
            }
          ];
        }
      }
      const understandingEvidence = {
        understandingFinal,
        understandingBaseline,
        understandingShadowReject: understandingLlmReject
      };
      const vectorResourceMatches: DirectResourceMatch[] = finalVectorHints.flatMap((match: IntentMatch) => {
        const toolMappings = [
          ...(match.intent.tools || []),
          ...((match.intent as any).toolMappings || [])
        ];
        const knowledgeMappings = [
          ...(match.intent.knowledge || []),
          ...((match.intent as any).knowledgeMappings || [])
        ];
        const toolMatches = toolMappings
          .map((mapping: any) => mapping?.tool?.slug)
          .filter(Boolean)
          .map((targetKey: string) => ({
            targetType: 'tool' as const,
            targetKey,
            score: match.score,
            examples: [],
            source: `vector_intent:${match.intent.slug}`
          }));
        const knowledgeMatches = knowledgeMappings
          .map((mapping: any) => mapping?.knowledge?.slug)
          .filter(Boolean)
          .map((targetKey: string) => ({
            targetType: 'knowledge' as const,
            targetKey,
            score: match.score,
            examples: [],
            source: `vector_intent:${match.intent.slug}`
          }));
        return [...toolMatches, ...knowledgeMatches];
      });
      const qualityDirectMatches = [
        ...(branchResult.directMatches || []),
        ...vectorResourceMatches,
        ...(this.isContextFollowUpCandidate(input.text, understandingFinal) && workingMemory?.activeTool
          ? [{
              targetType: 'tool' as const,
              targetKey: workingMemory.activeTool,
              score: 0.72,
              examples: ['active_context_follow_up'],
              source: 'active_context_follow_up'
            }]
          : [])
      ];
      const plannerResourceQuality = resourceCandidateQualityService.evaluate({
        text: input.text,
        understanding: understandingFinal,
        activeState: {
          hasPreviousResult: !!(
            workingMemory?.metadata?.lastExecution ||
            workingMemory?.activeTool ||
            workingMemory?.activeSkill
          ),
          hasActiveOffer: workingMemory?.activeOffer?.status === 'active',
          hasActiveMode: !!((workingMemory as any)?.activeMode || (workingMemory as any)?.activeGodMode),
          activeIntent: workingMemory?.activeIntent || null,
          activeTool: workingMemory?.activeTool || null,
          activeSkill: workingMemory?.activeSkill || null
        },
        skillSignal: plannerSkillSignal
          ? {
              candidates: (plannerSkillSignal.candidates || []).map(candidate => ({
                slug: candidate.slug,
                name: candidate.name,
                confidence: candidate.confidence,
                matchedBy: candidate.matchedBy,
                matchedText: candidate.matchedText,
                category: candidate.category
              }))
            }
          : undefined,
        skillCandidates: plannerSkillCandidates?.map(candidate => ({
          slug: candidate.slug,
          name: candidate.name,
          confidence: candidate.confidence,
          matchedTriggers: candidate.matchedTriggers
        })),
        perceptionFrame,
        directMatches: qualityDirectMatches.map((match: DirectResourceMatch) => ({
          targetType: match.targetType,
          targetKey: match.targetKey,
          score: match.score,
          examples: match.examples,
          source: match.source
        }))
      });

      // ============================================================
      // STAGE 4: PLANNING
      // ============================================================
      // Understanding is goal evidence only. Planner remains the only component
      // that builds a task graph and selects resource execution.
      plannerOutput = await withTimeout(
        this.plannerStage.execute(
          finalVectorHints,
          orchestrationInput,
          agent,
          { timeout: this.config.plannerTimeout, skillSignal: plannerSkillSignal, perceptionFrame, allowedFastPathResources: ['tool', 'knowledge', 'skill'], directMatches: branchResult.directMatches, skillCandidates: plannerSkillCandidates, resourceQuality: plannerResourceQuality, isQuestion: (signals as any).isQuestion === true, needsRealtime: (signals as any).asksForRealtimeData === true, understandingHint: understandingFinal
            ? `goal=${understandingFinal.primaryGoal} (intent=${understandingFinal.primaryIntent}); risk=${understandingFinal.safetyLevel}; alasan: ${understandingFinal.reason?.summary ?? '-'}`
            : undefined, understandingFrame: understandingFinal },
          memoryContext
        ),
        this.config.plannerTimeout,
        'plannerStage.execute'
      );
      plannerOutput = this.augmentPlanFromUnderstandingSegments(
        plannerOutput,
        understandingFinal,
        plannerResourceQuality
      );

      safePlan = {
        mode: plannerOutput.mode || 'single_step',
        tasks: plannerOutput.tasks || [],
        chat: plannerOutput.chat === true
      };

      // THINKING (streaming): pancarkan rencana planner ke UI (lanjutan panel thinking).
      // Sebutkan rencana resource + alasan singkat agar user lihat "apa yang akan dilakukan".
      if (input.streamContext?.stream && input.attributes?.showThinking !== false) {
        const planTasks = (safePlan.tasks || []).map(t => `${t.resource}:${t.key}`).join(', ');
        const planText = (plannerOutput as { reasoning?: string }).reasoning
          || (planTasks ? `Rencana: ${planTasks}.` : (safePlan.chat ? 'Menjawab langsung tanpa tool/skill.' : ''));
        if (planText) input.streamContext.emit({ type: 'reasoning', text: String(planText), stage: 'planning' });
      }

      // ============================================================
      // STAGE 5: CONFIDENCE DECISION
      // ============================================================
      const decision = confidenceDecisionService.evaluate({
        plan: plannerOutput,
        userText: enrichedUserQuery,
        signals: this.normalizeSignals(signals)
      });

      // ============================================================
      // STAGE 6: VALIDATE PLAN & DECISION (C-005: Type Validation)
      // ============================================================
      
      // C-005: Validate shouldFallbackToChat is boolean
      const shouldFallbackToChat = this.planValidator.shouldFallbackToChat(safePlan, decision);
      
      if (typeof shouldFallbackToChat !== 'boolean') {
        const error = new Error('[PipelineCore] shouldFallbackToChat returned non-boolean value');
        appLogger.error('Pipeline validation failed: invalid fallback decision', {
          userId: input.user_id,
          appName: input.app_name,
          fallbackType: typeof shouldFallbackToChat,
          fallbackValue: shouldFallbackToChat
        });
        throw error;
      }

      const hasStandaloneComparisonTemporalPair = (signals.temporalDetails?.length || 0) >= 2;
      if (
        signals.comparison?.isComparison &&
        (signals.comparison.baseline?.source === 'current_query' || hasStandaloneComparisonTemporalPair)
      ) {
        appLogger.info('[PipelineCore] Standalone comparison candidate detected', {
          userId: input.user_id,
          appName: input.app_name,
          baselineSource: signals.comparison.baseline?.source,
          temporalCount: signals.temporalDetails?.length || 0,
          planTaskCount: safePlan.tasks?.length || 0
        });

        const comparisonResult = await withTimeout(
          this.comparisonStage.tryExecuteStandalone({
            input,
            agent,
            plan: safePlan,
            decompositionResult,
            startTotal,
            score: decision.confidence,
            analyzerSkill: 'trend_analyzer'
          }),
          this.config.plannerTimeout * 2, // Comparison needs 2x timeout (baseline + target + analyzer)
          'comparisonStage.tryExecuteStandalone'
        );

        if (comparisonResult.handled && comparisonResult.result) {
          return comparisonResult.result;
        }

        appLogger.debug('[PipelineCore] Standalone comparison not handled, continuing normal pipeline', {
          userId: input.user_id,
          appName: input.app_name,
          reason: comparisonResult.reason
        });
      }

      if (shouldFallbackToChat) {
        // PerceptionFrame override: high-confidence perception frames bypass
        // the normal confidence fallback â€” the frame itself is the authority.
        const isPerceptionRouted =
          perceptionFrame &&
          perceptionFrame.confidence >= 0.65 &&
          perceptionFrame.type === 'skill_request';

        if (!isPerceptionRouted) {
          if (plannerOutput.needsClarification || decision.action === 'clarify') {
            const clarificationQuestion = plannerOutput.clarificationQuestion
              || 'Saya belum yakin permintaan mana yang Anda maksud. Bisa jelaskan sedikit lebih spesifik?';
            const routingEvidence = this.buildRoutingEvidence({
              originalText: input.text,
              rewrittenText: enrichedUserQuery,
              preprocessedText,
              decompositionResult,
              perceptionFrame,
              perceptionResult,
              ...understandingEvidence,
              branchResult,
              finalVectorHints,
              safePlan,
              plannerOutput,
              decision,
              finalIntent: 'clarification',
              finalScore: decision.confidence,
              finalSource: 'planner_clarification'
            });
            this.logRoutingEvidence(input, routingEvidence);

            return {
              intent: 'clarification',
              score: decision.confidence,
              apiResult: null,
              naturalResponse: clarificationQuestion,
              metadata: {
                totalTime: Date.now() - startTotal,
                routingEvidence,
                // needsClarification: true,
                // clarificationQuestion,
                // activePlan: safePlan
              }
            };
          }

          const routingEvidence = this.buildRoutingEvidence({
            originalText: input.text,
            rewrittenText: enrichedUserQuery,
            preprocessedText,
            decompositionResult,
            perceptionFrame,
            perceptionResult,
            ...understandingEvidence,
            branchResult,
            finalVectorHints,
            safePlan,
            plannerOutput,
            decision,
            finalIntent: 'general_chat',
            finalScore: decision.confidence,
            finalSource: 'confidence_fallback'
          });
          this.logRoutingEvidence(input, routingEvidence);
          return {
            intent: 'general_chat',
            score: decision.confidence,
            apiResult: null,
            naturalResponse: '',
            metadata: {
              totalTime: Date.now() - startTotal,
              routingEvidence,
              // fallbackToChat: 1
            }
          };
        }

        appLogger.info('[PipelineCore] Perception frame overrides shouldFallbackToChat', {
          frameType: perceptionFrame!.type,
          frameConfidence: perceptionFrame!.confidence,
          decisionAction: decision.action
        });
      }

      // ============================================================
      // STAGE 7: PARAM EXTRACTION & INJECTION
      // ============================================================
      // C-009: Assign to declared variable for memory cleanup
      const paramExtraction = await this.extractAndInjectParams(
        enrichedUserQuery,
        safePlan,
        input,
        signals,
        decompositionResult,  // NEW: Pass decomposition result
        perceptionFrame
      );
      safeParams = paramExtraction.params;

      // Inject payload (object yang user tempelkan) sebagai `data` untuk skill yang membutuhkannya
      // (mis. data_analyzer / xls_generator, param `data` isRequired). Dilakukan SEBELUM cek
      // missing-params agar tidak memicu slot-filling. Hanya saat plan memuat skill ber-param `data`
      // dan `data` belum terisi � tool & skill lain tidak terpengaruh.
      if (payloadFrame.hasPayload && payloadFrame.payload && safeParams.data === undefined) {
        const needsDataParam = (safePlan?.tasks || []).some(task =>
          task.resource === 'skill' &&
          (skillsRegistry.getSkillBySlug(task.key)?.paramSchema || []).some(
            param => param.name === 'data' && param.isRequired
          )
        );
        if (needsDataParam) {
          safeParams.data = payloadFrame.payload.content;
          if (safeParams.userQuery === undefined) safeParams.userQuery = enrichedUserQuery;
          appLogger.info('[PipelineCore] Payload injected into skill data param', {
            userId: input.user_id,
            appName: input.app_name,
            payloadRef: payloadFrame.payload.ref
          });
        }
      }

      // Check for missing params (slot filling trigger)
      const missingParamsResult = await this.checkMissingParams(input, agent, paramExtraction);
      if (missingParamsResult.hasMissing) {
        // Get intent slugs for slot filling context
        const intentSlugsForSlotFilling = finalVectorHints
          .filter(match => match.intent.tools && match.intent.tools.length > 0)
          .map(match => match.intent.slug);
        const fallbackResourceSlugs = safePlan.tasks
          .filter(task => task.resource === 'tool' || task.resource === 'skill')
          .map(task => task.key);
        const slotFillingSlugs = intentSlugsForSlotFilling.length > 0
          ? intentSlugsForSlotFilling
          : fallbackResourceSlugs;
        const routingEvidence = this.buildRoutingEvidence({
          originalText: input.text,
          rewrittenText: enrichedUserQuery,
          preprocessedText,
          decompositionResult,
          perceptionFrame,
          perceptionResult,
          ...understandingEvidence,
          branchResult,
          finalVectorHints,
          safePlan,
          plannerOutput,
          decision,
          finalIntent: 'slot_filling',
          finalScore: 1,
          finalSource: 'missing_params'
        });
        this.logRoutingEvidence(input, routingEvidence);

        return {
          intent: 'slot_filling',
          score: 1,
          apiResult: null,
          naturalResponse: emotionToneService.adaptShortMessage(
            missingParamsResult.question || '',
            perceptionFrame?.emotion
          ),
          metadata: {
            totalTime: Date.now() - startTotal,
            missingParams: missingParamsResult.missingParams,
            missingResourceParams: missingParamsResult.missingResourceParams,
            resourceParams: paramExtraction.resourceParams,
            collectedParams: safeParams,
            intentSlugs: slotFillingSlugs,
            originalPlan: safePlan,
            routingEvidence
          }
        };
      }

      // ============================================================
      // STAGE 8: EXECUTION - C-006 Timeout
      // ============================================================
      input.streamContext?.emit({ type: 'status', text: 'Menjalankan tugas...', stage: 'execution' });
      executionResult = await withTimeout(
        this.executionStage.execute(
          safePlan,
          orchestrationInput,
          safeParams,
          {
            cacheResults: true,
            userId: input.user_id,
            appName: input.app_name
          }
        ),
        this.config.defaultTimeout,
        'executionStage.execute'
      );

      // ============================================================
      // STAGE 8.5: SELF-CORRECTION & RECOVERY
      // ============================================================
      selfCorrectionResult = await withTimeout(
        this.selfCorrectionStage.execute({
          input: orchestrationInput,
          perceptionFrame,
          plan: safePlan,
          params: safeParams,
          executionResult,
          decompositionResult,
          workingMemory,
          recoveryAttempt: 0
        }),
        this.config.defaultTimeout,
        'selfCorrectionStage.execute'
      );

      if (selfCorrectionResult.shouldRecover) {
        selfCorrectionResult = await withTimeout(
          selfCorrectionRecoveryService.recover({
            input: orchestrationInput,
            agent,
            plan: safePlan,
            params: safeParams,
            decompositionResult,
            correction: selfCorrectionResult,
            startTotal
          }),
          this.config.plannerTimeout * 2,
          'selfCorrectionRecoveryService.recover'
        );

        if (selfCorrectionResult.recoveredPipelineResult) {
          return selfCorrectionResult.recoveredPipelineResult;
        }

        if (selfCorrectionResult.recoveredExecutionResult) {
          executionResult = selfCorrectionResult.recoveredExecutionResult;
        }
      }

      const correctedApiResults = executionResult.results;

      if (selfCorrectionResult.action === 'ask_clarification') {
        const clarificationQuestion = selfCorrectionResult.clarificationQuestion
          || 'Saya menemukan bagian yang belum konsisten dengan permintaan Anda. Bisa beri detail yang lebih spesifik?';
        const routingEvidence = this.buildRoutingEvidence({
          originalText: input.text,
          rewrittenText: enrichedUserQuery,
          preprocessedText,
          decompositionResult,
          perceptionFrame,
          perceptionResult,
          ...understandingEvidence,
          branchResult,
          finalVectorHints,
          safePlan,
          plannerOutput,
          decision,
          executionResult,
          selfCorrectionResult,
          finalIntent: 'self_correction_clarification',
          finalScore: selfCorrectionResult.confidence,
          finalSource: 'self_correction'
        });
        this.logRoutingEvidence(input, routingEvidence);

        return {
          intent: 'self_correction_clarification',
          score: selfCorrectionResult.confidence,
          apiResult: correctedApiResults,
          naturalResponse: emotionToneService.adaptShortMessage(
            clarificationQuestion,
            perceptionFrame?.emotion
          ),
          metadata: {
            totalTime: Date.now() - startTotal,
            routingEvidence,
            // recovery: selfCorrectionResult.recoveryContext,
            // recoveryTrace: selfCorrectionResult.trace,
            // activePlan: safePlan,
            // resolvedParams: safeParams,
            // executedTasks: executionResult.metrics.executedTasks,
            // totalTasks: executionResult.metrics.totalTasks,
            // executedTasksDetails: executionResult.metrics.executedTasksDetails || []
          }
        };
      }

      //  appLogger.info('[PipelineCore] Execution result', {
      //   userId: input.user_id,
      //   appName: input.app_name,
      //   apiResults
      // });

      const offerResult = await this.offerGenerationStage.execute({
        input,
        plan: safePlan,
        params: safeParams,
        results: correctedApiResults,
        executedTasks: executionResult.metrics.executedTasksDetails || [],
        workingMemory
      });

      const selectedOffer = offerResult.selectedOffer;

      // ============================================================
      // STAGE 9: NATURALIZATION - C-006 Timeout
      // ============================================================
      const failedTasks = this.deriveFailedTasks(executionResult);
      const confidenceTier = this.deriveConfidenceTier({
        plan: safePlan,
        perceptionConfidence: perceptionFrame?.confidence,
        vectorScore: finalVectorHints[0]?.score,
        failedTasks: executionResult.metrics.failedTasks,
        executedTasks: executionResult.metrics.executedTasks
      });
      input.streamContext?.emit({ type: 'status', text: 'Menyusun jawaban...', stage: 'naturalization' });
      const preExecutedIntents = this.deriveExecutedIntents(executionResult);
      const preVectorLabel = finalVectorHints[0]?.intent.slug;
      const prePlanLabel = this.inferIntentLabelFromPlan(safePlan);
      const prePlannerChatLabel = safePlan?.chat === true ? 'general_chat' : null;
      const preIntentLabel =
        preExecutedIntents[0]
        || prePlanLabel
        || prePlannerChatLabel
        || (preVectorLabel && preVectorLabel !== 'general_chat' ? preVectorLabel : null)
        || 'general_chat';

      // Phase 3: pertanyaan factual yang gagal grounding. Struktural & konservatif (TANPA regex):
      // general_chat (tak match skill/intent) + tak ada eksekusi + perception general_chat (smalltalk
      // high-confidence sudah early-return di STAGE 2.55; greeting/identity ter-route ke skill_request).
      // confidenceTier != high agar tak menimpa jawaban yang memang yakin.
      const preUngroundedFactual =
        preIntentLabel === 'general_chat' &&
        preExecutedIntents.length === 0 &&
        perceptionFrame?.type === 'general_chat' &&
        confidenceTier !== 'high';

      const preNaturalizationHonesty = assessHonesty({
        confidenceTier,
        topScore: finalVectorHints[0]?.score,
        secondScore: finalVectorHints[1]?.score,
        emptyResult: hasTinyGenericResult(executionResult),
        grounded: preExecutedIntents.length > 0,
        ungroundedFactual: preUngroundedFactual,
        selfCorrectionIssue: selfCorrectionResult?.recoveryType ?? null,
        intent: preIntentLabel
      });

      // MULTI-TASK PARTIAL: jangan biarkan naturalizer "ngoceh" tentang task yang masih PENDING
      // (automation clarification/confirmation). Itu ditangani terstruktur oleh capture*IfNeeded.
      // Naturalizer cukup mendeskripsikan task yang SELESAI; status pending ditambah deterministik
      // ? hilangkan redundansi (jawaban menyebut reminder 2x) + noise. Single-task pending tak
      // disentuh (bila SEMUA hasil pending, biarkan apa adanya agar tetap ada konteks).
      const naturalizableResults = this.stripPendingClarificationResults(correctedApiResults);

      const naturalResponse = await withTimeout(
        this.naturalizationStage.execute(
          naturalizableResults,
          { ...input, text: enrichedUserQuery },
          agent,
          {
            streamContext: input.streamContext,
            contextCache: {
              workingMemory: workingMemory || undefined,
              entities: safeParams,
              originalQuery: input.text,
              failedTasks: failedTasks.length > 0 ? failedTasks : undefined,
              confidenceTier,
              honesty: preNaturalizationHonesty,
              emotion: perceptionFrame?.emotion,
              recoveryContext: selfCorrectionResult?.recoveryContext
            }
          }
        ),
        this.config.defaultTimeout,
        'naturalizationStage.execute'
      );

      const guardedNaturalResponse = containsWriteSuccessClaim(naturalResponse) && !hasWriteProof(executionResult)
        ? emotionToneService.adaptShortMessage(
            'Saya belum punya bukti bahwa aksi tersebut benar-benar berhasil dijalankan. Saya bisa lanjutkan setelah konfirmasi atau data eksekusinya lengkap.',
            perceptionFrame?.emotion
          )
        : naturalResponse;
      const blockedUnsafeSuccessClaim = guardedNaturalResponse !== naturalResponse;

      // ============================================================
      // BUILD RESULT
      // ============================================================
      const executedIntents = this.deriveExecutedIntents(executionResult);
      const vectorLabel = finalVectorHints[0]?.intent.slug;
      const planLabel = this.inferIntentLabelFromPlan(safePlan);
      const plannerChatLabel = safePlan?.chat === true ? 'general_chat' : null;

      const intentLabel =
        executedIntents[0]
        || planLabel
        || plannerChatLabel
        || (vectorLabel && vectorLabel !== 'general_chat' ? vectorLabel : null)
        || 'general_chat';

      // Score mengikuti sumber intent: kalau dari eksekusi/plan pakai confidence plan,
      // kalau murni dari vector pakai skor vector.
      const intentScore = executedIntents.length > 0 || planLabel || plannerChatLabel
        ? (safePlan.tasks?.[0]?.confidence ?? finalVectorHints[0]?.score ?? 1)
        : (finalVectorHints[0]?.score ?? 0);

      // Honesty layer (Phase 1 — ADVISORY/log saja; TIDAK mengubah response). Membaca sinyal
      // yang sudah ada → stance epistemik, untuk observability "kenapa Viper seharusnya ragu di sini".
      try {
        const honesty = assessHonesty({
          confidenceTier,
          topScore: finalVectorHints[0]?.score,
          secondScore: finalVectorHints[1]?.score,
          emptyResult: hasTinyGenericResult(executionResult),
          grounded: executedIntents.length > 0,
          ungroundedFactual:
            intentLabel === 'general_chat' &&
            executedIntents.length === 0 &&
            perceptionFrame?.type === 'general_chat' &&
            confidenceTier !== 'high',
          writeClaimWithoutProof: blockedUnsafeSuccessClaim,
          selfCorrectionIssue: selfCorrectionResult?.recoveryType ?? null,
          intent: intentLabel
        });
        appLogger.debug('[Honesty] assessment', {
          userId: input.user_id,
          appName: input.app_name,
          query: input.text,
          stance: honesty.stance,
          reason: honesty.reason,
          evidence: honesty.evidence
        });
      } catch { /* advisory only — tak boleh memengaruhi response */ }

      // Log kalau intent tetap tidak terdefinisi jelas (tidak ada eksekusi & tidak ada plan).
      if (intentLabel === 'general_chat' && executedIntents.length === 0 && !planLabel) {
        appLogger.warn('[PipelineCore] No execution evidence â€” falling back to general_chat', {
          userId: input.user_id,
          appName: input.app_name,
          query: input.text,
          matchCount: finalVectorHints.length,
          vectorLabel,
          source: branchResult.source
        });
      }

      const responseContract = buildResponseContract({
        naturalResponse: guardedNaturalResponse,
        activeOffer: selectedOffer,
        actionFooter: offerResult.actionFooter,
        metadata: {
          intent: intentLabel,
          confidence: intentScore
        }
      });
      const contractedNaturalResponse = renderResponseContract(responseContract);
      const clarificationOptions = buildClarificationOptionsFromOffer(selectedOffer);
      const routingEvidence = this.buildRoutingEvidence({
        originalText: input.text,
        rewrittenText: enrichedUserQuery,
        preprocessedText,
        decompositionResult,
        perceptionFrame,
        perceptionResult,
        ...understandingEvidence,
        branchResult,
        finalVectorHints,
        safePlan,
        plannerOutput,
        decision,
        executionResult,
        selfCorrectionResult,
        plannerResourceQuality,
        finalIntent: intentLabel,
        finalScore: intentScore,
        finalSource: executedIntents.length > 0
          ? 'execution'
          : planLabel
            ? 'plan'
            : plannerChatLabel
              ? 'planner_chat'
            : vectorLabel
              ? 'vector'
              : 'fallback'
      });
      this.logRoutingEvidence(input, routingEvidence);

      return {
        intent: intentLabel,
        score: intentScore,
        apiResult: correctedApiResults,
        naturalResponse: contractedNaturalResponse,
        metadata: {
          totalTime: Date.now() - startTotal,
          executedTasks: executionResult.metrics.executedTasks,
          totalTasks: executionResult.metrics.totalTasks,
          // Multi-intent: semua task tool/skill yang sukses, urut sesuai plan.
          intents: executedIntents,
          executedTasksDetails: executionResult.metrics.executedTasksDetails || [],
          activePlan: safePlan,
          resolvedParams: safeParams,
          activeOffer: selectedOffer,
          clarificationOptions,
          actionFooter: offerResult.actionFooter,
          deferredOfferActions: offerResult.deferredOfferActions,
          responseContract,
          routingEvidence,
          recovery: selfCorrectionResult?.recoveryContext,
          recoveryTrace: selfCorrectionResult?.trace || [],
          blockedUnsafeSuccessClaim,
          clearActiveContext: perceptionFrame?.activeContextContinuation?.type === 'topic_change'
        }
      };

    } catch (error) {
      appLogger.error('[PipelineCore] Execution failed', {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
        userId: input.user_id,
        appName: input.app_name
      });

      throw error;

    } finally {
      // ============================================================
      // C-009: MEMORY CLEANUP
      // ============================================================
      // Cleanup large objects to prevent memory leaks
      decompositionResult = null;
      branchResult = null;
      finalVectorHints = [];
      plannerOutput = null;
      safePlan = null;
      safeParams = {};
      executionResult = null;
      selfCorrectionResult = null;

      // Force garbage collection if available
      // Note: This requires Node.js to be run with --expose-gc flag
      if (global.gc) {
        global.gc();
      }

      appLogger.debug('[PipelineCore] Memory cleanup completed');
    }
  }

  private async buildFinalUnderstanding(input: {
    input: PipelineInput;
    preprocessedText: string;
    decompositionResult: DecomposedQuery;
    intents: Intent[];
    agent: Agent;
    perceptionFrame: PerceptionFrame | null;
    perceptionResult?: {
      skipEmbedding?: boolean;
      skillCandidates?: import('../../services/cores/stages/skill-router.service').SkillRouteCandidate[];
    } | null;
    branchResult?: PipelineBranchResult | null;
    finalVectorHints?: IntentMatch[];
    workingMemory?: WorkingMemoryData | null;
  }): Promise<{ frame: UnderstandingFrame | null; baseline: UnderstandingFrame | null; reject: { reason?: string; rawPreview?: string } | null }> {
    const signals = input.decompositionResult?.signals;
    const baseSkillCandidates = (signals?.skill?.candidates || input.perceptionResult?.skillCandidates || []) as Array<{ slug: string; confidence: number; matchedBy?: string[] }>;
    // Phase 2: pastikan skillTarget hasil perception (mis. memory_recall/user_profile_recall) SELALU
    // ada di kandidat skill — supaya reasoner bisa memilih recall melawan knowledge (yang juga cocok).
    const skillTargetSlug = input.perceptionFrame?.skillTarget?.slug;
    const skillCandidates = skillTargetSlug && !baseSkillCandidates.some(c => c.slug === skillTargetSlug)
      ? [
          ...baseSkillCandidates,
          {
            slug: skillTargetSlug,
            confidence: input.perceptionFrame?.skillTarget?.confidence ?? input.perceptionFrame?.confidence ?? 0.7,
            matchedBy: ['perception_skill_target']
          }
        ]
      : baseSkillCandidates;
    const preliminaryResourceQuality = resourceCandidateQualityService.evaluate({
      text: input.preprocessedText,
      understanding: null,
      skillCandidates: skillCandidates.map(candidate => ({
        slug: candidate.slug,
        confidence: candidate.confidence,
        matchedTriggers: candidate.matchedBy
      })),
      directMatches: input.branchResult?.directMatches || [],
      activeState: {
        hasPreviousResult: !!(input.workingMemory?.activeTool || input.workingMemory?.activeSkill || input.workingMemory?.activeIntent),
        activeSkill: input.workingMemory?.activeSkill ?? undefined
      }
    });
    const qualitySkillCandidates = preliminaryResourceQuality.skills.map(candidate => ({
      slug: candidate.key,
      confidence: candidate.confidence,
      matchedBy: candidate.evidence.map(evidence => evidence.source)
    }));
    const combinedSkillCandidates = this.mergeSkillCandidateHints(skillCandidates, qualitySkillCandidates);
    const candidates = this.buildUnderstandingCandidates({
      text: input.preprocessedText,
      directMatches: input.branchResult?.directMatches || [],
      finalVectorHints: this.buildUnderstandingVectorHints({
        text: input.preprocessedText,
        signals: signals as UserMessageSignals,
        intents: input.intents,
        agent: input.agent,
        existing: input.finalVectorHints || []
      }),
      skillCandidates: combinedSkillCandidates
    });
    const candidateDirectMatches = this.buildDirectMatchesFromUnderstandingCandidates(candidates);

    const hasCandidateEvidence =
      candidates.tools.length > 0 ||
      candidates.skills.length > 0 ||
      candidates.knowledge.length > 0;

    let baseline: UnderstandingFrame | null = null;
    try {
      baseline = understandingStage.synthesize({
        text: input.preprocessedText,
        signals: signals as any,
        perceptionFrame: input.perceptionFrame
          ? {
              type: input.perceptionFrame.type,
              confidence: input.perceptionFrame.confidence,
              skillTarget: input.perceptionFrame.skillTarget
                ? { slug: input.perceptionFrame.skillTarget.slug }
                : null,
              skipEmbedding: input.perceptionResult?.skipEmbedding
            }
          : null,
        vectorHints: (input.finalVectorHints || []).map(match => ({
          intent: { slug: match.intent.slug },
          score: match.score
        })),
        directMatches: [
          ...(input.branchResult?.directMatches || []),
          ...candidateDirectMatches
        ].map(match => ({
          targetType: match.targetType,
          targetKey: match.targetKey,
          score: match.score
        })),
        skillCandidates: combinedSkillCandidates.map(candidate => ({
          slug: candidate.slug,
          confidence: candidate.confidence
        })),
        // Gerbang multi-segment: hanya fan-out task paralel bila decompose menemukan >1 maksud.
        hasMultipleIntents: input.decompositionResult?.hasMultipleIntents === true
      });
      baseline = this.deferCapabilityQuestionSkillToKnowledge(baseline, input.preprocessedText, candidates);
    } catch {
      baseline = null;
    }

    if (!hasCandidateEvidence) {
      return { frame: baseline, baseline, reject: { reason: 'no_candidate_evidence' } };
    }

    if (!config.understanding.llm) {
      return { frame: baseline, baseline, reject: { reason: 'llm_disabled' } };
    }

    try {
      const result = await withTimeout(
        understandingLLMReasoner.reasonDetailed({
          text: input.preprocessedText,
          chat_history: input.input.chat_history || [],
          appName: input.input.app_name,
          signals: {
            isQuestion: (signals as any)?.isQuestion === true,
            asksForRealtimeData: (signals as any)?.asksForRealtimeData === true,
            temporalHints: (signals as any)?.temporalHints || [],
            actionHints: (signals as any)?.actionHints || []
          },
          perception: input.perceptionFrame
            ? {
                type: input.perceptionFrame.type,
                confidence: input.perceptionFrame.confidence,
                skillTarget: input.perceptionFrame.skillTarget?.slug,
                target: input.perceptionFrame.target,
                reason: input.perceptionFrame.reasoning?.[0]
              }
            : null,
          activeContext: {
            activeIntent: input.workingMemory?.activeIntent || null,
            activeTool: input.workingMemory?.activeTool || null,
            activeSkill: input.workingMemory?.activeSkill || null
          },
          candidates,
          deterministicFrame: baseline
        }),
        // 5500ms: kurangi fallback tail. CATATAN: fix durabel = model low-reasoner yang LEBIH CEPAT
        // (saat ini pakai model utama). Setelah R3 (perceptionLLMClassifier mati) jadi 1 LLM call,
        // bukan 2 — beban latency turun. Selama transisi, ini kompromi.
        5500,
        'understandingLLMReasoner.reason'
      );
      return {
        frame: result.frame || baseline,
        baseline,
        reject: result.frame ? null : { reason: result.rejectReason, rawPreview: result.rawPreview }
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appLogger.debug('[UnderstandingLLM] shadow skipped', {
        userId: input.input.user_id,
        appName: input.input.app_name,
        error: message
      });
      return { frame: baseline, baseline, reject: { reason: `timeout_or_error:${message}` } };
    }
  }

  private buildPlannerSkillSignalFromUnderstanding(
    original: SkillSignal | undefined,
    understanding: UnderstandingFrame | null
  ): SkillSignal | undefined {
    const resource = understanding?.preferredResource;
    if (
      !resource ||
      resource.type !== 'skill' ||
      !resource.key ||
      resource.confidence < 0.80 ||
      understanding.primaryGoal !== 'run_skill'
    ) {
      return original;
    }

    const skill = skillsRegistry.getSkillBySlug(resource.key);
    if (!skill || skill.capabilities?.modeOnly) return original;

    const existing = original?.candidates || [];
    const understandingCandidate = {
      slug: skill.slug,
      name: skill.name,
      category: skill.category,
      confidence: resource.confidence,
      matchedBy: ['understanding_final'],
      matchedText: [understanding.reason.summary].filter(Boolean)
    };

    const candidates = [
      understandingCandidate,
      ...existing.filter(candidate => candidate.slug !== skill.slug)
    ].slice(0, 5);

    return {
      hasStrongSignal: original?.hasStrongSignal === true,
      recommendedSkill: original?.recommendedSkill,
      candidates
    };
  }

  private buildPlannerSkillCandidatesFromUnderstanding(
    original: import('../../services/cores/stages/skill-router.service').SkillRouteCandidate[] | undefined,
    understanding: UnderstandingFrame | null,
    text: string,
    evidenceState: { hasPreviousResult?: boolean; activeSkill?: string }
  ): import('../../services/cores/stages/skill-router.service').SkillRouteCandidate[] | undefined {
    // Candidate Quality Layer (metadata-driven): scoring GENERIK menggabungkan understanding
    // goal alignment (terkuat), trigger, contoh positif/negatif, requiredEvidence. Mengganti
    // skor SkillRouter yang rapuh (mis. greeting 0.42 padahal reasoner 95% yakin run_skill).
    // Top-3 berkualitas diteruskan ke planner. Lihat skill-candidate-quality-layer-plan.md.
    const quality = skillCandidateQualityService.evaluate({
      text,
      understanding,
      routerCandidates: original,
      evidenceState
    });

    if (quality.top.length === 0) return original;

    const promoted = quality.top.map(c => ({
      slug: c.slug,
      name: c.name,
      confidence: c.confidence,
      matchedTriggers: c.evidence.map(e => e.source)
    }));

    // Pertahankan kandidat SkillRouter lain (di luar top quality) sebagai ekor, agar planner tetap
    // melihat opsi alternatif bila relevan, tanpa menggeser ranking top yang sudah dinilai.
    const promotedSlugs = new Set(promoted.map(c => c.slug));
    return [
      ...promoted,
      ...(original || []).filter(candidate => !promotedSlugs.has(candidate.slug))
    ].slice(0, 5);
  }

  private buildUnderstandingCandidates(input: {
    text: string;
    directMatches: DirectResourceMatch[];
    finalVectorHints: IntentMatch[];
    skillCandidates: Array<{ slug: string; confidence: number; matchedBy?: string[] }>;
  }): {
    tools: UnderstandingCandidate[];
    skills: UnderstandingCandidate[];
    knowledge: UnderstandingCandidate[];
  } {
    const tools = input.directMatches
      .filter(match => match.targetType === 'tool' && match.targetKey)
      .map(match => ({ key: match.targetKey, score: match.score ?? 0, reason: 'direct routing match' }));
    const knowledge = input.directMatches
      .filter(match => match.targetType === 'knowledge' && match.targetKey)
      .map(match => ({ key: match.targetKey, score: match.score ?? 0, reason: 'direct routing match' }));
    const skills = input.skillCandidates
      .filter(candidate => candidate.slug)
      .map(candidate => {
        const meta = skillsRegistry.getSkillBySlug(candidate.slug);
        return {
          key: candidate.slug,
          score: candidate.confidence ?? 0,
          reason: candidate.matchedBy?.slice(0, 3).join(', ') || 'skill signal',
          description: meta?.description?.slice(0, 120) || undefined
        };
      });

    const queryTokens = tokenizeRelevance(input.text);
    const vectorTools = input.finalVectorHints.flatMap(match => {
      // Hanya promosikan tool dari vector hint bila skor cukup kuat (>=0.65).
      // Skor 0.60 sering muncul untuk intent jauh (mis. "utilities" untuk query sosial)
      // dan menyebabkan execute_action spurious pada query casual/ambiguous.
      if ((match.score ?? 0) < 0.65) return [];
      const mappings = [
        ...(match.intent.tools || []),
        ...((match.intent as any).toolMappings || [])
      ];
      const routingExamples = Array.isArray(match.intent.routingExamples)
        ? match.intent.routingExamples
        : [];
      return mappings
        .map((mapping: any) => mapping?.tool)
        .filter((tool: any) => tool?.slug)
        .map((tool: any) => {
          const examplesForTool = routingExamples
            .filter((example: any) => example?.targetType === 'tool' && example?.targetKey === tool.slug)
            .map((example: any) => ({ text: example.text }))
            .filter((example: any) => example.text);
          const toolWithRoutingExamples = {
            ...tool,
            routingExamples: [
              ...(Array.isArray(tool.routingExamples) ? tool.routingExamples : []),
              ...examplesForTool
            ]
          };

          return {
            key: tool.slug as string,
          // Satu intent → banyak tool memberi skor identik (seri). Pecah seri dengan relevansi
          // leksikal query↔identitas tool agar "jam berapa" memilih get_time, bukan get_weather.
            score: (match.score ?? 0) + lexicalTiebreakBonus(queryTokens, toolWithRoutingExamples),
            reason: `vector intent:${match.intent.slug}`,
            description: [
              tool.description,
              ...examplesForTool.map((example: any) => example.text)
            ].filter(Boolean).join(' | ').slice(0, 180) || undefined
          };
        });
    });
    const vectorKnowledge = input.finalVectorHints.flatMap(match => {
      const mappings = [
        ...(match.intent.knowledge || []),
        ...((match.intent as any).knowledgeMappings || [])
      ];
      return mappings
        .map((mapping: any) => mapping?.knowledge?.slug)
        .filter(Boolean)
        .map((key: string) => ({
          key,
          score: match.score ?? 0,
          reason: `vector intent:${match.intent.slug}`
        }));
    });

    return {
      tools: this.dedupeUnderstandingCandidates([...tools, ...vectorTools]),
      skills: this.dedupeUnderstandingCandidates(skills),
      knowledge: this.dedupeUnderstandingCandidates([...knowledge, ...vectorKnowledge])
    };
  }

  private dedupeUnderstandingCandidates(candidates: UnderstandingCandidate[]): UnderstandingCandidate[] {
    const byKey = new Map<string, UnderstandingCandidate>();
    for (const candidate of candidates) {
      const existing = byKey.get(candidate.key);
      if (!existing || candidate.score > existing.score) {
        byKey.set(candidate.key, candidate);
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.score - a.score);
  }

  private mergeSkillCandidateHints(
    primary: Array<{ slug: string; confidence: number; matchedBy?: string[] }>,
    secondary: Array<{ slug: string; confidence: number; matchedBy?: string[] }>
  ): Array<{ slug: string; confidence: number; matchedBy?: string[] }> {
    const bySlug = new Map<string, { slug: string; confidence: number; matchedBy?: string[] }>();
    for (const candidate of [...primary, ...secondary]) {
      if (!candidate.slug) continue;
      const existing = bySlug.get(candidate.slug);
      if (!existing || candidate.confidence > existing.confidence) {
        bySlug.set(candidate.slug, candidate);
      }
    }
    return Array.from(bySlug.values()).sort((a, b) => b.confidence - a.confidence).slice(0, 5);
  }

  private deferCapabilityQuestionSkillToKnowledge(
    frame: UnderstandingFrame | null,
    text: string,
    candidates: {
      tools: UnderstandingCandidate[];
      skills: UnderstandingCandidate[];
      knowledge: UnderstandingCandidate[];
    }
  ): UnderstandingFrame | null {
    const preferred = frame?.preferredResource;
    if (!frame || preferred?.type !== 'skill' || !preferred.key) return frame;

    const skill = skillsRegistry.getSkillBySlug(preferred.key);
    const policy = skill?.capabilities?.candidatePolicy;
    if (!skill || policy?.capabilityQuestionBehavior !== 'prefer_knowledge') return frame;

    if (!this.matchesSkillCapabilityQuestion(text, skill)) return frame;
    if (this.matchesSkillPositiveUse(text, skill)) return frame;

    const capabilityKnowledge = candidates.knowledge.find(candidate => candidate.key === 'viper_system_capabilities')
      || { key: 'viper_system_capabilities', score: Math.max(0.75, preferred.confidence), reason: 'skill metadata prefers knowledge for capability questions' };
    const identityKnowledge = candidates.knowledge.find(candidate => candidate.key === 'viper_system_identity');

    const capabilitySegment = {
      ...frame.segments[0],
      id: 'seg_1',
      intent: 'explain_viper' as const,
      goal: 'read_knowledge' as const,
      confidence: capabilityKnowledge.score,
      preferredResource: {
        type: 'knowledge' as const,
        key: capabilityKnowledge.key,
        confidence: capabilityKnowledge.score,
        source: 'state' as const
      },
      userWantsExecution: false,
      userWantsExplanation: true,
      safetyLevel: 'read' as const,
      semanticRole: 'capability' as const,
      blockedResourceActions: ['create_action', 'schedule_action', 'write_action'],
      reason: `Capability question for ${skill.slug}; use knowledge instead of executing the skill.`
    };
    const segments = identityKnowledge
      ? [
          {
            ...capabilitySegment,
            id: 'seg_1',
            preferredResource: {
              type: 'knowledge' as const,
              key: identityKnowledge.key,
              confidence: identityKnowledge.score,
              source: 'vector' as const
            },
            reason: 'User asks Viper identity.'
          },
          { ...capabilitySegment, id: 'seg_2' }
        ]
      : [capabilitySegment];

    return {
      ...frame,
      intent: 'explain_viper',
      goal: 'read_knowledge',
      mode: segments.length > 1 ? 'multi' : 'single',
      primaryIntent: 'explain_viper',
      primaryGoal: 'read_knowledge',
      confidence: Math.max(frame.confidence, capabilityKnowledge.score),
      userWantsExecution: false,
      userWantsExplanation: true,
      safetyLevel: 'read',
      semanticRole: 'capability',
      blockedResourceActions: ['create_action', 'schedule_action', 'write_action'],
      preferredResource: capabilitySegment.preferredResource,
      candidates: {
        ...frame.candidates,
        knowledge: this.dedupeUnderstandingCandidates([
          ...frame.candidates.knowledge,
          capabilityKnowledge,
          ...(identityKnowledge ? [identityKnowledge] : [])
        ])
      },
      reason: {
        ...frame.reason,
        summary: `explain_viper -> read_knowledge (${capabilityKnowledge.key})`,
        whyThisIntent: [`User asks whether capability ${skill.slug} is available; answer from system knowledge.`],
        whyNotOthers: [`Do not execute ${skill.slug}; this is a capability question.`]
      },
      evidence: [...frame.evidence, `capability_question_deferred:${skill.slug}`],
      segments
    };
  }

  private matchesSkillCapabilityQuestion(text: string, skill: import('../../types/internal-skill.types').InternalSkillMetadata): boolean {
    const query = this.tokenizeForOverlap(text);
    if (query.size === 0) return false;
    const negatives = skill.capabilities?.examplesNegative || [];
    return negatives.some(example => this.overlapScore(query, example) >= 0.45);
  }

  private matchesSkillPositiveUse(text: string, skill: import('../../types/internal-skill.types').InternalSkillMetadata): boolean {
    const query = this.tokenizeForOverlap(text);
    if (query.size === 0) return false;
    const positives = [
      ...(skill.capabilities?.examplesPositive || []),
      ...(skill.capabilities?.whenToUse || [])
    ];
    return positives.some(example => this.overlapScore(query, example) >= 0.45);
  }

  private tokenizeForOverlap(text: string): Set<string> {
    const stopwords = new Set(['apa', 'itu', 'ini', 'yang', 'dan', 'atau', 'saya', 'anda', 'kamu', 'bisa', 'apakah']);
    return new Set(String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .map(token => token.trim())
      .filter(token => token.length >= 3 && !stopwords.has(token)));
  }

  private overlapScore(queryTokens: Set<string>, phrase: string): number {
    const phraseTokens = [...this.tokenizeForOverlap(phrase)];
    if (phraseTokens.length === 0) return 0;
    return phraseTokens.filter(token => queryTokens.has(token)).length / phraseTokens.length;
  }

  private buildUnderstandingVectorHints(input: {
    text: string;
    signals: UserMessageSignals;
    intents: Intent[];
    agent: Agent;
    existing: IntentMatch[];
  }): IntentMatch[] {
    const existing = input.existing || [];
    const hasResourceHint = existing.some(match =>
      (match.intent.tools?.length || 0) > 0 ||
      (match.intent.knowledge?.length || 0) > 0
    );
    if (hasResourceHint) return existing;

    const fallback = this.fallbackMatchesStage.execute({
      intents: input.intents,
      agent: input.agent,
      userText: input.text,
      signals: input.signals,
      options: { maxMatches: 8, score: 0.62 }
    });

    if (fallback.length === 0) return existing;
    const seen = new Set(existing.map(match => match.intent.id));
    const merged = [...existing];
    for (const match of fallback) {
      if (seen.has(match.intent.id)) continue;
      seen.add(match.intent.id);
      merged.push(match);
    }
    return merged;
  }

  private buildDirectMatchesFromUnderstandingCandidates(candidates: {
    tools: UnderstandingCandidate[];
    knowledge: UnderstandingCandidate[];
  }): DirectResourceMatch[] {
    const matches: DirectResourceMatch[] = [];
    for (const candidate of candidates.tools.slice(0, 3)) {
      matches.push({
        targetType: 'tool',
        targetKey: candidate.key,
        score: candidate.score,
        source: 'understanding_candidate',
        examples: [candidate.reason]
      });
    }
    for (const candidate of candidates.knowledge.slice(0, 3)) {
      matches.push({
        targetType: 'knowledge',
        targetKey: candidate.key,
        score: candidate.score,
        source: 'understanding_candidate',
        examples: [candidate.reason]
      });
    }
    return matches;
  }

  private buildRoutingEvidence(input: {
    originalText: string;
    rewrittenText?: string;
    preprocessedText?: string;
    decompositionResult?: DecomposedQuery | null;
    perceptionFrame?: PerceptionFrame | null;
    perceptionResult?: { skipEmbedding?: boolean } | null;
    understandingFinal?: UnderstandingFrame | null;
    understandingBaseline?: UnderstandingFrame | null;
    understandingShadowReject?: { reason?: string; rawPreview?: string } | null;
    branchResult?: PipelineBranchResult | null;
    finalVectorHints?: IntentMatch[];
    safePlan?: PlannerOutput | null;
    plannerOutput?: PlannerOutput | null;
    decision?: {
      action?: string;
      confidence?: number;
      recommendedResource?: string;
      resourceBreakdown?: unknown;
    } | null;
    executionResult?: ExecutionResult | null;
    selfCorrectionResult?: import('../../types/self-correction.types').SelfCorrectionResult | null;
    /** ResourceQuality YANG SEBENARNYA dipakai planner (pre-execution). Jika diberikan,
     *  dipakai apa adanya agar log kalibrasi mencerminkan input planner � BUKAN hasil
     *  recompute pasca-eksekusi yang bisa menyesatkan (mis. data_analyzer tampak punya
     *  data padahal datanya baru muncul setelah tool lain dijalankan). */
    plannerResourceQuality?: ResourceCandidateQualityResult | null;
    finalIntent: string;
    finalScore: number;
    finalSource: string;
  }): RoutingEvidence {
    const signals = input.decompositionResult?.signals;
    const skillCandidates = signals?.skill?.candidates || [];
    const tasks = input.safePlan?.tasks || [];

    // UnderstandingStage (SHADOW / metadata-only): sintesis "pemahaman maksud" + reason kecil dari
    // evidence yang sudah ada. TIDAK mengubah route — hanya observability + fondasi reason-replay.
    let understanding: UnderstandingFrame | undefined = input.understandingFinal || undefined;
    try {
      understanding = understanding || understandingStage.synthesize({
        text: input.originalText,
        signals: signals as any,
        perceptionFrame: input.perceptionFrame
          ? {
              type: input.perceptionFrame.type,
              confidence: input.perceptionFrame.confidence,
              skillTarget: input.perceptionFrame.skillTarget
                ? { slug: input.perceptionFrame.skillTarget.slug }
                : null,
              skipEmbedding: input.perceptionResult?.skipEmbedding
            }
          : null,
        vectorHints: (input.finalVectorHints || []).map(m => ({ intent: { slug: m.intent.slug }, score: m.score })),
        directMatches: (input.branchResult?.directMatches || []).map(m => ({
          targetType: m.targetType,
          targetKey: m.targetKey,
          score: m.score
        })),
        skillCandidates: skillCandidates.map(c => ({ slug: c.slug, confidence: c.confidence })),
        hasMultipleIntents: input.decompositionResult?.hasMultipleIntents === true
      });
    } catch {
      understanding = undefined; // advisory only — tak boleh memengaruhi response
    }

    const baselineUnderstanding = input.understandingBaseline || undefined;
    const shadow = input.understandingFinal?.reason.llmUsed ? input.understandingFinal : undefined;
    const shadowReject = input.understandingShadowReject || undefined;

    // Phase 3.5 — Shadow evaluation: bandingkan REKOMENDASI understanding (utamakan shadow LLM,
    // fallback baseline deterministik) dengan ROUTE AKTUAL (task yang dipilih planner). Mengukur
    // kelayakan reasoner sebelum diaktifkan. Mismatch di-log untuk dikumpulkan jadi regresi baru.
    let understandingCompare: RoutingEvidence['understandingCompare'];
    const recoFrame = understanding || shadow || baselineUnderstanding;
    if (recoFrame) {
      const actualTask = input.safePlan?.tasks?.[0];
      const actualResource = actualTask?.resource ?? (input.safePlan?.chat ? 'chat' : 'none');
      const recoType = recoFrame.preferredResource?.type;
      const recoKey = recoFrame.preferredResource?.key;
      const resourceMatch = !!recoType && recoType === actualResource;
      const keyMatch = !recoKey || recoKey === actualTask?.key;
      const recommendedBy: 'llm' | 'baseline' = recoFrame.reason.llmUsed ? 'llm' : 'baseline';
      understandingCompare = {
        recommendedBy,
        recommended: { type: recoType, key: recoKey, goal: recoFrame.goal },
        actual: { resource: actualResource, key: actualTask?.key, intent: input.finalIntent },
        resourceMatch,
        keyMatch,
        match: resourceMatch && keyMatch
      };
      if (!understandingCompare.match) {
        appLogger.info('[UnderstandingEval] mismatch', {
          query: input.originalText,
          recommendedBy,
          recommended: understandingCompare.recommended,
          actual: understandingCompare.actual
        });
      }
    }
    let resourceQuality: ResourceCandidateQualityResult | undefined;
    // Utamakan resourceQuality yang BENAR-BENAR dilihat planner (pre-execution). Recompute
    // hanya sebagai fallback untuk call-site yang tak punya akses ke planner input.
    if (input.plannerResourceQuality) {
      resourceQuality = input.plannerResourceQuality;
    }
    try {
      if (!resourceQuality) resourceQuality = resourceCandidateQualityService.evaluate({
        text: input.originalText,
        understanding,
        activeState: {
          hasPreviousResult: (input.executionResult?.results && Object.keys(input.executionResult.results).length > 0) || false,
          hasActiveOffer: false,
          hasActiveMode: false
        },
        skillSignal: signals?.skill
          ? {
              candidates: skillCandidates.map(candidate => ({
                slug: candidate.slug,
                name: candidate.name,
                confidence: candidate.confidence,
                matchedBy: candidate.matchedBy,
                matchedText: candidate.matchedText,
                category: candidate.category
              }))
            }
          : undefined,
        directMatches: (input.branchResult?.directMatches || []).map(match => ({
          targetType: match.targetType,
          targetKey: match.targetKey,
          score: match.score,
          examples: match.examples,
          source: match.source
        }))
      });
    } catch (error) {
      appLogger.debug('[ResourceCandidateQuality] advisory evaluation failed', {
        error: error instanceof Error ? error.message : String(error)
      });
    }
    const planningReason = this.buildPlanningReason(input.safePlan, input.plannerOutput, understanding, resourceQuality);

    return {
      originalText: input.originalText,
      rewrittenText: input.rewrittenText,
      preprocessedText: input.preprocessedText,
      branchSource: input.branchResult?.source,
      perception: input.perceptionFrame ? {
        type: input.perceptionFrame.type,
        confidence: input.perceptionFrame.confidence,
        operations: input.perceptionFrame.operations,
        target: input.perceptionFrame.target ? {
          resource: input.perceptionFrame.target.resource,
          key: input.perceptionFrame.target.key
        } : undefined,
        skillTarget: input.perceptionFrame.skillTarget ? {
          slug: input.perceptionFrame.skillTarget.slug,
          confidence: input.perceptionFrame.skillTarget.confidence
        } : undefined,
        skipEmbedding: input.perceptionResult?.skipEmbedding,
        reason: input.perceptionFrame.reasoning?.[0]
      } : undefined,
      signals: signals ? {
        actionHints: signals.actionHints?.slice(0, 5),
        temporalHints: signals.temporalHints?.slice(0, 5),
        formatHints: signals.formatHints?.slice(0, 5),
        entityHintsCount: signals.entityHints?.length || 0,
        asksForFile: signals.asksForFile,
        asksForRealtimeData: signals.asksForRealtimeData,
        isQuestion: (signals as any).isQuestion === true,
        comparison: signals.comparison?.isComparison === true,
        skill: signals.skill ? {
          recommendedSkill: signals.skill.recommendedSkill,
          hasStrongSignal: signals.skill.hasStrongSignal,
          candidates: skillCandidates.slice(0, 3).map(candidate => ({
            slug: candidate.slug,
            confidence: candidate.confidence,
            matchedBy: candidate.matchedBy.slice(0, 4)
          }))
        } : undefined
      } : undefined,
      candidates: {
        vectorTop: (input.finalVectorHints || []).slice(0, 3).map(match => ({
          slug: match.intent.slug,
          score: match.score
        })),
        directTop: (input.branchResult?.directMatches || []).slice(0, 3).map(match => ({
          resource: match.targetType,
          key: match.targetKey,
          score: match.score
        }))
      },
      understanding: understanding
        ? {
            mode: understanding.mode,
            intent: understanding.intent,
            goal: understanding.goal,
            confidence: understanding.confidence,
            semanticRole: understanding.semanticRole,
            blockedResourceActions: understanding.blockedResourceActions,
            preferredResource: understanding.preferredResource,
            isQuestion: understanding.isQuestion,
            needsFreshData: understanding.needsFreshData,
            ambiguity: understanding.ambiguity,
            reason: understanding.reason,
            evidence: understanding.evidence,
            segments: understanding.segments?.map(segment => ({
              id: segment.id,
              intent: segment.intent,
              goal: segment.goal,
              confidence: segment.confidence,
              preferredResource: segment.preferredResource,
              reason: segment.reason
            }))
          }
        : undefined,
      understandingShadow: shadow
        ? {
            source: shadow.reason.llmUsed ? 'llm' : 'baseline',
            accepted: true,
            mode: shadow.mode,
            primaryIntent: shadow.primaryIntent,
            primaryGoal: shadow.primaryGoal,
            confidence: shadow.confidence,
            preferredResource: shadow.preferredResource,
            reason: shadow.reason,
            segments: shadow.segments?.map(segment => ({
              id: segment.id,
              intent: segment.intent,
              goal: segment.goal,
              confidence: segment.confidence,
              preferredResource: segment.preferredResource,
              reason: segment.reason
            }))
          }
        : shadowReject
          ? {
              source: 'llm',
              accepted: false,
              rejectReason: shadowReject.reason,
              rawPreview: shadowReject.rawPreview
            }
          : undefined,
      understandingCompare,
      planner: input.safePlan ? {
        mode: input.safePlan.mode,
        chat: input.safePlan.chat,
        tasks: tasks.map(task => ({
          resource: task.resource,
          key: task.key,
          confidence: task.confidence,
          dependsOn: task.depends_on
        })),
        needsClarification: input.plannerOutput?.needsClarification,
        strategy: input.plannerOutput?.strategy
      } : undefined,
      planning: planningReason,
      resourceQuality,
      confidence: input.decision ? {
        action: input.decision.action,
        confidence: input.decision.confidence,
        recommendedResource: input.decision.recommendedResource,
        resourceBreakdown: input.decision.resourceBreakdown
      } : undefined,
      execution: input.executionResult ? {
        executedTasks: input.executionResult.metrics.executedTasks,
        totalTasks: input.executionResult.metrics.totalTasks,
        failedTasks: input.executionResult.metrics.failedTasks,
        tasks: input.executionResult.metrics.executedTasksDetails || []
      } : undefined,
      selfCorrection: input.selfCorrectionResult ? {
        action: input.selfCorrectionResult.action,
        recoveryType: input.selfCorrectionResult.recoveryType,
        reason: input.selfCorrectionResult.reason,
        confidence: input.selfCorrectionResult.confidence
      } : undefined,
      final: {
        intent: input.finalIntent,
        score: input.finalScore,
        source: input.finalSource
      }
    };
  }

  private isContextFollowUpCandidate(text: string, understanding?: UnderstandingFrame | null): boolean {
    if (
      understanding?.isFollowUp === true ||
      understanding?.primaryIntent === 'continue_context' ||
      understanding?.preferredResource?.source === 'continuation'
    ) {
      return true;
    }

    const normalized = String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized) return false;

    const tokens = normalized.split(' ').filter(Boolean);
    if (tokens.length > 5) return false;
    return ['kalau', 'jika', 'besok', 'kemarin', 'tadi', 'lanjut', 'itu'].includes(tokens[0]);
  }

  private augmentPlanFromUnderstandingSegments(
    plan: PlannerOutput,
    understanding: UnderstandingFrame | null,
    resourceQuality?: ResourceCandidateQualityResult | null
  ): PlannerOutput {
    if (!understanding || understanding.mode !== 'multi' || !Array.isArray(understanding.segments)) {
      return plan;
    }

    const existing = new Set((plan.tasks || []).map(task => `${task.resource}:${task.key}`));
    const quality = new Map<string, number>();
    for (const item of resourceQuality?.skills || []) quality.set(`skill:${item.key}`, item.confidence);
    for (const item of resourceQuality?.tools || []) quality.set(`tool:${item.key}`, item.confidence);
    for (const item of resourceQuality?.knowledge || []) quality.set(`knowledge:${item.key}`, item.confidence);

    const additions: PlannerTask[] = [];
    for (const segment of understanding.segments) {
      const preferred = segment.preferredResource;
      if (!preferred?.key || preferred.type === 'chat') continue;
      if (!['tool', 'skill', 'knowledge'].includes(preferred.type)) continue;
      if ((segment.confidence || 0) < 0.60 && (preferred.confidence || 0) < 0.60) continue;

      const id = `${preferred.type}:${preferred.key}`;
      if (existing.has(id)) continue;
      const candidateConfidence = quality.get(id);
      if (candidateConfidence === undefined || candidateConfidence < 0.30) continue;

      additions.push({
        id: String((plan.tasks || []).length + additions.length + 1),
        resource: preferred.type,
        key: preferred.key,
        confidence: Math.max(candidateConfidence, preferred.confidence || 0),
        originalConfidence: preferred.confidence,
        depends_on: []
      });
      existing.add(id);
    }

    if (additions.length === 0) return plan;

    return {
      ...plan,
      chat: false,
      mode: 'multi_step',
      tasks: [...(plan.tasks || []), ...additions],
      reasoning: [
        plan.reasoning,
        `Added ${additions.length} missing task(s) from multi-segment understanding evidence.`
      ].filter(Boolean).join(' '),
      meta: {
        ...(plan.meta || {}),
        repaired: true
      }
    };
  }

  private logRoutingEvidence(input: PipelineInput, evidence: RoutingEvidence): void {
    appLogger.info('[RoutingEvidence]', {
      userId: input.user_id,
      appName: input.app_name,
      evidence
    });

    this.writeRoutingEvidenceFile(input, evidence);
  }

  /**
   * Tulis proyeksi RINGKAS RoutingEvidence ke logs/routing-evidence.log (JSON-lines).
   * Fokus: sinyal yang mengungkap KETIDAKKONSISTENAN routing untuk kalibrasi �
   * understanding (semanticRole/blockedResourceActions/preferred) vs resourceQuality
   * (blocker) vs planner (tasks aktual) vs final. Flag `mismatch` menandai kasus
   * understanding merekomendasikan resource tapi route aktual berbeda (mis. reasoner
   * pilih web_crawling, final jatuh ke general_chat). Best-effort: kegagalan tulis
   * tidak boleh mengganggu pipeline.
   */
  private writeRoutingEvidenceFile(input: PipelineInput, evidence: RoutingEvidence): void {
    if (!routingEvidenceLogger) return;
    try {
      const u = evidence.understanding;
      const pref = u?.preferredResource;
      const rq = evidence.resourceQuality;
      const compactSkill = (c: any) => ({
        key: c?.key,
        confidence: typeof c?.confidence === 'number' ? Number(c.confidence.toFixed(3)) : undefined,
        blockedByUnderstanding: c?.blockedByUnderstanding?.length ? c.blockedByUnderstanding : undefined,
        missingEvidence: c?.missingEvidence?.length ? c.missingEvidence : undefined
      });

      routingEvidenceLogger.info({
        userId: input.user_id,
        appName: input.app_name,
        text: evidence.originalText,
        understanding: u
          ? {
              intent: u.intent,
              goal: u.goal,
              confidence: typeof u.confidence === 'number' ? Number(u.confidence.toFixed(3)) : undefined,
              semanticRole: u.semanticRole,
              blockedResourceActions: u.blockedResourceActions,
              preferred: pref ? { type: pref.type, key: pref.key, confidence: pref.confidence, source: pref.source } : undefined
            }
          : undefined,
        resourceQuality: rq
          ? {
              skills: (rq.skills || []).map(compactSkill),
              tools: (rq.tools || []).map(compactSkill),
              knowledge: (rq.knowledge || []).map(compactSkill),
              rejected: (rq.rejected || []).map((r: any) => ({ resource: r.resource, key: r.key, reason: r.reason }))
            }
          : undefined,
        planner: evidence.planner
          ? {
              mode: evidence.planner.mode,
              chat: evidence.planner.chat,
              tasks: (evidence.planner.tasks || []).map(t => ({ resource: t.resource, key: t.key }))
            }
          : undefined,
        final: evidence.final,
        // Flag kalibrasi: understanding merekomendasikan sesuatu tapi route aktual tak cocok.
        mismatch: evidence.understandingCompare ? evidence.understandingCompare.match === false : undefined
      }, 'routing_evidence');
    } catch {
      // best-effort logging � abaikan kegagalan tulis file
    }
  }

  private buildPlanningReason(
    safePlan: PlannerOutput | null | undefined,
    plannerOutput: PlannerOutput | null | undefined,
    understanding?: UnderstandingFrame,
    resourceQuality?: ResourceCandidateQualityResult
  ): PlanningReason | undefined {
    const tasks = safePlan?.tasks || [];
    if (tasks.length === 0 && !safePlan?.chat) {
      return undefined;
    }

    const segments = understanding?.segments || [];
    const findSegmentForTask = (task: PlannerTask) => {
      return segments.find(segment =>
        segment.preferredResource?.type === task.resource &&
        segment.preferredResource?.key === task.key
      );
    };

    return {
      selectedTasks: tasks.map(task => {
        const segment = findSegmentForTask(task);
        const goal = segment?.goal || understanding?.primaryGoal;
        const summary = segment?.reason || understanding?.reason?.summary;

        return {
          segmentId: segment?.id,
          resource: task.resource,
          key: task.key,
          reason: summary
            ? `Selected ${task.resource}:${task.key} for goal ${goal || 'unknown'} because ${summary}`
            : `Selected ${task.resource}:${task.key} from planner candidates.`,
          dependsOn: task.depends_on
        };
      }),
      rejectedCandidates: this.buildRejectedPlanningCandidates(safePlan, plannerOutput, understanding, resourceQuality),
      safetyNotes: tasks
        .filter(task => task.resource === 'skill' || task.resource === 'tool')
        .map(task => `Execution resource ${task.resource}:${task.key} remains subject to parameter validation, confirmation, and action safety.`),
      confidence: safePlan?.confidence ?? plannerOutput?.confidence ?? tasks[0]?.confidence ?? understanding?.confidence ?? 0
    };
  }

  private buildRejectedPlanningCandidates(
    safePlan: PlannerOutput | null | undefined,
    plannerOutput: PlannerOutput | null | undefined,
    understanding?: UnderstandingFrame,
    resourceQuality?: ResourceCandidateQualityResult
  ): PlanningReason['rejectedCandidates'] {
    const selected = new Set((safePlan?.tasks || []).map(task => `${task.resource}:${task.key}`));
    const rejected: PlanningReason['rejectedCandidates'] = [];

    const addRejected = (resource: 'tool' | 'skill' | 'knowledge' | 'chat', key: string | undefined, reason: string) => {
      const hash = key ? `${resource}:${key}` : `${resource}:`;
      if (key && selected.has(hash)) return;
      if (rejected.some(item => item.resource === resource && item.key === key && item.reason === reason)) return;
      rejected.push({ resource, key, reason });
    };

    for (const candidate of resourceQuality?.rejected || []) {
      addRejected(candidate.resource, candidate.key, candidate.reason || 'Rejected by resource quality.');
    }

    const activeCandidates = [
      ...(resourceQuality?.skills || []),
      ...(resourceQuality?.tools || []),
      ...(resourceQuality?.knowledge || [])
    ];

    for (const candidate of activeCandidates) {
      const blockers = [
        ...(candidate.blockedByUnderstanding || []),
        ...(candidate.whyNot || []),
        ...(candidate.missingEvidence || []).map(item => `missing:${item}`)
      ].filter(Boolean);

      if (blockers.length > 0) {
        addRejected(candidate.resource, candidate.key, blockers.slice(0, 3).join('; '));
      }
    }

    if (safePlan?.chat) {
      addRejected('chat', undefined, understanding?.reason?.summary || plannerOutput?.reasoning || 'Planner selected chat response.');
    }

    return rejected.slice(0, 12);
  }

  private shouldSkipEmbeddingAfterPerceptionRefine(
    previous: { skipEmbedding?: boolean },
    frame: PerceptionFrame
  ): boolean {
    if (this.shouldPreserveCandidateSearch(frame)) {
      return false;
    }

    return Boolean(
      previous.skipEmbedding ||
      (
        frame.confidence >= 0.85 &&
        ['skill_request', 'offer_response', 'general_chat'].includes(frame.type)
      )
    );
  }

  private shouldPreserveCandidateSearch(frame: PerceptionFrame): boolean {
    const skillSlug = frame.skillTarget?.slug ||
      (frame.target?.resource === 'skill' ? frame.target.key : undefined);

    if (skillSlug && CANDIDATE_ARBITRATION_SKILLS.has(skillSlug)) {
      return true;
    }

    // LLM-only general_chat is only a hypothesis. Keep retrieval open so
    // routing examples and internal knowledge can challenge it.
    if (frame.type === 'general_chat') {
      return (frame.reasoning || []).some(reason => reason.startsWith('LLM:'));
    }

    return false;
  }

  // ============================================================
  // STAGE 1: Query Rewrite
  // ============================================================

  /**
   * Honesty Phase 2 — ambiguity clarify (KONSERVATIF). Hanya bertanya saat:
   * route benar-benar bergantung pada kandidat vector (perception generik direct_task,
   * tanpa target), tak ada state operasional yang sudah memutuskan, dan dua kandidat
   * BERBEDA resource sama-sama kuat & berdekatan (assessHonesty → 'clarify').
   * Mengembalikan response klarifikasi deterministik (bentuk sama dgn STAGE 6), atau null.
   */
  private tryAmbiguityClarification(opts: {
    input: PipelineInput;
    finalVectorHints: IntentMatch[];
    perceptionFrame: PerceptionFrame | null;
    skipEmbedding: boolean;
    workingMemory: WorkingMemoryData | null;
    signals: Record<string, unknown>;
    startTotal: number;
  }): PipelineResult | null {
    const { input, finalVectorHints, perceptionFrame, skipEmbedding, workingMemory, signals, startTotal } = opts;

    if (skipEmbedding) return null;
    // Perception sudah memutuskan sesuatu spesifik → hormati, jangan menimpa.
    if (perceptionFrame && perceptionFrame.type !== 'direct_task') return null;
    if (perceptionFrame?.skillTarget || (perceptionFrame as { target?: unknown })?.target) return null;
    // State operasional yang sudah mengarahkan.
    if (workingMemory?.activeOffer?.status === 'active') return null;
    if ((signals as { skill?: { hasStrongSignal?: boolean } })?.skill?.hasStrongSignal) return null;

    const top = finalVectorHints[0];
    const second = finalVectorHints[1];
    if (!top?.intent || !second?.intent) return null;
    if (top.intent.slug === second.intent.slug) return null; // bukan ambiguity antar-resource

    // assessHonesty = SATU sumber kebenaran ambiguity (gap & floor). Tanpa regex.
    const assessment = assessHonesty({ topScore: top.score, secondScore: second.score });
    if (assessment.stance !== 'clarify') return null;

    const a = (top.intent.name || top.intent.slug).trim();
    const b = (second.intent.name || second.intent.slug).trim();
    const message = `Saya menangkap dua kemungkinan maksud: **${a}** atau **${b}**. Yang mana yang Anda maksud?`;

    appLogger.info('[PipelineCore] Honesty ambiguity → clarify', {
      userId: input.user_id,
      appName: input.app_name,
      query: input.text,
      candidates: [
        { slug: top.intent.slug, score: top.score },
        { slug: second.intent.slug, score: second.score }
      ],
      evidence: assessment.evidence
    });

    return {
      intent: 'clarification',
      score: top.score,
      apiResult: null,
      naturalResponse: message,
      metadata: {
        totalTime: Date.now() - startTotal,
        honesty: { stance: 'clarify', evidence: assessment.evidence }
      }
    } as PipelineResult;
  }

  // ============================================================
  // STAGE 3: Matching Branch Logic
  // ============================================================

  private async executeMatchingBranch(
    hasMultipleIntents: boolean,
    decompositionResult: {
      text: string;
      hasMultipleIntents: boolean;
      subQueries: string[];
      connectors: string[];
      signals: UserMessageSignals;
    },
    intents: Intent[],
    agent: Agent,
    input: PipelineInput,
    workingMemory: WorkingMemoryData | null
  ): Promise<PipelineBranchResult> {
    const { text: preprocessedText, subQueries, signals } = decompositionResult;

    if (this.isTemporalOnlyFollowUp(preprocessedText, signals) && workingMemory?.activeIntent) {
      try {
        const memoryMatches = await vectorService.getIntentBySlug(
          intents,
          workingMemory.activeIntent
        );

        if (memoryMatches && memoryMatches.length > 0) {
          appLogger.info('[PipelineCore] Temporal-only follow-up routed to active intent', {
            userId: input.user_id,
            appName: input.app_name,
            activeIntent: workingMemory.activeIntent,
            activeTool: workingMemory.activeTool,
            temporalDetails: signals.temporalDetails || []
          });

          return {
            matches: memoryMatches,
            source: 'memory_fallback'
          };
        }
      } catch (memoryError) {
        appLogger.warn('[PipelineCore] Temporal-only active intent fallback failed', {
          userId: input.user_id,
          appName: input.app_name,
          activeIntent: workingMemory.activeIntent,
          error: memoryError instanceof Error ? memoryError.message : memoryError
        });
      }
    }

    // BRANCH 1: Multi-intent mode
    if (hasMultipleIntents && this.config.allowCrossIntent && subQueries.length > 0) {
      appLogger.info('[PipelineCore] Multi-intent mode: Processing sub-queries', {
        subQueriesCount: subQueries.length
      });

      const { matches: allMatches, directMatches: multiDirectMatches } = await this.processMultiIntentQueries(
        subQueries,
        intents,
        agent,
        workingMemory
      );

      const boostedMatches = this.applySignalBoost(allMatches, signals);

      return {
        matches: boostedMatches,
        directMatches: multiDirectMatches,
        source: 'multi_intent'
      };
    }

    // BRANCH 2: Single intent mode
    appLogger.debug('[PipelineCore] Single-intent mode: Using vector matching');

    const queryForMatching = preprocessedText !== input.text && preprocessedText.length > 0
      ? preprocessedText
      : input.text;

    try {
      // Generate embedding
      const queryEmbedding = await this.embeddingStage.execute(
        queryForMatching,
        { agentId: agent.id }
      );

      // Vector matching
      const { matches, directMatches } = await this.intentMatchingStage.execute(
        queryEmbedding,
        intents,
        agent,
        { signals },
        workingMemory?.activeIntent
      );

      // C-002: Error Recovery - Memory fallback with proper error handling
      if (!matches || matches.length === 0) {
        if (!this.hasOperationalSignalForFallback(signals)) {
          appLogger.info('[PipelineCore] No matches and no operational signal, using general chat fallback', {
            userId: input.user_id,
            appName: input.app_name,
            queryLength: queryForMatching.length
          });

          return {
            matches: [this.buildGeneralChatMatch(input.text, 'non_operational_no_matches')],
            source: 'general_chat_fallback'
          };
        }

        appLogger.warn('[PipelineCore] No intent matches found, building planner fallback candidates', {
          userId: input.user_id,
          appName: input.app_name,
          hasWorkingMemory: !!workingMemory,
          intentCount: intents.length
        });

        const fallbackMatches = this.fallbackMatchesStage.execute({
          intents,
          agent,
          userText: queryForMatching,
          signals
        });

        if (fallbackMatches.length > 0) {
          return {
            matches: fallbackMatches,
            source: 'planner_candidate_fallback'
          };
        }

        if (workingMemory?.activeIntent) {
          try {
            const memoryMatches = await vectorService.getIntentBySlug(
              intents,
              workingMemory.activeIntent
            );
            if (memoryMatches && memoryMatches.length > 0) {
              appLogger.info('[PipelineCore] Memory fallback successful', {
                matchCount: memoryMatches.length
              });
              return {
                matches: memoryMatches,
                source: 'memory_fallback'
              };
            }
          } catch (memoryError) {
            appLogger.error('[PipelineCore] Memory fallback failed', {
              error: memoryError instanceof Error ? memoryError.message : 'Unknown error'
            });
            // Continue to throw error for no matches
          }
        }

        // No matches and no fallback - FALLBACK TO GENERAL CHAT!
        appLogger.info('[PipelineCore] No intent matches, falling back to general chat', {
          userId: input.user_id,
          appName: input.app_name,
          queryLength: queryForMatching.length
        });

        return {
          matches: [this.buildGeneralChatMatch(input.text, 'no_intent_matches')],
          source: 'general_chat_fallback'
        };
      }

      // Apply limit if cross-intent disabled
      let finalMatches = matches;
      if (!this.config.allowCrossIntent) {
        finalMatches = matches.slice(0, 3);
      }

      return {
        matches: finalMatches,
        directMatches,
        source: 'single_intent'
      };

    } catch (error) {
      // Re-throw with context
      if (error instanceof Error && error.message.includes('No intent matches')) {
        throw error;
      }
      appLogger.error('[PipelineCore] Vector matching failed', {
        error: error instanceof Error ? error.message : 'Unknown error',
        userId: input.user_id,
        appName: input.app_name
      });
      throw error;
    }
  }

  // ============================================================
  // Multi-Intent Processing (C-004: Concurrent Processing)
  // ============================================================

  // C-004: Concurrency limit for batch processing
  private readonly MAX_CONCURRENT_QUERIES = 5;

  private async processMultiIntentQueries(
    subQueries: string[],
    intents: Intent[],
    agent: Agent,
    workingMemory: WorkingMemoryData | null
  ): Promise<{ matches: IntentMatch[]; directMatches: DirectResourceMatch[] }> {
    const allMatches: IntentMatch[] = [];
    const allDirectMatches = new Map<string, DirectResourceMatch>(); // dedup by targetKey
    const processedIntents = new Set<string>();
    const startTime = Date.now();

    // C-004: Process queries concurrently with limit
    const batchSize = this.MAX_CONCURRENT_QUERIES;
    
    for (let i = 0; i < subQueries.length; i += batchSize) {
      const batch = subQueries.slice(i, i + batchSize);
      const batchStartTime = Date.now();
      
      appLogger.debug('[PipelineCore] Processing batch of sub-queries', {
        batchIndex: Math.floor(i / batchSize) + 1,
        batchSize: batch.length,
        totalBatches: Math.ceil(subQueries.length / batchSize)
      });

      // Process batch concurrently with Promise.allSettled
      const batchPromises = batch.map(async (query) => {
        try {
          const embedding = await this.embeddingStage.execute(
            query,
            { agentId: agent.id }
          );

          const { matches, directMatches } = await this.intentMatchingStage.execute(
            embedding,
            intents,
            agent,
            { topK: 3 },
            workingMemory?.activeIntent
          );

          return { query, matches, directMatches, success: true };
        } catch (error) {
          appLogger.warn('[PipelineCore] Sub-query processing failed', {
            query,
            error: error instanceof Error ? error.message : error
          });
          return { query, matches: [] as IntentMatch[], directMatches: [] as DirectResourceMatch[], success: false, error };
        }
      });

      const batchResults = await Promise.allSettled(batchPromises);

      // Process results â€” collect ALL matches from this batch before deciding to stop.
      // Early break here discards already-computed matches from later positions in the batch.
      for (const result of batchResults) {
        if (result.status === 'fulfilled' && result.value.success) {
          const { matches, directMatches: subDirectMatches } = result.value;
          for (const match of matches) {
            const intentId = match.intent.id;
            if (!processedIntents.has(intentId)) {
              processedIntents.add(intentId);
              allMatches.push(match);
            }
          }
          for (const dm of subDirectMatches) {
            const existing = allDirectMatches.get(dm.targetKey);
            if (!existing || dm.score > existing.score) {
              allDirectMatches.set(dm.targetKey, dm);
            }
          }
        }
      }

      // Log batch performance
      const batchDuration = Date.now() - batchStartTime;
      appLogger.debug('[PipelineCore] Batch completed', {
        batchIndex: Math.floor(i / batchSize) + 1,
        durationMs: batchDuration,
        matchesFound: allMatches.length
      });
    }

    // Sort by score
    allMatches.sort((a, b) => b.score - a.score);

    const totalDuration = Date.now() - startTime;
    appLogger.info('[PipelineCore] Multi-intent processing completed', {
      subQueriesCount: subQueries.length,
      totalMatches: allMatches.length,
      returnedMatches: Math.min(allMatches.length, this.config.maxIntentsPerQuery),
      durationMs: totalDuration,
      avgTimePerQuery: totalDuration / subQueries.length
    });

    return {
      matches: allMatches.slice(0, this.config.maxIntentsPerQuery),
      directMatches: [...allDirectMatches.values()],
    };
  }

  // ============================================================
  // Signal Boost (C-007: Validation, C-010: Factor Capping)
  // ============================================================

  // C-010: Boost factor constants
  private readonly BOOST_MULTIPLIER = 1.15;
  private readonly MAX_BOOST_FACTOR = 1.5;
  private readonly MAX_SCORE = 1.0;
  private readonly MIN_SCORE = 0.0;

  private applySignalBoost(
    matches: IntentMatch[],
    signals: UserMessageSignals
  ): IntentMatch[] {
    // C-007: Validate input matches
    if (!matches || !Array.isArray(matches)) {
      appLogger.warn('[PipelineCore] applySignalBoost: invalid matches input');
      return [];
    }

    const actionHints = signals.actionHints || [];
    const formatHints = signals.formatHints || [];

    return matches.map(match => {
      // C-007: Validate match structure
      if (!match || !match.intent || typeof match.intent.slug !== 'string') {
        appLogger.warn('[PipelineCore] Signal boost: skipping invalid match');
        return match;
      }

      let boostFactor = 1.0;
      const appliedBoosts: string[] = [];
      let cumulativeBoost = 0;

      const intentSlug = match.intent.slug.toLowerCase();

      // Format-based boosts
      if (formatHints.length > 0 && (formatHints.includes('xlsx') || formatHints.includes('csv'))) {
        if (intentSlug.includes('xls') || intentSlug.includes('excel') || intentSlug.includes('export')) {
          cumulativeBoost += (this.BOOST_MULTIPLIER - 1);
          appliedBoosts.push(`format:${formatHints.join(',')}`);
        }
      }

      // File-related boosts
      if (signals.asksForFile) {
        if (intentSlug.includes('xls') || intentSlug.includes('export') || intentSlug.includes('download')) {
          cumulativeBoost += (this.BOOST_MULTIPLIER - 1);
          appliedBoosts.push('asksForFile');
        }
      }

      // Action-based boosts
      if (actionHints.includes('buat') || actionHints.includes('generate')) {
        if (intentSlug.includes('xls') || intentSlug.includes('generator') || intentSlug.includes('export')) {
          cumulativeBoost += (this.BOOST_MULTIPLIER - 1);
          appliedBoosts.push('action:generate');
        }
      }

      // C-010: Cap cumulative boost factor
      const cappedBoostFactor = Math.min(1 + cumulativeBoost, this.MAX_BOOST_FACTOR);
      boostFactor = cappedBoostFactor;

      // Calculate boosted score with clamping
      const boostedScore = match.score * boostFactor;
      
      // C-010: Clamp score to valid range [MIN_SCORE, MAX_SCORE]
      const finalScore = Math.max(this.MIN_SCORE, Math.min(this.MAX_SCORE, boostedScore));

      if (appliedBoosts.length > 0) {
        appLogger.debug('[PipelineCore] Signal boost applied', {
          intentSlug,
          originalScore: match.score,
          boostFactor: cappedBoostFactor,
          cumulativeBoost,
          finalScore,
          appliedBoosts
        });
      }

      return {
        ...match,
        score: finalScore
      };
    });
  }

  // ============================================================
  // Param Extraction & Injection
  // ============================================================

  private async extractAndInjectParams(
    enrichedUserQuery: string,
    safePlan: PlannerOutput,
    input: PipelineInput,
    signals: UserMessageSignals,
    decompositionResult: DecomposedQuery,  // UPDATED: Use DecomposedQuery type
    perceptionFrame?: PerceptionFrame | null
  ): Promise<ParamExtractionResult> {
    let safeParams: Record<string, unknown> = {};
    let missingResourceParams: ResourceMissingParams[] = [];
    let missingToolsParams: ToolMissingParams[] = [];
    let resourceParams: ResourceParamOwner[] = [];

    // C-003: Type-Safe Param Injection - Validate input structure
    if (!input) {
      appLogger.error('[PipelineCore] Input is null/undefined in extractAndInjectParams');
      return { params: safeParams, missingResourceParams, missingToolsParams, resourceParams };
    }

    // Inject temporal details with type validation
    // When there's a comparison with 2+ temporal details, skip injection.
    // The comparison stage handles baseline/target execution separately,
    // and injecting both into the same param would cause the last value to win.
    const temporalDetails = signals.temporalDetails || [];
    const isComparisonWithMultipleTemporals =
      signals.comparison?.isComparison && temporalDetails.length >= 2;

    if (temporalDetails.length > 0 && !isComparisonWithMultipleTemporals) {
      try {
        // Validate and initialize attributes
        if (!input.attributes) {
          input.attributes = {};
        }
        if (!input.attributes.params) {
          input.attributes.params = {} as Record<string, unknown>;
        }

        // Type-safe cast with validation
        const paramsObj = input.attributes.params as Record<string, unknown>;
        
        // Validate temporal details before injection
        const validTemporalDetails = temporalDetails.filter(t => t && t.type && t.normalizedValue);
        if (validTemporalDetails.length > 0) {
          this.temporalInjector.inject(paramsObj, validTemporalDetails as TemporalDetailWithDates[]);
        }
      } catch (injectionError) {
        appLogger.error('[PipelineCore] Temporal injection failed', {
          error: injectionError instanceof Error ? injectionError.message : 'Unknown error',
          temporalDetailsCount: temporalDetails.length
        });
        // Continue without temporal injection
      }
    }

    // Inject entity hints with validation
    try {
      const entityHints = (signals as any).entityHints || [];
      if (entityHints.length > 0 && Array.isArray(entityHints)) {
        this.entityInjector.inject(input, entityHints);
      }
    } catch (entityError) {
      appLogger.error('[PipelineCore] Entity injection failed', {
        error: entityError instanceof Error ? entityError.message : 'Unknown error'
      });
      // Continue without entity injection
    }

    // ============================================================
    // PARAM RESOLUTION - unified tool/skill approach
    // ============================================================
    const paramTasks = safePlan.tasks.filter(t => t.resource === 'tool' || t.resource === 'skill');
    if (paramTasks.length > 0) {
      try {
        const { paramResolutionService } = await import('../param-resolution.service');

        appLogger.debug('[PipelineCore] Resolving params', {
          resourceTasks: paramTasks.map(t => ({ resource: t.resource, key: t.key })),
          hasDecomposition: !!decompositionResult
        });

        // Resolve params from all sources
        const resolutionResult = await paramResolutionService.resolve(
          input,
          safePlan,
          decompositionResult,
          {
            activeContextParams: perceptionFrame?.activeContextContinuation?.inheritParams
              ? perceptionFrame.activeContextContinuation.inheritedParams
              : undefined
          }
        );

        // Use resolved params
        safeParams = resolutionResult.availableParams;
        missingResourceParams = resolutionResult.missingResourceParams || [];
        missingToolsParams = resolutionResult.missingToolsParams || [];
        resourceParams = resolutionResult.resourceParams || [];

        appLogger.info('[PipelineCore] Param resolution completed', {
          totalParams: Object.keys(safeParams).length,
          missingResourceCount: missingResourceParams.length,
          missingToolCount: missingToolsParams.length,
          sources: resolutionResult.sources
        });

      } catch (resolutionError) {
        appLogger.error('[PipelineCore] Param resolution failed', {
          error: resolutionError instanceof Error ? resolutionError.message : 'Unknown error',
          resourceTasks: paramTasks.map(t => ({ resource: t.resource, key: t.key }))
        });
        // Continue with existing safeParams on error
      }
    }

    return { params: safeParams, missingResourceParams, missingToolsParams, resourceParams };
  }

  // ============================================================
  // Missing Params Check
  // ============================================================

  private async checkMissingParams(
    input: PipelineInput,
    agent: Agent,
    paramExtraction: ParamExtractionResult
  ): Promise<{
    hasMissing: boolean;
    missingParams?: ToolMissingParams[];
    missingResourceParams?: ResourceMissingParams[];
    question?: string;
  }> {
    const missingResourceParams = paramExtraction.missingResourceParams || [];
    const missingToolsParams = paramExtraction.missingToolsParams || [];

    // Filter: only flag truly required params (no defaultValue available)
    const trulyMissing = missingResourceParams
      .map(item => {
        const requiredMissing = (item.params || []).filter(p => {
          // If param has a defaultValue, it's auto-resolvable â€” don't block
          if (p.defaultValue !== undefined && p.defaultValue !== null && p.defaultValue !== '') return false;
          // If param is not required, skip it
          if (p.isRequired === false) return false;
          return true;
        });

        if (requiredMissing.length === 0) return null;

        return {
          ...item,
          missing: requiredMissing.map(p => p.name),
          params: requiredMissing
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Also check tool missing params (these were previously ignored!)
    const trulyMissingTools = missingToolsParams
      .filter(toolMissing => {
        if (!toolMissing.tool?.parameters) return true; // No param detail â†’ assume truly missing
        const toolParams = toolMissing.tool.parameters || [];
        return toolMissing.missing.some(paramName => {
          const param = toolParams.find(p => p.name === paramName);
          if (!param) return true; // Param not found in definition â†’ assume required
          if (param.defaultValue !== undefined && param.defaultValue !== null && param.defaultValue !== '') return false;
          if (param.isRequired === false) return false;
          return true;
        });
      });

    if (trulyMissing.length === 0 && trulyMissingTools.length === 0) {
      return { hasMissing: false };
    }

      const automationMissing = trulyMissing.find(item =>
        item.resource === 'skill' && item.key === 'automation_manager'
      );
      if (automationMissing) {
        const { automationClarificationService } = await import('../automation/automation-clarification.service');
        return {
          hasMissing: true,
          missingParams: trulyMissingTools.length > 0 ? trulyMissingTools : missingToolsParams,
          missingResourceParams: trulyMissing,
          question: automationClarificationService.buildQuestion(
            [...new Set(trulyMissing.flatMap(item => item.missing))],
            paramExtraction.params
          )
        };
      }

      const { clarificationService } = await import('../clarification.service');

      // Build resource params from tool missing params when no skill-level missing exists
      const resourcesForQuestion: ResourceMissingParams[] = trulyMissing.length > 0
        ? trulyMissing
        : trulyMissingTools.map(t => ({
            resource: 'tool' as const,
            key: t.tool.slug,
            name: t.tool.name,
            missing: t.missing,
            params: t.tool.parameters || []
          }));

      const question = await clarificationService.askForMultipleParametersFromResources(
        agent,
        input,
        resourcesForQuestion,
        'Indonesia'
      );

    return {
      hasMissing: true,
      missingParams: trulyMissingTools.length > 0 ? trulyMissingTools : missingToolsParams,
      missingResourceParams: trulyMissing,
      question
    };
  }

  // ============================================================
  // Utilities
  // ============================================================

  private buildReplayParams(
    input: PipelineInput,
    memoryItem: {
      flowTrace?: Array<{ params?: Record<string, unknown> | null }> | null
    }
  ): Record<string, unknown> {
    const params: Record<string, unknown> = {
      ...((input.attributes?.params || {}) as Record<string, unknown>)
    };

    for (const trace of memoryItem.flowTrace || []) {
      if (!trace?.params || typeof trace.params !== 'object' || Array.isArray(trace.params)) {
        continue;
      }
      Object.assign(params, trace.params);
    }

    return params;
  }

  private buildMemoryReplaySelectionOffer(
    candidates: Array<{
      memoryItem: {
        topicLabel?: string | null;
        summary?: string | null;
        flowTrace?: Array<{ params?: Record<string, unknown> | null }> | null;
      };
      taskPlan: PlannerOutput;
    }>,
    input: PipelineInput
  ): ActiveOffer {
    const now = Date.now();
    const selectionOptions = candidates.map((candidate, index) => {
      const firstTask = this.selectReplayableTask(candidate.taskPlan.tasks || []);
      const target = {
        resource: (firstTask?.resource === 'skill' ? 'skill' : 'tool') as 'tool' | 'skill',
        key: firstTask?.key || 'unknown',
        paramsPatch: this.buildReplayParams(input, candidate.memoryItem),
        inheritParams: false,
        dependsOnLastResult: false
      };

      return {
        index: index + 1,
        label: this.buildMemoryReplayOptionLabel(candidate.memoryItem, target),
        target,
        plan: candidate.taskPlan,
        confidence: firstTask?.confidence
      };
    });

    const first = selectionOptions[0];
    return {
      id: `offer_${randomUUID()}`,
      status: 'active',
      type: 'rerun_memory_task',
      label: 'Pilih tugas yang ingin dijalankan ulang',
      suggestedText: 'Saya bisa menjalankan ulang task lama jika Anda bersedia. Pilih salah satu opsi di bawah ini.',
      reason: 'Memory recall menemukan beberapa task plan lama yang bisa dijalankan ulang.',
      source: {
        resource: 'skill',
        key: 'memory_recall'
      },
      target: first?.target || {
        resource: 'skill',
        key: 'memory_recall'
      },
      selectionOptions,
      expectedAnswer: 'select',
      confidence: 0.9,
      safety: {
        requiresConfirmation: false,
        sideEffectLevel: 'none'
      },
      createdAt: now,
      expiresAt: now + 10 * 60 * 1000
    };
  }

  private selectReplayableTask(tasks: PlannerTask[]): PlannerTask | undefined {
    return tasks.find(task => task.resource === 'tool')
      || tasks.find(task => {
        if (task.resource !== 'skill') return false;
        const skill = skillsRegistry.getSkillBySlug(task.key);
        if (!skill || skill.capabilities?.modeOnly) return false;
        return !NON_REPLAYABLE_MEMORY_SKILLS.has(task.key);
      });
  }

  private buildMemoryReplayOptionLabel(
    memoryItem: { topicLabel?: string | null; summary?: string | null },
    target: { resource: 'tool' | 'skill'; key: string }
  ): string {
    const targetLabel = this.humanizeReplayTarget(target);
    const topic = String(memoryItem.topicLabel || memoryItem.summary || '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const cleanTopic = topic.length > 90 ? `${topic.slice(0, 87)}...` : topic;
    if (!cleanTopic || cleanTopic.toLowerCase() === targetLabel.toLowerCase()) return targetLabel;
    return `${targetLabel} - ${cleanTopic}`;
  }

  private humanizeReplayTarget(target: { resource: 'tool' | 'skill'; key: string }): string {
    if (target.resource === 'skill') {
      const skill = skillsRegistry.getSkillBySlug(target.key);
      if (skill?.name) return skill.name;
    }

    return target.key
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, char => char.toUpperCase());
  }

  /**
   * Intent = bukti eksekusi. Mengembalikan slug dari task tool/skill yang BERHASIL
   * dijalankan (punya entry di results dan bukan error object), urut sesuai plan.
   * Knowledge tasks tidak dihitung sebagai intent (bukan aksi tool/skill).
   */
  private deriveExecutedIntents(executionResult: ExecutionResult): string[] {
    const details = executionResult?.metrics?.executedTasksDetails || [];
    const results = (executionResult?.results || {}) as Record<string, unknown>;

    return details
      .filter(d => (d.resource === 'tool' || d.resource === 'skill') && !!d.key)
      .filter(d => {
        const r = results[d.key];
        // Sukses = ada hasil dan bukan { error: ... }
        return r != null && !(typeof r === 'object' && 'error' in (r as Record<string, unknown>));
      })
      .map(d => d.key);
  }

  /**
   * Kebalikan dari deriveExecutedIntents: task tool/skill yang GAGAL atau di-SKIP.
   * Dipakai naturalization agar jujur soal partial-success (bukan klaim sukses palsu
   * atau diam-diam membuang task yang gagal).
   */
  private deriveFailedTasks(executionResult: ExecutionResult): Array<{ key: string; reason: string; skipped?: boolean }> {
    const details = executionResult?.metrics?.executedTasksDetails || [];
    const results = (executionResult?.results || {}) as Record<string, unknown>;

    const failed: Array<{ key: string; reason: string; skipped?: boolean }> = [];
    for (const d of details) {
      if (!(d.resource === 'tool' || d.resource === 'skill') || !d.key) continue;
      const r = results[d.key] as Record<string, unknown> | undefined;
      if (r != null && typeof r === 'object' && 'error' in r) {
        failed.push({
          key: d.key,
          reason: String(r.error || 'unknown error'),
          skipped: r.skipped === true
        });
      }
    }
    return failed;
  }

  /**
   * Tier keyakinan terkalibrasi untuk nada naturalization. Memakai sinyal yang SUDAH ada
   * (confidence plan/task, perception, vector, strategy, partial-failure) â€” tidak menambah
   * skor baru. high â†’ tegas, medium â†’ hedge ringan, low â†’ akui + tawarkan konfirmasi.
   */
  private deriveConfidenceTier(opts: {
    plan: PlannerOutput | null;
    perceptionConfidence?: number;
    vectorScore?: number;
    failedTasks: number;
    executedTasks: number;
  }): 'high' | 'medium' | 'low' {
    const strategy = opts.plan?.strategy;
    if (strategy === 'clarify') return 'low';

    // Sebagian sukses sebagian gagal â†’ jangan tegas penuh.
    if (opts.failedTasks > 0 && opts.executedTasks > 0) return 'medium';

    const score =
      opts.plan?.confidence
      ?? opts.plan?.tasks?.[0]?.confidence
      ?? opts.perceptionConfidence
      ?? opts.vectorScore
      ?? 0;

    if (score >= 0.80 && strategy !== 'partial') return 'high';
    if (score >= 0.55 || strategy === 'partial') return 'medium';
    return 'low';
  }

  private inferIntentLabelFromPlan(plan: PlannerOutput | null | undefined): string | null {
    const firstTask = plan?.tasks?.[0];
    if (!firstTask?.key) {
      return null;
    }

    if (firstTask.resource === 'skill') {
      return firstTask.key;
    }

    if (firstTask.resource === 'tool') {
      return firstTask.key;
    }

    // Knowledge task (mis. self-knowledge `viper_system_*`) — label dgn slug knowledge-nya
    // supaya jawaban yang ber-grounding knowledge TIDAK salah-label jadi intent vector junk.
    if (firstTask.resource === 'knowledge') {
      return firstTask.key;
    }

    return null;
  }

  private normalizeSignals(signals: UserMessageSignals): {
    actionHints: string[];
    formatHints: string[];
    temporalHints: string[];
    temporalDetails: any[];
    entityHints: string[];
    asksForFile: boolean;
    asksForRealtimeData: boolean;
    isQuestion: boolean;
    language: 'id' | 'en' | 'unknown';
  } {
    return {
      actionHints: signals.actionHints || [],
      formatHints: signals.formatHints || [],
      temporalHints: signals.temporalHints || [],
      temporalDetails: signals.temporalDetails || [],
      entityHints: (signals as any).entityHints || [],
      asksForFile: signals.asksForFile,
      asksForRealtimeData: signals.asksForRealtimeData,
      isQuestion: (signals as any).isQuestion || false,
      language: signals.language || 'id'
    };
  }

  private hasOperationalSignalForFallback(signals: UserMessageSignals): boolean {
    return Boolean(
      signals.actionHints?.length ||
      signals.formatHints?.length ||
      signals.temporalHints?.length ||
      signals.temporalDetails?.length ||
      signals.entityHints?.length ||
      signals.asksForFile ||
      signals.asksForRealtimeData ||
      signals.comparison?.isComparison ||
      (signals as any).skill?.hasStrongSignal
    );
  }

  private buildGeneralChatMatch(originalQuery: string, fallbackReason: string): IntentMatch {
    return {
      intent: {
        slug: 'general_chat',
        name: 'General Chat',
        description: 'General conversation fallback',
        examples: [],
        handlers: [],
        tools: [],
        enabled: true,
        isFallback: true
      } as any,
      score: 1.0,
      metadata: {
        fallbackReason,
        originalQuery
      }
    };
  }

  private buildMatchingTimeoutFallback(
    intents: Intent[],
    agent: Agent,
    input: PipelineInput,
    signals: UserMessageSignals,
    error: unknown
  ): PipelineBranchResult {
    if (this.hasOperationalSignalForFallback(signals)) {
      const fallbackMatches = this.fallbackMatchesStage.execute({
        intents,
        agent,
        userText: input.text,
        signals,
        options: {
          maxMatches: 8,
          score: 0.78
        }
      });

      if (fallbackMatches.length > 0) {
        // Only trust lexical fallback when at least one candidate has strong overlap.
        // Weak lexical matches (all lexicalScore < 0.25) produce unreliable guesses â€”
        // prefer general_chat so the user gets a coherent response instead.
        const hasStrongLexicalCandidate = fallbackMatches.some(
          m => ((m.metadata as any)?.lexicalScore ?? 0) >= 0.25
        );

        if (!hasStrongLexicalCandidate) {
          return {
            matches: [this.buildGeneralChatMatch(input.text, 'matching_timeout_weak_lexical')],
            source: 'matching_timeout_fallback'
          };
        }

        return {
          matches: fallbackMatches.map(match => ({
            ...match,
            metadata: {
              ...(match.metadata || {}),
              fallbackReason: 'matching_timeout',
              matchingError: error instanceof Error ? error.message : String(error)
            }
          })),
          source: 'matching_timeout_fallback'
        };
      }
    }

    return {
      matches: [this.buildGeneralChatMatch(input.text, 'matching_timeout')],
      source: 'matching_timeout_fallback'
    };
  }

  /**
   * Buang hasil task yang masih PENDING (objek ber-`kind` *_required: clarification/confirmation)
   * dari input naturalisasi, supaya LLM hanya mendeskripsikan task yang SELESAI. Status pending
   * ditambah terstruktur oleh capture*IfNeeded. Bila SEMUA hasil pending (tak ada yang selesai),
   * kembalikan apa adanya agar naturalizer tetap punya konteks (mis. single-task automation).
   */
  private stripPendingClarificationResults(results: Record<string, unknown>): Record<string, unknown> {
    let stripped = false;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(results || {})) {
      const kind = (value as { kind?: unknown })?.kind;
      if (typeof kind === 'string' && /_required$/.test(kind)) {
        stripped = true;
        continue;
      }
      out[key] = value;
    }
    return stripped && Object.keys(out).length > 0 ? out : results;
  }

  private isTemporalOnlyFollowUp(text: string, signals: UserMessageSignals): boolean {
    if (!signals.temporalDetails?.length) return false;

    const normalized = String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!normalized) return false;

    const residue = buildTemporalFollowUpResidue(normalized);

    return residue.length === 0;
  }

}

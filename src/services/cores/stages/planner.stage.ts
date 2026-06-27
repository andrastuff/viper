import { toolPlannerService } from '../../toolPlanner.service';
import { episodicMemoryService } from '../../memories/episodic-memory.service';
import { conversationStateService } from '../../conversationState.service';  // âœ… NEW: Check pending slots (correct camelCase)
import { toolService } from '../../tools.service';  // âœ… CORRECT: toolService (singular)
import { toolRepository } from '../../../repositories/tool.repository';
import { intentRepository } from '../../../repositories/intent.repository';
import { routingExampleRepository } from '../../../repositories/routing-example.repository';
import { knowledgeVectorService } from '../../knowledgeVector.service';
import { knowledgeRepository } from '../../../repositories/knowledge.repository';
import type { Intent, IntentMatch, PipelineInput } from '../../../types';
import type { PlannerOutput, PlannerTask, RecentUsageHints } from '../../../types/planner.types';  // âœ… ADDED RecentUsageHints
import type { Agent } from '../../../types/agent.types';
import type { InternalSkillMetadata } from '../../../types/internal-skill.types';
import { appLogger } from '../../../utils/logger.util';
import { withTimeout } from '../../../utils/async-helpers.util';
import { config } from '../../../config';
import { ContextMemory } from '../pipeline-core';
import type { EpisodicMemory } from '../../../types/episodic-memory.types';
import { skillsRegistry } from '../../skills-registry.service';
import type { SkillSignal } from '../../skill-signal.service';
import type { DirectResourceMatch } from '../../llm/vector.service';
import type { UnderstandingFrame } from '../../../types/understanding.types';
import type { ResourceCandidateQualityResult } from '../../../types/resource-candidate-quality.types';

const PLANNER_TIMEOUT = 20000;

// ============================================================
// Confidence Thresholds
// ============================================================

// Task confidence thresholds
export const TASK_CONFIDENCE_HIGH = 0.80;      // Direct execution
export const TASK_CONFIDENCE_MEDIUM = 0.60;    // Execute with context boost
// Ambang knowledge untuk jalur QUESTIONâ†’knowledge: cukup tinggi agar pertanyaan-data dengan
// knowledge lemah tak terbajak, cukup rendah agar pertanyaan kapabilitas (skor ~0.8) tertangkap.
export const KNOWLEDGE_QUESTION_FLOOR = 0.70;
const KNOWLEDGE_AUGMENT_TOP_K = 3;
const KNOWLEDGE_AUGMENT_MIN_SCORE = 0.60;

// Plan confidence thresholds
const PLAN_CONFIDENCE_HIGH = 0.75;      // Plan-level high confidence
const PLAN_CONFIDENCE_LOW = 0.30;       // Plan-level low confidence

// ============================================================
// Types
// ============================================================

export interface PlannerStageOptions {
  timeout?: number;
  allowedFastPathResources?: string[];  // âœ… NEW: Configurable fast path resources
  skillSignal?: SkillSignal;
  perceptionFrame?: import('../../../types/perception.types').PerceptionFrame | null;
  directMatches?: DirectResourceMatch[];
  /** Top-3 SkillRouter candidates â€” passed to planner LLM as cognitive signal */
  skillCandidates?: import('./skill-router.service').SkillRouteCandidate[];
  /** Query bersifat pertanyaan (informational), bukan perintah eksekusi. Bila true & ada knowledge
   *  (RAG) yang ditemukan vector â†’ jawab dari knowledge, bukan eksekusi skill. */
  isQuestion?: boolean;
  /** Pertanyaan butuh DATA real-time (mis. "bagaimana cuaca hari ini") â†’ tetap EKSEKUSI tool,
   *  jangan dialihkan ke knowledge statis walau berbentuk pertanyaan. Mitigasi. */
  needsRealtime?: boolean;
  /** Hint dari understanding stage (shadow reasoning) â€” advisory context untuk planner LLM. */
  understandingHint?: string;
  /** Accepted understanding frame, used as semantic authority for planner candidate gating. */
  understandingFrame?: UnderstandingFrame | null;
  /** Quality-ranked resource candidates with evidence. */
  resourceQuality?: ResourceCandidateQualityResult;
}

interface SkillCandidate {
  slug: string;
  name: string;
  description: string;
  handlerKey?: string;  // âœ… Optional (from skill metadata)
  category?: string;
  tags?: string[];
  capabilities?: InternalSkillMetadata['capabilities'];
}

// âœ… NEW: Generic candidate interface for tools/knowledge (no handlerKey)
interface ResourceCandidate {
  slug: string;
  name: string;
  description: string;
  intentSlug: string;
  intentName: string;
  priority?: number;
  routingExampleScore?: number;
  routingExampleType?: 'tool' | 'knowledge';
  matchedByRoutingExample?: boolean;
  examples?: string[];
}

// ============================================================
// PlannerStage
// ============================================================

/**
 * PlannerStage - Determines execution plan from matched intents
 * 
 * Responsibilities:
 * - Build candidate list from matches
 * - Call toolPlannerService for complex plans
 * - Handle fast-path for single candidates
 * - Return execution plan
 */
export class PlannerStage {
  /**
   * Execute planning
   *
   * @param matches - Matched intents from vector search
   * @param input - Pipeline input with user context
   * @param agent - Agent context
   * @param options - Optional configuration
   * @returns PlannerOutput with execution plan
   */
  async execute(
    matches: IntentMatch[],
    input: PipelineInput,
    agent: Agent,
    options: PlannerStageOptions,
    memoryContext: ContextMemory
  ): Promise<PlannerOutput> {
    // âœ… QA FIX #1: Input validation
    if (!matches || matches.length === 0) {
      appLogger.warn('[PlannerStage] No matches provided, checking pre-planner gates');
      matches = [];
    }

    if (!input?.text || input.text.trim().length === 0) {
      appLogger.warn('[PlannerStage] Empty input text, using chat-only');
      return this.buildChatOnlyPlan();
    }

    if (!agent) {
      appLogger.error('[PlannerStage] Agent is null');
      throw new Error('Agent is required for planning');
    }

    const timeout = options?.timeout ?? PLANNER_TIMEOUT;

    // Questionâ†’knowledge HANYA bila bukan permintaan data real-time. "bagaimana cuaca hari ini"
    // berbentuk pertanyaan tapi butuh eksekusi tool â†’ jangan dialihkan ke knowledge.
    const shouldAugmentKnowledge = this.shouldAugmentKnowledgeCandidates(options);

    const allowedFastPathResources = this.validateAllowedResources(
      options?.allowedFastPathResources ?? ['knowledge']
    );

    const hasMatches = matches && matches.length > 0;

    const perceptionFrame = options?.perceptionFrame;

    // For question-type frames, attempt knowledge chunk search even when routing
    // examples have no matches â€” the knowledge may exist but have no routing examples
    // linked to a matched intent.
    if (!hasMatches) {
      if (shouldAugmentKnowledge && agent.id) {
        const chunkKnowledge = await this.augmentKnowledgeFromChunks(input.text, agent.id, []);
        if (chunkKnowledge.length > 0) {
          appLogger.debug('[PlannerStage] No routing matches â†’ falling back to chunk search', {
            found: chunkKnowledge.map(k => k.slug)
          });
          const candidates = { skills: this.selectSkillCandidates(this.resolveSkillNarrowing(options?.skillCandidates)), tools: [], knowledge: chunkKnowledge };
          const fastPath = this.tryFastPath(candidates, allowedFastPathResources);
          if (fastPath) return fastPath;
          return await this.callPlanner(candidates, input, memoryContext, timeout, options?.skillCandidates, options?.understandingHint, options?.resourceQuality, options?.understandingFrame);
        }
      }
      if (agent.id) {
        const metadataDirectMatches = await this.resolveMetadataFallbackMatches(input.text, agent.id);
        if (metadataDirectMatches.length > 0) {
          const { tools: metadataTools, knowledge: metadataKnowledge } = await this.resolveDirectMatches(
            metadataDirectMatches,
            shouldAugmentKnowledge
          );
          const candidates = {
            skills: this.filterDataSkillsWithoutEvidence(
              this.selectSkillCandidates(this.resolveSkillNarrowing(options?.skillCandidates)),
              options?.skillSignal,
              options?.skillCandidates
            ),
            tools: metadataTools,
            knowledge: shouldAugmentKnowledge ? metadataKnowledge : []
          };

          const toolDataSkillPlan = this.buildToolDataSkillPlan(
            candidates,
            options?.skillSignal,
            options?.skillCandidates
          );
          if (toolDataSkillPlan) return toolDataSkillPlan;

          const fastPath = this.tryFastPath(candidates, allowedFastPathResources);
          if (fastPath) return fastPath;

          return await this.callPlanner(
            candidates,
            input,
            memoryContext,
            timeout,
            options?.skillCandidates,
            options?.understandingHint,
            options?.resourceQuality,
            options?.understandingFrame
          );
        }
      }

      const qualityOnlyCandidates = this.buildCandidatesFromResourceQuality(options?.resourceQuality);
      if (
        qualityOnlyCandidates.skills.length > 0 ||
        qualityOnlyCandidates.tools.length > 0 ||
        qualityOnlyCandidates.knowledge.length > 0
      ) {
        appLogger.debug('[PlannerStage] No routing matches -> using resourceQuality candidates', {
          skills: qualityOnlyCandidates.skills.map(candidate => candidate.slug),
          tools: qualityOnlyCandidates.tools.map(candidate => candidate.slug),
          knowledge: qualityOnlyCandidates.knowledge.map(candidate => candidate.slug)
        });
        const qualityPlan = await this.callPlanner(
          qualityOnlyCandidates,
          input,
          memoryContext,
          timeout,
          options?.skillCandidates,
          options?.understandingHint,
          options?.resourceQuality,
          options?.understandingFrame
        );
        if (qualityPlan.chat === true && (options?.resourceQuality?.skills?.length || options?.resourceQuality?.tools?.length || options?.resourceQuality?.knowledge?.length)) {
          return this.buildPlannerFailureFallback(
            qualityOnlyCandidates,
            options?.resourceQuality,
            options?.understandingFrame
          );
        }
        return qualityPlan;
      }

      appLogger.debug('PlannerStage: No matches & no gate hit -> PURE CHAT');
      return this.buildChatOnlyPlan();
    }

    // Build candidate lists
    const candidates = this.buildCandidates(matches, input, memoryContext, options);

    // Augment: for question frames, add knowledge found via direct chunk search
    // that isn't reachable through matched routing-example intents.
    if (shouldAugmentKnowledge && agent.id) {
      const chunkKnowledge = await this.augmentKnowledgeFromChunks(
        input.text,
        agent.id,
        candidates.knowledge
      );
      if (chunkKnowledge.length > 0) {
        candidates.knowledge = this.deduplicateBySlug([...candidates.knowledge, ...chunkKnowledge]);
        appLogger.debug('[PlannerStage] Knowledge candidates augmented from chunk search', {
          added: chunkKnowledge.map(k => k.slug),
          total: candidates.knowledge.length
        });
      }
    }

    // Augment: resolve orphaned routing examples (no linked intent) as direct candidates.
    if (options?.directMatches && options.directMatches.length > 0) {
      try {
        const { tools: directTools, knowledge: directKnowledge } = await this.resolveDirectMatches(options.directMatches, shouldAugmentKnowledge);
        if (directTools.length > 0) {
          candidates.tools = this.deduplicateBySlug([...candidates.tools, ...directTools]);
          appLogger.debug('[PlannerStage] Tools augmented from direct routing', {
            added: directTools.map(t => t.slug),
          });
        }
        if (shouldAugmentKnowledge && directKnowledge.length > 0) {
          candidates.knowledge = this.deduplicateBySlug([...candidates.knowledge, ...directKnowledge]);
          appLogger.debug('[PlannerStage] Knowledge augmented from direct routing', {
            added: directKnowledge.map(k => k.slug),
          });
        }
      } catch (err) {
        appLogger.warn('[PlannerStage] resolveDirectMatches failed, skipping', {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }

    const totalCandidates =
      candidates.skills.length +
      candidates.tools.length +
      candidates.knowledge.length;

    if (totalCandidates === 0) {
      return this.buildChatOnlyPlan();
    }

    const toolDataSkillPlan = this.buildToolDataSkillPlan(
      candidates,
      options?.skillSignal,
      options?.skillCandidates,
      options?.understandingFrame
    );
    if (toolDataSkillPlan) {
      appLogger.info('[PlannerStage] Tool -> data-skill fast path', {
        tasks: toolDataSkillPlan.tasks.map(task => ({
          id: task.id,
          resource: task.resource,
          key: task.key,
          depends_on: task.depends_on
        })),
        reason: 'metadata_triggered_requires_data_skill'
      });
      return toolDataSkillPlan;
    }

    // Fast path: single candidate (skip planner)
    const fastPathPlan = this.tryFastPath(candidates, allowedFastPathResources);
    if (fastPathPlan) {
      appLogger.info('[PlannerStage] Fast path executed', {
        resourceType: fastPathPlan.tasks[0]?.resource,
        resourceSlug: fastPathPlan.tasks[0]?.key,
        allowedFastPathResources,
        totalCandidates: candidates.skills.length + candidates.tools.length + candidates.knowledge.length,
        bypassed: false
      });
      return fastPathPlan;
    }
    
    // Log fast path bypass
    appLogger.info('[PlannerStage] Fast path bypassed', {
      reason: 'multiple_candidates_or_not_allowed',
      allowedFastPathResources,
      candidates: {
        skills: candidates.skills.length,
        tools: candidates.tools.length,
        knowledge: candidates.knowledge.length
      },
      willCallPlanner: true
    });

    return await this.callPlanner(candidates,
      input,
      memoryContext,
      timeout,
      options?.skillCandidates,
      options?.understandingHint,
      options?.resourceQuality,
      options?.understandingFrame
    );
  }

  // ============================================================
  // PERCEPTION FRAME ROUTING (replaces tryOrchestrationSkillGate)
  // ============================================================

  /**
   * Dynamic mapping from PerceptionIntentType â†’ skill search criteria.
   *
   * Skills are discovered at runtime from skillsRegistry, so new skills
   * with matching category/context/actionType will be picked up automatically.
   *
   * Fallback: if no dynamic match, uses hardcoded slug map below.
   */
  // V2: FRAME_SKILL_SEARCH removed â€” skill is resolved by SkillRouter into frame.skillTarget

  private buildToolDataSkillPlan(
    candidates: {
      skills: SkillCandidate[];
      tools: ResourceCandidate[];
      knowledge: ResourceCandidate[];
    },
    skillSignal?: SkillSignal,
    skillCandidates?: import('./skill-router.service').SkillRouteCandidate[],
    understanding?: UnderstandingFrame | null
  ): PlannerOutput | null {
    if (candidates.tools.length === 0) return null;

    // GATE: fast path ini menyuapi data-skill (mis. data_analyzer) dengan hasil tool. Itu hanya
    // benar bila user MEMANG ingin mengambil data baru via tool. Pembeda andal = understanding.goal:
    //   "analisa cuaca jakarta sekarang" → goal=run_tool (perlu fetch tool lalu analisa) → FIRE.
    //   "analisa data ini" (merujuk data yang SUDAH ada) → goal=run_skill, tool yang ikut hanya
    //   artefak vector match (utilities→get_weather/get_time) → JANGAN fire; mundur ke LLM planner
    //   yang bisa chat/klarifikasi "data apa?". Tanpa gate ini user minta "analisa data ini" malah
    //   dapat cuaca. needsFreshData tak andal (sering undefined), jadi pakai goal/pref tool.
    if (understanding) {
      const goal = understanding.primaryGoal ?? understanding.goal;
      const wantsToolFetch =
        goal === 'run_tool' ||
        understanding.preferredResource?.type === 'tool' ||
        understanding.needsFreshData === true;
      if (!wantsToolFetch) return null;
    }

    const dataSkill = this.selectTriggeredDataSkill(
      candidates.skills,
      skillSignal,
      skillCandidates
    );
    if (!dataSkill) return null;

    const sourceTools = this.selectSourceToolsForDataSkill(candidates.tools);
    if (sourceTools.length === 0) return null;

    const toolTasks = sourceTools.map((tool, index) => ({
      ...this.buildTask('tool', tool.slug, index + 1),
      confidence: Math.max(0.65, Math.min(0.95, tool.routingExampleScore || 0.72))
    }));
    const skillTask = {
      ...this.buildTask('skill', dataSkill.slug, toolTasks.length + 1),
      depends_on: toolTasks.map(task => task.id),
      confidence: dataSkill.confidence
    };

    return {
      mode: 'multi_step',
      chat: false,
      tasks: [...toolTasks, skillTask],
      confidence: Math.min(0.94, Math.max(dataSkill.confidence, ...toolTasks.map(task => task.confidence || 0))),
      reasoning: `Tool data routed to requiresData skill: ${sourceTools.map(t => t.slug).join(', ')} -> ${dataSkill.slug}`,
      meta: {
        preFilterConfidence: dataSkill.confidence,
        postFilterConfidence: Math.min(0.94, Math.max(dataSkill.confidence, ...toolTasks.map(task => task.confidence || 0))),
        ambiguityReasons: ['metadata_triggered_requires_data_skill']
      }
    };
  }

  private selectTriggeredDataSkill(
    skills: SkillCandidate[],
    skillSignal?: SkillSignal,
    skillCandidates?: import('./skill-router.service').SkillRouteCandidate[]
  ): { slug: string; confidence: number } | null {
    const signalScores = new Map<string, number>();
    for (const candidate of skillSignal?.candidates || []) {
      const hasUsableEvidence = candidate.matchedBy.some(reason => reason !== 'ignored_generic_trigger');
      if (hasUsableEvidence && candidate.confidence >= 0.35) {
        signalScores.set(candidate.slug, Math.max(signalScores.get(candidate.slug) || 0, candidate.confidence));
      }
    }

    const routerScores = new Map<string, number>();
    for (const candidate of skillCandidates || []) {
      if (candidate.confidence >= 0.45) {
        routerScores.set(candidate.slug, Math.max(routerScores.get(candidate.slug) || 0, candidate.confidence));
      }
    }

    const dataSkills = skills
      .filter(skill => skill.capabilities?.requiresData === true)
      .map(skill => ({
        slug: skill.slug,
        confidence: Math.max(signalScores.get(skill.slug) || 0, routerScores.get(skill.slug) || 0)
      }))
      .filter(skill => skill.confidence > 0)
      .sort((a, b) => b.confidence - a.confidence);

    return dataSkills[0] || null;
  }

  private selectSourceToolsForDataSkill(tools: ResourceCandidate[]): ResourceCandidate[] {
    const ranked = [...tools].sort((a, b) => this.resourceCandidateRank(b) - this.resourceCandidateRank(a));
    if (ranked.length === 0) return [];

    const evidenceBacked = ranked.filter(tool =>
      tool.matchedByRoutingExample ||
      tool.intentSlug === '__direct_routing__' ||
      (tool.routingExampleScore || 0) >= 0.45
    );

    const pool = evidenceBacked.length > 0 ? evidenceBacked : [ranked[0]];
    const bestRank = this.resourceCandidateRank(pool[0]);

    return pool
      .filter(tool => {
        const rank = this.resourceCandidateRank(tool);
        return rank >= bestRank - 1.2;
      })
      .slice(0, 3);
  }

  private isOrchestrationSkill(skill?: InternalSkillMetadata | null): boolean {
    if (!skill?.capabilities) return false;
	    const actionTypes = skill.capabilities.actionTypes || [];
	    const context = skill.capabilities.context || [];
	    const category = skill.category || '';

	    return actionTypes.includes('automation') ||
	      actionTypes.includes('schedule') ||
	      actionTypes.includes('monitor') ||
	      context.includes('automation_management') ||
	      context.includes('future_task') ||
	      context.includes('scheduled_workflow') ||
	      context.includes('conditional_alert');
	  }

	// ============================================================
  // Candidate Building
  // ============================================================

  /**
   * Build candidate lists from matched intents
   */
  private buildCandidates(
    matches: IntentMatch[],
    input: PipelineInput,
    memoryContext: ContextMemory | null,
    options?: PlannerStageOptions
  ): {
    skills: SkillCandidate[];
    tools: ResourceCandidate[];
    knowledge: ResourceCandidate[];
  } {
    const perceptionFrame = options?.perceptionFrame;
    const skillSignal = options?.skillSignal;
    const skillCandidates = options?.skillCandidates;
    const resourceQuality = options?.resourceQuality;
    const isCapabilityFilter = matches.some(match =>
      match.metadata?.matchingMode === 'capability_filter' ||
      match.metadata?.source === 'planner_candidate_fallback'
    );

    const SCORE_THRESHOLD = isCapabilityFilter
      ? 0.40
      : config.intent.similarityThreshold;
    const highConfidenceMatches = matches.filter(m => m.score >= SCORE_THRESHOLD);

    // Log if we filtered out low-confidence matches
    if (highConfidenceMatches.length < matches.length) {
      appLogger.debug('PlannerStage: Filtered low-confidence matches', {
        totalMatches: matches.length,
        highConfidenceMatches: highConfidenceMatches.length,
        threshold: SCORE_THRESHOLD,
        isCapabilityFilter,
        filteredOut: matches
          .filter(m => m.score < SCORE_THRESHOLD)
          .map(m => ({ slug: m.intent.slug, score: m.score }))
      });
    }

    // âœ… ISSUE #7: Add absolute minimum score threshold
    const ABSOLUTE_MIN_SCORE = isCapabilityFilter ? 0.35 : 0.45;
    
    // If top match below absolute minimum â†’ chat-only (don't revive garbage)
    if (matches.length === 0 || matches[0].score < ABSOLUTE_MIN_SCORE) {
      appLogger.debug('[PlannerStage] No viable matches (below absolute minimum)', {
        topScore: matches[0]?.score || 0,
        threshold: ABSOLUTE_MIN_SCORE
      });
      
      return {
        skills: [],
        tools: [],
        knowledge: []
      };
    }

    const matchesToUse = isCapabilityFilter
      ? highConfidenceMatches
      : (
          highConfidenceMatches.length > 0
            ? highConfidenceMatches
            : (matches[0].score >= TASK_CONFIDENCE_MEDIUM ? [matches[0]] : [])
        );

    appLogger.debug('PlannerStage: Candidate match selection', {
      isCapabilityFilter,
      incomingMatches: matches.length,
      selectedMatches: matchesToUse.length,
      threshold: SCORE_THRESHOLD
    });

    const matchedIntents = matchesToUse.map(m => m.intent);

    // âœ… SKILLS-BASED: Get skills from registry (not from intent DB)
    const toolIntents = matchedIntents.filter(m => m.tools && m.tools.length > 0);
    const knowledgeIntents = matchedIntents.filter(m => m.knowledge && m.knowledge.length > 0);

    // RQ is the authority for skill candidates. When it is available, do not revive
    // registry skills from legacy planner narrowing; that caused low-evidence greeting
    // to win referential follow-ups like "kalau besok?".
    const skills = resourceQuality
      ? this.selectSkillCandidates((resourceQuality.skills || []).map(candidate => candidate.key))
      : this.selectSkillCandidates(this.resolveSkillNarrowing(skillCandidates));

    const tools = toolIntents.flatMap(intent => {
      return (intent.tools || []).map((t: any) => {
        const toolData = t.tool || t;
        const routingExampleScore = this.getRoutingExampleScore(intent, 'tool', toolData.slug);
        const examples = this.getRoutingExampleTexts(intent, 'tool', toolData.slug);
        return {
          slug: toolData.slug,
          name: toolData.name,
          description: toolData.description,
          intentSlug: intent.slug,
          intentName: intent.name,
          priority: t.priority,
          routingExampleScore,
          routingExampleType: routingExampleScore > 0 ? 'tool' as const : undefined,
          examples
        };
      });
    });

    const knowledge = knowledgeIntents.flatMap(intent => {
      return (intent.knowledge || []).map((k: any) => {
        const knowledgeData = k.knowledge || k;
        const routingExampleScore = this.getRoutingExampleScore(intent, 'knowledge', knowledgeData.slug);
        const examples = this.getRoutingExampleTexts(intent, 'knowledge', knowledgeData.slug);
        return {
          slug: knowledgeData.slug,
          name: knowledgeData.title || knowledgeData.slug,
          description: knowledgeData.description || knowledgeData.title || knowledgeData.slug,
          intentSlug: intent.slug,
          intentName: intent.name,
          priority: k.priority,
          routingExampleScore,
          routingExampleType: routingExampleScore > 0 ? 'knowledge' as const : undefined,
          examples
        };
      });
    });

    // Deduplicate
    let uniqueTools = this.deduplicateBySlug([
      ...tools,
      ...(resourceQuality?.tools || []).map(candidate => ({
        slug: candidate.key,
        name: candidate.label || candidate.key,
        description: candidate.whyThis?.[0] || candidate.label || candidate.key,
        intentSlug: 'resource_quality',
        intentName: 'Resource Quality',
        priority: 1,
        routingExampleScore: candidate.confidence,
        routingExampleType: 'tool' as const,
        examples: candidate.whyThis || []
      }))
    ]);
    let uniqueKnowledge = this.deduplicateBySlug([
      ...knowledge,
      ...(resourceQuality?.knowledge || []).map(candidate => ({
        slug: candidate.key,
        name: candidate.label || candidate.key,
        description: candidate.whyThis?.[0] || candidate.label || candidate.key,
        intentSlug: 'resource_quality',
        intentName: 'Resource Quality',
        priority: 1,
        routingExampleScore: candidate.confidence,
        routingExampleType: 'knowledge' as const,
        examples: candidate.whyThis || []
      }))
    ]);
    const targetedResources = this.extractRoutingExampleTargets(matchesToUse);
    if (targetedResources.tools.size > 0) {
      uniqueTools = uniqueTools
        .filter(tool => targetedResources.tools.has(tool.slug))
        .map(tool => ({
          ...tool,
          matchedByRoutingExample: true,
          routingExampleScore: Math.max(
            tool.routingExampleScore || 0,
            targetedResources.tools.get(tool.slug) || 0
          )
        }));
    }
    if (targetedResources.knowledge.size > 0) {
      uniqueKnowledge = uniqueKnowledge
        .filter(item => targetedResources.knowledge.has(item.slug))
        .map(item => ({
          ...item,
          matchedByRoutingExample: true,
          routingExampleScore: Math.max(
            item.routingExampleScore || 0,
            targetedResources.knowledge.get(item.slug) || 0
          )
        }));
    }
    const uniqueSkills = skills; // Already deduplicated from selectSkillCandidates
    let filteredKnowledge = uniqueKnowledge;

    appLogger.debug('PlannerStage: Intent candidates', {
      skills: uniqueSkills.map(s => s.slug),
      tools: uniqueTools.map(t => t.slug),
      knowledge: uniqueKnowledge.map(k => k.slug)
    });

    // ============================================================
    // COGNITIVE: Frame-driven candidate filtering
    // Perception tells planner what kind of work this is,
    // so planner can narrow candidates accordingly.
    // ============================================================
    let filteredSkills = uniqueSkills;
    if (perceptionFrame && perceptionFrame.confidence >= 0.65) {
      switch (perceptionFrame.type) {
        case 'direct_task':
          if (!skillSignal?.hasStrongSignal) {
            filteredSkills = uniqueSkills.filter(skill => this.shouldKeepSkillForDirectTask(skill));
            if (filteredSkills.length < uniqueSkills.length) {
              appLogger.debug('[PlannerStage] Cognitive: filtered stateful skills for direct_task', {
                before: uniqueSkills.map(s => s.slug),
                after: filteredSkills.map(s => s.slug)
              });
            }
          }
          if (uniqueTools.length === 0 && uniqueKnowledge.length > 1 && this.shouldPreferKnowledgeForInformationalQuery(options, uniqueSkills)) {
            // Narrow to the single best knowledge by routing-example score then priority â€”
            // let the ranking decide, no product-specific hardcode.
            filteredSkills = [];
            filteredKnowledge = [...uniqueKnowledge]
              .sort((a, b) => {
                const scoreDelta = (b.routingExampleScore ?? 0) - (a.routingExampleScore ?? 0);
                if (scoreDelta !== 0) return scoreDelta;
                const priorityDelta = (a.priority ?? 999) - (b.priority ?? 999);
                if (priorityDelta !== 0) return priorityDelta;
                return a.slug.localeCompare(b.slug);
              })
              .slice(0, 1);
            appLogger.debug('[PlannerStage] Cognitive: narrowed knowledge candidates for knowledge question', {
              query: input.text,
              selectedKnowledge: filteredKnowledge.map(item => item.slug)
            });
          }
          break;

        case 'comparison':
          // Comparison: keep all, but planner already knows it's a comparison
          break;

        case 'skill_request':
          // Skill request: routing handles via skillTarget â€” no candidate filtering needed
          break;

        default:
          break;
      }
    }

    filteredSkills = this.filterDataSkillsWithoutEvidence(
      this.filterSkillsWithoutEvidenceWhenResourcesExist(
        filteredSkills,
        [...uniqueTools, ...filteredKnowledge],
        skillSignal,
        skillCandidates,
        resourceQuality
      ),
      skillSignal,
      skillCandidates,
      resourceQuality
    );

    return {
      skills: filteredSkills,
      tools: uniqueTools,
      knowledge: filteredKnowledge
    };
  }

  private buildCandidatesFromResourceQuality(resourceQuality?: ResourceCandidateQualityResult): {
    skills: SkillCandidate[];
    tools: ResourceCandidate[];
    knowledge: ResourceCandidate[];
  } {
    return {
      skills: this.selectSkillCandidates((resourceQuality?.skills || []).map(candidate => candidate.key)),
      tools: (resourceQuality?.tools || []).map(candidate => ({
        slug: candidate.key,
        name: candidate.label || candidate.key,
        description: candidate.whyThis?.[0] || candidate.label || candidate.key,
        intentSlug: 'resource_quality',
        intentName: 'Resource Quality',
        priority: 1,
        routingExampleScore: candidate.confidence,
        routingExampleType: 'tool' as const,
        examples: candidate.whyThis || []
      })),
      knowledge: (resourceQuality?.knowledge || []).map(candidate => ({
        slug: candidate.key,
        name: candidate.label || candidate.key,
        description: candidate.whyThis?.[0] || candidate.label || candidate.key,
        intentSlug: 'resource_quality',
        intentName: 'Resource Quality',
        priority: 1,
        routingExampleScore: candidate.confidence,
        routingExampleType: 'knowledge' as const,
        examples: candidate.whyThis || []
      }))
    };
  }

  private filterSkillsWithoutEvidenceWhenResourcesExist(
    skills: SkillCandidate[],
    resources: ResourceCandidate[],
    skillSignal?: SkillSignal,
    skillCandidates?: import('./skill-router.service').SkillRouteCandidate[],
    resourceQuality?: ResourceCandidateQualityResult
  ): SkillCandidate[] {
    if (resources.length === 0) return skills;

    const evidenced = new Set<string>();
    for (const candidate of resourceQuality?.skills || []) {
      if (candidate.confidence >= 0.30 && candidate.missingEvidence.length === 0) {
        evidenced.add(candidate.key);
      }
    }
    for (const candidate of skillCandidates || []) {
      if (candidate.confidence >= 0.45) evidenced.add(candidate.slug);
    }
    for (const candidate of skillSignal?.candidates || []) {
      const hasUsableEvidence = candidate.matchedBy.some(reason => reason !== 'ignored_generic_trigger');
      if (candidate.confidence >= 0.35 && hasUsableEvidence) evidenced.add(candidate.slug);
    }
    if (skillSignal?.hasStrongSignal && skillSignal.recommendedSkill) {
      evidenced.add(skillSignal.recommendedSkill);
    }

    const filtered = skills.filter(skill => evidenced.has(skill.slug));

    if (filtered.length < skills.length) {
      appLogger.debug('[PlannerStage] Dropped unevidenced skills while resources are available', {
        before: skills.map(skill => skill.slug),
        after: filtered.map(skill => skill.slug),
        resources: resources.map(resource => resource.slug)
      });
    }

    return filtered;
  }

  private filterDataSkillsWithoutEvidence(
    skills: SkillCandidate[],
    skillSignal?: SkillSignal,
    skillCandidates?: import('./skill-router.service').SkillRouteCandidate[],
    resourceQuality?: ResourceCandidateQualityResult
  ): SkillCandidate[] {
    const triggered = new Set(
      (skillCandidates || []).filter(c => c.confidence >= 0.45).map(c => c.slug)
    );
    const signalTriggered = new Set(
      (skillSignal?.candidates || [])
        .filter(candidate =>
          candidate.confidence >= 0.35 &&
          candidate.matchedBy.some(reason => reason !== 'ignored_generic_trigger')
        )
        .map(candidate => candidate.slug)
    );
    const recommended = skillSignal?.hasStrongSignal ? skillSignal.recommendedSkill : undefined;
    const qualityTriggered = new Set(
      (resourceQuality?.skills || [])
        .filter(candidate => candidate.confidence >= 0.30 && candidate.missingEvidence.length === 0)
        .map(candidate => candidate.key)
    );

    const filtered = skills.filter(skill => {
      if (skill.capabilities?.requiresData !== true) return true; // bukan data-skill Ã¢â€ â€™ simpan
      // data-skill: hanya simpan bila ada bukti eksplisit permintaan analisis
      return qualityTriggered.has(skill.slug) || triggered.has(skill.slug) || signalTriggered.has(skill.slug) || recommended === skill.slug;
    });

    if (filtered.length < skills.length) {
      appLogger.debug('[PlannerStage] BUG-01: dropped data skills without analysis evidence', {
        before: skills.map(s => s.slug),
        after: filtered.map(s => s.slug)
      });
    }
    return filtered;
  }

  /*
  filteredSkills = this.filterDataSkillsWithoutEvidence(
      filteredSkills,
      skillSignal,
      skillCandidates
    );

    return {
      skills: filteredSkills,
      tools: uniqueTools,
      knowledge: filteredKnowledge
    };
  }
  */

  private shouldAugmentKnowledgeCandidates(options?: PlannerStageOptions): boolean {
    const understanding = options?.understandingFrame;
    if (understanding) {
      const hasKnowledgeGoal =
        understanding.primaryGoal === 'read_knowledge' ||
        understanding.segments?.some(segment => segment.goal === 'read_knowledge');

      return hasKnowledgeGoal && understanding.needsFreshData !== true;
    }

    // Transitional fallback while Understanding is still shadow/partial. This keeps legacy
    // behavior only when no accepted understanding frame exists.
    return options?.isQuestion === true && options?.needsRealtime !== true;
  }

  // ============================================================
  // KNOWLEDGE CHUNK AUGMENTATION
  // For question-type frames, search knowledge chunks directly
  // to surface knowledge not reachable via routing-example intents.
  // ============================================================
  private async augmentKnowledgeFromChunks(
    query: string,
    agentId: string,
    existingKnowledge: ResourceCandidate[]
  ): Promise<ResourceCandidate[]> {
    try {
      const existingSlugs = new Set(existingKnowledge.map(k => k.slug));

      const chunkResults = await knowledgeVectorService.searchUniqueKnowledges({
        query,
        agentId,
        topK: KNOWLEDGE_AUGMENT_TOP_K,
        minScore: KNOWLEDGE_AUGMENT_MIN_SCORE,
      });

      if (!chunkResults.length) return [];

      const ids = chunkResults.map(r => r.knowledgeId);
      const knowledges = await knowledgeRepository.findByIds(ids);

      const scoreById = new Map(chunkResults.map(r => [r.knowledgeId, r.score]));

      return knowledges
        .filter(k => !existingSlugs.has(k.slug))
        .map(k => ({
          slug: k.slug,
          name: k.title,
          description: k.description || k.title,
          intentSlug: '__chunk_search__',
          intentName: 'Direct Knowledge Match',
          routingExampleScore: scoreById.get(k.id) ?? 0,
          routingExampleType: 'knowledge' as const,
        }));
    } catch (err) {
      appLogger.warn('[PlannerStage] augmentKnowledgeFromChunks failed, skipping', {
        error: err instanceof Error ? err.message : String(err)
      });
      return [];
    }
  }

  // ============================================================
  // DIRECT RESOURCE ROUTING
  // Resolves DirectResourceMatch[] (orphaned routing examples) into
  // ResourceCandidates so they can compete alongside intent-routed ones.
  // ============================================================
  private async resolveMetadataFallbackMatches(
    query: string,
    agentId: string
  ): Promise<DirectResourceMatch[]> {
    try {
      const [routingExamples, tools] = await Promise.all([
        routingExampleRepository.findPositiveByAgent(agentId),
        toolRepository.findAllActive()
      ]);

      const bestByTarget = new Map<string, DirectResourceMatch>();
      const put = (match: DirectResourceMatch) => {
        const key = `${match.targetType}:${match.targetKey}`;
        const existing = bestByTarget.get(key);
        if (!existing || match.score > existing.score) {
          bestByTarget.set(key, match);
        }
      };

      for (const example of routingExamples) {
        if (!example.targetKey) continue;
        const score = this.metadataTextSimilarity(query, `${example.text} ${example.targetKey}`);
        if (score < 0.18) continue;
        put({
          targetType: example.targetType,
          targetKey: example.targetKey,
          score: Math.min(0.88, score + 0.18),
          examples: [example.text],
          source: 'routing_examples_metadata_fallback'
        });
      }

      for (const tool of tools) {
        const score = this.metadataTextSimilarity(query, this.toolMetadataText(tool));
        if (score < 0.18) continue;
        put({
          targetType: 'tool',
          targetKey: tool.slug,
          score: Math.min(0.82, score + 0.08),
          examples: [],
          source: 'tool_metadata_fallback'
        });
      }

      const matches = [...bestByTarget.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);

      if (matches.length > 0) {
        appLogger.info('[PlannerStage] Metadata fallback matches built', {
          query,
          matches: matches.map(match => ({
            targetType: match.targetType,
            targetKey: match.targetKey,
            score: match.score,
            source: match.source
          }))
        });
      }

      return matches;
    } catch (error) {
      appLogger.warn('[PlannerStage] Metadata fallback failed', {
        error: error instanceof Error ? error.message : String(error)
      });
      return [];
    }
  }

  private toolMetadataText(tool: any): string {
    const params = (tool.parameters || [])
      .flatMap((param: any) => [param.name, param.label, param.description])
      .filter(Boolean);

    return [
      tool.slug,
      tool.name,
      tool.description,
      ...(tool.tags || []),
      ...params
    ].filter(Boolean).join(' ');
  }

  private metadataTextSimilarity(query: string, metadataText: string): number {
    const queryTokens = this.tokenizeForMetadataMatch(query);
    if (queryTokens.length === 0) return 0;

    const metadataTokens = new Set(this.tokenizeForMetadataMatch(metadataText));
    if (metadataTokens.size === 0) return 0;

    const matched = queryTokens.filter(token => metadataTokens.has(token));
    if (matched.length === 0) return 0;

    const queryCoverage = matched.length / queryTokens.length;
    const metadataCoverage = matched.length / Math.max(metadataTokens.size, 1);
    return queryCoverage * 0.82 + metadataCoverage * 0.18;
  }

  private tokenizeForMetadataMatch(text: string): string[] {
    const stopwords = new Set([
      'apa', 'itu', 'ini', 'yang', 'dan', 'atau', 'saya', 'anda', 'kamu',
      'tolong', 'mohon', 'please', 'the', 'is', 'are', 'my', 'your', 'me',
      'cek', 'lihat', 'tampilkan', 'coba', 'mau', 'ingin', 'buat', 'ke',
      'di', 'dari', 'untuk', 'lalu', 'dengan', 'pada'
    ]);

    return String(text || '')
      .toLowerCase()
      .replace(/[\/_-]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .map(token => token.trim())
      .filter(token => token.length >= 3 && !stopwords.has(token));
  }

  private async resolveDirectMatches(
    directMatches: DirectResourceMatch[],
    isKnowledgeGoal: boolean
  ): Promise<{ tools: ResourceCandidate[]; knowledge: ResourceCandidate[] }> {
    const toolSlugs = directMatches.filter(m => m.targetType === 'tool').map(m => m.targetKey);
    const knowledgeSlugs = directMatches.filter(m => m.targetType === 'knowledge').map(m => m.targetKey);
    const scoreMap = new Map(directMatches.map(m => [m.targetKey, m]));

    const [tools, knowledges] = await Promise.all([
      toolSlugs.length > 0 ? toolService.getToolsBySlugs(toolSlugs) : Promise.resolve([]),
      knowledgeSlugs.length > 0 ? knowledgeRepository.findBySlugs(knowledgeSlugs) : Promise.resolve([]),
    ]);

    const resolvedTools: ResourceCandidate[] = tools.map((t: any) => {
      const dm = scoreMap.get(t.slug);
      return {
        slug: t.slug,
        name: t.name,
        description: t.description || '',
        intentSlug: '__direct_routing__',
        intentName: 'Direct Routing',
        routingExampleScore: dm?.score ?? 0,
        routingExampleType: 'tool' as const,
        matchedByRoutingExample: true,
        examples: dm?.examples ?? [],
      };
    });

    const resolvedKnowledge: ResourceCandidate[] = knowledges.map((k: any) => {
      const dm = scoreMap.get(k.slug);
      // Knowledge gets a small score boost in question frames â€” same treatment as chunk search
      const baseScore = dm?.score ?? 0;
      const score = isKnowledgeGoal ? Math.min(1, baseScore + 0.08) : baseScore;
      return {
        slug: k.slug,
        name: k.title,
        description: k.description || '',
        intentSlug: '__direct_routing__',
        intentName: 'Direct Routing',
        routingExampleScore: score,
        routingExampleType: 'knowledge' as const,
        matchedByRoutingExample: true,
        examples: dm?.examples ?? [],
      };
    });

    return {
      tools: resolvedTools,
      knowledge: resolvedKnowledge
        .sort((a, b) => this.resourceCandidateRank(b) - this.resourceCandidateRank(a))
        .slice(0, KNOWLEDGE_AUGMENT_TOP_K)
    };
  }

  private deduplicateBySlug(candidates: ResourceCandidate[]): ResourceCandidate[] {
    const bestBySlug = new Map<string, ResourceCandidate>();

    for (const candidate of candidates) {
      const existing = bestBySlug.get(candidate.slug);
      if (!existing || this.resourceCandidateRank(candidate) > this.resourceCandidateRank(existing)) {
        bestBySlug.set(candidate.slug, candidate);
      }
    }

    return [...bestBySlug.values()]
      .sort((a, b) => this.resourceCandidateRank(b) - this.resourceCandidateRank(a));
  }

  private resourceCandidateRank(candidate: ResourceCandidate): number {
    const routingScore = candidate.routingExampleScore || 0;
    const priorityScore = candidate.priority ? Math.max(0, 20 - candidate.priority) / 20 : 0;
    return routingScore * 10 + priorityScore;
  }

  private getRoutingExampleScore(
    intent: Intent,
    targetType: 'tool' | 'knowledge',
    targetKey: string
  ): number {
    const examples = intent.routingExamples || [];
    let best = 0;

    for (const example of examples) {
      if (!example.enabled) continue;
      if (example.exampleType !== 'positive') continue;
      if (example.targetType !== targetType) continue;
      if (example.targetKey !== targetKey) continue;

      best = Math.max(best, example.weight || 1);
    }

    return best;
  }

  private getRoutingExampleTexts(
    intent: Intent,
    targetType: 'tool' | 'knowledge',
    targetKey: string,
    limit = 3
  ): string[] {
    const examples = intent.routingExamples || [];
    const texts: string[] = [];
    const seen = new Set<string>();

    for (const example of examples) {
      if (!example.enabled) continue;
      if (example.exampleType !== 'positive') continue;
      if (example.targetType !== targetType) continue;
      if (example.targetKey !== targetKey) continue;

      const text = String(example.text || '').trim();
      const key = text.toLowerCase().replace(/\s+/g, ' ');
      if (!text || seen.has(key)) continue;

      seen.add(key);
      texts.push(text);
      if (texts.length >= limit) break;
    }

    return texts;
  }

  /**
   * BUG-01: Kumpulkan tool/knowledge yang DI-TARGET oleh routing example positif pada
   * intent yang match. Dipakai untuk memprioritaskan resource yang memang dirujuk contoh
   * routing â€” agar query operasional tidak kalah oleh analyzer/general_chat.
   * Mengembalikan Map<slug, bestWeight>. Map kosong â†’ caller tidak memfilter (fallback aman).
   */
  private extractRoutingExampleTargets(matches: IntentMatch[]): {
    tools: Map<string, number>;
    knowledge: Map<string, number>;
  } {
    const tools = new Map<string, number>();
    const knowledge = new Map<string, number>();

    for (const match of matches) {
      const targetType = match.metadata?.targetType;
      const targetKey = match.metadata?.targetKey;
      if (!targetKey || (targetType !== 'tool' && targetType !== 'knowledge')) {
        continue;
      }

      const score = Math.max(
        Number(match.metadata?.maxExampleScore || 0),
        Number(match.metadata?.avgExampleScore || 0),
        match.score || 0
      );

      if (targetType === 'tool') {
        tools.set(targetKey, Math.max(tools.get(targetKey) || 0, score));
      } else {
        knowledge.set(targetKey, Math.max(knowledge.get(targetKey) || 0, score));
      }
    }

    return { tools, knowledge };
  }

  private selectSkillCandidates(narrowTo?: string[]): SkillCandidate[] {
    const allSkills = skillsRegistry
      .getAllSkills({ includeHidden: false })
      .filter(skill => !skill.capabilities?.modeOnly);
    const mapped: SkillCandidate[] = allSkills.map(skill => ({
      slug: skill.slug,
      name: skill.name,
      description: skill.description,
      handlerKey: skill.handlerKey,
      category: skill.category,
      tags: skill.tags,
      capabilities: skill.capabilities
    }));

    // No narrowing signal â†’ keep all skills (safe fallback, lets LLM decide).
    if (!narrowTo || narrowTo.length === 0) return mapped;

    const keep = new Set(narrowTo);
    const narrowed = mapped.filter(s => keep.has(s.slug));

    // Safety: never return an empty skill list.
    if (narrowed.length === 0) return mapped;

    if (narrowed.length < mapped.length) {
      appLogger.debug('[PlannerStage] Skill candidates narrowed by trigger match', {
        allSkills: mapped.length,
        narrowedSkills: narrowed.length,
        kept: narrowed.map(s => s.slug)
      });
    }
    return narrowed;
  }

  /**
   * Decide which skill slugs to narrow the planner candidate list to.
   * Only narrows when trigger matching is reasonably confident (best â‰¥ 0.55);
   * otherwise returns undefined so the planner keeps all skills.
   */
  private resolveSkillNarrowing(
    skillCandidates?: import('./skill-router.service').SkillRouteCandidate[]
  ): string[] | undefined {
    if (!skillCandidates || skillCandidates.length === 0) return undefined;
    const best = skillCandidates[0];
    if (!best || best.confidence < 0.30) return undefined;
    return skillCandidates.map(c => c.slug);
  }

  private shouldKeepSkillForDirectTask(skill: SkillCandidate): boolean {
    const policy = skill.capabilities?.candidatePolicy;
    if (policy?.directExecutionPolicy === 'never') return false;
    if (policy?.stateful === true) return false;
    return true;
  }

  private shouldPreferKnowledgeForInformationalQuery(
    options: PlannerStageOptions | undefined,
    skills: SkillCandidate[]
  ): boolean {
    const understanding = options?.understandingFrame;
    const hasReadKnowledgeGoal =
      understanding?.primaryGoal === 'read_knowledge' ||
      understanding?.goal === 'read_knowledge' ||
      understanding?.segments?.some(segment => segment.goal === 'read_knowledge');
    const preferredKnowledge = understanding?.preferredResource?.type === 'knowledge';
    const skillPolicyPrefersKnowledge = skills.some(skill =>
      skill.capabilities?.candidatePolicy?.preferKnowledgeForHowTo === true
    );
    const qualityKnowledgeEvidence = (options?.resourceQuality?.knowledge || []).some(candidate =>
      candidate.confidence >= KNOWLEDGE_AUGMENT_MIN_SCORE
    );

    return Boolean(hasReadKnowledgeGoal || preferredKnowledge || (skillPolicyPrefersKnowledge && qualityKnowledgeEvidence));
  }

  // ============================================================
  // Validation & Utilities
  // ============================================================

  /**
   * âœ… FIX #5: Validate allowedFastPathResources configuration
   */
  private validateAllowedResources(allowedResources?: string[]): string[] {
    const VALID_RESOURCES = ['skill', 'tool', 'knowledge'];
    
    if (!allowedResources || allowedResources.length === 0) {
      appLogger.debug('[PlannerStage] Fast path disabled via configuration');
      return [];
    }
    
    // Filter out invalid resources
    const valid = allowedResources.filter(r => VALID_RESOURCES.includes(r.toLowerCase()));
    
    if (valid.length !== allowedResources.length) {
      const invalid = allowedResources.filter(r => !VALID_RESOURCES.includes(r.toLowerCase()));
      appLogger.warn('[PlannerStage] Invalid allowedFastPathResources filtered', {
        provided: allowedResources,
        valid: valid,
        invalid: invalid
      });
    }
    
    return valid;
  }

  // ============================================================
  // Fast Path Detection
  // ============================================================

  /**
   * Try fast path for single candidates
   * âœ… OPTIMIZATION: Validate against allowedFastPathResources
   */
  private tryFastPath(candidates: {
    skills: SkillCandidate[];
    tools: ResourceCandidate[];
    knowledge: ResourceCandidate[];
  }, allowedResources: string[]): PlannerOutput | null {
    // âœ… FIX #1: Early exit if allowedResources is empty or disabled
    if (!allowedResources || allowedResources.length === 0) {
      appLogger.debug('[PlannerStage] Fast path disabled (empty allowedResources)');
      return null;
    }

    const { skills, tools, knowledge } = candidates;

    // Single skill
    if (skills.length === 1 && tools.length === 0 && knowledge.length === 0) {
      if (!allowedResources.includes('skill')) {
        appLogger.debug('[PlannerStage] Skill fast path not allowed', {
          allowedResources,
          resourceType: 'skill'
        });
        return null;
      }

      appLogger.debug('[PlannerStage] Single skill -> skip planner', {
        skill: skills[0].slug
      });

      return {
        mode: 'single_step',
        chat: false,
        tasks: [this.buildTask('skill', skills[0].slug, 1)]
      };
    }

    // Single tool
    if (tools.length === 1 && skills.length === 0 && knowledge.length === 0) {
      // âœ… Check if tool is allowed
      if (!allowedResources.includes('tool')) {
        appLogger.debug('[PlannerStage] Tool fast path not allowed', {
          allowedResources,
          resourceType: 'tool'
        });
        return null;
      }
      
      appLogger.debug('[PlannerStage] Single tool â†’ skip planner', {
        tool: tools[0].slug
      });
      
      return {
        mode: 'single_step',
        chat: false,
        tasks: [this.buildTask('tool', tools[0].slug, 1)]
      };
    }

    // Single knowledge
    if (knowledge.length === 1 && skills.length === 0 && tools.length === 0) {
      // âœ… Check if knowledge is allowed
      if (!allowedResources.includes('knowledge')) {
        appLogger.debug('[PlannerStage] Knowledge fast path not allowed', {
          allowedResources,
          resourceType: 'knowledge'
        });
        return null;
      }
      
      appLogger.debug('[PlannerStage] Single knowledge â†’ skip planner', {
        knowledge: knowledge[0].slug
      });
      
      return {
        mode: 'single_step',
        chat: false,
        tasks: [this.buildTask('knowledge', knowledge[0].slug, 1)]
      };
    }

    return null;
  }

  private buildTask(
    resource: 'skill' | 'tool' | 'knowledge',
    key: string,
    id: number
  ): PlannerTask {
    return {
      id: `${id}`,
      resource,
      key,
      depends_on: []
    };
  }

  // ============================================================
  // Plan Building
  // ============================================================

  private buildChatOnlyPlan(): PlannerOutput {
    return {
      mode: 'single_step',
      chat: true,
      tasks: []
    };
  }

  // ============================================================
  // Confidence Re-Ranking & Strategy
  // ============================================================
  private async reRankByConfidence(
    tasks: PlannerTask[],
    input: PipelineInput,
    memoryContext: ContextMemory | null
  ): Promise<{
    tasks: PlannerTask[];
    removedTasks: PlannerTask[];
    globalConfidence: number;
    needsClarification: boolean;
    clarificationQuestion?: string;
    strategy: 'execute' | 'clarify' | 'partial';
    meta: { removedInvalidTasks: number };
  }> {
    // âœ… SAFE: Check for undefined context
    if (!input) {
      appLogger.warn('[PlannerStage] No context available, skipping context boost');
      
      // Return tasks without context boost
      const globalConfidence = this.calculateGlobalConfidence(tasks);
      
      return {
        tasks,
        removedTasks: [],
        globalConfidence,
        needsClarification: false,
        clarificationQuestion: undefined,
        strategy: 'execute',
        meta: { removedInvalidTasks: 0 }
      };
    }
    
    const removedTasks: PlannerTask[] = [];
    const filteredTasks: PlannerTask[] = [];

    // Step 1: Filter by confidence threshold
    for (const task of tasks) {
      // âœ… CRITICAL FIX: Default to TASK_CONFIDENCE_MEDIUM, not 1.0
      const confidence = task.confidence ?? TASK_CONFIDENCE_MEDIUM;

      if (confidence >= TASK_CONFIDENCE_HIGH) {
        // âœ… HIGH: Keep directly
        filteredTasks.push(task);
      } else if (confidence >= TASK_CONFIDENCE_MEDIUM) {
        // âš ï¸ MEDIUM: Apply context boost
        const contextBoost = await this.calculateContextBoost(task, input, memoryContext);
        const adjustedConfidence = Math.min(1.0, confidence + contextBoost);

        task.confidence = adjustedConfidence;  // Update with adjusted confidence

        // Keep if boosted to acceptable level
        if (adjustedConfidence >= TASK_CONFIDENCE_MEDIUM) {
          filteredTasks.push(task);
        } else {
          removedTasks.push(task);
          appLogger.debug('[PlannerStage] Low confidence task removed', {
            task: task.key,
            originalConfidence: confidence,
            contextBoost: contextBoost,
            adjustedConfidence: adjustedConfidence,
            threshold: TASK_CONFIDENCE_MEDIUM
          });
        }
      } else {
        // âŒ LOW: Remove
        removedTasks.push(task);
        appLogger.debug('[PlannerStage] Low confidence task removed', {
          task: task.key,
          confidence: confidence,
          threshold: TASK_CONFIDENCE_MEDIUM
        });
      }
    }

    // Step 2: Calculate global confidence with weighted penalty
    const globalConfidence = this.calculateGlobalConfidence(filteredTasks);

    // Step 3: Determine strategy
    const strategy = this.determineStrategy(
      filteredTasks,
      removedTasks,
      tasks.length,  // original count
      globalConfidence
    );

    // Step 4: Build clarification question if needed
    let clarificationQuestion: string | undefined;
    const needsClarification = strategy === 'clarify';

    if (needsClarification) {
      clarificationQuestion = await this.buildClarificationQuestion(
        filteredTasks,
        removedTasks
      );
    }

    return {
      tasks: filteredTasks,
      removedTasks,
      globalConfidence,
      needsClarification,
      clarificationQuestion,
      strategy,
      meta: {
        removedInvalidTasks: removedTasks.length
      }
    };
  }

  /**
   * âœ… Calculate context boost for medium confidence tasks
   * âœ… FIX #1: Correct episodic memory lookup params
   */
  private async calculateContextBoost(
    task: PlannerTask,
    input: PipelineInput,
    memoryContext: ContextMemory | null
  ): Promise<number> {
    let boost = 0.0;

    // Episodic memory boost: +10%
    if (memoryContext?.episodicMemory) {
      // âœ… FIX: Use user_id and app_name, NOT agent.id and task.key
      const recentUsage = await episodicMemoryService.getToolUsageHints(
        input.user_id,    // âœ… CORRECT
        input.app_name    // âœ… CORRECT
      );
      
      // Check if this specific tool was used recently
      const toolUsedRecently = recentUsage?.tasks?.some(
        (t: any) => t.key === task.key && t.resource === task.resource
      );
      
      if (toolUsedRecently) {
        boost += 0.10;
        appLogger.debug('[PlannerStage] Episodic memory boost', {
          task: task.key,
          boost: 0.10,
          userId: input.user_id,
          appName: input.app_name
        });
      }
    }

    // Working memory boost: +15%
    if (memoryContext?.workingMemory?.activeTool === task.key) {
      boost += 0.15;
      appLogger.debug('[PlannerStage] Working memory boost', {
        task: task.key,
        boost: 0.15
      });
    }

    // Cap at 20% total boost
    return Math.min(boost, 0.20);
  }

  /**
   * âœ… Calculate global confidence with weighted penalty
   * Formula: (average * 0.7) + (minimum * 0.3)
   */
  private calculateGlobalConfidence(tasks: PlannerTask[]): number {
    if (tasks.length === 0) return 0.0;

    const confidences = tasks.map(t => t.confidence ?? 1.0);

    // âœ… Weighted penalty: average (70%) + minimum (30%)
    const avg = confidences.reduce((a, b) => a + b, 0) / confidences.length;
    const min = Math.min(...confidences);

    const globalConfidence = avg * 0.7 + min * 0.3;

    appLogger.debug('[PlannerStage] Global confidence calculated', {
      taskCount: tasks.length,
      confidences,
      average: avg,
      minimum: min,
      weightedGlobal: globalConfidence
    });

    return Math.max(0.0, Math.min(1.0, globalConfidence));
  }

  /**
   * âœ… Determine execution strategy based on confidence and filtering
   */
  private determineStrategy(
    filteredTasks: PlannerTask[],
    removedTasks: PlannerTask[],
    originalTaskCount: number,
    globalConfidence: number
  ): 'execute' | 'clarify' | 'partial' {
    // CLARIFY: No valid tasks or very low confidence
    if (filteredTasks.length === 0 || globalConfidence < PLAN_CONFIDENCE_LOW) {
      return 'clarify';
    }

    // CLARIFY: Majority removed
    if (removedTasks.length > originalTaskCount / 2) {
      return 'clarify';
    }

    // EXECUTE: All tasks kept and high confidence
    if (removedTasks.length === 0 && globalConfidence >= PLAN_CONFIDENCE_HIGH) {
      return 'execute';
    }

    // PARTIAL: Some tasks removed but still have valid tasks
    if (removedTasks.length > 0 && filteredTasks.length > 0) {
      return 'partial';
    }

    // Default to execute
    return 'execute';
  }

  /**
   * âœ… Build clarification question
   */
  private async buildClarificationQuestion(
    filteredTasks: PlannerTask[],
    removedTasks: PlannerTask[]
  ): Promise<string> {
    if (removedTasks.length > 1) {
      return 'Saya menemukan beberapa kemungkinan tindakan. Mana yang Anda maksud?';
    }

    if (removedTasks.length === 1) {
      const description = await this.getTaskDescription(removedTasks[0]);
      return `Apakah Anda ingin saya ${description}?`;
    }

    return 'Maaf, saya tidak yakin apa yang Anda maksud. Bisa jelaskan lebih detail?';
  }

  /**
   * âœ… Get task description dynamically from repositories
   */
  private async getTaskDescription(task: PlannerTask): Promise<string> {
    try {
      // Handler â†’ intent repository
      if (task.resource === 'skill') {
        const skill = skillsRegistry.getSkillBySlug(task.key);
        return skill?.description || `menjalankan skill ${task.key}`;
      }
      
      // Tool â†’ tools service
      if (task.resource === 'tool') {
        const tools = await toolService.getToolsBySlugs([task.key]);
        return tools[0]?.description || `mengakses ${task.key}`;
      }
      
      // Knowledge â†’ knowledge service (if exists)
      if (task.resource === 'knowledge') {
        // Fallback for knowledge
        return `mencari ${task.key}`;
      }
      
      return `melakukan ${task.key}`;
    } catch (error) {
      appLogger.debug('[PlannerStage] Failed to get task description', {
        task: task.key,
        resource: task.resource,
        error: error instanceof Error ? error.message : error
      });
      return `melakukan ${task.key}`;
    }
  }

  // ============================================================
  // LLM Planner
  // ============================================================

  private async callPlanner(
    candidates: {
      skills: SkillCandidate[];
      tools: ResourceCandidate[];
      knowledge: ResourceCandidate[];
    },
    input: PipelineInput,
    memoryContext: ContextMemory | null,
    timeout: number,
    skillCandidates?: import('./skill-router.service').SkillRouteCandidate[],
    understandingHint?: string,
    resourceQuality?: ResourceCandidateQualityResult,
    understandingFrame?: UnderstandingFrame | null
  ): Promise<PlannerOutput> {
    appLogger.debug('[PlannerStage] Multiple candidates â†’ calling planner');

    // R5: resourceQuality sebagai PRIMARY source untuk skills (evidence-based menggantikan buildCandidates)
    const rqSkills = (resourceQuality?.skills || []).map(s => ({
      slug: s.key,
      name: s.label || s.key,
      description: s.whyThis?.join('; ') || s.key,
      capabilities: {}
    }));
    const skillsDetails = resourceQuality
      ? rqSkills
      : candidates.skills;
    const skillsSlugs = skillsDetails.map(s => s.slug);

    // R5: resourceQuality sebagai PRIMARY source untuk knowledge
    const rqKnowledge = (resourceQuality?.knowledge || []).map(k => ({
      slug: k.key,
      name: k.label || k.key,
      description: k.whyThis?.join('; ') || k.key,
    }));
    const knowledgeDetails = resourceQuality
      ? rqKnowledge
      : candidates.knowledge;
    const knowledgeSlugs = knowledgeDetails.map(k => k.slug);

    // R5: resourceQuality sebagai PRIMARY source untuk tools
    const rqTools = (resourceQuality?.tools || []).map(t => ({
      slug: t.key,
      name: t.label || t.key,
      description: t.whyThis?.join('; ') || t.key,
    }));
    const toolsDetails = resourceQuality
      ? rqTools
      : candidates.tools;
    const toolsSlugs = toolsDetails.map(t => t.slug);

    let plan: PlannerOutput;
    try {
      plan = await withTimeout(
        toolPlannerService.plan({
          input,
          candidates: {
            skills: skillsSlugs,
            tools: toolsSlugs,
            knowledge: knowledgeSlugs,
            skillsDetails: skillsDetails,
            toolsDetails: toolsDetails,
            knowledgeDetails: knowledgeDetails
          },
          // skillSignal/perceptionFrame/episodicMemory DIHAPUS: planner LLM kini understanding-centric
          // (understanding_hint + resourceQuality). Sinyal mentah itu sudah dicerna upstream.
          skillCandidates,
          understandingHint: understandingHint,
          resourceQuality
        },
        {
          includeReasoning: true,
          includeConfidence: true,
          includeClarification: true
        }
        ),
        timeout,
        'toolPlannerService.plan'
      );
    } catch (error) {
      const fallback = this.buildPlannerFailureFallback(candidates, resourceQuality, understandingFrame);
      appLogger.warn('[PlannerStage] LLM planner failed, using candidate fallback', {
        error: error instanceof Error ? error.message : String(error),
        fallback
      });
      return fallback;
    }

    appLogger.debug('[PlannerStage] Planner returned plan', { plan });

    if (
      plan.chat === true &&
      (!plan.tasks || plan.tasks.length === 0) &&
      !this.hasStrongIndependentSkillCandidate(candidates, resourceQuality)
    ) {
      return {
        ...plan,
        tasks: [],
        chat: true,
        confidence: plan.confidence ?? 0.5,
        needsClarification: false,
        clarificationQuestion: undefined,
        strategy: undefined,
        meta: {
          ...plan.meta,
          removedInvalidTasks: 0
        }
      };
    }

    // âœ… Apply planner output repair before confidence re-ranking
    const resourceRepairedPlan = this.repairResourceMismatch(plan, candidates);
    const strongCandidatePlan = this.restoreStrongIndependentSkillCandidates(
      resourceRepairedPlan,
      candidates,
      resourceQuality
    );
    const repairedPlan = this.repairDataSkillDependencies(strongCandidatePlan);
    if (repairedPlan !== plan) {
      appLogger.info('[PlannerStage] Data skill dependencies repaired', {
        originalMode: plan.mode,
        repairedMode: repairedPlan.mode,
        tasks: repairedPlan.tasks.map(task => ({
          id: task.id,
          resource: task.resource,
          key: task.key,
          depends_on: task.depends_on
        }))
      });
    }

    const reRankedResult = await this.reRankByConfidence(repairedPlan.tasks, input, memoryContext);

    appLogger.info('[PlannerStage] Confidence re-ranking completed', {
      originalTasks: repairedPlan.tasks.length,
      filteredTasks: reRankedResult.tasks.length,
      removedTasks: reRankedResult.removedTasks.length,
      globalConfidence: reRankedResult.globalConfidence,
      strategy: reRankedResult.strategy,
      needsClarification: reRankedResult.needsClarification
    });

    // Build final output
    return {
      ...repairedPlan,
      tasks: reRankedResult.tasks,
      confidence: reRankedResult.globalConfidence,
      needsClarification: reRankedResult.needsClarification,
      clarificationQuestion: reRankedResult.clarificationQuestion,
      strategy: reRankedResult.strategy,
      meta: {
        ...repairedPlan.meta,
        ...reRankedResult.meta
      }
    };
  }

  private repairResourceMismatch(
    plan: PlannerOutput,
    candidates: {
      skills: SkillCandidate[];
      tools: ResourceCandidate[];
      knowledge: ResourceCandidate[];
    }
  ): PlannerOutput {
    if (!plan.tasks || plan.tasks.length === 0) return plan;

    const skillKeys = new Set(candidates.skills.map(item => item.slug));
    const toolKeys = new Set(candidates.tools.map(item => item.slug));
    const knowledgeKeys = new Set(candidates.knowledge.map(item => item.slug));

    let repaired = false;
    const tasks = plan.tasks.map(task => {
      if (task.resource === 'tool' && !toolKeys.has(task.key) && skillKeys.has(task.key)) {
        repaired = true;
        return { ...task, resource: 'skill' as const };
      }

      if (task.resource === 'skill' && !skillKeys.has(task.key) && toolKeys.has(task.key)) {
        repaired = true;
        return { ...task, resource: 'tool' as const };
      }

      if (task.resource === 'knowledge' && !knowledgeKeys.has(task.key)) {
        if (toolKeys.has(task.key)) {
          repaired = true;
          return { ...task, resource: 'tool' as const };
        }
        if (skillKeys.has(task.key)) {
          repaired = true;
          return { ...task, resource: 'skill' as const };
        }
      }

      return task;
    });

    if (!repaired) return plan;

    appLogger.info('[PlannerStage] Planner resource mismatch repaired', {
      tasks: tasks.map(task => ({
        id: task.id,
        resource: task.resource,
        key: task.key
      }))
    });

    return {
      ...plan,
      tasks,
      meta: {
        ...plan.meta,
        repaired: true
      }
    };
  }

  private restoreStrongIndependentSkillCandidates(
    plan: PlannerOutput,
    candidates: {
      skills: SkillCandidate[];
      tools: ResourceCandidate[];
      knowledge: ResourceCandidate[];
    },
    resourceQuality?: ResourceCandidateQualityResult
  ): PlannerOutput {
    if (!resourceQuality) {
      return plan;
    }

    const availableSkills = new Set(candidates.skills.map(item => item.slug));
    const baseTasks = plan.tasks || [];
    const existing = new Set(baseTasks.map(task => `${task.resource}:${task.key}`));
    const additions: PlannerTask[] = [];

    for (const candidate of resourceQuality.skills || []) {
      if (!candidate?.key || !availableSkills.has(candidate.key)) continue;
      if (existing.has(`skill:${candidate.key}`)) continue;
      if (Number(candidate.confidence || 0) < 0.9) continue;
      if ((candidate.blockedByUnderstanding || []).length > 0) continue;
      if ((candidate.whyNot || []).some((reason: unknown) => String(reason || '').includes('blocked_by_understanding'))) continue;

      const missing = new Set((candidate.missingEvidence || []).map((item: unknown) => String(item)));
      if (candidate.requiresData && (missing.has('previous_result') || missing.has('data'))) {
        continue;
      }

      additions.push({
        id: String(baseTasks.length + additions.length + 1),
        resource: 'skill',
        key: candidate.key,
        confidence: Math.min(1, Math.max(0.9, Number(candidate.confidence || 0.9))),
        depends_on: []
      });
    }

    if (additions.length === 0) return plan;

    const tasks = [...baseTasks, ...additions].map((task, index) => ({
      ...task,
      id: String(index + 1),
      depends_on: Array.isArray(task.depends_on) ? task.depends_on : []
    }));

    appLogger.info('[PlannerStage] Restored strong independent skill candidates', {
      added: additions.map(task => task.key),
      tasks: tasks.map(task => ({ id: task.id, resource: task.resource, key: task.key }))
    });

    return {
      ...plan,
      chat: false,
      mode: tasks.length > 1 ? 'multi_step' : 'single_step',
      tasks,
      meta: {
        ...plan.meta,
        repaired: true
      }
    };
  }

  private hasStrongIndependentSkillCandidate(
    candidates: {
      skills: SkillCandidate[];
      tools: ResourceCandidate[];
      knowledge: ResourceCandidate[];
    },
    resourceQuality?: ResourceCandidateQualityResult
  ): boolean {
    if (!resourceQuality) return false;
    const availableSkills = new Set(candidates.skills.map(item => item.slug));
    return (resourceQuality.skills || []).some(candidate => {
      if (!candidate?.key || !availableSkills.has(candidate.key)) return false;
      if (Number(candidate.confidence || 0) < 0.9) return false;
      if ((candidate.blockedByUnderstanding || []).length > 0) return false;
      if ((candidate.whyNot || []).some((reason: unknown) => String(reason || '').includes('blocked_by_understanding'))) return false;
      const missing = new Set((candidate.missingEvidence || []).map((item: unknown) => String(item)));
      if (candidate.requiresData && (missing.has('previous_result') || missing.has('data'))) return false;
      return true;
    });
  }

  private buildPlannerFailureFallback(
    candidates: {
      skills: SkillCandidate[];
      tools: ResourceCandidate[];
      knowledge: ResourceCandidate[];
    },
    resourceQuality?: ResourceCandidateQualityResult,
    understandingFrame?: UnderstandingFrame | null
  ): PlannerOutput {
    const buildChat = (reason: string): PlannerOutput => ({
      mode: 'single_step',
      chat: true,
      tasks: [],
      confidence: 0.45,
      reasoning: reason,
      meta: { repaired: true }
    });

    const available = {
      skill: new Set(candidates.skills.map(item => item.slug)),
      tool: new Set(candidates.tools.map(item => item.slug)),
      knowledge: new Set(candidates.knowledge.map(item => item.slug))
    };

    const qualityByResource = new Map<string, any>();
    for (const item of resourceQuality?.skills || []) qualityByResource.set(`skill:${item.key}`, item);
    for (const item of resourceQuality?.tools || []) qualityByResource.set(`tool:${item.key}`, item);
    for (const item of resourceQuality?.knowledge || []) qualityByResource.set(`knowledge:${item.key}`, item);

    const isAvailable = (resource: PlannerTask['resource'], key: string) => available[resource].has(key);
    const isSafe = (resource: PlannerTask['resource'], key: string) => {
      const quality = qualityByResource.get(`${resource}:${key}`);
      if (!quality) return true;
      if ((quality.blockedByUnderstanding || []).length > 0) return false;
      if ((quality.whyNot || []).some((reason: unknown) => String(reason || '').includes('blocked_by_understanding'))) return false;
      const missing = new Set((quality.missingEvidence || []).map((item: unknown) => String(item)));
      if (resource === 'skill' && quality.requiresData && (missing.has('previous_result') || missing.has('data'))) return false;
      return true;
    };

    const buildSingle = (resource: PlannerTask['resource'], key: string, confidence: number, reason: string): PlannerOutput => ({
      mode: 'single_step',
      chat: false,
      tasks: [{
        id: '1',
        resource,
        key,
        confidence,
        depends_on: []
      }],
      confidence,
      reasoning: reason,
      meta: { repaired: true }
    });

    const preferred = understandingFrame?.preferredResource;
    if (
      preferred?.type &&
      preferred.type !== 'chat' &&
      preferred.key &&
      isAvailable(preferred.type, preferred.key) &&
      isSafe(preferred.type, preferred.key)
    ) {
      return buildSingle(
        preferred.type,
        preferred.key,
        Math.max(0.6, Math.min(0.95, preferred.confidence || understandingFrame?.confidence || 0.7)),
        'planner_llm_failed_preferred_resource_fallback'
      );
    }

    const rankedQuality = [
      ...(resourceQuality?.skills || []),
      ...(resourceQuality?.tools || []),
      ...(resourceQuality?.knowledge || [])
    ]
      .filter(item => item?.resource && item?.key)
      .filter(item => isAvailable(item.resource, item.key))
      .filter(item => isSafe(item.resource, item.key))
      .filter(item => {
        const confidence = Number(item.confidence || 0);
        if (item.resource === 'knowledge') return confidence >= KNOWLEDGE_QUESTION_FLOOR;
        if (item.resource === 'tool') return confidence >= TASK_CONFIDENCE_MEDIUM;
        if (item.resource === 'skill') return confidence >= 0.55;
        return false;
      })
      .sort((a, b) => Number(b.confidence || 0) - Number(a.confidence || 0));

    const best = rankedQuality[0];
    if (best) {
      return buildSingle(
        best.resource,
        best.key,
        Math.max(0.5, Math.min(0.9, Number(best.confidence || 0.6))),
        'planner_llm_failed_quality_candidate_fallback'
      );
    }

    if (!resourceQuality) {
      const firstTool = candidates.tools[0];
      if (firstTool) return buildSingle('tool', firstTool.slug, 0.55, 'planner_llm_failed_first_tool_fallback');
      const firstSkill = candidates.skills.find(skill => isSafe('skill', skill.slug));
      if (firstSkill) return buildSingle('skill', firstSkill.slug, 0.55, 'planner_llm_failed_first_skill_fallback');
      const firstKnowledge = candidates.knowledge[0];
      if (firstKnowledge) return buildSingle('knowledge', firstKnowledge.slug, 0.55, 'planner_llm_failed_first_knowledge_fallback');
    }

    return buildChat('planner_llm_failed_no_safe_candidate');
  }

  private repairDataSkillDependencies(plan: PlannerOutput): PlannerOutput {
    if (!plan.tasks || plan.tasks.length < 2) return plan;

    const tasks = plan.tasks.map(task => ({
      ...task,
      depends_on: Array.isArray(task.depends_on) ? [...task.depends_on] : []
    }));
    let repaired = false;

    for (const task of tasks) {
      if (task.resource !== 'skill' || task.depends_on.length > 0) continue;
      if (!this.skillRequiresData(task.key)) continue;

      const toolIds = tasks
        .filter(candidate => candidate.resource === 'tool' && candidate.id !== task.id)
        .map(candidate => candidate.id);

      if (toolIds.length === 0) continue;

      task.depends_on = toolIds;
      repaired = true;
    }

    if (!repaired) return plan;

    return {
      ...plan,
      mode: 'multi_step',
      tasks,
      meta: {
        ...plan.meta,
        repaired: true
      }
    };
  }

  private skillRequiresData(skillSlug: string): boolean {
    const skill = skillsRegistry.getSkillBySlug(skillSlug);
    if (!skill) return false;
    if (skill.capabilities?.requiresData === true) return true;
    return (skill.paramSchema || []).some(param => param.name === 'data' && param.isRequired);
  }
}





import { ContinuationResolver, type ContinuationResult, type ContinuationIntent } from '../resolvers/continuation.resolver';
import { WorkingMemoryUpdater } from '../memory/working-memory-updater';
import { ExecutionStage } from './execution.stage';
import { NaturalizationStage } from './naturalization.stage';
import { OfferGenerationStage } from './offer-generation.stage';
import { PipelineMetricsService } from '../metrics/pipeline-metrics.service';
import { PipelineFormatter } from '../../../utils/pipeline-formatter.util';
import { type Agent } from '../../../types/agent.types';
import { type PipelineInput, type PipelineResult, type ToolParam } from '../../../types';
import { type PlannerOutput, type PlannerTask } from '../../../types/planner.types';
import { appLogger } from '../../../utils/logger.util';
import { ChatStage } from '../../cores/stages';
import { topicRelevanceService } from '../continuation/topicRelevance.service';
import { toolResultCache } from '../../memories/toolResultCache.service';
import { queryDecompositionService } from '../../query-decomposition.service';
import { paramResolutionService } from '../../param-resolution.service';
import { paramExtractorService } from '../../paramExtractor.service';
import { ConversationUtil } from '../../../utils/conversation.util';
import { episodicMemoryService } from '../../memories/episodic-memory.service';
import type { WorkingMemoryData } from '../../../types/working-memory.type';
import { clarificationService } from '../../clarification.service';
import { comparisonOrchestratorService } from '../../comparison-orchestrator.service';
import { skillsRegistry } from '../../skills-registry.service';
import { workingMemoryService } from '../../memories/workingMemory.service';
import type { ChatMessage } from '../../../types';
import { containsTradingManagerTask, isTradingManagerModeActive, isTradingManagerTask } from '../../../utils/trading-manager-mode-guard.util';
import { buildResponseContract, renderResponseContract } from '../../../utils/response-contract.util';
import { buildClarificationOptionsFromOffer } from '../../../utils/clarification-options.util';

// ============================================================
// Types
// ============================================================

export interface ContinuationStageOptions {
  skipPipelineIfContinuation?: boolean;
}

export interface ContinuationExecutionContext {
  cachedResult?: unknown;
  cachedParams?: Record<string, unknown>;
  entities?: Record<string, unknown>;
  toolSlug?: string;
  sessionKey?: string;
}

type CachedToolLookupSource =
  | 'param_cache'
  | 'slug_cache'
  | 'working_memory_last_execution'
  | 'exec_context'
  | 'none';

interface CachedToolLookupResult {
  result?: unknown;
  source: CachedToolLookupSource;
}

interface ContinuationExecutionPlan {
  plan: PlannerOutput;
  primaryToolTask?: PlannerTask;
  targetSkillTask?: PlannerTask;
  addedSkillTask: boolean;
}

export interface ContinuationStageResult {
  shouldSkipPipeline: boolean;
  continuationResult?: ContinuationResult;
  activeIntent?: string;
}

// ============================================================
// Continuation Stage
// ============================================================

export class ContinuationStage {
  private resolver: ContinuationResolver;
  private chatStage: ChatStage | null = null;

  constructor() {
    this.resolver = new ContinuationResolver();
  }

  private getChatStage(): ChatStage {
    if (!this.chatStage) this.chatStage = new ChatStage();
    return this.chatStage;
  }

  // ── Detection (thin wrapper around resolver) ────────────────

  async execute(
    input: PipelineInput,
    workingMemory: WorkingMemoryData | null,
    options?: ContinuationStageOptions
  ): Promise<ContinuationResult> {
    // Continuation is now routing evidence only. Deterministic state handlers
    // live in PipelineService before this stage; main task selection stays in
    // PipelineCore/Planner.
    const skipPipeline = options?.skipPipelineIfContinuation ?? false;

    try {
      const continuationResult = await this.resolver.resolve(
        input.user_id,
        input.app_name,
        input.text,
        workingMemory,
        input.chat_history as ChatMessage[] | undefined
      );

      appLogger.debug('[ContinuationStage] Resolution completed', {
        isContinuation: continuationResult.intent.isContinuation,
        shouldSkipPipeline: continuationResult.shouldSkipPipeline,
        type: continuationResult.intent.type,
        evidence: continuationResult.continuationEvidence
      });

      // if (skipPipeline && continuationResult.shouldSkipPipeline && continuationResult.intent.isContinuation) {
      //   return continuationResult;
      // }

      return continuationResult;
    } catch (error) {
      appLogger.error('[ContinuationStage] Execution failed', {
        error: error instanceof Error ? error.message : error
      });
      throw error;
    }
  }

  // ── Execution (routing to the right continuation handler) ───
  // Method executeContinuationSkill() + helpers — never called

  async executeContinuationSkill(
    input: PipelineInput,
    activeIntent: string,
    agent: Agent,
    continuationResult: ContinuationResult,
    startTotal: number
  ): Promise<PipelineResult> {
    const { intent, context } = continuationResult;
    const workingMemory = context.workingMemory;

    try {
      const execContext = await this.loadContinuationContext(input.user_id, input.app_name, workingMemory);

      if (workingMemory?.activePlan) {
        if (containsTradingManagerTask(workingMemory.activePlan) && !isTradingManagerModeActive(input)) {
          return PipelineFormatter.buildEarly({
            intent: 'trading_mode_required',
            score: 0.7,
            message: 'Masuk dulu ke /trading manager untuk melanjutkan sesi trading.'
          }, startTotal);
        }

        if (intent.type === 'comparison') {
          return await this.executeComparisonContinuation(
            workingMemory.activePlan, input, agent, continuationResult, execContext, startTotal, activeIntent
          );
        }
        return await this.executeActivePlanContinuation(
          workingMemory.activePlan, input, agent, continuationResult, execContext, startTotal, activeIntent
        );
      }

      // No stored plan: re-fetch tool + execute skill
      return await this.executeMultiStepGraph(workingMemory, intent, input, agent, startTotal, activeIntent);

    } catch (error) {
      appLogger.error('[ContinuationStage] Execution failed, routing to main pipeline', {
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      return PipelineFormatter.buildEarly({ intent: 'continuation_fallback', score: 0, message: '' }, startTotal);
    }
  }

  // ── Context loading ──────────────────────────────────────────

  private async loadContinuationContext(
    userId: string,
    appName: string,
    workingMemory: WorkingMemoryData | null
  ): Promise<ContinuationExecutionContext> {
    const sessionKey = `${userId}:${appName}`;
    const toolSlug = workingMemory?.activeTool;

    if (toolSlug) {
      const cached = await toolResultCache.get(sessionKey, toolSlug, { skipRedis: false });
      if (cached) {
        return {
          cachedResult: cached.result,
          cachedParams: cached.params || {},
          entities: cached.entities || {},
          toolSlug,
          sessionKey
        };
      }
    }

    const entities = workingMemory?.activeEntities || {};
    return { cachedResult: undefined, cachedParams: entities, entities, toolSlug, sessionKey };
  }

  // ── Active-plan continuation ─────────────────────────────────

  private async executeActivePlanContinuation(
    plan: PlannerOutput,
    input: PipelineInput,
    agent: Agent,
    continuationResult: ContinuationResult,
    execContext: ContinuationExecutionContext,
    startTotal: number,
    activeIntent: string
  ): Promise<PipelineResult> {
    const intent = continuationResult.intent;
    const workingMemory = continuationResult.context.workingMemory;
    const { plan: activeExecutionPlan, primaryToolTask, targetSkillTask } = this.buildContinuationExecutionPlan(plan, intent, workingMemory);

    // Resolve params with paramResolutionService (handles entity + temporal substitution)
    const baseParams: Record<string, unknown> = {
      ...(workingMemory?.activeEntities || {}),
      ...(execContext.cachedParams || {}),
      ...((input.attributes?.params as Record<string, unknown>) || {}),
      // C4: sinyal ekspansi ("gali lebih") dari resolver agar sampai ke skill.
      ...(intent.extractedParams || {})
    };
    const resolutionInput: PipelineInput = { ...input, attributes: { ...(input.attributes || {}), params: baseParams } };
    const decomposition = queryDecompositionService.decompose(input.text);
    const resolution = await paramResolutionService.resolve(
      resolutionInput,
      activeExecutionPlan,
      decomposition,
      { mode: 'continuation', allowOptionalSemanticOverwrite: intent.type === 'refine', clearStaleOptionalSemanticParams: true }
    );
    // paramResolution hanya menyimpan param ber-schema; pertahankan sinyal ekspansi.
    const resolvedParams: Record<string, unknown> = { ...resolution.availableParams, ...(intent.extractedParams || {}) };

    // Contrastive refine ("kalau bandung [besok]"): entitas/scope baru dikirim sebagai FRASA `_scope`.
    // param-resolution hanya meng-override param OPTIONAL; param REQUIRED (mis. get_weather.city) tak
    // tersentuh. Di sini kita ekstrak frasa terhadap schema tool (string/text/date, non-hidden) lalu
    // OVERRIDE semua param yang ter-ekstrak — MENDUKUNG MULTI-PARAM (city + date) & entity multi-kata.
    // Param yang TIDAK disebut di frasa tetap memakai nilai lama (substitusi parsial).
    if (intent.scopeEntityOnly && typeof resolvedParams._scope === 'string') {
      const scopePhrase = (resolvedParams._scope as string).trim();
      delete resolvedParams._scope;
      const toolParams = (resolution.toolParams || []) as ToolParam[];
      const substitutable = toolParams.filter(
        p => !p.isHidden && (p.type === 'string' || p.type === 'text' || p.type === 'date')
      );
      if (substitutable.length > 0 && scopePhrase) {
        const overridden: Record<string, unknown> = {};
        try {
          const extraction = await paramExtractorService.extractAll(scopePhrase, substitutable);
          for (const p of substitutable) {
            const raw = extraction.params?.[p.name];
            const conf = extraction.confidences?.[p.name] ?? 0;
            const value = typeof raw === 'string' ? raw.trim() : raw;
            if (conf >= 0.6 && value !== undefined && value !== null && value !== '') {
              resolvedParams[p.name] = value;
              overridden[p.name] = value;
            }
          }
        } catch (err) {
          appLogger.warn('[ContinuationStage] Contrastive multi-param extraction failed', {
            error: err instanceof Error ? err.message : String(err)
          });
        }
        // Fallback single-entity: jika ekstraksi tak menghasilkan apa pun & hanya 1 param entity string,
        // pakai frasa langsung (perilaku single-param lama tetap aman).
        if (Object.keys(overridden).length === 0) {
          const single = substitutable
            .filter(p => p.isRequired && (p.type === 'string' || p.type === 'text'))
            .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))[0];
          if (single) {
            resolvedParams[single.name] = scopePhrase;
            overridden[single.name] = scopePhrase;
          }
        }
        appLogger.info('[ContinuationStage] Contrastive scope → param override (multi)', {
          scopePhrase, overridden
        });
      }
    }

    const executionInput: PipelineInput = { ...input, attributes: { ...(input.attributes || {}), params: resolvedParams } };

    appLogger.info('[ContinuationStage] Active plan params resolved', {
      intentType: intent.type,
      resolvedParamKeys: Object.keys(resolvedParams),
      missingCount: resolution.missingToolsParams.reduce((t, i) => t + i.missing.length, 0)
    });

    if (resolution.missingToolsParams.length > 0) {
      const question = await clarificationService.askForMultipleParametersFromTools(
        agent, input, resolution.missingToolsParams, input.language ?? 'Indonesia'
      );
      return PipelineFormatter.buildEarly({ intent: activeIntent || 'slot_filling', score: 1, message: question }, startTotal);
    }

    const cachedToolLookup = intent.type === 'refine'
      ? ({ source: 'none' } as CachedToolLookupResult)
      : await this.getCachedToolResultForActivePlan(input, primaryToolTask?.key, resolvedParams, execContext, workingMemory);
    const cachedToolResult = cachedToolLookup.result;

    // Skill from cached tool result (export, detail, clarify, action)
    if (targetSkillTask && cachedToolResult != null && this.canUseCachedToolResult(intent)) {
      const skillInput = this.buildSkillInputFromToolResult(primaryToolTask, cachedToolResult);
      return await this.executeSkill(targetSkillTask.key, skillInput, executionInput, agent, startTotal, activeIntent, {
        intent, sourceToolKey: primaryToolTask?.key, sourceToolResult: cachedToolResult, activePlan: plan, resolvedParams
      });
    }

    // Discussion query (e.g., "menurutmu sehat?")
    if (topicRelevanceService.isDiscussionQuery(input.text) && cachedToolResult != null) {
      return await this.getChatStage().execute(executionInput, agent, startTotal, {
        contextCache: { previousToolResults: this.toRecord(cachedToolResult), previousIntent: activeIntent, continuationType: intent.type, entities: resolvedParams, originalQuery: input.text, timestamp: Date.now() }
      });
    }

    // Full plan execution (refine, or no cache hit)
    const executionStage = new ExecutionStage();
    const apiResults = (await executionStage.execute(
      activeExecutionPlan, executionInput, resolvedParams, { cacheResults: true, userId: input.user_id, appName: input.app_name }
    )).results;

    await new WorkingMemoryUpdater().update(input.user_id, input.app_name, {
      type: 'plan', apiResults, plan: activeExecutionPlan, params: resolvedParams, activeIntent, activeTool: primaryToolTask?.key
    });

    const naturalResponse = await new NaturalizationStage().execute(apiResults, executionInput, agent, {
      streamContext: input.streamContext,
      contextCache: { workingMemory: workingMemory || undefined, continuationType: intent.type, entities: resolvedParams, originalQuery: input.text }
    });

    await this.updateEpisodicMemory(input, agent, activeIntent, naturalResponse);
    new PipelineMetricsService().recordSuccess(activeIntent, Date.now() - startTotal);
    return PipelineFormatter.buildEarly({ intent: activeIntent, score: intent.confidence || 1, message: naturalResponse, apiResult: apiResults }, startTotal);
  }

  // ── Comparison continuation ──────────────────────────────────

  private async executeComparisonContinuation(
    plan: PlannerOutput,
    input: PipelineInput,
    agent: Agent,
    continuationResult: ContinuationResult,
    execContext: ContinuationExecutionContext,
    startTotal: number,
    activeIntent: string
  ): Promise<PipelineResult> {
    const intent = continuationResult.intent;
    const workingMemory = continuationResult.context.workingMemory;
    const comparisonSignal = queryDecompositionService.decompose(input.text).signals.comparison;

    if (!comparisonSignal?.isComparison) {
      return PipelineFormatter.buildEarly({ intent: 'continuation_fallback', score: 0, message: 'Saya perlu menjalankan ulang alur utama untuk memahami perbandingan ini.' }, startTotal);
    }

    const baseParams: Record<string, unknown> = {
      ...(workingMemory?.activeEntities || {}),
      ...((input.attributes?.params as Record<string, unknown>) || {})
    };

    const comparisonContext = await comparisonOrchestratorService.buildContinuationContext({
      input, activePlan: plan, workingMemory, baseParams, comparison: comparisonSignal, analyzerSkill: intent.targetSkill
    });

    if (!comparisonContext) {
      return PipelineFormatter.buildEarly({ intent: 'continuation_fallback', score: 0, message: 'Saya perlu menjalankan ulang alur utama untuk memahami perbandingan ini.' }, startTotal);
    }

    const toolKey = comparisonContext.toolTask.key;
    const sessionKey = execContext.sessionKey || `${input.user_id}:${input.app_name}`;
    const toolPlan: PlannerOutput = {
      mode: 'single_step', chat: false,
      tasks: [{ id: 'comparison_tool', resource: 'tool', key: toolKey, depends_on: [], confidence: comparisonContext.toolTask.confidence }]
    };

    const [baselineResult, targetResult] = await Promise.all([
      this.getOrExecuteComparisonToolResult('baseline', toolPlan, toolKey, input, comparisonContext.baseline.params, sessionKey, workingMemory, execContext, true),
      this.getOrExecuteComparisonToolResult('target', toolPlan, toolKey, input, comparisonContext.target.params, sessionKey, workingMemory, execContext, false)
    ]);

    const skillInput = comparisonOrchestratorService.buildSkillInput(comparisonContext, baselineResult, targetResult, input.text, input.language);

    return await this.executeSkill(comparisonContext.analyzerSkill, skillInput, input, agent, startTotal, activeIntent, {
      intent, sourceToolKey: toolKey, sourceToolResult: { comparison: { baseline: baselineResult, target: targetResult } },
      activePlan: plan, resolvedParams: comparisonContext.target.params
    });
  }

  private async getOrExecuteComparisonToolResult(
    source: 'baseline' | 'target',
    toolPlan: PlannerOutput,
    toolKey: string,
    input: PipelineInput,
    params: Record<string, unknown>,
    sessionKey: string,
    workingMemory: WorkingMemoryData | null,
    execContext: ContinuationExecutionContext,
    allowWorkingMemoryFallback: boolean
  ): Promise<unknown> {
    if (allowWorkingMemoryFallback) {
      const lastExecution = workingMemory?.metadata?.lastExecution as any;
      const lastResult = lastExecution?.results?.[toolKey];
      if (lastResult !== undefined && (!lastExecution?.params || this.paramsShallowEqual(lastExecution.params, params))) {
        return lastResult;
      }
      if (execContext.cachedResult && this.paramsShallowEqual(execContext.cachedParams || {}, params)) {
        return execContext.cachedResult;
      }
    }

    const cached = await toolResultCache.get(sessionKey, toolKey, { skipRedis: false, strictParams: true, allowLegacyFallback: false, allowLatestFallback: false }, params);
    if (cached?.result) {
      appLogger.debug('[ContinuationStage] Comparison result from cache', { source, toolKey });
      return cached.result;
    }

    appLogger.info('[ContinuationStage] Executing comparison tool', { source, toolKey, paramKeys: Object.keys(params) });
    const executionStage = new ExecutionStage();
    const executionResult = await executionStage.execute(
      toolPlan,
      { ...input, attributes: { ...(input.attributes || {}), params } },
      params,
      { cacheResults: true, userId: input.user_id, appName: input.app_name }
    );
    return executionResult.results[toolKey];
  }

  // ── Multi-step graph (fallback when no activePlan stored) ────

  private async executeMultiStepGraph(
    workingMemory: WorkingMemoryData | null,
    intent: ContinuationIntent,
    input: PipelineInput,
    agent: Agent,
    startTotal: number,
    activeIntent: string
  ): Promise<PipelineResult> {
    const toolSlug = workingMemory?.activeTool;
    if (!toolSlug) throw new Error('No tool available for multi-step execution');

    const toolPlan: PlannerOutput = {
      mode: 'single_step', chat: false,
      tasks: [{ id: '1', resource: 'tool', key: toolSlug, depends_on: [] }]
    };
    const executionStage = new ExecutionStage();
    const toolResult = await executionStage.execute(toolPlan, input, workingMemory!.activeEntities || {}, { cacheResults: true, userId: input.user_id, appName: input.app_name });
    const toolData = toolResult.results[toolSlug];
    if (!toolData) throw new Error(`Tool execution failed for ${toolSlug}`);

    const skillSlug = intent.targetSkill || await this.inferSkillFromType(intent.type);
    if (!skillSlug) throw new Error(`No skill found for continuation type: ${intent.type}`);

    return await this.executeSkill(skillSlug, toolData as Record<string, unknown>, input, agent, startTotal, activeIntent);
  }

  // ── Skill execution ──────────────────────────────────────────

  private async executeSkill(
    skillKey: string,
    cachedData: Record<string, unknown>,
    input: PipelineInput,
    agent: Agent,
    startTotal: number,
    activeIntent: string,
    options?: {
      intent?: ContinuationIntent;
      sourceToolKey?: string;
      sourceToolResult?: unknown;
      activePlan?: PlannerOutput;
      resolvedParams?: Record<string, unknown>;
    }
  ): Promise<PipelineResult> {
    if (isTradingManagerTask('skill', skillKey) && !isTradingManagerModeActive(input)) {
      return PipelineFormatter.buildEarly({
        intent: 'trading_mode_required',
        score: 0.7,
        message: 'Masuk dulu ke /trading manager untuk melanjutkan sesi trading.'
      }, startTotal);
    }

    const skillPlan: PlannerOutput = {
      mode: 'single_step', chat: false,
      tasks: [{ id: '1', resource: 'skill', key: skillKey, depends_on: [] }]
    };
    const skillParams = this.buildDirectSkillParams(skillKey, cachedData, input);
    const executionStage = new ExecutionStage();
    const apiResults = (await executionStage.execute(skillPlan, input, skillParams, { cacheResults: false, userId: input.user_id, appName: input.app_name })).results;

    const continuationOfferResult = await this.generateContinuationOffer({
      input, skillKey, skillPlan, activePlan: options?.activePlan, skillParams, cachedData, apiResults, workingMemory: options?.intent ? undefined : null
    });
    const selectedOffer = continuationOfferResult?.selectedOffer || null;

    await new WorkingMemoryUpdater().update(input.user_id, input.app_name, {
      type: 'continuation',
      intent: options?.intent || { type: 'export' as any, targetSkill: skillKey, isContinuation: true, confidence: 1 },
      apiResults: options?.sourceToolKey ? { [options.sourceToolKey]: options.sourceToolResult, ...apiResults } : apiResults,
      activeIntent
    });

    const naturalResponse = await new NaturalizationStage().execute(apiResults, input, agent, {
      streamContext: input.streamContext,
      contextCache: {
        ...(options?.intent ? {
          continuationType: options.intent.type,
          entities: options.resolvedParams,
          previousToolResults: options.sourceToolKey ? { [options.sourceToolKey]: options.sourceToolResult } : undefined
        } : {}),
        originalQuery: input.text
      }
    });

    const resultIntent = skillKey || activeIntent;
    const responseContract = buildResponseContract({
      naturalResponse,
      activeOffer: selectedOffer,
      actionFooter: continuationOfferResult?.actionFooter,
      metadata: {
        intent: resultIntent,
        confidence: 1
      }
    });
    const contractedNaturalResponse = renderResponseContract(responseContract);
    const clarificationOptions = buildClarificationOptionsFromOffer(selectedOffer);

    await this.updateEpisodicMemory(input, agent, resultIntent, contractedNaturalResponse);
    new PipelineMetricsService().recordSuccess(resultIntent, Date.now() - startTotal);

    return PipelineFormatter.buildEarly({
      intent: resultIntent, score: 1, message: contractedNaturalResponse, apiResult: apiResults,
      metadata: selectedOffer
        ? {
            activeOffer: selectedOffer,
            clarificationOptions,
            actionFooter: continuationOfferResult?.actionFooter,
            deferredOfferActions: continuationOfferResult?.deferredOfferActions,
            responseContract
          }
        : {
            actionFooter: continuationOfferResult?.actionFooter,
            deferredOfferActions: continuationOfferResult?.deferredOfferActions,
            responseContract
          }
    }, startTotal);
  }

  // ── Shared helpers ───────────────────────────────────────────

  private async updateEpisodicMemory(input: PipelineInput, agent: Agent, activeIntent: string, naturalResponse: string): Promise<void> {
    const messages = ConversationUtil.buildMessages(input, { memoryContext: naturalResponse });
    await episodicMemoryService.summarize(agent, activeIntent, input.user_id, input.app_name, messages);
  }

  private paramsShallowEqual(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
    const clean = (v: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(v).filter(([, item]) => item !== undefined && item !== null && String(item).trim() !== ''));
    const l = clean(left), r = clean(right);
    const lk = Object.keys(l).sort(), rk = Object.keys(r).sort();
    return lk.length === rk.length && lk.every((k, i) => k === rk[i] && l[k] === r[k]);
  }

  private toRecord(value: unknown): Record<string, unknown> {
    return (value && typeof value === 'object' && !Array.isArray(value)) ? value as Record<string, unknown> : { data: value };
  }

  private buildSkillInputFromToolResult(toolTask: PlannerTask | undefined, toolResult: unknown): Record<string, unknown> {
    if (!toolTask) return this.toRecord(toolResult);
    return { [toolTask.key]: toolResult, [toolTask.id]: toolResult, data: toolResult };
  }

  // ── Plan building ────────────────────────────────────────────

  private buildContinuationExecutionPlan(
    activePlan: PlannerOutput,
    intent: ContinuationIntent,
    workingMemory: WorkingMemoryData | null
  ): ContinuationExecutionPlan {
    // Contrastive entity follow-up ("kalau X"): only re-run tools, skip all skills
    const allTasks = [...(activePlan.tasks || [])];
    const tasks = intent.scopeEntityOnly
      ? allTasks.filter(t => t.resource === 'tool')
      : allTasks;
    const toolTasks = tasks.filter(t => t.resource === 'tool' && !skillsRegistry.hasSkill(t.key));
    const skillTasks = tasks.filter(t => t.resource === 'skill');
    const primaryToolTask = this.selectPrimaryToolTask(toolTasks, workingMemory);
    let targetSkillTask = this.selectActivePlanSkill(skillTasks, intent);
    let addedSkillTask = false;

    if (!targetSkillTask && intent.targetSkill) {
      targetSkillTask = {
        id: this.buildSyntheticTaskId(tasks, 'continuation_skill'),
        resource: 'skill',
        key: intent.targetSkill,
        depends_on: primaryToolTask ? [primaryToolTask.id] : [],
        confidence: intent.confidence
      };
      tasks.push(targetSkillTask);
      addedSkillTask = true;
    }

    const augmentedPlan: PlannerOutput = {
      ...activePlan,
      mode: tasks.some(t => t.depends_on.length > 0) ? 'multi_step' : activePlan.mode,
      chat: false,
      tasks,
      meta: {
        ...(activePlan.meta || {}),
        ...(addedSkillTask ? { continuationAugmented: true, sourcePlanMode: activePlan.mode, addedSkillTaskKey: targetSkillTask?.key } as any : {})
      }
    };

    return { plan: augmentedPlan, primaryToolTask, targetSkillTask, addedSkillTask };
  }

  private selectPrimaryToolTask(toolTasks: PlannerTask[], workingMemory: WorkingMemoryData | null): PlannerTask | undefined {
    if (toolTasks.length === 0) return undefined;
    if (workingMemory?.activeTool) {
      const match = toolTasks.find(t => t.key === workingMemory.activeTool);
      if (match) return match;
    }
    return toolTasks[toolTasks.length - 1] || toolTasks[0];
  }

  private selectActivePlanSkill(skillTasks: PlannerTask[], intent: ContinuationIntent): PlannerTask | undefined {
    if (skillTasks.length === 0) return undefined;
    if (intent.targetSkill) {
      const exact = skillTasks.find(t => t.key === intent.targetSkill);
      if (exact) return exact;
    }
    if (intent.type === 'detail') return skillTasks.find(t => t.key === 'data_analyzer' || t.key.includes('analyzer')) ?? skillTasks[0];
    if (intent.type === 'export') return skillTasks.find(t => t.key.includes('generator') || t.key.includes('export')) ?? skillTasks[0];
    return skillTasks[0];
  }

  private buildSyntheticTaskId(tasks: PlannerTask[], prefix: string): string {
    let n = 1;
    while (tasks.some(t => t.id === `${prefix}_${n}`)) n++;
    return `${prefix}_${n}`;
  }

  private canUseCachedToolResult(intent: ContinuationIntent): boolean {
    if (intent.type === 'refine') return false;
    return !!intent.targetSkill || intent.type === 'detail' || intent.type === 'export' || intent.type === 'clarify' || intent.type === 'action';
  }

  private async getCachedToolResultForActivePlan(
    input: PipelineInput,
    toolSlug: string | undefined,
    resolvedParams: Record<string, unknown>,
    execContext: ContinuationExecutionContext,
    workingMemory: WorkingMemoryData | null
  ): Promise<CachedToolLookupResult> {
    if (toolSlug) {
      const sessionKey = execContext.sessionKey || `${input.user_id}:${input.app_name}`;
      const hasParams = Object.keys(resolvedParams).length > 0;

      if (hasParams) {
        const paramCached = await toolResultCache.get(sessionKey, toolSlug, { skipRedis: false, strictParams: true, allowLegacyFallback: false, allowLatestFallback: false }, resolvedParams);
        if (paramCached?.result) {
          return { result: paramCached.result, source: this.cachedParamsMatch(paramCached.params, resolvedParams) ? 'param_cache' : 'slug_cache' };
        }
        return { source: 'none' };
      }

      const slugCached = await toolResultCache.get(sessionKey, toolSlug, { skipRedis: false });
      if (slugCached?.result) return { result: slugCached.result, source: 'slug_cache' };

      const lastResults = (workingMemory?.metadata?.lastExecution as any)?.results;
      if (lastResults?.[toolSlug]) return { result: lastResults[toolSlug], source: 'working_memory_last_execution' };
    }

    if (execContext.cachedResult) return { result: execContext.cachedResult, source: 'exec_context' };
    return { source: 'none' };
  }

  private cachedParamsMatch(cachedParams: Record<string, unknown> | undefined, resolvedParams: Record<string, unknown>): boolean {
    if (!cachedParams || Object.keys(cachedParams).length === 0) return false;
    return Object.entries(cachedParams).every(([k, v]) => resolvedParams[k] === v);
  }

  // ── Offer generation ─────────────────────────────────────────

  private async generateContinuationOffer(input: {
    input: PipelineInput;
    skillKey: string;
    skillPlan: PlannerOutput;
    activePlan?: PlannerOutput;
    skillParams: Record<string, unknown>;
    cachedData: Record<string, unknown>;
    apiResults: Record<string, unknown>;
    workingMemory?: WorkingMemoryData | null;
  }) {
    try {
      const offerStage = new OfferGenerationStage();
      const plan = this.buildOfferPlanForContinuation(input.activePlan, input.skillPlan, input.skillKey);
      const results = this.buildOfferResultsForContinuation(plan, input.cachedData, input.apiResults);
      const offerResult = await offerStage.execute({
        input: input.input, plan, params: input.skillParams, results,
        executedTasks: plan.tasks.map(t => ({ key: t.key, resource: t.resource })) as any,
        workingMemory: input.workingMemory
      });
      const selectedOffer = offerResult.selectedOffer;
      if (!selectedOffer) return null;
      // Jangan tawarkan re-run skill yang sama SECARA REDUNDAN — KECUALI 'refine_skill',
      // yang memang sengaja menjalankan ulang skill sama dengan parameter lebih dalam/luas
      // (mis. web_crawling depth++ , memory_recall limit++). Tanpa pengecualian ini, offer
      // pendalaman terhapus di jalur continuation → "ya" tidak menemukan offer aktif.
      if (
        selectedOffer.type !== 'refine_skill' &&
        selectedOffer.target.resource === 'skill' &&
        selectedOffer.target.key === input.skillKey
      ) return null;
      await workingMemoryService.setActiveOffer(input.input.user_id, input.input.app_name, selectedOffer);
      await workingMemoryService.update(input.input.user_id, input.input.app_name, {
        metadata: {
          deferredOfferActions: offerResult.deferredOfferActions || [],
          actionFooter: offerResult.actionFooter || null,
          deferredOfferActionsUpdatedAt: Date.now()
        }
      });
      return offerResult;
    } catch (error) {
      appLogger.warn('[ContinuationStage] Offer generation skipped', { error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  }

  private buildOfferPlanForContinuation(activePlan: PlannerOutput | undefined, skillPlan: PlannerOutput, skillKey: string): PlannerOutput {
    const toolTasks = (activePlan?.tasks || []).filter(t => t.resource === 'tool');
    const skillTask = skillPlan.tasks[0];
    return {
      mode: toolTasks.length > 0 ? 'multi_step' : 'single_step', chat: false,
      tasks: [
        ...toolTasks,
        ...(skillTask?.key && skillTask.key !== skillKey ? [skillTask] : []),
        ...(skillTask?.key === skillKey ? [skillTask] : [])
      ]
    };
  }

  private buildOfferResultsForContinuation(plan: PlannerOutput, cachedData: Record<string, unknown>, apiResults: Record<string, unknown>): Record<string, unknown> {
    const results: Record<string, unknown> = {};
    for (const task of plan.tasks) {
      if (task.resource === 'tool' && cachedData[task.key] !== undefined) results[task.key] = cachedData[task.key];
      else if (apiResults[task.key] !== undefined) results[task.key] = apiResults[task.key];
    }
    return { ...results, ...apiResults };
  }

  // ── Skill params helpers ─────────────────────────────────────

  private async inferSkillFromType(type: ContinuationIntent['type']): Promise<string | undefined> {
    if (type === 'export' && skillsRegistry.hasSkill('xls_generator')) return 'xls_generator';
    if ((type === 'detail' || type === 'clarify' || type === 'comparison') && skillsRegistry.hasSkill('data_analyzer')) return 'data_analyzer';
    return undefined;
  }

  private buildDirectSkillParams(skillKey: string, cachedData: Record<string, unknown>, input: PipelineInput): Record<string, unknown> {
    const skill = skillsRegistry.getSkillBySlug(skillKey);
    const requiresData = Boolean(skill?.paramSchema?.some(p => p.name === 'data' && p.isRequired));
    const toolOnlyData = this.filterToolResultsForSkillInput(cachedData);
    if (!requiresData) return { ...toolOnlyData, userQuery: input.text };
    return { data: toolOnlyData, userQuery: input.text, language: input.attributes?.language || 'id' };
  }

  private filterToolResultsForSkillInput(cachedData: Record<string, unknown>): Record<string, unknown> {
    const filtered = Object.entries(cachedData || {}).filter(([key]) => !skillsRegistry.hasSkill(key));
    return filtered.length === 0 ? cachedData : Object.fromEntries(filtered);
  }
}

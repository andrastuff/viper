import { workingMemoryService } from '../../memories/workingMemory.service';
import { toolResultCache } from '../../memories/toolResultCache.service';
import { appLogger } from '../../../utils/logger.util';
import { continuationAnalyzer } from '../continuation/continuation-analyzer';
import { toolRepository } from '../../toolRepository.service';
import { WorkingMemoryData } from '../../../types/working-memory.type'
import { queryDecompositionService } from '../../query-decomposition.service';
import { skillMatcher } from '../../skill-matcher.service';
import { skillsRegistry } from '../../skills-registry.service';
import { buildTemporalFollowUpResidue } from '../../../utils/text-intent-cleanup.util';
import { continuationLLMScorer } from '../../active-context/continuation-llm-scorer';
import { isExplicitMemoryRecallText } from '../../../utils/memory-recall-detection.util';
import { classifyFollowup } from '../../../utils/followup-classifier.util';
import { ChatMessage } from '../../llm/openAi.service';
import { isExplicitSkillCommandText } from '../../../utils/automation-param.util';
import { agentRepository } from '../../../repositories/agent.repository';
import { routingExampleRepository } from '../../../repositories/routing-example.repository';

// ============================================================
// Types
// ============================================================

export interface ContinuationIntent {
  isContinuation: boolean;
  confidence: number;
  type?: 'export' | 'refine' | 'detail' | 'comparison' | 'action' | 'clarify' | 'workflow' | 'new';
  targetSkill?: string;
  targetTool?: string;
  targetSkills?: string[];
  extractedParams?: Record<string, unknown>;
  cachedData?: {
    result: unknown;
    entities: Record<string, unknown>;
    toolSlug?: string;
    timestamp: number;
  };
  reasoning?: string;
  /** True when this is a contrastive entity follow-up ("kalau X") — re-run tool only, skip all skills */
  scopeEntityOnly?: boolean;
}

export interface ContinuationContext {
  workingMemory: WorkingMemoryData | null;
  hasPreviousResult: boolean;
  availableContinuationTools: string[];
  availableContinuationSkills: string[];
}

export interface ContinuationEvidence {
  analyzerConfidence?: number;
  llmConfidence?: number;
  llmReason?: string;
  downgraded?: boolean;
  downgradeReason?: string;
  dataProof?: boolean;
  targetSkill?: string;
  targetTool?: string;
  candidateProbe?: {
    hasChallenger: boolean;
    strongestResource?: 'tool' | 'knowledge';
    strongestKey?: string;
    score?: number;
    reason: string;
  };
}

export interface ContinuationResult {
  shouldSkipPipeline: boolean;
  intent: ContinuationIntent;
  context: ContinuationContext;
  directResult?: unknown;
  continuationEvidence?: ContinuationEvidence;
}

// ============================================================
// Main Resolver
// ============================================================

export class ContinuationResolver {
  private readonly CONTINUATION_CONFIDENCE_THRESHOLD = 0.6;
  private readonly ANALYZER_CONFIDENCE_THRESHOLD = 0.70;
  private readonly MIN_SKILL_CONFIDENCE = 0.55;
  private readonly LLM_SCORE_THRESHOLD = 0.65;
  private readonly CANDIDATE_PROBE_THRESHOLD = 0.42;

  // "kalau X", "what about X", "gimana kalau X" — entity scope substitution
  private static readonly CONTRASTIVE_RE = /^(kalau|terus\s+kalau|lalu\s+kalau|gimana\s+kalau|bagaimana\s+kalau|what\s+about|how\s+about)\b/i;
  // Strong fresh-task signals that override contrastive detection
  private static readonly STRONG_TASK_RE = /\b(ingatkan|reminder|jadwalkan|schedule|buat|create|tambah|add|hapus|delete|kirim|send)\b/i;

  async resolve(
    userId: string,
    appName: string,
    userInput: string,
    workingMemory?: WorkingMemoryData | null,
    chatHistory?: ChatMessage[]
  ): Promise<ContinuationResult> {
    const start = Date.now();
    const normalizedInput = userInput.trim();

    if (!normalizedInput) {
      return this.createNonContinuationResult(null, 'Empty input');
    }

    try {
      const memory = workingMemory ?? await workingMemoryService.get(userId, appName);

      // C3: Follow-up EKSPANSI ("apa lagi", "yang lain") DALAM subjek aktif → re-engage
      // kapabilitas pemilik data (profil/memori/tool), walau skill itu normalnya
      // non-continuation. Harus dicek SEBELUM blanket guard agar tidak terblokir.
      const expansionResult = this.tryExpansionContinuation(normalizedInput, memory);
      if (expansionResult) {
        appLogger.info('[ContinuationResolver] Expansion → re-engage owning capability', {
          userId, appName, target: expansionResult.intent.targetSkill || expansionResult.intent.targetTool
        });
        return expansionResult;
      }

      if (!this.hasPreviousContext(memory)) {
        return this.createNonContinuationResult(null, 'No previous context');
      }

      if (this.isExplicitOrchestrationCommand(normalizedInput)) {
        appLogger.info('[ContinuationResolver] Explicit orchestration command, routing to main pipeline', { userId, appName });
        return this.createNonContinuationResult(memory, 'Explicit orchestration command');
      }

      if (this.isExplicitMemoryRecallInput(normalizedInput)) {
        appLogger.info('[ContinuationResolver] Explicit memory recall, routing to main pipeline', { userId, appName });
        return this.createNonContinuationResult(memory, 'Explicit memory recall query');
      }

      if (this.hasNewPrimaryEntity(normalizedInput, memory)) {
        appLogger.info('[ContinuationResolver] New primary entity detected', { userId, appName });
        return this.createNonContinuationResult(memory, 'New primary entity detected');
      }

      if (this.isExplicitMemoryReplayInput(normalizedInput) && this.hasMemoryRecallContext(memory)) {
        return this.createNonContinuationResult(memory, 'Explicit memory replay query');
      }

      const [analysisResult, cachedData] = await Promise.all([
        continuationAnalyzer.analyze({ userId, appName, userInput: normalizedInput, workingMemory: memory }),
        toolResultCache.get(`${userId}:${appName}`, undefined, { skipRedis: false })
      ]);

      // Fast-track: contrastive entity substitution ("kalau X", "what about X")
      // Must intercept BEFORE analysisResult is used — analyzer misclassifies these as 'detail'
      const contrastiveResult = this.detectContrastiveRefine(normalizedInput, memory, cachedData);
      if (contrastiveResult) return contrastiveResult;

      appLogger.debug('[ContinuationResolver] Analyzer result', {
        userId, appName,
        isContinuation: analysisResult.isContinuation,
        finalConfidence: analysisResult.finalConfidence,
        continuationType: analysisResult.continuationType
      });

      // Comparison signal check
      const decomposition = queryDecompositionService.decompose(normalizedInput);
      const comparisonResult = await this.handleComparisonSignal(
        normalizedInput,
        decomposition.signals.comparison,
        memory,
        cachedData,
        userId,
        appName
      );
      if (comparisonResult) return comparisonResult;

      // High confidence from analyzer — trust it
      if (analysisResult.isContinuation && analysisResult.finalConfidence >= this.ANALYZER_CONFIDENCE_THRESHOLD) {
        const targetSkill = analysisResult.recommendation?.targetSkill;
        if (targetSkill && !this.canUseContinuationSkill(targetSkill, memory, cachedData)) {
          appLogger.info('[ContinuationResolver] Analyzer continuation downgraded: missing data proof', {
            userId,
            appName,
            targetSkill,
            analyzerConfidence: analysisResult.finalConfidence
          });
          return this.createNonContinuationResult(memory, 'Analyzer target skill requires data but no data proof exists');
        }
        return this.buildIntentFromAnalyzer(analysisResult, memory, cachedData);
      }

      // Rule-based fast-tracks + LLM for undecided
      return await this.handleLowConfidenceCases(
        normalizedInput,
        memory,
        cachedData,
        analysisResult,
        userId,
        appName,
        chatHistory
      );

    } catch (error) {
      appLogger.error('[ContinuationResolver] Resolution failed', {
        error: error instanceof Error ? error.message : error,
        userId, appName,
        duration: Date.now() - start
      });
      return this.createNonContinuationResult(null, 'Resolution error');
    } finally {
      await this.storeQuerySnapshot(userId, appName, userInput, workingMemory);
    }
  }

  // ============================================================
  // Private Helper Methods
  // ============================================================

  private static readonly NON_CONTINUATION_SKILLS = new Set([
    'greeting',
    'user_profile_recall',
    'notification_manager',
  ]);

  /**
   * Detects "kalau X" / "what about X" — contrastive entity substitution.
   * Returns refine intent with scopeEntityOnly=true so the stage strips skill tasks
   * and only re-runs the tool with the new entity (no analysis triggered).
   */
  private detectContrastiveRefine(
    input: string,
    memory: WorkingMemoryData | null,
    cachedData: any
  ): ContinuationResult | null {
    if (!memory?.activePlan || !memory?.activeTool) return null;
    if (input.split(/\s+/).length > 5) return null;
    if (!ContinuationResolver.CONTRASTIVE_RE.test(input)) return null;
    if (ContinuationResolver.STRONG_TASK_RE.test(input)) return null;

    // Simpan FRASA penuh setelah konektor kontras ("kalau ..."), bukan kata pertama saja —
    // agar mendukung multi-param ("kalau bandung besok") & entity multi-kata ("kalau new york").
    // Pemetaan token→param dilakukan di ContinuationStage via ekstraksi terhadap schema tool.
    const scopePhrase = input.replace(ContinuationResolver.CONTRASTIVE_RE, '').trim();

    appLogger.info('[ContinuationResolver] Contrastive entity refine detected', {
      activeTool: memory.activeTool, scopePhrase
    });

    return {
      shouldSkipPipeline: false,
      intent: {
        isContinuation: true,
        confidence: 0.88,
        type: 'refine',
        targetTool: memory.activeTool,
        targetSkill: undefined,
        scopeEntityOnly: true,
        extractedParams: { _scope: scopePhrase },
        cachedData: this.safeGetCachedData(cachedData),
        reasoning: `Contrastive entity substitution → ${memory.activeTool} scope='${scopePhrase}'`
      },
      context: {
        workingMemory: memory,
        hasPreviousResult: !!cachedData,
        availableContinuationTools: [memory.activeTool],
        availableContinuationSkills: []
      }
    };
  }

  private hasPreviousContext(memory: WorkingMemoryData | null): boolean {
    if (
      memory?.activeSkill &&
      ContinuationResolver.NON_CONTINUATION_SKILLS.has(memory.activeSkill)
    ) {
      return !!(memory.activeTool || memory.activeWorkflow);
    }
    return !!(
      memory?.activeIntent ||
      memory?.activeWorkflow ||
      memory?.activeTool ||
      memory?.activeSkill
    );
  }

  private isExplicitMemoryRecallInput(input: string): boolean {
    // Dipindahkan ke util bersama agar PerceptionStage memakai deteksi yang sama.
    return isExplicitMemoryRecallText(input);
  }

  private isExplicitOrchestrationCommand(input: string): boolean {
    return skillsRegistry
      .getAllSkills({ includeHidden: false })
      .some(skill => this.isOrchestrationSkill(skill) && isExplicitSkillCommandText(input, skill));
  }

  private isOrchestrationSkill(skill: { category?: string; capabilities?: { actionTypes?: string[]; context?: string[] } }): boolean {
    const actionTypes = skill.capabilities?.actionTypes || [];
    const context = skill.capabilities?.context || [];
    return skill.category === 'automation' ||
      actionTypes.includes('automation') ||
      actionTypes.includes('schedule') ||
      actionTypes.includes('monitor') ||
      context.includes('future_task') ||
      context.includes('scheduled_workflow') ||
      context.includes('conditional_alert');
  }

  /**
   * C3: Re-engage kapabilitas pemilik data saat user minta LEBIH ("apa lagi yang kamu tahu",
   * "yang lain") dalam subjek aktif. Mengembalikan continuation yang menjalankan ULANG
   * skill/tool pemilik subjek — agar jawaban berasal dari sumber otoritatif penuh, bukan
   * serpihan cache general_chat. Gated: ada subjek aktif + segar + kelas EKSPANSI deterministik.
   */
  private tryExpansionContinuation(
    input: string,
    memory: WorkingMemoryData | null
  ): ContinuationResult | null {
    if (!memory) return null;

    // Subjek aktif: dari activeContext.resource atau activeCapability (C1).
    const resource = memory.activeContext?.resource
      || (memory.activeCapability ? { type: memory.activeCapability.type, key: memory.activeCapability.key } : null);
    if (!resource) return null;

    // Hanya skill/tool yang bisa "digali lebih". Knowledge expansion = penanganan lain.
    if (resource.type !== 'skill' && resource.type !== 'tool') return null;

    // Kesegaran: jangan re-engage subjek yang sudah kedaluwarsa...
    const expiresAt = memory.activeContext?.expiresAt;
    if (expiresAt && expiresAt <= Date.now()) return null;

    // ...DAN harus baru aktif (C5.1 expiry ketat). Subjek profil/memori yang sudah lama
    // tidak relevan untuk "apa lagi" — cegah kelengketan. Pakai updatedAt terbaru.
    const RECENCY_MS = 10 * 60 * 1000;
    const lastTouched = memory.activeContext?.updatedAt || memory.activeCapability?.updatedAt || 0;
    if (lastTouched && Date.now() - lastTouched > RECENCY_MS) return null;

    // Harus kelas EKSPANSI (deterministik, sudah ada subjek aktif).
    if (classifyFollowup(input, true) !== 'expansion') return null;

    const isSkill = resource.type === 'skill';
    return {
      shouldSkipPipeline: false,
      intent: {
        isContinuation: true,
        confidence: 0.85,
        type: 'refine',
        targetSkill: isSkill ? resource.key : undefined,
        targetTool: isSkill ? undefined : resource.key,
        extractedParams: { __expand: true },
        reasoning: `Expansion follow-up → re-engage ${resource.key}`
      },
      context: {
        workingMemory: memory,
        hasPreviousResult: true,
        availableContinuationTools: isSkill ? [] : [resource.key],
        availableContinuationSkills: isSkill ? [resource.key] : []
      }
    };
  }

  private hasNewPrimaryEntity(input: string, memory: WorkingMemoryData | null): boolean {
    const urls = (input.match(/https?:\/\/[^\s]+/gi) || []).map(u => u.replace(/\/+$/, '').toLowerCase());
    if (urls.length === 0) return false;

    const activeTopicKey = (memory?.activeContext as any)?.topicKey as string | undefined;
    const activeTopicType = (memory?.activeContext as any)?.topicType as string | undefined;

    if (activeTopicType !== 'url' || !activeTopicKey) return true;

    const normalizedActive = activeTopicKey.replace(/\/+$/, '').toLowerCase();
    return urls.every(u => u !== normalizedActive);
  }

  private normalizeForMemoryGuard(input: string): string {
    return String(input || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private isExplicitMemoryReplayInput(input: string): boolean {
    const normalized = this.normalizeForMemoryGuard(input);
    return /^(coba\s+)?(jalankan|jalanin|eksekusi|run|ulangi|lakukan)\s+(ulang|lagi|kembali)\b/.test(normalized) ||
      /\b(jalankan|jalanin|eksekusi|run|ulangi|lakukan)\s+(ulang|lagi|kembali).*\b(yang saya )?(perintahkan|minta|suruh)\b/.test(normalized);
  }

  private hasMemoryRecallContext(memory: WorkingMemoryData | null): boolean {
    const lastExecution = memory?.metadata?.lastExecution as any;
    const lastResultKeys = lastExecution?.results && typeof lastExecution.results === 'object'
      ? Object.keys(lastExecution.results)
      : [];

    return Boolean(
      memory?.activeIntent === 'memory_recall' ||
      memory?.activeSkill === 'memory_recall' ||
      memory?.activeTool === 'memory_recall' ||
      memory?.activeOffer?.type === 'rerun_memory_task' ||
      lastResultKeys.includes('memory_recall')
    );
  }

  private createNonContinuationResult(
    memory: WorkingMemoryData | null,
    reason: string,
    evidence?: ContinuationEvidence
  ): ContinuationResult {
    return {
      shouldSkipPipeline: false,
      intent: { isContinuation: false, confidence: 0, type: 'new', reasoning: reason },
      context: {
        workingMemory: memory,
        hasPreviousResult: false,
        availableContinuationTools: [],
        availableContinuationSkills: []
      },
      continuationEvidence: evidence
    };
  }

  private async handleComparisonSignal(
    normalizedInput: string,
    comparisonSignal: any,
    memory: WorkingMemoryData | null,
    cachedData: any,
    userId: string,
    appName: string
  ): Promise<ContinuationResult | null> {
    if (!comparisonSignal?.isComparison) return null;

    if (comparisonSignal.baseline?.source === 'current_query') {
      return this.createNonContinuationResult(memory, 'Comparison baseline is in current query');
    }

    if (memory?.activePlan && memory?.activeTool) {
      appLogger.info('[ContinuationResolver] Comparison continuation detected', {
        userId, appName, activeTool: memory.activeTool
      });

      const analysisSkill = await this.getBestSkillForAnalysis(normalizedInput, true);

      return {
        shouldSkipPipeline: false,
        intent: {
          isContinuation: true,
          confidence: 0.92,
          type: 'comparison',
          targetTool: memory.activeTool,
          targetSkill: analysisSkill?.skillSlug,
          cachedData: this.safeGetCachedData(cachedData),
          reasoning: `Comparison signal → ${analysisSkill?.skillSlug || 'analysis skill'}`
        },
        context: {
          workingMemory: memory,
          hasPreviousResult: !!cachedData,
          availableContinuationTools: [memory.activeTool],
          availableContinuationSkills: analysisSkill?.skillSlug ? [analysisSkill.skillSlug] : []
        }
      };
    }

    return this.createNonContinuationResult(memory, 'Comparison requires active plan');
  }

  private buildIntentFromAnalyzer(
    analysisResult: any,
    memory: WorkingMemoryData | null,
    cachedData: any
  ): ContinuationResult {
    // Skill active-context refine: kalau analyzer tidak merekomendasikan skill spesifik,
    // jalankan ulang skill yang sedang aktif (mis. memory_recall) — bukan dibiarkan kosong.
    const activeContext = (memory as any)?.activeContext;
    const isSkillContext = activeContext?.resource?.type === 'skill';
    const targetSkill = analysisResult.recommendation?.targetSkill
      || (isSkillContext ? activeContext.resource.key : undefined);
    const skill = targetSkill ? skillsRegistry.getSkillBySlug(targetSkill) : null;
    const isGenerator = skill?.capabilities?.actionTypes?.includes('export') ?? false;
    const isAnalyzer = skill?.capabilities?.actionTypes?.includes('analyze') ?? false;
    const isRegisteredSkill = !!skill;

    return {
      shouldSkipPipeline: false,
      intent: {
        isContinuation: true,
        confidence: analysisResult.finalConfidence,
        type: analysisResult.continuationType as any,
        targetSkill,
        cachedData: this.safeGetCachedData(cachedData),
        reasoning: Array.isArray(analysisResult.reasoning)
          ? analysisResult.reasoning.join('. ')
          : analysisResult.reasoning,
        extractedParams: analysisResult.entityResult?.detections?.reduce((acc: any, d: any) => {
          acc[d.type] = d.value;
          return acc;
        }, {})
      },
      context: {
        workingMemory: memory,
        hasPreviousResult: !!cachedData,
        availableContinuationTools: (targetSkill && !isRegisteredSkill) ? [targetSkill] : [],
        availableContinuationSkills: (targetSkill && isRegisteredSkill) ? [targetSkill] : []
      }
    };
  }

  /**
   * Handles low-confidence cases:
   * 1. Rule-based fast-tracks (temporal refine, export hint, summarize hint)
   * 2. LLM scorer for truly ambiguous queries
   */
  private async handleLowConfidenceCases(
    userInput: string,
    memory: WorkingMemoryData | null,
    cachedData: any,
    analysisResult: any,
    userId: string,
    appName: string,
    chatHistory?: ChatMessage[]
  ): Promise<ContinuationResult> {
    const hasData = this.hasContinuationDataProof(memory, cachedData);
    const decomposition = queryDecompositionService.decompose(userInput);
    const temporalDetails = decomposition.signals.temporalDetails || [];

    // Fast-track: temporal refine (pure date/time follow-up)
    if (this.isTemporalRefineFollowUp(userInput, temporalDetails, memory) && memory?.activePlan && memory?.activeTool) {
      appLogger.debug('[ContinuationResolver] Temporal refine continuation', { userId, appName });
      return {
        shouldSkipPipeline: false,
        intent: {
          isContinuation: true,
          confidence: 0.82,
          type: 'refine',
          targetTool: memory.activeTool,
          cachedData: this.safeGetCachedData(cachedData),
          reasoning: `Temporal refine → ${memory.activeTool}`
        },
        context: {
          workingMemory: memory,
          hasPreviousResult: !!cachedData,
          availableContinuationTools: [memory.activeTool],
          availableContinuationSkills: []
        }
      };
    }

    // Fast-track: export (only when working memory signals canExport)
    const canExport = memory?.continuationHints?.canExport;
    if (canExport && /export|download|unduh|excel|xls|xlsx|pdf|csv/i.test(userInput)) {
      const selectedSkill = await this.selectSkill('export', userInput, { hasData });
      if (selectedSkill) {
        appLogger.info('[ContinuationResolver] Export continuation', { userId, appName });
        return this.buildExportResult(selectedSkill.skillSlug, memory, cachedData);
      }
    }

    // Fast-track: summarize (only when working memory signals canSummarize)
    const canSummarize = memory?.continuationHints?.canSummarize;
    if (canSummarize && /analisa|analyze|analisis|summary|summarize|ringkas|hitung/i.test(userInput)) {
      const selectedSkill = await this.selectSkill('detail', userInput, { hasData });
      if (selectedSkill) {
        appLogger.info('[ContinuationResolver] Analyze continuation', { userId, appName });
        return this.buildDetailResult(selectedSkill.skillSlug, memory, cachedData);
      }
    }

    // LLM scorer for everything else
    const activeContext = (memory as any)?.activeContext;
    if (activeContext?.resource?.key) {
      appLogger.debug('[ContinuationResolver] Calling LLM scorer for ambiguous query', { userId, appName });

      const llmResult = await continuationLLMScorer.score({
        query: userInput,
        activeContext,
        chatHistory,
        appName
      });

      appLogger.debug('[ContinuationResolver] LLM scorer result', {
        userId, appName,
        isContinuation: llmResult.isContinuation,
        confidence: llmResult.confidence,
        reason: llmResult.reason
      });

      if (llmResult.isContinuation && llmResult.confidence >= this.LLM_SCORE_THRESHOLD) {
        const candidateProbe = await this.probeCandidateChallenger(userInput, appName);
        if (
          candidateProbe.hasChallenger &&
          Number(analysisResult?.finalConfidence || 0) < this.ANALYZER_CONFIDENCE_THRESHOLD
        ) {
          appLogger.info('[ContinuationResolver] Continuation deferred to candidate challenger', {
            userId,
            appName,
            analyzerConfidence: analysisResult?.finalConfidence ?? 0,
            llmConfidence: llmResult.confidence,
            candidateProbe
          });
          return this.createNonContinuationResult(
            memory,
            'Candidate challenger should be handled by main pipeline',
            {
              analyzerConfidence: analysisResult?.finalConfidence ?? 0,
              llmConfidence: llmResult.confidence,
              llmReason: llmResult.reason,
              downgraded: true,
              downgradeReason: 'candidate_challenger',
              dataProof: hasData,
              candidateProbe
            }
          );
        }

        if (!this.canLlmScorerHardSkip(analysisResult, memory, cachedData)) {
          appLogger.info('[ContinuationResolver] LLM continuation downgraded', {
            userId,
            appName,
            analyzerConfidence: analysisResult?.finalConfidence ?? 0,
            llmConfidence: llmResult.confidence,
            reason: llmResult.reason,
            hasData
          });
          return this.createNonContinuationResult(
            memory,
            'LLM continuation downgraded: weak analyzer evidence',
            {
              analyzerConfidence: analysisResult?.finalConfidence ?? 0,
              llmConfidence: llmResult.confidence,
              llmReason: llmResult.reason,
              downgraded: true,
              downgradeReason: 'weak_analyzer_evidence',
              dataProof: hasData,
              candidateProbe
            }
          );
        }

        // Skill active-context → refine = jalankan ULANG skill yang sama dengan param
        // yang dipersempit/diperdalam (mis. memory_recall "tampilkan tanggal 5").
        // Tool active-context → perilaku lama: terapkan analyzer skill ke hasil tool.
        const isSkillContext = activeContext.resource.type === 'skill';
        // P2.6: skill independen (requiresData !== true, mis. memory_recall) tidak boleh
        // membawa activeTool basi dari turn sebelumnya. Hanya skill dependen (requiresData
        // === true, mis. data_analyzer yang mengolah hasil tool) yang mewarisi activeTool.
        const activeSkillMeta = isSkillContext ? skillsRegistry.getSkillBySlug(activeContext.resource.key) : null;
        const skillNeedsTool = activeSkillMeta?.capabilities?.requiresData === true;
        const targetTool = (isSkillContext && !skillNeedsTool) ? undefined : (memory?.activeTool ?? undefined);
        const selectedSkill = isSkillContext ? null : await this.selectSkill('detail', userInput, { hasData });
        const targetSkill = isSkillContext ? activeContext.resource.key : selectedSkill?.skillSlug;
        if (targetSkill && !this.canUseContinuationSkill(targetSkill, memory, cachedData)) {
          appLogger.info('[ContinuationResolver] Continuation skill downgraded: missing data proof', {
            userId,
            appName,
            targetSkill,
            hasData
          });
          return this.createNonContinuationResult(
            memory,
            'Continuation skill requires data but no data proof exists',
            {
              analyzerConfidence: analysisResult?.finalConfidence ?? 0,
              llmConfidence: llmResult.confidence,
              llmReason: llmResult.reason,
              downgraded: true,
              downgradeReason: 'missing_data_proof',
              dataProof: hasData,
              targetSkill,
              targetTool,
              candidateProbe
            }
          );
        }
        const continuationType: ContinuationIntent['type'] = isSkillContext ? 'refine' : 'detail';

        return {
          shouldSkipPipeline: false,
          intent: {
            isContinuation: true,
            confidence: llmResult.confidence,
            type: continuationType,
            targetTool,
            targetSkill,
            cachedData: this.safeGetCachedData(cachedData),
            reasoning: `LLM scorer: ${llmResult.reason}`
          },
          context: {
            workingMemory: memory,
            hasPreviousResult: !!cachedData,
            availableContinuationTools: targetTool ? [targetTool] : [],
            availableContinuationSkills: targetSkill ? [targetSkill] : []
          },
          continuationEvidence: {
            analyzerConfidence: analysisResult?.finalConfidence ?? 0,
            llmConfidence: llmResult.confidence,
            llmReason: llmResult.reason,
            dataProof: hasData,
            targetSkill,
            targetTool,
            candidateProbe
          }
        };
      }
    }

    return this.createNonContinuationResult(memory, 'No continuation signal');
  }

  private isTemporalRefineFollowUp(
    userInput: string,
    temporalDetails: any[],
    memory?: WorkingMemoryData | null
  ): boolean {
    if (!temporalDetails.length) return false;

    const normalized = userInput
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!normalized) return false;

    const residue = buildTemporalFollowUpResidue(normalized);
    if (residue.length > 0) return false;

    const lastExecution = memory?.metadata?.lastExecution as
      | { timestamp?: number; sourceText?: string }
      | undefined;

    if (!lastExecution?.sourceText?.trim()) return false;

    return Date.now() - (lastExecution.timestamp || 0) <= 5 * 60 * 1000;
  }

  // ============================================================
  // Result Builders
  // ============================================================

  private buildExportResult(skillSlug: string, memory: WorkingMemoryData | null, cachedData: any): ContinuationResult {
    return {
      shouldSkipPipeline: false,
      intent: {
        isContinuation: true,
        confidence: 0.9,
        type: 'export',
        targetSkill: skillSlug,
        cachedData: this.safeGetCachedData(cachedData),
        reasoning: `Export → ${skillSlug}`
      },
      context: {
        workingMemory: memory,
        hasPreviousResult: !!cachedData,
        availableContinuationTools: [],
        availableContinuationSkills: [skillSlug]
      }
    };
  }

  private buildDetailResult(skillSlug: string, memory: WorkingMemoryData | null, cachedData: any): ContinuationResult {
    return {
      shouldSkipPipeline: false,
      intent: {
        isContinuation: true,
        confidence: 0.9,
        type: 'detail',
        targetSkill: skillSlug,
        cachedData: this.safeGetCachedData(cachedData),
        reasoning: `Analyze → ${skillSlug}`
      },
      context: {
        workingMemory: memory,
        hasPreviousResult: !!cachedData,
        availableContinuationTools: [],
        availableContinuationSkills: [skillSlug]
      }
    };
  }

  private canLlmScorerHardSkip(
    analysisResult: any,
    memory: WorkingMemoryData | null,
    cachedData: any
  ): boolean {
    const analyzerConfidence = Number(analysisResult?.finalConfidence || 0);
    if (analyzerConfidence >= 0.25) return true;

    return Boolean(
      this.hasContinuationDataProof(memory, cachedData) ||
      memory?.activeOffer?.status === 'active'
    );
  }

  private canUseContinuationSkill(
    skillSlug: string,
    memory: WorkingMemoryData | null,
    cachedData: any
  ): boolean {
    const skill = skillsRegistry.getSkillBySlug(skillSlug);
    if (!skill?.capabilities?.requiresData) return true;
    return this.hasContinuationDataProof(memory, cachedData);
  }

  private hasContinuationDataProof(
    memory: WorkingMemoryData | null,
    cachedData: any
  ): boolean {
    if (cachedData?.result !== undefined && cachedData?.result !== null) return true;

    const lastExecution = memory?.metadata?.lastExecution as any;
    if (lastExecution?.results && Object.keys(lastExecution.results).length > 0) return true;

    return Boolean(memory?.activeTool && memory?.activePlan?.tasks?.some(task => task.resource === 'tool'));
  }

  private async probeCandidateChallenger(
    query: string,
    appName: string
  ): Promise<NonNullable<ContinuationEvidence['candidateProbe']>> {
    try {
      const agent = await agentRepository.findBySlug(appName);
      if (!agent?.id) {
        return { hasChallenger: false, reason: 'agent_not_found' };
      }

      const examples = await routingExampleRepository.findPositiveByAgent(agent.id);
      let best: {
        targetType: 'tool' | 'knowledge';
        targetKey: string;
        score: number;
      } | null = null;

      for (const example of examples) {
        if (!example.targetKey || (example.targetType !== 'tool' && example.targetType !== 'knowledge')) continue;
        const score = this.metadataTextSimilarity(query, `${example.text} ${example.targetKey}`);
        if (!best || score > best.score) {
          best = {
            targetType: example.targetType,
            targetKey: example.targetKey,
            score
          };
        }
      }

      if (!best || best.score < this.CANDIDATE_PROBE_THRESHOLD) {
        return {
          hasChallenger: false,
          score: best?.score,
          reason: 'no_candidate_above_threshold'
        };
      }

      return {
        hasChallenger: true,
        strongestResource: best.targetType,
        strongestKey: best.targetKey,
        score: best.score,
        reason: 'routing_example_metadata_candidate'
      };
    } catch (error) {
      appLogger.warn('[ContinuationResolver] Candidate probe failed', {
        appName,
        error: error instanceof Error ? error.message : String(error)
      });
      return { hasChallenger: false, reason: 'probe_failed' };
    }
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
      'di', 'dari', 'untuk', 'lalu', 'dengan', 'pada', 'punya', 'bisa'
    ]);

    return String(text || '')
      .toLowerCase()
      .replace(/[\/_-]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .map(token => token.trim())
      .filter(token => token.length >= 3 && !stopwords.has(token));
  }

  // ============================================================
  // Skill Selection
  // ============================================================

  private async selectSkill(
    continuationType: ContinuationIntent['type'],
    userQuery: string,
    context: { hasData?: boolean; previousSkill?: string; previousTool?: string }
  ): Promise<{ skillSlug: string; confidence: number } | null> {
    if (!continuationType || continuationType === 'new') return null;
    if (!userQuery?.trim()) return null;

    const match = skillMatcher.matchByContinuationType(
      continuationType,
      userQuery,
      { hasData: context.hasData ?? false, previousSkill: context.previousSkill, previousTool: context.previousTool }
    );

    if (match && match.score >= this.MIN_SKILL_CONFIDENCE) {
      if (match.skill.capabilities?.requiresData && !context.hasData) return null;
      return { skillSlug: match.skill.slug, confidence: match.score };
    }

    const defaultSkill = skillMatcher.getDefaultSkill(continuationType);
    if (defaultSkill) {
      if (defaultSkill.capabilities?.requiresData && !context.hasData) return null;
      return { skillSlug: defaultSkill.slug, confidence: 0.5 };
    }

    return null;
  }

  private async getBestSkillForAnalysis(
    userQuery: string,
    requireData: boolean = true
  ): Promise<{ skillSlug: string; confidence: number } | null> {
    const comparisonSkill = await this.selectSkill('comparison', userQuery, { hasData: requireData });
    if (comparisonSkill) return comparisonSkill;

    const analyzeSkill = await this.selectSkill('detail', userQuery, { hasData: requireData });
    if (analyzeSkill) return analyzeSkill;

    const allSkills = skillsRegistry.getAllSkills();
    const analyzeCapable = allSkills.find(s => s.capabilities?.actionTypes?.includes('analyze'));
    if (analyzeCapable) {
      return { skillSlug: analyzeCapable.slug, confidence: 0.5 };
    }

    return null;
  }

  private safeGetCachedData(cachedData: any): any {
    if (!cachedData) return undefined;
    return {
      result: cachedData.result,
      entities: cachedData.entities,
      toolSlug: cachedData.toolSlug,
      timestamp: cachedData.timestamp || Date.now()
    };
  }

  private async storeQuerySnapshot(
    userId: string,
    appName: string,
    userInput: string,
    workingMemory?: WorkingMemoryData | null
  ): Promise<void> {
    try {
      const memory = workingMemory ?? await workingMemoryService.get(userId, appName);
      if (memory?.activeIntent) {
        await continuationAnalyzer.storeSnapshot(userId, appName, {
          originalQuery: userInput,
          intentSlug: memory.activeIntent,
          intentEmbedding: undefined,
          confidence: memory.continuationHints ? 0.8 : 0.5,
          entities: memory.activeEntities || {},
          executionType: memory.activeSkill ? 'skill' : memory.activeTool ? 'tool' : 'chat',
          skillKey: memory.activeSkill,
          toolSlug: memory.activeTool,
          hasResult: true
        });
      }
    } catch (error) {
      appLogger.warn('[ContinuationResolver] Failed to store snapshot', {
        error: error instanceof Error ? error.message : error
      });
    }
  }
}

export const continuationResolver = new ContinuationResolver();

import { conversationStateService } from './conversationState.service';
import { clarificationStateService } from './clarificationState.service';
import { workingMemoryService } from './memories/workingMemory.service';
import { type ContinuationResult } from './cores/resolvers/continuation.resolver';

import { PipelineFormatter } from '../utils/pipeline-formatter.util';
import { buildClarificationOptionsFromOffer } from '../utils/clarification-options.util';
import { trimChatHistory } from '../utils/trim-chat';
import { appLogger } from '../utils/logger.util';

import { episodicMemoryService } from '../services/memories/episodic-memory.service';
import { episodicTopicResolverService } from '../services/memories/episodic-topic-resolver.service';

import { PipelineCore, type PipelineExecutionContext, ContextMemory } from './cores/pipeline-core';
import { ContinuationStage, SlotFillingStage, ChatStage, ExecutionStage, NaturalizationStage } from './cores/stages';
import { WorkingMemoryUpdater } from './cores/memory/working-memory-updater';
import { OfferResolver } from './cores/resolvers/offer.resolver';
import { ConfirmationResolver } from './cores/resolvers/confirmation.resolver';
import { AgentLoader } from './cores/loaders/agent.loader';
import { PipelineMetricsService } from './cores/metrics/pipeline-metrics.service';
import { confirmationStateService } from './confirmation-state.service';
import { confirmationPromptService } from './confirmation-prompt.service';
import { skillsRegistry } from './skills-registry.service';
import { skillSignalService } from './skill-signal.service';
import { handleAutomationManager } from '../skills/automation_manager.skill';
import { normalizeSkillParamsToToolParams } from '../utils/resource-param-normalizer.util';
import { godModeManagerService } from './god-mode-manager.service';
import { automationJobRepository } from '../repositories/automation-job.repository';
import { automationClarificationService } from './automation/automation-clarification.service';
import { automationPretestService } from './automation/automation-pretest.service';
import { isExplicitSkillCommandText, isGenericAutomationGoal } from '../utils/automation-param.util';
import { userProfileService } from './user-profile.service';
import { correctionStateService } from './correction-state.service';
import { actionSafetyService } from './action-safety.service';
import {
  isCancellationText,
  isConfirmDeleteText
} from '../utils/text-intent-cleanup.util';

import { buildCancelNoopVariants } from '../utils/cancel-noop-message.util';
import { resolveDisplayName } from '../utils/user-display-name.util';
import { buildSlotFillingFooter } from '../utils/slot-filling-footer.util';


import type { PipelineInput, PipelineResult } from '../types';

import type { Agent } from '../types/agent.types';
import type { EpisodicMemory } from '../types/episodic-memory.types';
import type { WorkingMemoryData } from '../types/working-memory.type';
import { withRetry } from '../utils/async-helpers.util';
import { ConversationUtil } from '../utils/conversation.util';

// ============================================================
// Pipeline Service Class
// ============================================================

class PipelineService {
  // Core module instances
  private pipelineCore: PipelineCore | null = null;
  private workingMemoryUpdater: WorkingMemoryUpdater | null = null;
  private agentLoader: AgentLoader | null = null;
  private metricsService: PipelineMetricsService | null = null;
  private chatStage: ChatStage | null = null;
  private continuationStage: ContinuationStage | null = null;
  private slotFillingStage: SlotFillingStage | null = null;
  private offerResolver: OfferResolver | null = null;
  private confirmationResolver: ConfirmationResolver | null = null;
  private executionStage: ExecutionStage | null = null;
  private naturalizationStage: NaturalizationStage | null = null;

  // Lazy initialization
  private getPipelineCore(): PipelineCore {
    if (!this.pipelineCore) {
      this.pipelineCore = new PipelineCore();
    }
    return this.pipelineCore;
  }

  private getWorkingMemoryUpdater(): WorkingMemoryUpdater {
    if (!this.workingMemoryUpdater) {
      this.workingMemoryUpdater = new WorkingMemoryUpdater();
    }
    return this.workingMemoryUpdater;
  }

  private getAgentLoader(): AgentLoader {
    if (!this.agentLoader) {
      this.agentLoader = new AgentLoader();
    }
    return this.agentLoader;
  }

  private getMetricsService(): PipelineMetricsService {
    if (!this.metricsService) {
      this.metricsService = new PipelineMetricsService();
    }
    return this.metricsService;
  }

  private getChatStage(): ChatStage {
    if (!this.chatStage) {
      this.chatStage = new ChatStage();
    }
    return this.chatStage;
  }

  private getContinuationStage(): ContinuationStage {
    if (!this.continuationStage) {
      this.continuationStage = new ContinuationStage();
    }
    return this.continuationStage;
  }

  private getSlotFillingStage(): SlotFillingStage {
    if (!this.slotFillingStage) {
      this.slotFillingStage = new SlotFillingStage();
    }
    return this.slotFillingStage;
  }

  private getOfferResolver(): OfferResolver {
    if (!this.offerResolver) {
      this.offerResolver = new OfferResolver();
    }
    return this.offerResolver;
  }

  private getConfirmationResolver(): ConfirmationResolver {
    if (!this.confirmationResolver) {
      this.confirmationResolver = new ConfirmationResolver();
    }
    return this.confirmationResolver;
  }

  private getExecutionStage(): ExecutionStage {
    if (!this.executionStage) {
      this.executionStage = new ExecutionStage();
    }
    return this.executionStage;
  }

  private getNaturalizationStage(): NaturalizationStage {
    if (!this.naturalizationStage) {
      this.naturalizationStage = new NaturalizationStage();
    }
    return this.naturalizationStage;
  }

  // ============================================================
  // PUBLIC ENTRYPOINT
  // ============================================================
  async run(input: PipelineInput): Promise<PipelineResult> {
    const startTotal = Date.now();
    const metricsService = this.getMetricsService();

    const trimmedHistory = trimChatHistory(input.chat_history, {
      maxMessages: 6,
      maxLength: 200,
    });

    if (trimmedHistory?.length) {
      input.chat_history = trimmedHistory;
    }

    appLogger.info('Pipeline started', {
      input  // ✅ Debug log for params
    });


    try {
      // ============================================================
      // PRE-STAGE 1 : Get agent by slug from input.app_name
      // ============================================================
      const agentLoader = this.getAgentLoader();
      const agent = await withRetry(
        () => agentLoader.loadBySlug(input.app_name),
        'agentLoader.loadBySlug'
      );

      await userProfileService.upsertFromAttributes(input).catch(error => {
        appLogger.debug('[Pipeline] User profile attribute upsert failed (non-blocking)', {
          userId: input.user_id,
          appName: input.app_name,
          error: error instanceof Error ? error.message : String(error)
        });
      });

      // ============================================================
      // PRE-STAGE 2 : Check for pending conversation state (slot filling)
      // ============================================================
      const pending = conversationStateService.get(input.user_id, input.app_name);
      const pendingConfirmation = await confirmationStateService.get(input.user_id, input.app_name);
      const clarificationState = clarificationStateService.get(input.user_id, input.app_name);
      const workingMemory = await workingMemoryService.get(input.user_id, input.app_name);
      const hasLiveActiveOffer = workingMemory?.activeOffer?.status === 'active' &&
        workingMemory.activeOffer.expiresAt > Date.now();

      if (await godModeManagerService.shouldExitActiveMode(input)) {
        await conversationStateService.clear(input.user_id, input.app_name);
        await clarificationStateService.clear(input.user_id, input.app_name);
        await confirmationStateService.clear(input.user_id, input.app_name);
        return await godModeManagerService.exitActiveMode(input, startTotal);
      }

      if (this.isSlashCommand(input.text)) {
        await conversationStateService.clear(input.user_id, input.app_name);
        await clarificationStateService.clear(input.user_id, input.app_name);
        await confirmationStateService.clear(input.user_id, input.app_name);

        if (godModeManagerService.isEnterCommand(input.text)) {
          return await godModeManagerService.handle(input, startTotal);
        }

        return PipelineFormatter.buildEarly({
          intent: 'unsupported_mode_command',
          score: 1,
          message: [
            'Saya belum mengenali perintah mode itu.',
            '',
            'Gunakan `/automation manager`, `/me`, atau `/trading manager`.',
            'Kalau ingin chat biasa, tulis tanpa awalan `/`.'
          ].join('\n')
        }, startTotal);
      }

      if (
        isCancellationText(input.text) &&
        !this.shouldRouteCancellationToConfirmation(input.text, pendingConfirmation) &&
        (pending || pendingConfirmation || clarificationState)
      ) {
        await conversationStateService.clear(input.user_id, input.app_name);
        await clarificationStateService.clear(input.user_id, input.app_name);
        await confirmationStateService.clear(input.user_id, input.app_name);
        appLogger.info('[Pipeline] User cancelled active conversational state', {
          userId: input.user_id,
          appName: input.app_name,
          hadPendingSlot: !!pending,
          hadConfirmation: !!pendingConfirmation,
          hadClarification: !!clarificationState
        });

        return this.buildEarlyStreamingResponse(input, {
          intent: 'cancel',
          score: 1,
          message: pendingConfirmation?.status === 'expired'
            ? 'Draft sebelumnya sudah kedaluwarsa, jadi tidak saya lanjutkan.'
            : 'Baik, saya batalkan draftnya. Tidak ada automation baru yang disimpan.\n\nBerikutnya, Anda bisa membuat reminder atau conditional alert lain.'
        }, startTotal);
      }

      if (
        isCancellationText(input.text) &&
        !pending &&
        !pendingConfirmation &&
        !clarificationState &&
        !hasLiveActiveOffer
      ) {
        return this.buildEarlyStreamingResponse(input, {
          intent: 'cancel_noop',
          score: 1,
          message: await this.buildCancelNoopMessage(input)
        }, startTotal);
      }

      if (pending) {
        appLogger.debug('Resuming pending intent', {
          userId: input.user_id,
          intentSlugs: pending.intentSlugs
        });

        metricsService.recordSlotFilling();
        const slotFillingStage = this.getSlotFillingStage();
        const result = await slotFillingStage.resume(input, pending, agent, startTotal);

        // ✅ FIX #1: Handle all slot filling result cases
        if (result.result) {
          result.result = await this.captureAutomationClarificationIfNeeded(input, result.result);
          result.result = await this.captureConfirmationIfNeeded(input, result.result, startTotal);

          // Case 1: Execution complete OR clarification question
          if (result.isComplete && result.collectedParams) {
            // Update working memory after successful execution
            const workingMemoryUpdater = this.getWorkingMemoryUpdater();
            const pendingPlan = pending.originalPlan || { mode: 'single_step' as const, chat: false, tasks: [] };
            const activeTool = pendingPlan.tasks?.find(task => task.resource === 'tool')?.key ||
              pendingPlan.tasks?.[0]?.key ||
              pending.intentSlugs?.[0];

            await workingMemoryUpdater.update(input.user_id, input.app_name, {
              type: 'plan',
              apiResults: result.result.apiResult as Record<string, unknown>,
              plan: pendingPlan,
              params: result.collectedParams,
              sourceText: input.text,
              activeIntent: pending.intentSlugs?.[0] || activeTool || 'slot_filling',
              activeTool
            });

            appLogger.info('[Pipeline] Working memory updated after slot filling', {
              userId: input.user_id,
              appName: input.app_name,
              activeIntent: pending.intentSlugs?.[0],
              activeTool,
              memoryUpdateOwner: 'pipeline.run.slot_filling'
            });

            if (result.result.metadata?.activeOffer) {
              await workingMemoryService.setActiveOffer(
                input.user_id,
                input.app_name,
                result.result.metadata.activeOffer as any
              );
            }
          }
          
          appLogger.info('[Pipeline] Slot filling returned result', {
            userId: input.user_id,
            isComplete: result.isComplete,
            hasResult: !!result.result
          });
          
          return result.result;
        }
        
        // ✅ Case 2: Slot filling in progress (shouldContinue = true)
        if (result.shouldContinue) {
          appLogger.debug('[Pipeline] Slot filling in progress', {
            userId: input.user_id,
            retryCount: result.retryCount,
            reason: result.reason
          });
          // Don't fall back to chat - slot filling will handle the response
          return PipelineFormatter.buildEarly({
            intent: 'slot_filling',
            score: 1,
            message: result.error || 'Mohon lengkapi informasi yang diminta agar saya bisa melanjutkan.'
          }, startTotal);
        }

        // Retry exceeded or failed: re-enter main pipeline with this input.
        if (result.retryExceeded) {
          await conversationStateService.clear(input.user_id, input.app_name);
          return await this.run(input);
        }

        await conversationStateService.clear(input.user_id, input.app_name);
        return await this.run(input);
      }

      if (pendingConfirmation) {
        const confirmationResponse = await this.resolveConfirmationIfAny(input, agent as Agent, startTotal, pendingConfirmation);
        if (confirmationResponse) return confirmationResponse;
      }

      // Entrypoint God Mode - bypass entire pipeline only when mode is already active.
      if (await godModeManagerService.shouldHandle(input)) {
        return await godModeManagerService.handle(input, startTotal);
      }

      if (userProfileService.isExplicitProfileStatement(input.text)) {
        const savedProfile = await userProfileService.extractAndUpsert(input);
        if (savedProfile.length > 0) {
          return PipelineFormatter.buildEarly({
            intent: 'user_profile_saved',
            score: 1,
            message: userProfileService.formatSavedMessage(savedProfile)
          }, startTotal);
        }

        appLogger.debug('[Pipeline] Profile statement candidate produced no facts, continuing pipeline', {
          userId: input.user_id,
          appName: input.app_name,
          text: input.text
        });
      }

      if (clarificationState) {
        if (isCancellationText(input.text)) {
          await clarificationStateService.clear(input.user_id, input.app_name);
          return this.buildEarlyStreamingResponse(input, {
            intent: 'cancel',
            score: 1,
            message: 'Oke, klarifikasi sebelumnya sudah saya batalkan. Ada lagi yang bisa saya bantu?'
          }, startTotal);
        }

        if (this.shouldTreatAsNewTopicDuringClarification(input.text, clarificationState.clarificationQuestion)) {
          await clarificationStateService.clear(input.user_id, input.app_name);
          appLogger.info('[Pipeline] Clarification state ignored because user started a new topic', {
            userId: input.user_id,
            appName: input.app_name,
            originalText: clarificationState.originalText,
            clarificationQuestion: clarificationState.clarificationQuestion,
            newText: input.text
          });
        } else {
          const retryCount = await clarificationStateService.incrementRetry(input.user_id, input.app_name);
          if (retryCount > clarificationState.maxRetry) {
            await clarificationStateService.clear(input.user_id, input.app_name);
            return await this.run(input);
          }

          await clarificationStateService.clear(input.user_id, input.app_name);

          const clarifiedInput: PipelineInput = {
            ...input,
            text: this.buildClarifiedQuery(clarificationState.originalText, input.text)
          };

          appLogger.info('[Pipeline] Resuming clarification state', {
            userId: input.user_id,
            appName: input.app_name,
            retryCount,
            originalText: clarificationState.originalText,
            clarificationAnswer: input.text
          });

          return await this.run(clarifiedInput);
        }
      }

      const confirmationResponse = await this.resolveConfirmationIfAny(input, agent as Agent, startTotal, pendingConfirmation);
      if (confirmationResponse) return confirmationResponse;

      // ============================================================
      // PRE-STAGE 3 : WORKING MEMORY & CONTINUATION RESOLVER
      // ============================================================

      appLogger.debug('[Pipeline] Working Memory retrieved', {
        userId: input.user_id,
        appName: input.app_name,
        hasMemory: !!workingMemory,
        activeIntent: workingMemory?.activeIntent,
        activeTool: workingMemory?.activeTool,
        hasActivePlan: !!workingMemory?.activePlan,
        activePlanTaskCount: workingMemory?.activePlan?.tasks?.length || 0,
        activeEntitiesKeys: Object.keys(workingMemory?.activeEntities || {})
      });

      input.streamContext?.emit({ type: 'status', text: 'Memahami maksud…', stage: 'routing' });

      const correctionResponse = await this.resolveUserCorrectionIfAny(input, workingMemory, startTotal);
      if (correctionResponse) return correctionResponse;

      const offerResponse = await this.resolveActiveOfferIfAny(input, agent as Agent, workingMemory, startTotal);
      if (offerResponse) return offerResponse;

      // Jawaban angka TANPA active offer (mis. "1"/"2" dari tombol/bubble yang sudah stale)
      // jangan diteruskan ke continuation/query-rewrite. Kalau tidak, "2" bisa di-rewrite
      // memakai konteks query sebelumnya dan salah dirutekan ke memory_recall. Kata pendek
      // seperti "oke"/"sip"/"ya" tetap masuk pipeline normal sebagai chat biasa.
      if (
        !hasLiveActiveOffer &&
        this.isBareSelectionNumber(input.text)
      ) {
        return PipelineFormatter.buildEarly({
          intent: 'clarification',
          score: 1,
          message: 'Saya belum melihat tawaran atau proses aktif yang perlu dipilih. Tulis langsung apa yang ingin Anda lakukan, ya.'
        }, startTotal);
      }

      const bypassContinuationForOrchestration = this.isStrongOrchestrationSkillInput(input.text);
      const continuationStage = this.getContinuationStage();
      const continuationInput: PipelineInput = {
        user_id: input.user_id,
        app_name: input.app_name,
        text: input.text,
        chat_history: input.chat_history,
        language: input.language,
        attributes: input.attributes,
        stream: input.stream,
        requestId: input.requestId,
        streamChannel: input.streamChannel,
        streamContext: input.streamContext
      };
      const continuationResult = bypassContinuationForOrchestration
        ? {
            shouldSkipPipeline: false,
            intent: {
              isContinuation: false,
              type: 'new',
              confidence: 0,
              originalText: input.text
            }
          } as any
        : await continuationStage.execute(continuationInput, workingMemory);

      if (bypassContinuationForOrchestration) {
        appLogger.info('[Pipeline] Strong orchestration skill input bypassed continuation', {
          userId: input.user_id,
          appName: input.app_name,
          text: input.text
        });
      }

      // appLogger.debug('Continuation resolution result', {
      //   userId: input.user_id,
      //   appName: input.app_name,
      //   continuationType: continuationResult.intent.type,
      //   targetTool: continuationResult.intent.targetTool,
      //   targetSkill: continuationResult.intent.targetSkill,
      //   confidence: continuationResult.intent.confidence
      // });

      // if (continuationResult.shouldSkipPipeline && continuationResult.intent.isContinuation) {
      //   appLogger.info('[Pipeline] Continuation detected, skipping full pipeline', {
      //     userId: input.user_id,
      //     appName: input.app_name,
      //     continuationType: continuationResult.intent.type,
      //     targetTool: continuationResult.intent.targetTool,
      //     targetSkill: continuationResult.intent.targetSkill,
      //     confidence: continuationResult.intent.confidence
      //   });

      //   // Execute continuation using stages
      //   const continuationResponse = await this.executeContinuation(
      //     input,
      //     workingMemory?.activeIntent || 'general_chat',
      //     agent as Agent,
      //     continuationResult,
      //     startTotal
      //   );

      //   // ✅ FIX 2: Explicit return check - prevent fallthrough to main pipeline
      //   if (continuationResponse) {
      //     appLogger.info('[Pipeline] Continuation executed successfully, returning', {
      //       userId: input.user_id,
      //       appName: input.app_name,
      //       intent: continuationResponse.intent,
      //       hasNaturalResponse: !!continuationResponse.naturalResponse
      //     });
      //     return continuationResponse;  // ✅ Return immediately, NO FALLBACK!
      //   }

      //   // If we get here, continuation execution failed silently
      //   appLogger.warn('[Pipeline] Continuation returned fallback/error, falling back to main pipeline', {
      //     userId: input.user_id,
      //     appName: input.app_name
      //   });
      //   // Falls through to main pipeline only if response is invalid
      // }

      // ============================================================
      // PRE-STAGE 4 : GET EPISODIC MEMORY
      // ============================================================
      const episodicMemory = await episodicMemoryService.getLastContext(
        input.user_id,
        input.app_name
      );


      // ============================================================
      // STAGE 0: MAIN PIPELINE FLOW (uses PipelineCore)
      // ============================================================
      const userProfileContext = await userProfileService.getContext(input.user_id, input.app_name).catch(error => {
        appLogger.debug('[Pipeline] User profile context read failed (non-blocking)', {
          userId: input.user_id,
          appName: input.app_name,
          error: error instanceof Error ? error.message : String(error)
        });
        return null;
      });

      const executionInput = this.withUserProfileContext(
        this.withWorkingMemoryContext(input, workingMemory),
        userProfileContext
      );
      let result = await this.executeMainPipeline(executionInput, agent, startTotal, workingMemory, episodicMemory);

      if (result.intent === 'clarification') {
        await clarificationStateService.set(input.user_id, input.app_name, {
          originalText: input.text,
          clarificationQuestion: result.naturalResponse,
          originalPlan: result.metadata?.activePlan || null
        });

        appLogger.info('[Pipeline] Clarification state stored', {
          userId: input.user_id,
          appName: input.app_name,
          question: result.naturalResponse
        });

        return result;
      }

      result = await this.captureAutomationClarificationIfNeeded(executionInput, result);
      result = await this.captureConfirmationIfNeeded(executionInput, result, startTotal);

      // ============================================================
      // POST-STAGE 1: UPDATE WORKING MEMORY SETELAH EKSEKUSI BERHASIL
      // ============================================================
      const workingMemoryUpdater = this.getWorkingMemoryUpdater();
      const resultMetadata = result.metadata;
      
      // Extract actual tool slug — only from tasks with resource='tool', never from skill tasks.
      // Falling back to [0] (any first task) was incorrectly overwriting activeTool with skill slugs.
      const executedToolSlug = resultMetadata?.executedTasksDetails?.find?.(task => task.resource === 'tool')?.toolSlug ||
                               resultMetadata?.executedTasksDetails?.find?.(task => task.resource === 'tool')?.key ||
                               resultMetadata?.activePlan?.tasks?.find?.((task: any) => task.resource === 'tool')?.key ||
                               null;
      const executedSkillSlug = (resultMetadata?.executedTasksDetails?.find?.(task => task.resource === 'skill') as any)?.skillSlug ||
                                resultMetadata?.executedTasksDetails?.find?.(task => task.resource === 'skill')?.key ||
                                resultMetadata?.activePlan?.tasks?.find?.((task: any) => task.resource === 'skill')?.key ||
                                (result.intent && skillsRegistry.getSkillBySlug(result.intent) ? result.intent : null);

      // ✅ FIX 3 & 4: Don't update working memory for general_chat fallback
      // Preserve previous context for future queries
      if (result.intent === 'general_chat') {
        appLogger.info('[Pipeline] General chat fallback detected, preserving working memory', {
          userId: input.user_id,
          appName: input.app_name,
          hasCachedContext: !!result.metadata?.hasCachedContext,
          memoryUpdateOwner: 'pipeline.run.access'
        });

        // Don't overwrite activeIntent/activeTool, just update access metadata
        await workingMemoryUpdater.update(input.user_id, input.app_name, {
          type: 'access',
          clearActiveContext: result.metadata?.clearActiveContext === true
        });
      } else {
        // Normal intent execution - update working memory
        await workingMemoryUpdater.update(input.user_id, input.app_name, {
          type: 'plan',
          apiResults: result.apiResult as Record<string, unknown>,
          plan: resultMetadata?.activePlan || undefined,
          params: resultMetadata?.resolvedParams as Record<string, unknown>,
          sourceText: input.text,
          activeIntent: result.intent || null,
          activeTool: executedToolSlug,  // Use actual tool slug, not intent slug
          activeSkill: executedSkillSlug
        });

        if (result.metadata?.activeOffer) {
          await workingMemoryService.setActiveOffer(
            input.user_id,
            input.app_name,
            result.metadata.activeOffer as any
          );
        } else if (workingMemory?.activeOffer?.status === 'active' && result.metadata?.executedTasks) {
          await workingMemoryService.updateActiveOfferStatus(
            input.user_id,
            input.app_name,
            'cleared'
          );
        }

        if ((result.metadata as any)?.deferredOfferActions !== undefined || (result.metadata as any)?.actionFooter !== undefined) {
          await workingMemoryService.update(input.user_id, input.app_name, {
            metadata: {
              deferredOfferActions: (result.metadata as any).deferredOfferActions || [],
              actionFooter: (result.metadata as any).actionFooter || null,
              deferredOfferActionsUpdatedAt: Date.now()
            }
          });
        }

        appLogger.debug('[Pipeline] Working memory updated', {
          userId: input.user_id,
          appName: input.app_name,
          activeIntent: result.intent,
          activeTool: executedToolSlug,
          memoryUpdateOwner: 'pipeline.run'
        });
      }

      const messages = ConversationUtil.buildMessages(input, {
        memoryContext: result.naturalResponse
      });

      const writeContext = await episodicTopicResolverService.resolve({
        result,
        agent,
        workingMemory
      });

      // Skip episodic write for memory_recall — the session IS the query about memory,
      // not a substantive topic. Saving it creates self-referential entries that future
      // recall queries return as if they were real task history.
      if (result.intent !== 'memory_recall') {
        await episodicMemoryService.summarizeWithContext({
          agent,
          userId: input.user_id,
          appName: input.app_name,
          messages,
          writeContext
        });
      }

      // Record metrics
      const duration = Date.now() - startTotal;
      metricsService.recordSuccess(result.intent, duration);

      userProfileService.extractAndUpsertAsync(input);

      return result;

    } catch (err) {
      const duration = Date.now() - startTotal;
      metricsService.recordFailure(
        err instanceof Error ? err : new Error('Unknown error'),
        duration
      );

      appLogger.error('Pipeline failed', {
        userId: input.user_id,
        appName: input.app_name,
        error: err instanceof Error ? err.message : err,
        durationMs: duration
      });

      // Return error response instead of throwing
      return PipelineFormatter.buildEarly({
        intent: 'error',
        score: 0,
        message: 'Maaf, terjadi kesalahan saat memproses permintaan Anda.'
      }, startTotal);
    }
  }

  // ============================================================
  // MAIN PIPELINE EXECUTION
  // ============================================================
  private async executeMainPipeline(
    input: PipelineInput,
    agent: Agent | null,
    startTotal: number,
    workingMemory?: WorkingMemoryData | null,
    episodicMemory?: EpisodicMemory | null
  ): Promise<PipelineResult> {
    try {
      if (!agent) {
        appLogger.warn('Agent is null, using default behavior');
      }

      // ============================================================
      // USE PIPELINECORE FOR MAIN EXECUTION
      // ============================================================
      const pipelineCore = this.getPipelineCore();

      const context: PipelineExecutionContext = {
        agent: agent as Agent,
        input: input,  // ✅ ADDED: For episodic memory lookup
        memoryContext: {
          workingMemory: workingMemory || null,
          episodicMemory: episodicMemory || null
        },
        startTotal
      };

      input.streamContext?.emit({ type: 'status', text: 'Menganalisis permintaan Anda…', stage: 'planning' });

      // Execute via PipelineCore
      const coreResult = await pipelineCore.execute(context);

      const slotFillingStage = this.getSlotFillingStage();
      const slotFillingResult = await slotFillingStage.handleCoreResult(
        coreResult,
        input,
        agent as Agent,
        startTotal
      );

      if (slotFillingResult) {
        return slotFillingResult;
      }

      // Handle chat fallback — only when pipeline-core returned an empty naturalResponse.
      // STAGE 2.55 sets intent='general_chat' with naturalResponse='' as a signal for this branch.
      // If naturalResponse is already populated (e.g. memory_recall ran and was naturalized but
      // vector-search ranked 'general_chat' first), return it directly to prevent a duplicate LLM call.
      if (coreResult.intent === 'general_chat') {
        if (coreResult.naturalResponse) {
          return {
            intent: coreResult.intent,
            score: coreResult.score,
            apiResult: coreResult.apiResult,
            naturalResponse: coreResult.naturalResponse,
            metadata: coreResult.metadata
          };
        }
        // Pertahankan routingEvidence dari core agar general_chat tetap bisa di-debug (sebelumnya
        // hilang karena ChatStage menimpa metadata) — observability untuk diagnosa routing.
        const chatResult = await this.getChatStage().execute(input, agent as Agent, startTotal);
        const coreEvidence = (coreResult.metadata as Record<string, unknown> | undefined)?.routingEvidence;
        if (coreEvidence) {
          return {
            ...chatResult,
            metadata: { ...((chatResult.metadata as Record<string, unknown>) || {}), routingEvidence: coreEvidence }
          };
        }
        return chatResult;
      }

      // Return PipelineCore result (already formatted)
      return {
        intent: coreResult.intent,
        score: coreResult.score,
        apiResult: coreResult.apiResult,
        naturalResponse: coreResult.naturalResponse,
        metadata: coreResult.metadata
      };

    } catch (err) {
      appLogger.error('Main pipeline execution failed', {
        error: err instanceof Error ? err.message : err,
        stack: err instanceof Error ? err.stack : undefined
      });
      throw err;
    }
  }

  private async resolveConfirmationIfAny(
    input: PipelineInput,
    agent: Agent,
    startTotal: number,
    existingPending?: Awaited<ReturnType<typeof confirmationStateService.get>> | null
  ): Promise<PipelineResult | null> {
    const pending = existingPending !== undefined
      ? existingPending
      : await confirmationStateService.get(input.user_id, input.app_name);
    const resolution = await this.getConfirmationResolver().resolve(input, pending);

    if (resolution.expired) {
      await confirmationStateService.clear(input.user_id, input.app_name);
      return PipelineFormatter.buildEarly({
        intent: 'confirmation_expired',
        score: 1,
        message: 'Draft konfirmasi sebelumnya sudah kedaluwarsa, jadi tidak saya lanjutkan.'
      }, startTotal);
    }

    if (!resolution.isConfirmationResponse) {
      if (pending) {
        appLogger.debug('[Pipeline] Pending confirmation ignored by resolver', {
          userId: input.user_id,
          appName: input.app_name,
          text: input.text,
          confirmationType: pending.type,
          confirmationStatus: pending.status
        });
      }
      return null;
    }

    if (resolution.shouldCancel) {
      await confirmationStateService.clear(input.user_id, input.app_name);
      return this.buildEarlyStreamingResponse(input, {
        intent: 'confirmation_cancelled',
        score: 1,
        message: resolution.message || 'Baik, saya batalkan draftnya. Tidak ada automation baru yang disimpan.'
      }, startTotal);
    }

    if (resolution.patch) {
      let updated = await confirmationStateService.patch(input.user_id, input.app_name, resolution.patch);
      if (updated && automationPretestService.shouldPretest(updated.draft)) {
        const draftWithPretest = await automationPretestService.attachPretest(
          input,
          updated.draft,
          pretestInput => this.run(pretestInput)
        );
        updated = await confirmationStateService.patch(input.user_id, input.app_name, draftWithPretest as Record<string, unknown>) || updated;
      }
      return PipelineFormatter.buildEarly({
        intent: 'confirmation_edited',
        score: 1,
        message: await confirmationPromptService.buildPrompt(updated || pending),
        metadata: updated || pending
          ? {
              confirmation: {
                id: (updated || pending)!.id,
                type: (updated || pending)!.type,
                status: (updated || pending)!.status,
                expiresAt: (updated || pending)!.expiresAt
              },
              confirmationFooter: confirmationPromptService.buildFooter(updated || pending)
            }
          : undefined
      }, startTotal);
    }

    if (resolution.shouldAskAgain && resolution.message) {
      return PipelineFormatter.buildEarly({
        intent: 'confirmation_rejected',
        score: 1,
        message: resolution.message
      }, startTotal);
    }

    if (resolution.shouldCommit && pending) {
      const safety = actionSafetyService.assessConfirmation(pending);
      appLogger.info('[Pipeline] Confirmation commit safety assessment', {
        userId: input.user_id,
        appName: input.app_name,
        confirmationId: pending.id,
        confirmationType: pending.type,
        riskLevel: safety.riskLevel,
        requiresConfirmation: safety.requiresConfirmation,
        reason: safety.reason,
        commitResource: pending.commitAction?.resource,
        commitKey: pending.commitAction?.key
      });

      if (pending.type === 'automation_job_delete') {
        const jobId = String(pending.draft?.jobId || '');
        const deleted = jobId
          ? await automationJobRepository.deleteById(jobId)
          : null;
        await confirmationStateService.clear(input.user_id, input.app_name);

        return PipelineFormatter.buildEarly({
          intent: deleted ? 'automation_job_deleted' : 'automation_job_delete_failed',
          score: deleted ? 1 : 0.3,
          message: deleted
            ? [
                'Automation sudah saya hapus dari daftar aktif.',
                `Judul: ${deleted.title}`,
                `Goal: ${deleted.goal}`,
                '',
                'Anda masih berada di mode automation manager. Ketik "list" atau "exit" atau "kluar" untuk keluar.'
              ].join('\n')
            : 'Saya tidak menemukan automation yang akan dihapus.'
        }, startTotal);
      }

      const commitResult = await handleAutomationManager(
        {
          _confirmed: true,
          _draft: pending.draft
        },
        input
      );
      await confirmationStateService.clear(input.user_id, input.app_name);

      const message = commitResult.kind === 'automation_job_created'
        ? confirmationPromptService.buildCreatedMessage(commitResult.job)
        : `Draft sudah dikonfirmasi, tetapi gagal disimpan: ${commitResult.error || 'unknown error'}`;

      return {
        intent: commitResult.kind,
        score: commitResult.kind === 'automation_job_created' ? 1 : 0.4,
        apiResult: {
          automation_manager: commitResult
        },
        naturalResponse: message,
        metadata: {
          totalTime: Date.now() - startTotal,
          confirmation: {
            status: commitResult.kind === 'automation_job_created' ? 'confirmed' : 'failed',
            type: pending.type
          }
        }
      };
    }

    return null;
  }

  private shouldRouteCancellationToConfirmation(
    text: string,
    pendingConfirmation: Awaited<ReturnType<typeof confirmationStateService.get>> | null
  ): boolean {
    if (pendingConfirmation?.type !== 'automation_job_delete') {
      return false;
    }

    return isConfirmDeleteText(text);
  }

  private isSlashCommand(text: string): boolean {
    return /^\/[^\s/][\s\S]*$/.test(String(text || '').trim());
  }

  private withWorkingMemoryContext(
    input: PipelineInput,
    workingMemory?: WorkingMemoryData | null
  ): PipelineInput {
    if (!workingMemory) return input;

    return {
      ...input,
      attributes: {
        ...(input.attributes || {}),
        workingMemory
      }
    };
  }

  private async captureConfirmationIfNeeded(
    input: PipelineInput,
    result: PipelineResult,
    startTotal: number
  ): Promise<PipelineResult> {
    const automationResult = this.extractAutomationResult(result.apiResult);
    if (!automationResult || automationResult.kind !== 'confirmation_required' || !automationResult.job) {
      return result;
    }

    const draftWithPretest = await automationPretestService.attachPretest(
      input,
      automationResult.job,
      pretestInput => this.run(pretestInput)
    );

    const confirmation = await confirmationStateService.set(input.user_id, input.app_name, {
      type: 'automation_job_create',
      draft: draftWithPretest as Record<string, any>,
      editableFields: automationResult.confirmation?.editableFields || [
        'goal',
        'schedule',
        'trigger',
        'trigger.runAt',
        'condition',
        'notification',
        'notification.target',
        'notification.channel',
        'notification.offsetMinutes'
      ],
      commitAction: {
        resource: 'skill',
        key: 'automation_manager',
        params: {
          _confirmed: true
        }
      },
      ttlMs: automationResult.confirmation?.expiresInMs || 60 * 1000
    });

    appLogger.info('[Pipeline] Confirmation state stored', {
      userId: input.user_id,
      appName: input.app_name,
      confirmationId: confirmation.id,
      type: confirmation.type,
      expiresAt: confirmation.expiresAt
    });

    // PARTIAL-SUCCESS (jalur confirmation): bila ada task LAIN yang sudah SELESAI (mis. cuaca/web)
    // selain automation yang menunggu konfirmasi, bawa status terstruktur completedTasks/pendingTasks
    // + jujur di response (selesai X; reminder tinggal konfirmasi). Tanpa ini, user mengira semua beres.
    const executedTasks = Array.isArray(result.metadata?.executedTasksDetails)
      ? (result.metadata.executedTasksDetails as any[])
      : [];
    const completedTasks = executedTasks
      .filter((task) => !(task.resource === 'skill' && task.key === 'automation_manager'))
      .map((task) => ({ id: task.id, resource: task.resource, key: task.key, status: 'completed' }));
    const isPartialSuccess = completedTasks.length > 0;
    const pendingTasks = [{ resource: 'skill', key: 'automation_manager', status: 'pending_confirmation' }];

    const naturalResponse = isPartialSuccess
      ? [
          result.naturalResponse?.trim() || '',
          '',
          'Reminder/automation-nya sudah saya siapkan — tinggal konfirmasi sebelum saya simpan.'
        ].filter(Boolean).join('\n')
      : result.naturalResponse;

    return {
      ...result,
      intent: 'confirmation_required',
      naturalResponse,
      metadata: {
        ...result.metadata,
        confirmation: {
          id: confirmation.id,
          type: confirmation.type,
          status: confirmation.status,
          expiresAt: confirmation.expiresAt
        },
        confirmationFooter: confirmationPromptService.buildFooter(confirmation),
        totalTime: Date.now() - startTotal,
        ...(isPartialSuccess
          ? {
              completedTasks,
              pendingTasks,
              partialSuccess: {
                status: 'partial_success',
                completedCount: completedTasks.length,
                pendingCount: pendingTasks.length,
                pendingReason: 'confirmation_required'
              }
            }
          : {})
      }
    };
  }

  private isStrongOrchestrationSkillInput(text: string): boolean {
    const signal = skillSignalService.detect(text);
    const signalSkill = signal.recommendedSkill
      ? skillsRegistry.getSkillBySlug(signal.recommendedSkill)
      : null;

    if (signal.hasStrongSignal && signalSkill && this.isOrchestrationSkill(signalSkill)) {
      return true;
    }

    return skillsRegistry
      .getAllSkills({ includeHidden: false })
      .some(skill => this.isOrchestrationSkill(skill) && isExplicitSkillCommandText(text, skill));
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

  private async captureAutomationClarificationIfNeeded(
    input: PipelineInput,
    result: PipelineResult
  ): Promise<PipelineResult> {
    const automationResult = this.extractAutomationResult(result.apiResult);
    if (!automationResult || automationResult.kind !== 'automation_clarification_required') {
      return result;
    }

    const skill = skillsRegistry.getSkillBySlug('automation_manager');
    const params = skill ? normalizeSkillParamsToToolParams(skill.paramSchema) : [];
    const missing = this.normalizeAutomationMissingParams(automationResult.missing || []);
    const collectedParams = this.extractAutomationCollectedParams(automationResult.job);
    const originalPlan = (result.metadata?.activePlan || result.metadata?.originalPlan || {
      mode: 'single_step',
      chat: false,
      tasks: [
        {
          id: '1',
          resource: 'skill',
          key: 'automation_manager',
          depends_on: []
        }
      ]
    }) as any;
    const executedTasks = Array.isArray(result.metadata?.executedTasksDetails)
      ? result.metadata.executedTasksDetails
      : [];
    const pendingTasks = (originalPlan.tasks || [])
      .filter((task: any) => task.resource === 'skill' && task.key === 'automation_manager')
      .map((task: any) => ({
        id: task.id,
        resource: task.resource,
        key: task.key,
        status: 'pending_slot',
        missing
      }));
    const completedTasks = executedTasks
      .filter((task: any) => !(task.resource === 'skill' && task.key === 'automation_manager'))
      .map((task: any) => ({
        id: task.id,
        resource: task.resource,
        key: task.key,
        status: 'completed'
      }));

    await conversationStateService.set(input.user_id, input.app_name, {
      intentSlugs: ['automation_manager'],
      missingResourceParams: [
        {
          resource: 'skill',
          key: 'automation_manager',
          name: 'Automation Manager',
          missing,
          params
        }
      ],
      collectedParams,
      lastUserMessage: input.text,
      originalPlan
    });

    appLogger.info('[Pipeline] Automation clarification stored as slot filling state', {
      userId: input.user_id,
      appName: input.app_name,
      missing,
      collectedParamKeys: Object.keys(collectedParams),
      completedTaskCount: completedTasks.length,
      pendingTaskCount: pendingTasks.length
    });

    const question = automationClarificationService.buildQuestion(missing, collectedParams);
    const fallbackBody = 'Saya sudah menangkap automation yang ingin dibuat. Tinggal satu detail lagi.';
    const isPartialSuccess = completedTasks.length > 0 && pendingTasks.length > 0;
    // Status partial EKSPLISIT: bagian SELESAI sudah dideskripsikan naturalizer (result.naturalResponse,
    // kini bersih dari ocehan reminder karena objek pending di-strip sebelum naturalisasi). Tambah baris
    // PENDING yang jujur & ringkas: apa yang masih kurang. Hindari double-mention.
    const partialStatusMessage = isPartialSuccess
      ? [
          result.naturalResponse?.trim() || '',
          '',
          `Untuk membuat reminder-nya, saya masih butuh detailnya: ${question}`
        ].filter(Boolean).join('\n')
      : result.naturalResponse?.trim() || fallbackBody;

    return {
      ...result,
      intent: 'slot_filling',
      naturalResponse: partialStatusMessage,
      metadata: {
        ...result.metadata,
        slotFillingFooter: buildSlotFillingFooter(question),
        missingResourceParams: [
          {
            resource: 'skill',
            key: 'automation_manager',
            name: 'Automation Manager',
            missing,
            params
          }
        ],
        collectedParams,
        originalPlan,
        completedTasks,
        pendingTasks,
        partialSuccess: isPartialSuccess
          ? {
              status: 'partial_success',
              completedCount: completedTasks.length,
              pendingCount: pendingTasks.length,
              pendingReason: 'slot_filling_required'
            }
          : undefined
      }
    };
  }

  private normalizeAutomationMissingParams(missing: string[]): string[] {
    const normalized = new Set<string>();
    for (const item of missing) {
      if (item === 'time' || item === 'date') {
        normalized.add('schedule');
      } else {
        normalized.add(item);
      }
    }
    return [...normalized];
  }

  private extractAutomationCollectedParams(job: any): Record<string, unknown> {
    const collected: Record<string, unknown> = {};
    if (!job || typeof job !== 'object') return collected;

    if (job.type) collected.automation_type = job.type;
    if (job.goal && !isGenericAutomationGoal(job.goal)) collected.goal = job.goal;
    if ((job.trigger?.runAt || job.trigger?.cron) && job.trigger?.sourceText) {
      collected.schedule = job.trigger.sourceText;
    }
    if (job.condition?.sourceText) {
      collected.condition = job.condition.sourceText;
    } else if (job.condition?.expression) {
      collected.condition = job.condition.expression;
    }
    if (job.notification?.target) collected.notification_target = job.notification.target;

    return collected;
  }

  private extractAutomationResult(apiResult: unknown): any | null {
    if (!apiResult || typeof apiResult !== 'object') return null;
    const record = apiResult as Record<string, any>;
    if (record.automation_manager) return record.automation_manager;
    if (record.kind && String(record.kind).startsWith('automation_')) return record;
    if (record.kind === 'confirmation_required') return record;
    for (const value of Object.values(record)) {
      const nested = this.extractAutomationResult(value);
      if (nested) return nested;
    }
    return null;
  }

  // ============================================================
  // PRE-STAGE 3.1 — CONTINUATION EXECUTION (Uses ContinuationStage)
  // // ============================================================
  // private async executeContinuation(
  //   input: PipelineInput,
  //   activeIntent: string,
  //   agent: Agent,
  //   continuationResult: ContinuationResult,
  //   startTotal: number
  // ): Promise<PipelineResult | null> {
  //   const continuationStage = this.getContinuationStage();
  //   const result = await continuationStage.executeContinuationSkill(
  //     input,
  //     activeIntent,
  //     agent,
  //     continuationResult,
  //     startTotal
  //   );

  //   // ✅ FIX #1: Handle continuation fallback/error by re-routing to main pipeline
  //   if (result.intent === 'continuation_fallback' || result.intent === 'continuation_error') {
  //     appLogger.info('[PipelineService] Continuation returned fallback/error', {
  //       intent: result.intent,
  //       userId: input.user_id,
  //       appName: input.app_name
  //     });

  //     // Re-execute via main pipeline (this will update episodic memory, working memory, etc.)
  //     return null;
  //   }

  //   return result;
  // }

  private buildClarifiedQuery(originalText: string, clarificationAnswer: string): string {
    const original = String(originalText || '').trim();
    const answer = String(clarificationAnswer || '').trim();

    if (!original) return answer;
    if (!answer) return original;

    return `${original}. Klarifikasi user: ${answer}`;
  }

  private async resolveUserCorrectionIfAny(
    input: PipelineInput,
    workingMemory: WorkingMemoryData | null,
    startTotal: number
  ): Promise<PipelineResult | null> {
    const correction = correctionStateService.detect(input, workingMemory);
    if (!correction.isCorrection) return null;

    appLogger.info('[Pipeline] User correction detected', {
      userId: input.user_id,
      appName: input.app_name,
      action: correction.action,
      reason: correction.reason,
      hasRewrite: !!correction.rewrittenText,
      previousActiveIntent: workingMemory?.activeIntent,
      previousActiveTool: workingMemory?.activeTool,
      previousActiveSkill: workingMemory?.activeSkill
    });

    await workingMemoryService.update(input.user_id, input.app_name, {
      activeOffer: null,
      ...(correction.clearActiveContext ? { activeContext: null } : {}),
      metadata: {
        correction: {
          originalText: input.text,
          rewrittenText: correction.rewrittenText,
          action: correction.action,
          reason: correction.reason,
          previousActiveIntent: workingMemory?.activeIntent,
          previousActiveTool: workingMemory?.activeTool,
          previousActiveSkill: workingMemory?.activeSkill,
          updatedAt: Date.now()
        }
      }
    });

    if (correction.action === 'rewrite' && correction.rewrittenText) {
      return await this.run({
        ...input,
        text: correction.rewrittenText,
        attributes: {
          ...(input.attributes || {}),
          correctionHandled: true,
          correctionOriginalText: input.text
        }
      });
    }

    return PipelineFormatter.buildEarly({
      intent: 'correction_clarification',
      score: 1,
      message: correction.clarificationQuestion || 'Baik, bagian mana yang ingin dikoreksi? Tulis maksud yang benar agar saya proses ulang.'
    }, startTotal);
  }

  private shouldTreatAsNewTopicDuringClarification(text: string, clarificationQuestion?: string): boolean {
    const normalized = String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!normalized) return false;

    const tokenCount = normalized.split(/\s+/).filter(Boolean).length;
    if (tokenCount <= 3) return false;

    const question = String(clarificationQuestion || '').toLowerCase();
    const isComparisonClarification = /membandingkan|periode pembanding|comparison|baseline/i.test(question);

    if (isComparisonClarification && /\b(kemarin|besok|hari ini|minggu lalu|bulan lalu|tanggal|periode|vs|dengan)\b/i.test(normalized)) {
      return false;
    }

    return /\b(jam berapa|sekarang di|cek|lihat|tampilkan|buat|buatkan|ingatkan|siapa|apa email|apa yang saya tanyakan|riwayat percakapan|bagaimana jika|jelaskan)\b/i.test(normalized);
  }

  private withUserProfileContext(
    input: PipelineInput,
    userProfileContext: unknown
  ): PipelineInput {
    if (!userProfileContext) return input;
    return {
      ...input,
      attributes: {
        ...(input.attributes || {}),
        userProfileContext
      }
    };
  }

  private async executeAcceptedOffer(
    input: PipelineInput,
    agent: Agent,
    plan: any,
    params: Record<string, unknown>,
    offer: any,
    startTotal: number
  ): Promise<PipelineResult> {
    const safety = actionSafetyService.isOfferAllowedToExecute(offer);
    appLogger.info('[Pipeline] Accepted offer safety assessment', {
      userId: input.user_id,
      appName: input.app_name,
      activeOfferId: offer?.id,
      offerType: offer?.type,
      riskLevel: safety.assessment.riskLevel,
      requiresConfirmation: safety.assessment.requiresConfirmation,
      declaredConfirmation: offer?.safety?.requiresConfirmation === true,
      reason: safety.assessment.reason
    });

    if (!safety.allowed) {
      await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'rejected');
      return PipelineFormatter.buildEarly({
        intent: 'action_safety_blocked',
        score: 1,
        message: safety.message || 'Aksi ini membutuhkan konfirmasi eksplisit sebelum bisa dijalankan.'
      }, startTotal);
    }

    appLogger.info('[Pipeline] Executing accepted offer', {
      userId: input.user_id,
      appName: input.app_name,
      activeOfferId: offer?.id,
      offerType: offer?.type,
      expectedAnswer: offer?.expectedAnswer,
      selectedTarget: this.summarizeOfferTargetForLog(offer?.target),
      planTasks: (plan?.tasks || []).map((task: any) => ({
        id: task.id,
        resource: task.resource,
        key: task.key
      })),
      paramSummary: this.summarizeParamsForLog(params)
    });

    const executionResult = await this.getExecutionStage().execute(
      plan,
      input,
      params,
      {
        cacheResults: true,
        userId: input.user_id,
        appName: input.app_name
      }
    );

    // Strip non-meaningful results before passing to LLM — otherwise it hallucinates.
    // null/undefined = tool returned nothing; {error:...} = task failed explicitly;
    // {} / [] = tool ran but found no data (e.g. wrong params, empty API response).
    const isErrorValue = (v: unknown): boolean =>
      typeof v === 'object' && v !== null && 'error' in (v as Record<string, unknown>);

    // Also catches {key: undefined} — Object.entries preserves undefined values but
    // JSON.stringify drops them, making the object serialize to {} and fool the LLM.
    const isEmptyContainer = (v: unknown): boolean => {
      if (Array.isArray(v)) return v.length === 0;
      if (typeof v !== 'object' || v === null) return false;
      const entries = Object.entries(v as object);
      return entries.length === 0 || entries.every(([, val]) => val == null);
    };

    const validResults = Object.fromEntries(
      Object.entries(executionResult.results).filter(
        ([, v]) => v != null && !isErrorValue(v) && !isEmptyContainer(v)
      )
    );

    const hasFailed = executionResult.metrics.failedTasks > 0;
    const isEmptyExecution = Object.keys(validResults).length === 0;

    let naturalResponse: string;
    if (isEmptyExecution) {
      // Diagnostik #1: kalau replay menghasilkan kosong, catat plan+params+raw results agar
      // akar "replay returns empty" bisa dilacak (params trace tak lengkap / tool tak ada / dll).
      appLogger.warn('[Pipeline] Replay execution produced no usable data', {
        userId: input.user_id,
        appName: input.app_name,
        offerType: offer?.type,
        activeOfferId: offer?.id,
        expectedAnswer: offer?.expectedAnswer,
        targetResource: offer?.target?.resource,
        targetKey: offer?.target?.key,
        selectedTarget: this.summarizeOfferTargetForLog(offer?.target),
        paramSummary: this.summarizeParamsForLog(params),
        planTasks: (plan?.tasks || []).map((t: any) => ({ resource: t.resource, key: t.key })),
        rawResultKeys: Object.keys(executionResult.results || {}),
        rawResults: this.summarizeForLog(executionResult.results),
        failedTasks: executionResult.metrics.failedTasks
      });

      // Hasil rerun kosong/gagal → JANGAN naturalisasi. LLM cenderung mengabaikan sentinel
      // dan mengecho chat history (jadi sampah seperti "Apa yang saya tanyakan hari ini? 2").
      // Kembalikan pesan deterministik & jujur.
      naturalResponse = hasFailed
        ? 'Maaf, saya gagal menjalankan ulang task itu. Coba lagi sebentar lagi, ya.'
        : 'Saya sudah mencoba menjalankan ulang task itu, tapi belum ada data yang bisa ditampilkan saat ini. Silakan tulis ulang permintaannya kalau mau saya coba lagi.';
    } else {
      const naturalizationInput: PipelineInput = {
        ...input,
        text: offer.label || offer.suggestedText || input.text,
        chat_history: []
      };

      naturalResponse = await this.getNaturalizationStage().execute(
        validResults,
        naturalizationInput,
        agent,
        {
          streamContext: input.streamContext,
          contextCache: {
            entities: params,
            originalQuery: offer.label || offer.suggestedText || input.text
          }
        }
      );
    }

    await this.getWorkingMemoryUpdater().update(input.user_id, input.app_name, {
      type: 'plan',
      apiResults: executionResult.results,
      plan,
      params,
      activeIntent: `offer:${offer.type}`,
      activeTool: plan.tasks?.find((task: any) => task.resource === 'tool')?.key || null,
      activeSkill: plan.tasks?.find((task: any) => task.resource === 'skill')?.key || null
    });

    return {
      intent: `offer:${offer.type}`,
      score: offer.confidence || 1,
      apiResult: executionResult.results,
      naturalResponse,
      metadata: {
        totalTime: Date.now() - startTotal,
        // executedTasks: executionResult.metrics.executedTasks,
        // totalTasks: executionResult.metrics.totalTasks,
        // executedTasksDetails: executionResult.metrics.executedTasksDetails || [],
        // activePlan: plan,
        // resolvedParams: params,
        // acceptedOffer: offer
      }
    };
  }

  /** Input angka bare ("1".."99") — kandidat pilihan offer yang sudah stale bila tak ada active offer. */
  private isBareSelectionNumber(text: string): boolean {
    return /^\s*\d{1,2}\s*$/.test(String(text || ''));
  }

  /** Ringkas objek untuk log (truncate agar tidak membanjiri). */
  private summarizeForLog(value: unknown, maxLength = 600): string {
    try {
      const json = JSON.stringify(value);
      if (!json) return String(value);
      return json.length > maxLength ? `${json.slice(0, maxLength)}…[truncated]` : json;
    } catch {
      return '[unserializable]';
    }
  }

  private summarizeOfferTargetForLog(target: any): Record<string, unknown> | null {
    if (!target || typeof target !== 'object') return null;
    return {
      resource: target.resource,
      key: target.key,
      hasParamsPatch: !!target.paramsPatch,
      paramsPatchKeys: target.paramsPatch && typeof target.paramsPatch === 'object'
        ? Object.keys(target.paramsPatch)
        : [],
      inheritParams: target.inheritParams === true,
      dependsOnLastResult: target.dependsOnLastResult === true,
      clearParams: Array.isArray(target.clearParams) ? target.clearParams : []
    };
  }

  private summarizeParamsForLog(params: Record<string, unknown>): Record<string, unknown> {
    const entries = Object.entries(params || {});
    const sensitive = /(password|token|secret|key|authorization|cookie|session|credential|api[_-]?key)/i;
    return {
      keys: entries.map(([key]) => key),
      keyCount: entries.length,
      redacted: Object.fromEntries(
        entries.map(([key, value]) => [
          key,
          sensitive.test(key) ? '[redacted]' : this.summarizeParamValueForLog(value)
        ])
      )
    };
  }

  private summarizeParamValueForLog(value: unknown): unknown {
    if (value == null) return value;
    if (typeof value === 'string') return value.length > 80 ? `${value.slice(0, 77)}...` : value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (Array.isArray(value)) return { type: 'array', count: value.length };
    if (typeof value === 'object') {
      const keys = Object.keys(value as Record<string, unknown>);
      return { type: 'object', keys: keys.slice(0, 12), keyCount: keys.length };
    }
    return typeof value;
  }

  private async resolveActiveOfferIfAny(
    input: PipelineInput,
    agent: Agent,
    workingMemory: WorkingMemoryData | null,
    startTotal: number
  ): Promise<PipelineResult | null> {
    // #2 Validasi offerId: klik tombol clarification menyertakan `selectedOfferId` (UI). Pilihan
    // hanya boleh ter-resolve ke offer YANG SAMA dengan yang ditampilkan. Kalau offer sudah
    // berganti/hilang (stale click), JANGAN misresolve ke offer lain — beri pesan jujur.
    // Ketik manual (tanpa selectedOfferId) tidak terpengaruh → tetap backward-compatible.
    const selectedOfferId = typeof input.attributes?.selectedOfferId === 'string'
      ? input.attributes.selectedOfferId
      : undefined;
    if (selectedOfferId) {
      const activeId = workingMemory?.activeOffer?.status === 'active' &&
        workingMemory.activeOffer.expiresAt > Date.now()
        ? workingMemory.activeOffer.id
        : undefined;
      if (!activeId || activeId !== selectedOfferId) {
        appLogger.info('[Pipeline] Stale clarification selection rejected (offerId mismatch)', {
          userId: input.user_id,
          appName: input.app_name,
          selectedOfferId,
          activeOfferId: activeId || null
        });
        return PipelineFormatter.buildEarly({
          intent: 'clarification',
          score: 1,
          message: 'Pilihan itu berasal dari tawaran yang sudah tidak aktif. Silakan kirim ulang permintaannya untuk memilih lagi, ya.'
        }, startTotal);
      }
    }

    if (
      workingMemory?.activeOffer?.status === 'active' &&
      workingMemory.activeOffer.expiresAt <= Date.now()
    ) {
      await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'expired');
      appLogger.info('[Pipeline] Active offer expired, continuing normal pipeline', {
        userId: input.user_id,
        appName: input.app_name,
        offerType: workingMemory.activeOffer.type
      });
      return null;
    }

    const offerResolution = await this.getOfferResolver().resolve(input, workingMemory);
    if (!offerResolution.isOfferResponse) {
      if (workingMemory?.activeOffer?.status === 'active' && offerResolution.shouldClearOffer === true) {
        await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'cleared');
        appLogger.info('[Pipeline] Active offer ignored by new user intent, clearing offer', {
          userId: input.user_id,
          appName: input.app_name,
          offerType: workingMemory.activeOffer.type
        });
      }
      return null;
    }

    appLogger.info('[Pipeline] Active offer response detected', {
      userId: input.user_id,
      appName: input.app_name,
      accepted: offerResolution.accepted,
      activeOfferId: offerResolution.offer?.id,
      offerType: offerResolution.offer?.type,
      offerStatus: offerResolution.offer?.status,
      expectedAnswer: offerResolution.offer?.expectedAnswer,
      selectedTarget: this.summarizeOfferTargetForLog(offerResolution.offer?.target),
      paramKeys: Object.keys(offerResolution.params || {}),
      shouldExecute: offerResolution.shouldExecute
    });

    if (offerResolution.accepted && offerResolution.shouldExecute && offerResolution.plan) {
      await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'accepted');
      return await this.executeAcceptedOffer(
        input,
        agent,
        offerResolution.plan,
        offerResolution.params || {},
        offerResolution.offer!,
        startTotal
      );
    } else if (offerResolution.accepted && !offerResolution.shouldExecute && offerResolution.message) {
      if (offerResolution.offer) {
        await workingMemoryService.setActiveOffer(input.user_id, input.app_name, offerResolution.offer);
      }
      // Offer select yang masih aktif (mis. reveal daftar) → lampirkan clarificationOptions
      // agar UI bisa render tombol. buildClarificationOptionsFromOffer return null utk boolean.
      const clarificationOptions = buildClarificationOptionsFromOffer(offerResolution.offer);
      return this.buildEarlyStreamingResponse(input, {
        intent: 'active_offer',
        score: offerResolution.offer?.confidence || 1,
        message: offerResolution.message,
        ...(clarificationOptions ? { metadata: { clarificationOptions } } : {})
      }, startTotal);
    } else if (!offerResolution.accepted && offerResolution.message && offerResolution.offer?.expectedAnswer === 'select' && offerResolution.keepOfferActive === true) {
      // Reveal daftar / nomor di luar jangkauan — offer tetap aktif, reprompt + options UI.
      const clarificationOptions = buildClarificationOptionsFromOffer(offerResolution.offer);
      return this.buildEarlyStreamingResponse(input, {
        intent: 'active_offer',
        score: offerResolution.offer?.confidence || 1,
        message: offerResolution.message,
        ...(clarificationOptions ? { metadata: { clarificationOptions } } : {})
      }, startTotal);
    } else {
      await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'rejected');
    }

    const naturalResponse = await this.getNaturalizationStage().execute(
      {
        active_offer: {
          status: 'rejected',
          message: offerResolution.message || 'Oke, saya batalkan tawaran sebelumnya. Tidak ada aksi yang saya jalankan.',
          outcome: 'active offer cancelled by user',
          actionExecuted: false,
          recommendation: {
            messageHints: [
              'Sampaikan bahwa tawaran/proses sebelumnya sudah dibatalkan.',
              'Tegaskan dengan singkat bahwa tidak ada aksi yang dijalankan.',
              'Gunakan nada natural dan ringan, jangan terdengar seperti status sistem.',
              'Jangan membuat offer atau pilihan lanjutan baru.'
            ]
          }
        }
      },
      input,
      agent,
      {
        streamContext: input.streamContext,
        contextCache: {
          originalQuery: input.text
        }
      }
    );

    return PipelineFormatter.buildEarly({
      intent: 'offer_rejected',
      score: 1,
      message: naturalResponse || offerResolution.message || 'Oke, tawaran sebelumnya sudah saya batalkan. Tidak ada aksi yang saya jalankan.'
    }, startTotal);
  }

  private buildEarlyStreamingResponse(
    input: PipelineInput,
    decision: { intent: string; score: number; message: string; apiResult?: unknown; metadata?: Partial<PipelineResult['metadata']> },
    startTotal: number
  ): PipelineResult {
    if (input.streamContext?.stream && decision.message) {
      input.streamContext.emit({ type: 'token', text: decision.message });
    }
    return PipelineFormatter.buildEarly(decision, startTotal);
  }

  private async buildCancelNoopMessage(input: PipelineInput): Promise<string> {
    const recentCancelCount = (input.chat_history || [])
      .filter(item => item.role === 'user' && isCancellationText(item.content))
      .length;
    const hasHistory = (input.chat_history || []).length > 0;

    const userName = await resolveDisplayName(input);

    return buildCancelNoopVariants({
      name: userName,
      hasHistory,
      retryCount: recentCancelCount,
    });
  }
}

export const pipelineService = new PipelineService();

import { generalChatService } from '../../generalChat.service';
import { episodicMemoryService } from '../../memories/episodic-memory.service';
import { workingMemoryService } from '../../memories/workingMemory.service';
import { userProfileService } from '../../user-profile.service';
import { WorkingMemoryUpdater } from '../memory/working-memory-updater';
import { PipelineFormatter } from '../../../utils/pipeline-formatter.util';
import { withTimeout } from '../../../utils/async-helpers.util';
import { toolResultCache } from '../../memories/toolResultCache.service';
import type { PipelineInput, PipelineResult } from '../../../types';
import type { Agent } from '../../../types/agent.types';
import type { ContextCache } from './types/context-cache';

// 15s terlalu pendek: respons chat panjang (mis. review kode/dokumen) di model besar (qwen3.6-27b)
// bisa makan 25–30s. Karena `withTimeout` TIDAK membatalkan promise LLM, timeout yang menyalak saat
// token MASIH mengalir lewat onToken membuat stream "render lalu error lalu re-render" di UI.
// Selaraskan dengan NATURALIZATION_TIMEOUT (40s) + margin agar respons panjang selesai utuh.
const DEFAULT_TIMEOUT = 120000;

// ============================================================
// ChatStage
// ============================================================

/**
 * ChatStage - Handles pure chat conversations
 * 
 * Responsibilities:
 * - Call generalChatService for AI response
 * - Update episodic memory with conversation
 * - Update working memory to clear workflow context
 * - Return formatted PipelineResult
 */
export class ChatStage {
  private workingMemoryUpdater: WorkingMemoryUpdater;

  constructor() {
    this.workingMemoryUpdater = new WorkingMemoryUpdater();
  }

  /**
   * Execute pure chat flow
   *
   * @param input - Pipeline input with user query
   * @param agent - Agent context for LLM
   * @param startTotal - Start time for metrics
   * @param options - Optional context cache from previous execution
   * @returns PipelineResult with chat response
   */
  async execute(
    input: PipelineInput,
    agent: Agent,
    startTotal: number,
    options?: { contextCache?: ContextCache }
  ): Promise<PipelineResult> {
    try {
      // 1. Fetch cached tool results for context
      const sessionKey = `${input.user_id}:${input.app_name}`;
      const cachedData = await toolResultCache.get(sessionKey, undefined, { skipRedis: false });

      // ✅ PHASE 1: Fetch recent episodic memories for long-term context
      const recentContext = await episodicMemoryService.getRecentContext(
        input.user_id,
        input.app_name,
        3  // limit
      );


      // ✅ PHASE 2: Fetch working memory for current context
      const workingMemory = await workingMemoryService.get(input.user_id, input.app_name);


      // Build enhanced context with cached tool results AND episodic memories AND working memory
      const enhancedContextCache: ContextCache = {
        ...options?.contextCache,
        previousToolResults: (cachedData?.result as Record<string, unknown>) || options?.contextCache?.previousToolResults,
        cachedToolSlug: cachedData?.toolSlug,
        episodicMemories: recentContext ? [{  // ✅ ADD EPISODIC MEMORIES
          summary: recentContext,
          content: recentContext
        }] : undefined,
        workingMemory: workingMemory ? {  // ✅ ADD WORKING MEMORY
          activeIntent: workingMemory.activeIntent || undefined,
          activeEntities: workingMemory.activeEntities,
          activeTool: workingMemory.activeTool,
          continuationHints: workingMemory.continuationHints
        } : undefined,
        hasCachedContext: !!cachedData?.result || !!recentContext || !!workingMemory?.activeIntent,
        // C1: kapabilitas aktif (bertahan lewat general_chat) → Viper bisa menjelaskan dirinya.
        activeCapability: workingMemory?.activeCapability
          ? {
              type: workingMemory.activeCapability.type,
              key: workingMemory.activeCapability.key,
              identity: workingMemory.activeCapability.identity,
              didWhat: workingMemory.activeCapability.didWhat
            }
          : undefined
      };

      // ── Plan B: Proactive memory — DINONAKTIFKAN SEMENTARA ──────
      // Surfacing spontan dengan relevansi RECENCY-ONLY ternyata "nyeletuk random":
      // mengangkat thread rerunnable terbaru tanpa cek relevansi ke percakapan saat ini,
      // dan bahkan setelah dismissal ("tidak usah"). Net-mengganggu.
      // Akan diaktifkan kembali setelah relevansi sebenarnya dibangun (embedding/LLM scorer)
      // + gate dismissal. Proaktivitas yang baik kini user-driven (lihat active-capability
      // awareness: "apa lagi yang kamu tahu"). ProactiveMemoryService dipertahankan utk itu.

      // 2. Get AI response from general chat service (with enhanced context + user profile)
      const userProfileContext = await userProfileService.getContext(input.user_id, input.app_name).catch(() => null);

      // Streaming: general_chat juga distream (token = jawaban chat).
      const streamContext = input.streamContext;
      const onToken = streamContext?.stream
        ? (token: string) => streamContext.emit({ type: 'token', text: token })
        : undefined;
      if (streamContext?.stream) {
        streamContext.emit({ type: 'status', text: 'Menyusun jawaban...', stage: 'naturalization' });
      }

      const aiResponse = await withTimeout(
        generalChatService.handle(input, agent, enhancedContextCache, undefined, userProfileContext ?? undefined, onToken),
        DEFAULT_TIMEOUT,
        'generalChatService.handle'
      );

      // 4. Update working memory (clear workflow context)
      await this.workingMemoryUpdater.update(
        input.user_id,
        input.app_name,
        {
          type: 'chat',
          chatResponse: aiResponse,
          activeIntent: 'general_chat'
        }
      );

      // 5. Return formatted result
      return PipelineFormatter.buildEarly(
        {
          intent: 'general_chat',
          score: 1,
          message: aiResponse
        },
        startTotal
      );

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      
      // Fallback error response
      return PipelineFormatter.buildEarly(
        {
          intent: 'error',
          score: 0,
          message: 'Maaf, terjadi kesalahan saat memproses permintaan Anda.'
        },
        startTotal
      );
    }
  }
}

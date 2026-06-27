import { naturalizationService } from '../../naturalization.service';
import type { PipelineInput } from '../../../types';
import type { Agent } from '../../../types/agent.types';
import type { ContextCache } from './types/context-cache';
import { appLogger } from '../../../utils/logger.util';
import { withTimeout } from '../../../utils/async-helpers.util';
import { resolveDisplayName } from '../../../utils/user-display-name.util';
import { toNaturalizationDisplayResult } from '../../../utils/naturalization-display-result.util';

// Disamakan dengan wrapper pipeline-core (config.defaultTimeout = 40000ms). Naturalisasi
// "berat" (mis. memory_recall banyak item + prompt persona + temperature lebih tinggi) bisa
// melewati 15s; timeout dalam yang kecil-lah yang sebelumnya memotong duluan.
const NATURALIZATION_TIMEOUT = 40000;

// ============================================================
// Types
// ============================================================

export interface NaturalizationStageOptions {
  timeout?: number;
  contextCache?: ContextCache;
  /** Streaming token (opt-in): bila stream aktif, emit `token` per delta naturalization. */
  streamContext?: import('../../../types/chat-stream.types').PipelineStreamContext;
}

// ============================================================
// NaturalizationStage
// ============================================================

/**
 * NaturalizationStage - Converts API results to natural language
 * 
 * Responsibilities:
 * - Convert API result to natural language
 * - Use LLM for naturalization
 * - Handle different result types
 */
export class NaturalizationStage {
  /**
   * Execute naturalization
   * 
   * @param result - API execution result to naturalize
   * @param input - Original pipeline input
   * @param agent - Agent context
   * @param options - Optional configuration
   * @returns Natural language response string
   */
  async execute(
    result: unknown,
    input: PipelineInput,
    agent: Agent,
    options?: NaturalizationStageOptions
  ): Promise<string> {
    const timeout = options?.timeout ?? NATURALIZATION_TIMEOUT;

    try {
      const userName = await resolveDisplayName(input) || 'User';

      // Token streaming hanya bila stream aktif. Token = jawaban naturalization (footer/options
      // TIDAK distream — itu dirakit di response-contract & dikirim lewat final/contract).
      const streamContext = options?.streamContext;
      const onToken = streamContext?.stream
        ? (token: string) => streamContext.emit({ type: 'token', text: token })
        : undefined;

      const naturalResponse = await withTimeout(
        naturalizationService.naturalize(
          agent,
          result,
          input,
          userName,
          input.language || 'Indonesia',
          options?.contextCache,
          onToken
        ),
        timeout,
        'naturalizationService.naturalize'
      );

      appLogger.debug('NaturalizationStage: Response naturalized', {
        userId: input.user_id,
        appName: input.app_name,
        naturalResponse: naturalResponse
      });

      return naturalResponse;

    } catch (error) {
      appLogger.error('NaturalizationStage: Naturalization failed', {
        error: error instanceof Error ? error.message : error,
        userId: input.user_id,
        appName: input.app_name,
        inputSummary: {
          textLength: String(input.text || '').length,
          chatHistoryCount: input.chat_history?.length || 0,
          language: input.language || 'Indonesia'
        },
        resultSummary: this.summarizeResultForLog(result),
        contextSummary: this.summarizeContextForLog(options?.contextCache)
      });

      // Fallback: return raw result as string
      return this.fallbackNaturalization(result);
    }
  }

  /**
   * Fallback naturalization when LLM fails
   */
  private fallbackNaturalization(result: unknown): string {
    const displayResult = toNaturalizationDisplayResult(result);

    if (result === null || result === undefined) {
      return 'Tidak ada hasil untuk ditampilkan.';
    }

    if (typeof displayResult === 'string') {
      return displayResult;
    }

    if (typeof displayResult === 'number' || typeof displayResult === 'boolean') {
      return String(displayResult);
    }

    if (displayResult && typeof displayResult === 'object') {
      try {
        return JSON.stringify(displayResult, null, 2);
      } catch {
        return '[Object result]';
      }
    }

    return String(displayResult);
  }

  private summarizeResultForLog(result: unknown): unknown {
    const displayResult = toNaturalizationDisplayResult(result);
    if (displayResult == null) return displayResult;
    if (typeof displayResult !== 'object') return {
      type: typeof displayResult,
      preview: String(displayResult).slice(0, 160)
    };
    if (Array.isArray(displayResult)) return {
      type: 'array',
      count: displayResult.length
    };

    const record = displayResult as Record<string, unknown>;
    return {
      type: 'object',
      keys: Object.keys(record).slice(0, 20),
      keyCount: Object.keys(record).length
    };
  }

  private summarizeContextForLog(context?: ContextCache): unknown {
    if (!context) return undefined;
    return {
      hasEntities: !!context.entities,
      entityKeys: context.entities && typeof context.entities === 'object'
        ? Object.keys(context.entities as Record<string, unknown>)
        : [],
      hasOriginalQuery: !!context.originalQuery,
      confidenceTier: context.confidenceTier,
      failedTaskCount: context.failedTasks?.length || 0,
      hasWorkingMemory: !!context.workingMemory,
      hasPreviousToolResults: !!context.previousToolResults
    };
  }
}

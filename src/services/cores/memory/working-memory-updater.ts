import { workingMemoryService } from '../../memories/workingMemory.service';
import type { PlannerOutput } from '../../../types/planner.types';
import type { WorkingMemoryData } from '../../../types/working-memory.type';
import type { ContinuationIntent } from '../resolvers/continuation.resolver';
import { appLogger } from '../../../utils/logger.util';
import { buildActiveContextFromExecution } from '../../../utils/active-context-continuation.util';
import { skillsRegistry } from '../../skills-registry.service';
import type { ActiveCapability } from '../../../types/working-memory.type';

// ============================================================
// Types
// ============================================================

export interface WorkingMemoryPlanContext {
  type: 'plan';
  apiResults: Record<string, unknown>;
  params?: Record<string, unknown>;
  plan?: PlannerOutput;
  activeIntent?: string | null;
  activeTool?: string | null;  // NEW: Track active tool for continuation
  activeSkill?: string | null;
  activeKnowledge?: string | null;
  sourceText?: string;
}

export interface WorkingMemoryContinuationContext {
  type: 'continuation';
  apiResults?: Record<string, unknown>;
  intent: ContinuationIntent;
  activeIntent?: string | null;
}

export interface WorkingMemoryChatContext {
  type: 'chat';
  chatResponse: string;
  activeIntent?: string | null;
}

export interface WorkingMemoryAccessContext {
  type: 'access';
  clearActiveContext?: boolean;
}

export type WorkingMemoryUpdateContext =
  | WorkingMemoryPlanContext
  | WorkingMemoryContinuationContext
  | WorkingMemoryChatContext
  | WorkingMemoryAccessContext;

// ============================================================
// Working Memory Updater
// ============================================================

/**
 * WorkingMemoryUpdater - Handles all working memory update logic
 * 
 * Responsibilities:
 * - Infer workflow from tool slugs
 * - Extract entities from params
 * - Infer continuation hints from API results
 * - Update working memory for different contexts (plan, continuation, chat, access)
 */
export class WorkingMemoryUpdater {
  /**
   * Update working memory based on context type
   */
  async update(
    userId: string,
    appName: string,
    context: WorkingMemoryUpdateContext
  ): Promise<void> {
    try {
      const existing = await workingMemoryService.get(userId, appName);
      const updates = await this.buildUpdates(existing, context);

      if (Object.keys(updates).length > 0) {
        await workingMemoryService.update(userId, appName, updates);
      }
    } catch (error) {
      appLogger.error('[WorkingMemoryUpdater] Failed to update', {
        userId,
        appName,
        contextType: context.type,
        error: error instanceof Error ? error.message : 'Unknown error'
      });
      // Don't throw - WM update failure should not break the pipeline
    }
  }

  /**
   * Build updates object based on context
   */
  private async buildUpdates(
    existing: WorkingMemoryData | null,
    context: WorkingMemoryUpdateContext
  ): Promise<Partial<WorkingMemoryData>> {
    switch (context.type) {
      case 'plan':
        return this.buildPlanUpdates(existing, context);
      case 'continuation':
        return this.buildContinuationUpdates(existing, context);
      case 'chat':
        return this.buildChatUpdates(existing, context);
      case 'access':
        return this.buildAccessUpdates(existing, context);
      default:
        return {};
    }
  }

  // ============================================================
  // Plan Execution Updates
  // ============================================================

  private async buildPlanUpdates(
    existing: WorkingMemoryData | null,
    context: WorkingMemoryPlanContext
  ): Promise<Partial<WorkingMemoryData>> {
    const toolSlugs = context.plan?.tasks
      ? context.plan.tasks.filter(t => t.resource === 'tool').map(t => t.key)
      : Object.keys(context.apiResults);
    const skillSlugs = context.plan?.tasks
      ? context.plan.tasks.filter(t => t.resource === 'skill').map(t => t.key)
      : [];
    const knowledgeSlugs = context.plan?.tasks
      ? context.plan.tasks.filter(t => t.resource === 'knowledge').map(t => t.key)
      : [];

    const activeWorkflow = this.inferWorkflowFromTools(toolSlugs);
    // Only track activeTool when there is an actual tool task in the plan.
    // Skill-only executions must NOT overwrite a previously stored activeTool,
    // because the continuation resolver relies on activeTool to re-run the right tool.
    const hasToolExecution = toolSlugs.length > 0;
    const activeTool = hasToolExecution ? (context.activeTool || toolSlugs[0]) : undefined;
    const activeSkill = context.activeSkill || skillSlugs[0];
    const activeKnowledge = context.activeKnowledge || knowledgeSlugs[0];
    const activeEntities = this.extractEntitiesFromParams(context.params || {});
    const existingEntities = { ...(existing?.activeEntities || {}) };
    const shouldClearTemporalEntities = context.params?.__dateBlind === true;

    if (shouldClearTemporalEntities) {
      for (const key of this.getTemporalFilterKeys()) {
        delete existingEntities[key];
      }
    }

    const continuationHints = this.inferContinuationHints(context.apiResults);
    const mergedEntities = {
      ...existingEntities,
      ...activeEntities
    };
    const activeContext = buildActiveContextFromExecution({
      params: mergedEntities,
      activeTool,
      activeSkill,
      activeKnowledge,
      existing
    });

    // C1: Active capability descriptor — agar Viper sadar kapabilitas aktif & bisa
    // menjelaskan dirinya pada pertanyaan meta lintas-turn.
    const activeCapability = this.buildActiveCapability(
      { activeTool, activeSkill, activeKnowledge },
      context.activeIntent || existing?.activeIntent || undefined
    );

    // appLogger.info('[WorkingMemoryUpdater] Updated from plan execution', {
    //   activeWorkflow,
    //   activeTool,
    //   entitiesCount: Object.keys(activeEntities).length
    // });

    return {
      ...(context.activeIntent ? { activeIntent: context.activeIntent } : {}),
      ...(activeTool ? { activeTool } : {}),
      ...(activeSkill ? { activeSkill } : {}),
      ...(activeContext ? { activeContext } : {}),
      ...(activeCapability ? { activeCapability } : {}),
      ...(activeWorkflow ? { activeWorkflow } : {}),
      ...(context.plan ? { activePlan: context.plan } : {}),  // ✅ NEW: Store planner tasks
      activeEntities: mergedEntities,
      continuationHints: {
        ...continuationHints,
        lastToolSlug: activeTool,  // Store last tool slug for fallback
        lastSkillSlug: activeSkill
      },
      metadata: {
        ...existing?.metadata,
        lastAccessedAt: Date.now(),
        accessCount: (existing?.metadata?.accessCount || 0) + 1,
        lastExecution: {
          timestamp: Date.now(),
          sourceText: context.sourceText,
          results: context.apiResults,
          params: context.params || {},
          type: 'full_pipeline',
          plan: context.plan || null,
          planMode: context.plan?.mode || 'single_step'
        }
      }
    };
  }

  /**
   * C1: Bangun deskriptor kapabilitas dari resource utama (tool > skill > knowledge).
   * `identity` diambil dari description skill bila ada, agar Viper bisa menjelaskan
   * dirinya secara natural ("aku punya kemampuan mengingat profilmu").
   */
  private buildActiveCapability(
    resources: { activeTool?: string; activeSkill?: string; activeKnowledge?: string },
    activeIntent?: string
  ): ActiveCapability | null {
    const now = Date.now();
    if (resources.activeTool) {
      return {
        type: 'tool',
        key: resources.activeTool,
        identity: `kemampuan menjalankan tool "${this.humanizeSlug(resources.activeTool)}" untuk mengambil data terkini`,
        didWhat: activeIntent || undefined,
        updatedAt: now
      };
    }
    if (resources.activeSkill) {
      const skill = skillsRegistry.getSkillBySlug(resources.activeSkill);
      return {
        type: 'skill',
        key: resources.activeSkill,
        identity: skill?.description || `kemampuan ${this.humanizeSlug(resources.activeSkill)}`,
        didWhat: activeIntent || undefined,
        updatedAt: now
      };
    }
    if (resources.activeKnowledge) {
      return {
        type: 'knowledge',
        key: resources.activeKnowledge,
        identity: `kemampuan menjawab dari dokumen/pengetahuan "${this.humanizeSlug(resources.activeKnowledge)}"`,
        didWhat: activeIntent || undefined,
        updatedAt: now
      };
    }
    return null;
  }

  private humanizeSlug(slug: string): string {
    return String(slug || '').replace(/[_-]+/g, ' ').trim();
  }

  // ============================================================
  // Continuation Updates
  // ============================================================

  private async buildContinuationUpdates(
    existing: WorkingMemoryData | null,
    context: WorkingMemoryContinuationContext
  ): Promise<Partial<WorkingMemoryData>> {
    const mergedEntities = existing?.activeEntities || {};
    if (context.intent.extractedParams && Object.keys(context.intent.extractedParams).length > 0) {
      Object.assign(mergedEntities, context.intent.extractedParams);
    }

    const targetSkill = context.intent.targetSkill;
    const activeTool = existing?.activeTool || null;
    const activeSkill = targetSkill || existing?.activeSkill;
    const finalActiveIntent = context.activeIntent || existing?.activeIntent || `continuation:${context.intent.type}`;

    // appLogger.info('[WorkingMemoryUpdater] Updated from continuation', {
    //   continuationType: context.intent.type,
    //   targetSkill,
    //   activeTool: activeTool || 'none',
    //   activeSkill: activeSkill || 'none'
    // });

    return {
      activeEntities: mergedEntities,
      ...(activeTool ? { activeTool } : {}),
      ...(activeSkill ? { activeSkill } : {}),
      ...(finalActiveIntent ? { activeIntent: finalActiveIntent } : {}),
      continuationHints: context.intent.type === 'export'
        ? { ...existing?.continuationHints, canExport: false, canSummarize: true }
        : existing?.continuationHints,
      metadata: {
        ...existing?.metadata,
        lastAccessedAt: Date.now(),
        accessCount: (existing?.metadata?.accessCount || 0) + 1,
        lastExecution: {
          timestamp: Date.now(),
          results: context.apiResults || {},
          type: 'continuation',
          continuationType: context.intent.type,
          targetSkill
        }
      }
    };
  }

  // ============================================================
  // Chat Updates
  // ============================================================

  private async buildChatUpdates(
    existing: WorkingMemoryData | null,
    context: WorkingMemoryChatContext
  ): Promise<Partial<WorkingMemoryData>> {
    appLogger.debug('[WorkingMemoryUpdater] Updated for chat');

    return {
      activeIntent: context.activeIntent || 'general_chat',
      activeWorkflow: undefined,
      activeTool: undefined,
      continuationHints: {
        canExport: false,
        canSummarize: true,
        canModify: false,
        canCancel: false
      },
      metadata: {
        ...existing?.metadata,
        lastAccessedAt: Date.now(),
        accessCount: (existing?.metadata?.accessCount || 0) + 1,
        lastChatResponse: context.chatResponse
      }
    };
  }

  // ============================================================
  // Access Only Updates
  // ============================================================

  private async buildAccessUpdates(
    existing: WorkingMemoryData | null,
    context: WorkingMemoryAccessContext
  ): Promise<Partial<WorkingMemoryData>> {
    if (!existing) {
      return {};
    }

    const updates: Partial<WorkingMemoryData> = {
      metadata: {
        ...existing.metadata,
        lastAccessedAt: Date.now(),
        accessCount: (existing.metadata?.accessCount || 0) + 1
      }
    };

    if (context.clearActiveContext) {
      updates.activeContext = null;
      updates.activeCapability = null;  // C1: topik berganti → kapabilitas aktif tak lagi relevan
    }

    return updates;
  }

  // ============================================================
  // Private Helper Methods
  // ============================================================

  /**
   * Infer workflow from tool slugs
   */
  private inferWorkflowFromTools(toolSlugs: string[]): string | undefined {
    if (toolSlugs.length === 0) return undefined;

    const firstTool = toolSlugs[0];
    const parts = firstTool.split('_');

    if (parts.length > 1) {
      return parts.slice(0, -1).join('_');
    }

    return firstTool;
  }

  /**
   * Extract entities from params
   */
  private extractEntitiesFromParams(params: Record<string, unknown>): Record<string, unknown> {
    const entities: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(params)) {
      if (this.isMeaningfulParamValue(value)) {
        entities[key] = value;
      }
    }

    return entities;
  }

  private isMeaningfulParamValue(value: unknown): boolean {
    if (value === undefined || value === null) return false;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed !== '' && trimmed.toLowerCase() !== 'null' && trimmed.toLowerCase() !== 'undefined';
    }
    if (Array.isArray(value)) return value.length > 0;
    return true;
  }

  private getTemporalFilterKeys(): string[] {
    return [
      'date',
      'month',
      'year',
      'start_date',
      'end_date',
      'from_date',
      'to_date',
      'tanggal',
      'bulan',
      'tahun'
    ];
  }

  /**
   * Infer continuation hints from API results
   */
  private inferContinuationHints(apiResults: Record<string, unknown>): Record<string, boolean> {
    const hints: Record<string, boolean> = {
      canExport: false,
      canSummarize: false,
      canModify: false,
      canCancel: false
    };

    const hasDataResult = Object.values(apiResults).some(
      v => v && typeof v === 'object' && !('error' in (v as any))
    );

    if (hasDataResult) {
      hints.canExport = true;
      hints.canSummarize = true;
    }

    hints.canModify = true;
    hints.canCancel = true;

    return hints;
  }
}

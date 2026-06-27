// ============================================================
// PROACTIVE MEMORY SERVICE (Plan B)
// ============================================================
// Mengangkat satu thread lampau yang relevan/belum selesai sebagai
// TAWARAN sopan (Active Offer) — bukan menyisip jawaban, bukan memaksa.
// Surfacing hanya di "idle moment" (general_chat), dan dibatasi cooldown
// agar tidak mengganggu. Tanpa regex domain.
// ============================================================

import { randomUUID } from 'node:crypto';
import { episodicMemoryRepository } from '../../repositories/episodic-memory.repository';
import type { ActiveOffer } from '../../types/active-offer.types';
import type { EpisodicMemory } from '../../types/episodic-memory.types';
import { appLogger } from '../../utils/logger.util';

const OFFER_TTL_MS = 2 * 60 * 1000;
// Cooldown per (user:app:topic) — jangan menawarkan thread yang sama berulang.
const COOLDOWN_MS = 10 * 60 * 1000;
const RECENT_LOOKBACK = 8;

export interface ProactiveMemorySuggestInput {
  userId: string;
  appName: string;
  /** Topik yang sedang berjalan — jangan diangkat ulang (anti-redundan). */
  currentTopicKey?: string | null;
}

interface ExecutableTask {
  resource: 'tool' | 'skill';
  key: string;
  params: Record<string, unknown>;
}

class ProactiveMemoryService {
  private cooldown = new Map<string, number>(); // `${user}:${app}:${topicKey}` -> until(ms)

  /**
   * Cari satu thread lampau yang dapat dilanjutkan (rerunnable + punya taskPlan),
   * BUKAN topik yang sedang berjalan, dan belum baru-baru ini ditawarkan.
   * Mengembalikan ActiveOffer sopan, atau null bila tidak ada yang relevan.
   */
  async suggest(input: ProactiveMemorySuggestInput): Promise<ActiveOffer | null> {
    try {
      const memories = await episodicMemoryRepository.findByUserAndApp(
        input.userId,
        input.appName,
        RECENT_LOOKBACK
      );

      const now = Date.now();
      const candidate = memories.find(memory => {
        if (memory.rerunnable !== true || !memory.topicKey) return false;
        if (memory.topicKey === input.currentTopicKey) return false;
        const until = this.cooldown.get(this.cooldownKey(input, memory.topicKey));
        if (until && until > now) return false;
        return !!this.pickExecutableTask(memory);
      });

      if (!candidate || !candidate.topicKey) return null;

      const task = this.pickExecutableTask(candidate);
      if (!task) return null;

      const topic = candidate.topicLabel
        || (candidate.summary ? candidate.summary.slice(0, 60) : null)
        || task.key.replace(/_/g, ' ');

      // Tandai cooldown supaya tidak ditawarkan berulang.
      this.cooldown.set(this.cooldownKey(input, candidate.topicKey), now + COOLDOWN_MS);

      const offer: ActiveOffer = {
        id: `offer_${randomUUID()}`,
        status: 'active',
        type: 'rerun_memory_task',
        scope: 'global',
        createdFromText: topic,
        label: `Lanjutkan: ${topic}`,
        suggestedText: `Btw, soal "${topic}" yang sebelumnya — mau saya lanjutkan?`,
        reason: 'Ada pembahasan sebelumnya yang masih bisa dilanjutkan.',
        source: { resource: 'skill', key: 'proactive_memory' },
        target: {
          resource: task.resource,
          key: task.key,
          paramsPatch: task.params,
          inheritParams: false,
          dependsOnLastResult: false
        },
        expectedAnswer: 'boolean',
        confidence: 0.7,
        safety: { requiresConfirmation: false, sideEffectLevel: 'none' },
        expiresAt: now + OFFER_TTL_MS,
        createdAt: now
      };

      appLogger.info('[ProactiveMemory] Suggestion built', {
        userId: input.userId,
        appName: input.appName,
        topicKey: candidate.topicKey,
        target: task.key
      });
      return offer;
    } catch (error) {
      // Non-blocking: kegagalan proaktif TIDAK boleh mengganggu jawaban utama.
      appLogger.warn('[ProactiveMemory] suggest failed (non-blocking)', {
        error: error instanceof Error ? error.message : String(error)
      });
      return null;
    }
  }

  private cooldownKey(input: ProactiveMemorySuggestInput, topicKey: string): string {
    return `${input.userId}:${input.appName}:${topicKey}`;
  }

  /**
   * Ambil task tool/skill yang bisa dijalankan ulang dari taskPlan + params dari flowTrace.
   * Tool tanpa params tidak ditawarkan (replay tak bermakna).
   */
  private pickExecutableTask(memory: EpisodicMemory): ExecutableTask | null {
    const tasks = memory.taskPlan?.tasks || [];
    const task = tasks.find(t => t.resource === 'tool')
      || tasks.find(t => t.resource === 'skill' && t.key !== 'memory_recall' && t.key !== 'proactive_memory');

    if (!task?.key || (task.resource !== 'tool' && task.resource !== 'skill')) return null;

    const params: Record<string, unknown> = {};
    for (const trace of memory.flowTrace || []) {
      if (trace.key === task.key && trace.params && typeof trace.params === 'object') {
        Object.assign(params, trace.params);
      }
    }

    if (task.resource === 'tool' && Object.keys(params).length === 0) return null;

    return { resource: task.resource, key: task.key, params };
  }
}

export const proactiveMemoryService = new ProactiveMemoryService();

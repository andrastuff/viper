// ============================================================
// SkillRouter — Dynamic skill matching via registered triggers
// ============================================================
// Scores all registered skills against user text using their
// trigger phrases. LLM tiebreaker when top candidates are close.
// Returns the best SkillTarget or null if nothing matches well.
// ============================================================

import { skillsRegistry } from '../../skills-registry.service';
import { appLogger } from '../../../utils/logger.util';
import type { SkillTarget } from '../../../types/perception.types';
import type { WorkingMemoryData } from '../../../types/working-memory.type';

// Replay signals — deterministic, language-agnostic
const REPLAY_RE = /\b(jalankan ulang|run ulang|lakukan lagi|ulangi|rerun|execute again|jalanin lagi|coba lagi|eksekusi lagi|jalankan kembali)\b/i;

// Generic conditional triggers that only indicate automation when paired with domain+threshold
const WEAK_AUTOMATION_TRIGGERS = new Set(['kalau', 'jika', 'if', 'when', 'setiap']);

export interface SkillRouteCandidate {
  slug: string;
  name: string;
  confidence: number;
  matchedTriggers: string[];
  isReplay?: boolean;
}

export class SkillRouterService {
  /**
   * Score all registered skills against user text using their trigger phrases.
   * Returns the best match or null if no skill reaches the minimum threshold.
   */
  route(text: string, workingMemory?: WorkingMemoryData | null): SkillRouteCandidate | null {
    const normalized = this.normalize(text);
    const wordCount = normalized.split(/\s+/).length;

    const skills = skillsRegistry
      .getAllSkills({ includeHidden: false })
      .filter(skill => !skill.capabilities?.modeOnly);
    const candidates: SkillRouteCandidate[] = [];

    for (const skill of skills) {
      const triggers = skill.capabilities?.triggers ?? [];
      if (triggers.length === 0) continue;

      const matched = triggers.filter(t => this.containsPhrase(normalized, this.normalize(t)));
      if (matched.length === 0) continue;

      // automation_manager: kalau HANYA generic conditional token yang match
      // (kalau/jika/if/when/setiap), itu ambigu — jangan route deterministik di sini,
      // biarkan LLM classifier/planner yang memutuskan. Trigger spesifik (ingatkan,
      // reminder, jadwalkan, kalau melebihi, dst.) sudah cukup sebagai bukti automation.
      if (skill.slug === 'automation_manager') {
        const specificMatches = matched.filter(t => !WEAK_AUTOMATION_TRIGGERS.has(this.normalize(t)));
        if (specificMatches.length === 0) continue;
      }

      const confidence = this.computeConfidence(matched, triggers, wordCount, skill.capabilities?.priority ?? 5);

      candidates.push({
        slug: skill.slug,
        name: skill.name,
        confidence,
        matchedTriggers: matched.slice(0, 3)
      });
    }

    if (candidates.length === 0) return null;

    // Sort by confidence descending
    candidates.sort((a, b) => b.confidence - a.confidence);
    const best = candidates[0];

    if (best.confidence < 0.45) return null;

    // Replay signal for memory_recall
    if (best.slug === 'memory_recall' && REPLAY_RE.test(normalized)) {
      best.isReplay = true;
    }

    appLogger.debug('[SkillRouter] Best match', {
      slug: best.slug,
      confidence: best.confidence,
      matched: best.matchedTriggers,
      candidates: candidates.slice(0, 3).map(c => `${c.slug}:${c.confidence.toFixed(2)}`)
    });

    return best;
  }

  /**
   * Return top-N candidates for LLM disambiguation context.
   */
  topCandidates(text: string, n = 3): SkillRouteCandidate[] {
    const normalized = this.normalize(text);
    const wordCount = normalized.split(/\s+/).length;
    const skills = skillsRegistry
      .getAllSkills({ includeHidden: false })
      .filter(skill => !skill.capabilities?.modeOnly);
    const candidates: SkillRouteCandidate[] = [];

    for (const skill of skills) {
      const triggers = skill.capabilities?.triggers ?? [];
      const matched = triggers.filter(t => this.containsPhrase(normalized, this.normalize(t)));
      if (matched.length === 0) continue;

      candidates.push({
        slug: skill.slug,
        name: skill.name,
        confidence: this.computeConfidence(matched, triggers, wordCount, skill.capabilities?.priority ?? 5),
        matchedTriggers: matched.slice(0, 2)
      });
    }

    return candidates.sort((a, b) => b.confidence - a.confidence).slice(0, n);
  }

  // ============================================================
  // Helpers
  // ============================================================

  private computeConfidence(
    matched: string[],
    allTriggers: string[],
    queryWordCount: number,
    priority: number
  ): number {
    // Specificity: how well the best matched trigger covers the query
    // A 2-word trigger matching a 2-word query is near-perfect; a 1-word trigger in a 10-word query is weak.
    const bestMatchWords = matched.reduce((max, t) => Math.max(max, t.split(/\s+/).length), 1);
    const specificityRatio = Math.min(bestMatchWords / Math.max(queryWordCount, 1), 1.0);

    // Base: floor 0.30 + up to 0.40 from specificity
    const base = 0.30 + specificityRatio * 0.40;

    // Additional matched triggers bonus (each extra match adds signal)
    const multiMatchBonus = Math.min(matched.length - 1, 3) * 0.06;

    // Short query boost — fewer words → less ambiguity
    const lengthBoost = queryWordCount <= 4 ? 0.12 : queryWordCount <= 8 ? 0.04 : 0;

    // Skill priority boost — max +0.05
    const priorityBoost = ((priority - 1) / 9) * 0.05;

    // Strong exact-phrase boost — frasa trigger eksak yang PANJANG sangat spesifik &
    // hampir tak mungkin false-positive, jadi match seperti itu layak confidence tinggi
    // dan bisa di-route LANGSUNG tanpa perlu LLM classifier. Menggantikan guard hardcode
    // per-skill: cukup andalkan metadata trigger.
    const strongPhraseBoost =
      bestMatchWords >= 4 ? 0.28 :
      bestMatchWords === 3 ? 0.20 :
      bestMatchWords === 2 ? 0.10 : 0;

    return Math.min(0.97, base + multiMatchBonus + lengthBoost + priorityBoost + strongPhraseBoost);
  }

  private normalize(text: string): string {
    return String(text || '')
      .toLowerCase()
      .replace(/[\/_-]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private containsPhrase(text: string, phrase: string): boolean {
    if (!text || !phrase || phrase.length < 2) return false;
    if (phrase.includes(' ')) return text.includes(phrase);
    return new RegExp(`(^|\\s)${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i').test(text);
  }
}

export const skillRouter = new SkillRouterService();

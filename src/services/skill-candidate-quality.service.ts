// ============================================================
// SkillCandidateQualityService (Candidate Quality Layer — MVP)
// ============================================================
// Menilai kualitas kandidat skill secara GENERIK & metadata-driven (TANPA hardcode per-skill di
// service ini). Menggabungkan sinyal: understanding goal alignment (TERKUAT), trigger match,
// kemiripan contoh positif, penalti contoh negatif, requiredEvidence. Output top-3 + whyThis/whyNot
// + evidence — untuk diteruskan ke planner. Lihat skill-candidate-quality-layer-plan.md.
//
// Low-think: kemiripan contoh = leksikal (token overlap). Embedding menyusul (deep-think).
// ============================================================

import { skillsRegistry } from './skills-registry.service';
import type { InternalSkillMetadata } from '../types/internal-skill.types';
import type { UnderstandingFrame } from '../types/understanding.types';

export interface SkillCandidateQuality {
  slug: string;
  name: string;
  confidence: number;
  riskLevel: 'none' | 'read' | 'write' | 'external' | 'financial';
  requiresData: boolean;
  evidence: Array<{ source: string; value: string; score: number }>;
  whyThis: string[];
  whyNot: string[];
}

export interface SkillQualityInput {
  text: string;
  understanding?: UnderstandingFrame | null;
  /** Kandidat dari SkillRouter (sinyal trigger deterministik). */
  routerCandidates?: Array<{ slug: string; confidence: number; matchedTriggers?: string[] }>;
  /** Ringkasan state untuk requiredEvidence (mis. ada hasil tool sebelumnya). */
  evidenceState?: { hasPreviousResult?: boolean; activeSkill?: string };
  /** Daftar skill yang dinilai. Default: skillsRegistry (server). Untuk test, inject langsung. */
  skills?: InternalSkillMetadata[];
}

export interface SkillQualityResult {
  top: SkillCandidateQuality[];
  rejected: Array<{ slug: string; reason: string }>;
}

function normalize(text: string): string {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function tokens(text: string): Set<string> {
  return new Set(normalize(text).split(' ').filter(Boolean));
}

/** Kemiripan leksikal sederhana: overlap token contoh terhadap query (0..1). */
function lexicalOverlap(query: Set<string>, phrase: string): number {
  const p = [...tokens(phrase)];
  if (p.length === 0) return 0;
  const hit = p.filter(t => query.has(t)).length;
  return hit / p.length;
}

class SkillCandidateQualityService {
  /**
   * Hitung top-3 kandidat skill berkualitas. GENERIK: semua aturan berasal dari metadata skill.
   */
  evaluate(input: SkillQualityInput): SkillQualityResult {
    const queryTokens = tokens(input.text);
    const understandingGoal = input.understanding?.primaryGoal;
    const understandingSkillKey =
      input.understanding?.preferredResource?.type === 'skill'
        ? input.understanding.preferredResource.key
        : undefined;
    const routerBySlug = new Map((input.routerCandidates || []).map(c => [c.slug, c]));

    const skills = (input.skills ?? skillsRegistry.getAllSkills({ includeHidden: false }))
      .filter(s => !s.capabilities?.modeOnly);

    const scored: SkillCandidateQuality[] = [];
    const rejected: SkillQualityResult['rejected'] = [];

    for (const skill of skills) {
      const cap = skill.capabilities;
      const evidence: SkillCandidateQuality['evidence'] = [];
      const whyThis: string[] = [];
      const whyNot: string[] = [];
      let score = 0;

      // 1) Understanding goal alignment — sinyal TERKUAT (reasoner sudah memutuskan maksud).
      if (understandingGoal === 'run_skill' && understandingSkillKey === skill.slug) {
        score += 0.6;
        evidence.push({ source: 'understanding_goal', value: `run_skill→${skill.slug}`, score: 0.6 });
        whyThis.push('Understanding menilai maksud user adalah menjalankan skill ini.');
      }

      // 2) Trigger match (deterministik dari metadata; pakai skor SkillRouter bila ada).
      const triggers = cap?.triggers || [];
      const matchedTriggers = triggers.filter(t => normalize(input.text).includes(normalize(t)));
      const router = routerBySlug.get(skill.slug);
      if (matchedTriggers.length > 0 || router) {
        const triggerScore = Math.min(0.3, 0.12 * Math.max(matchedTriggers.length, router ? 1 : 0));
        score += triggerScore;
        evidence.push({ source: 'trigger', value: matchedTriggers.slice(0, 3).join('|') || 'router', score: triggerScore });
      }

      // 3) Kemiripan contoh positif (leksikal).
      const posBest = (cap?.examplesPositive || []).reduce((max, ex) => Math.max(max, lexicalOverlap(queryTokens, ex)), 0);
      if (posBest >= 0.5) {
        const exScore = Math.min(0.3, posBest * 0.3);
        score += exScore;
        evidence.push({ source: 'example', value: `positive~${posBest.toFixed(2)}`, score: exScore });
      }

      // 4) Penalti contoh negatif.
      const negBest = (cap?.examplesNegative || []).reduce((max, ex) => Math.max(max, lexicalOverlap(queryTokens, ex)), 0);
      if (negBest >= 0.6) {
        score -= 0.4;
        whyNot.push(`Mirip contoh negatif (~${negBest.toFixed(2)}).`);
      }

      // 5) requiredEvidence — cegah skill ber-data jalan tanpa bukti.
      const needsData = cap?.requiresData === true || (cap?.requiredEvidence || []).includes('previous_result');
      const explicitlyMentioned = matchedTriggers.length > 0 || understandingSkillKey === skill.slug;
      if (needsData && !input.evidenceState?.hasPreviousResult && !explicitlyMentioned) {
        rejected.push({ slug: skill.slug, reason: 'requiresData: tak ada hasil sebelumnya & tak disebut eksplisit.' });
        continue;
      }

      // 6) Active skill continuity — boost skill yang sedang aktif saat user mengirim
      // frasa pendek tanpa target baru (mis. "telusuri lebih dalam" setelah web_crawling).
      // Skor kecil agar tidak override sinyal understanding yang kuat.
      if (input.evidenceState?.activeSkill === skill.slug) {
        score += 0.2;
        evidence.push({ source: 'active_state', value: `continuing_${skill.slug}`, score: 0.2 });
        if (whyThis.length === 0) whyThis.push('User melanjutkan dari sesi skill yang sama.');
      }

      if (score <= 0) {
        if (whyNot.length) rejected.push({ slug: skill.slug, reason: whyNot[0] });
        continue;
      }

      const minConfidence = cap?.candidatePolicy?.minConfidence ?? 0;
      const confidence = Math.min(1, score);
      if (confidence < minConfidence) {
        rejected.push({ slug: skill.slug, reason: `confidence ${confidence.toFixed(2)} < minConfidence ${minConfidence}` });
        continue;
      }

      if (whyThis.length === 0 && cap?.whenToUse?.length) whyThis.push(cap.whenToUse[0]);
      if (whyNot.length === 0 && cap?.whenNotToUse?.length) whyNot.push(...cap.whenNotToUse.slice(0, 1));

      scored.push({
        slug: skill.slug,
        name: skill.name,
        confidence,
        riskLevel: cap?.riskLevel ?? (cap?.requiresData ? 'read' : 'none'),
        requiresData: cap?.requiresData === true,
        evidence,
        whyThis,
        whyNot
      });
    }

    scored.sort((a, b) => b.confidence - a.confidence);
    return { top: scored.slice(0, 3), rejected };
  }
}

export const skillCandidateQualityService = new SkillCandidateQualityService();

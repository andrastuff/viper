// ============================================================
// PerceptionLLMClassifier — LLM fallback for ambiguous frames
// ============================================================
// Called only when deterministic guards + SkillRouter cannot
// reach high confidence. Classifies frame type + optional skill.
// Cached per (query + context fingerprint), TTL 5 min.
// ============================================================

import { openAiService } from '../../llm/openAi.service';
import { ollamaService } from '../../llm/ollama.service';
import { config, isOpenAiProvider } from '../../../config';
import { agentRepository } from '../../../repositories/agent.repository';
import { skillsRegistry } from '../../skills-registry.service';
import { appLogger } from '../../../utils/logger.util';
import type { PerceptionFrame, PerceptionIntentType } from '../../../types/perception.types';
import type { WorkingMemoryData } from '../../../types/working-memory.type';
import type { SkillRouteCandidate } from '../stages/skill-router.service';
import type { DecomposedQuery } from '../../query-decomposition.service';

// ============================================================
// Cache
// ============================================================

interface CacheEntry { frame: PerceptionLLMResult; expiresAt: number }
const CACHE = new Map<string, CacheEntry>();
const CACHE_TTL = 5 * 60 * 1000;

// ============================================================
// Types
// ============================================================

export interface PerceptionLLMResult {
  type: PerceptionIntentType;
  skillSlug?: string;
  confidence: number;
  reasoning: string;
  isReplay?: boolean;
  automationKind?: 'reminder' | 'scheduled_workflow' | 'conditional_alert';
}

const SYSTEM_PROMPT = `Kamu adalah intent classifier untuk AI assistant bernama VIPER.
Jawab HANYA dengan JSON valid. Jangan tambah penjelasan di luar JSON.
Format: {"type": string, "skillSlug": string|null, "confidence": 0.0-1.0, "reasoning": "<max 10 kata>", "isReplay": bool|null, "automationKind": string|null}`;

// ============================================================
// Classifier
// ============================================================

export class PerceptionLLMClassifier {
  async classify(params: {
    text: string;
    appName: string;
    workingMemory?: WorkingMemoryData | null;
    decomposition?: DecomposedQuery;
    skillCandidates?: SkillRouteCandidate[];
  }): Promise<PerceptionLLMResult | null> {
    const cacheKey = this.buildCacheKey(params.text, params.workingMemory);
    const cached = CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      appLogger.debug('[PerceptionLLM] Cache hit', { cacheKey });
      return cached.frame as PerceptionLLMResult;
    }

    try {
      const agent = await agentRepository.findBySlug(params.appName);
      const provider = agent?.llmModel?.provider || config.default?.provider || 'ollama';
      const modelCode = config.alibaba.llmModel || config.ollama?.llmModel;

      const userPrompt = this.buildPrompt(params);

      const messages = [
        { role: 'system' as const, content: SYSTEM_PROMPT },
        { role: 'user' as const, content: userPrompt }
      ];

      const start = Date.now();
      let raw: string;
      if (isOpenAiProvider(provider)) {
        raw = await openAiService.chatMessage(messages, modelCode, { temperature: 0.1, num_predict: 80 });
      } else {
        raw = await ollamaService.chatMessage(messages, modelCode, { temperature: 0.1, num_predict: 80 });
      }

      appLogger.debug('[PerceptionLLM] Response', { durationMs: Date.now() - start, raw: raw.slice(0, 200) });

      const result = this.parseResponse(raw);
      if (result) {
        CACHE.set(cacheKey, { frame: result, expiresAt: Date.now() + CACHE_TTL });
      }
      return result;

    } catch (error) {
      appLogger.warn('[PerceptionLLM] Failed', { error: error instanceof Error ? error.message : error });
      return null;
    }
  }

  // ============================================================
  // Prompt builder
  // ============================================================

  private buildPrompt(params: {
    text: string;
    workingMemory?: WorkingMemoryData | null;
    skillCandidates?: SkillRouteCandidate[];
  }): string {
    const skills = skillsRegistry
      .getAllSkills({ includeHidden: false })
      .filter(skill => !skill.capabilities?.modeOnly)
      .map(s => `- ${s.slug}: ${s.description}`)
      .join('\n');

    // Mode-only skills: perception bisa lihat (agar tidak salah match ke skill lain),
    // tapi TIDAK bisa dieksekusi dari chat bebas (hanya via slash command).
    const modeOnlySkills = skillsRegistry
      .getAllSkills({ includeHidden: false })
      .filter(skill => skill.capabilities?.modeOnly)
      .map(s => {
        const cmd = s.capabilities?.requiredGodMode
          ? ` (akses: /${s.capabilities.requiredGodMode.replace(/_mode$/, '')})`
          : ' (mode-only)';
        return `- ${s.slug}: ${s.description}${cmd}`;
      })
      .join('\n');

    const activeContext = params.workingMemory
      ? [
          params.workingMemory.activeTool ? `Tool aktif: ${params.workingMemory.activeTool}` : null,
          params.workingMemory.activeSkill ? `Skill aktif: ${params.workingMemory.activeSkill}` : null,
          params.workingMemory.activeIntent ? `Intent terakhir: ${params.workingMemory.activeIntent}` : null,
        ].filter(Boolean).join(', ')
      : 'tidak ada';

    const candidatesHint = params.skillCandidates && params.skillCandidates.length > 0
      ? `\nSkill kandidat dari trigger matching: ${params.skillCandidates.map(c => `${c.slug}(${c.confidence.toFixed(2)})`).join(', ')}`
      : '';

    return `Query user: "${params.text}"
Konteks aktif: ${activeContext}${candidatesHint}

Skills tersedia:
${skills}
${modeOnlySkills ? `\nSkills mode-only (hanya via slash command, TIDAK bisa skill_request):\n${modeOnlySkills}` : ''}

TIPE FRAME:
- direct_task: Perintah operasional baru (ambil data, laporan, hitung)
- continuation: Lanjutan dari konteks sebelumnya (lebih detail, export, lanjut)
- comparison: Perbandingan dua hal ("bandingkan X dengan Y")
- offer_response: Jawaban ya/tidak untuk tawaran sistem
- general_chat: Percakapan ringan, sosial, tidak operasional
- skill_request: Permintaan yang cocok skill tertentu (isi skillSlug)

Panduan:
- Pertanyaan penjelasan tentang reminder/notifikasi yang sudah diterima -> general_chat atau knowledge/direct_task, BUKAN automation_manager
- "ingat", "history", "tadi", "sebelumnya" → skill_request + memory_recall
- "kalau X habis notif", "jadwalkan", "ingatkan" → skill_request + automation_manager
- "halo", "siapa kamu", "terima kasih" → general_chat atau skill_request + greeting
- "jalankan ulang", "coba lagi" → skill_request + memory_recall + isReplay: true
- Query data baru tanpa konteks → direct_task
- PENTING: Jika user bertanya TENTANG skill mode-only (cara mengakses, cara menggunakan),
  jawab general_chat. JANGAN pilih skillSlug mode-only. Skill mode-only hanya bisa
  diakses via slash command.

Jawab JSON satu baris:`;
  }

  // ============================================================
  // Response parser
  // ============================================================

  private parseResponse(raw: string): PerceptionLLMResult | null {
    try {
      const jsonMatch = raw.match(/\{[^}]+\}/);
      if (!jsonMatch) throw new Error('No JSON in response');
      const parsed = JSON.parse(jsonMatch[0]);

      const type = parsed.type as PerceptionIntentType;
      const validTypes: PerceptionIntentType[] = [
        'direct_task', 'continuation', 'comparison', 'offer_response', 'general_chat', 'skill_request'
      ];
      if (!validTypes.includes(type)) return null;

      return {
        type,
        skillSlug: parsed.skillSlug || undefined,
        confidence: Math.min(1, Math.max(0, Number(parsed.confidence) || 0.5)),
        reasoning: String(parsed.reasoning || 'llm_decision').slice(0, 80),
        isReplay: parsed.isReplay === true,
        automationKind: parsed.automationKind || undefined
      };
    } catch {
      appLogger.warn('[PerceptionLLM] Parse failed', { raw: raw.slice(0, 200) });
      return null;
    }
  }

  private buildCacheKey(text: string, memory?: WorkingMemoryData | null): string {
    const ctx = memory?.activeTool || memory?.activeSkill || memory?.activeIntent || '';
    return `${text.toLowerCase().trim()}::${ctx}`;
  }
}

export const perceptionLLMClassifier = new PerceptionLLMClassifier();

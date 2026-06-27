// ============================================================
// UnderstandingLLMReasoner — shadow low reasoner
// ============================================================
// Candidate-aware LLM reasoner for UnderstandingStage Phase 3.
// It never executes actions and never changes route directly.
// Invalid or hallucinated resources are rejected and return null.
// ============================================================

import { openAiService } from '../../llm/openAi.service';
import { ollamaService } from '../../llm/ollama.service';
import { config, isOpenAiProvider } from '../../../config';
import { agentRepository } from '../../../repositories/agent.repository';
import { appLogger } from '../../../utils/logger.util';
import type {
  UnderstandingCandidate,
  UnderstandingFrame,
  UnderstandingGoal,
  UnderstandingIntent,
  UnderstandingPreferredResource,
  UnderstandingReason,
  UnderstandingResourceType,
  UnderstandingSegment,
  UnderstandingSemanticRole
} from '../../../types/understanding.types';
import { trimChatHistory } from '../../../utils/trim-chat';
import type { ChatMessage } from '../../../types'

interface ReasonerCacheEntry {
  frame: UnderstandingFrame;
  expiresAt: number;
}

const CACHE = new Map<string, ReasonerCacheEntry>();
const CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_CANDIDATES_PER_TYPE = 5;

export interface UnderstandingLLMReasonerInput {
  text: string;
  chat_history: ChatMessage[];
  appName: string;
  signals?: {
    isQuestion?: boolean;
    asksForRealtimeData?: boolean;
    temporalHints?: string[];
    actionHints?: string[];
  } | null;
  perception?: {
    type?: string;
    confidence?: number;
    skillTarget?: string;
    target?: { resource?: string; key?: string };
    reason?: string;
  } | null;
  activeContext?: {
    activeIntent?: string | null;
    activeTool?: string | null;
    activeSkill?: string | null;
  } | null;
  candidates: {
    tools: UnderstandingCandidate[];
    skills: UnderstandingCandidate[];
    knowledge: UnderstandingCandidate[];
  };
  deterministicFrame?: UnderstandingFrame | null;
}

export interface UnderstandingLLMReasonerResult {
  frame: UnderstandingFrame | null;
  rejectReason?: string;
  rawPreview?: string;
}

const SYSTEM_PROMPT = `Kamu adalah low-reasoner untuk VIPER.
Tugas: pahami maksud user dan pilih resource HANYA dari kandidat. Jawab JSON valid saja, tanpa markdown.
ENUM intent: social, answer_question, execute_action, recall_memory, read_profile, explain_viper, continue_context, select_offer, clarify, correct_previous, unknown.
ENUM goal: smalltalk, get_information, run_tool, run_skill, read_knowledge, replay_task, modify_state, inspect_result, choose_option, cancel.
ENUM semanticRole: execute, capability, how_to, why_explanation, history_recall, inspect_existing, modify_existing, smalltalk, unknown.
Jangan membuat intent/goal baru (mis. general_chat, greeting, get_weather).
Balas SEPENDEK mungkin. Untuk single-intent JANGAN tulis "segments".
Schema single: {"mode":"single","primaryIntent":"<ENUM>","primaryGoal":"<ENUM>","semanticRole":"<ENUM>","blockedResourceActions":["create_action"],"dataReference":{"exists":bool,"source":"current_message|previous_result|tool_result|ambiguous","confidence":0-1,"reason":"singkat"},"confidence":0-1,"preferredResource":{"type":"tool|skill|knowledge|chat","key":string|null,"confidence":0-1},"reason":{"summary":"1 kalimat","whyThisIntent":["1-2 poin singkat"]}}
Hanya jika user benar-benar punya >1 maksud terpisah, set "mode":"multi" dan tambah "segments":[{"id":"seg_1","textSpan":string,"intent":"<ENUM>","goal":"<ENUM>","semanticRole":"<ENUM>","blockedResourceActions":["create_action"],"preferredResource":{"type":...,"key":...},"needsFreshData":bool,"reason":"singkat"}].`;

export class UnderstandingLLMReasoner {
  async reason(input: UnderstandingLLMReasonerInput): Promise<UnderstandingFrame | null> {
    const detailed = await this.reasonDetailed(input);
    return detailed.frame;
  }

  async reasonDetailed(input: UnderstandingLLMReasonerInput): Promise<UnderstandingLLMReasonerResult> {
    const cacheKey = this.buildCacheKey(input);
    const cached = CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { frame: cached.frame };

    try {
      const agent = await agentRepository.findBySlug(input.appName);
      const provider = config.default?.provider ||  agent?.llmModel?.provider || 'ollama';
      // Low-reasoner: pakai model khusus yang cepat (VIPER_UNDERSTANDING_MODEL) bila diset; fallback model utama.
      const modelCode = config.understanding.model || config.alibaba.llmModel || config.ollama?.llmModel;

      const messages = [
        { role: 'system' as const, content: SYSTEM_PROMPT },
        { role: 'user' as const, content: this.buildPrompt(input) }
      ];

      const startedAt = Date.now();
      // Budget cukup untuk single-intent compact (segments dihilangkan) — cegah JSON terpotong.
      const raw = isOpenAiProvider(provider)
        ? await openAiService.chatMessage(messages, modelCode, { temperature: 0.05, num_predict: 700 })
        : await ollamaService.chatMessage(messages, modelCode, { temperature: 0.05, num_predict: 700 });

      const parsed = this.parseAndValidate(raw, input, modelCode);
      const frame = parsed.frame;
      if (frame) {
        CACHE.set(cacheKey, { frame, expiresAt: Date.now() + CACHE_TTL_MS });
      }

      appLogger.debug('[UnderstandingLLM] shadow result', {
        durationMs: Date.now() - startedAt,
        accepted: !!frame,
        rejectReason: parsed.rejectReason,
        intent: frame?.primaryIntent,
        goal: frame?.primaryGoal,
        preferredResource: frame?.preferredResource
      });

      return {
        frame,
        rejectReason: parsed.rejectReason,
        rawPreview: raw.slice(0, 500)
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appLogger.debug('[UnderstandingLLM] shadow failed', { error: message });
      return { frame: null, rejectReason: `llm_error:${message}` };
    }
  }

  private buildPrompt(input: UnderstandingLLMReasonerInput): string {
    const tools = this.formatCandidates(input.candidates.tools);
    const skills = this.formatCandidates(input.candidates.skills);
    const knowledge = this.formatCandidates(input.candidates.knowledge);
    const baseline = input.deterministicFrame
      ? `${input.deterministicFrame.primaryIntent}/${input.deterministicFrame.primaryGoal} (${input.deterministicFrame.confidence.toFixed(2)})`
      : 'none';

    // History tetap 6 pesan user (penting untuk continuation "kalau kemarin"), panjang dipangkas.
    const recentUserMessages  = trimChatHistory(input.chat_history, {
      maxMessages: 6,
      maxLength: 120,
      filterRole: 'user'
    });

    // Hint pra-komputasi (signals + perception + baseline) DIPADATKAN ke satu blok ringkas. Ketiganya
    // hanya PETUNJUK — terlalu verbose/terpisah bikin reasoner teranchor ke tebakan & boros token.
    const hints = {
      isQuestion: input.signals?.isQuestion === true,
      realtime: input.signals?.asksForRealtimeData === true,
      temporal: (input.signals?.temporalHints || []).slice(0, 3),
      action: (input.signals?.actionHints || []).slice(0, 3),
      perception: input.perception
        ? { type: input.perception.type, skillTarget: input.perception.skillTarget, target: input.perception.target }
        : null,
      baseline
    };

    return [
      `Query: ${JSON.stringify(input.text)}`,
      `Recent user msgs: ${JSON.stringify(recentUserMessages)}`,
      `Active context: ${JSON.stringify(input.activeContext || {})}`,
      `Hints (petunjuk, bukan keputusan): ${JSON.stringify(hints)}`,
      `Candidate tools: ${tools}`,
      `Candidate skills: ${skills}`,
      `Candidate knowledge: ${knowledge}`,
      '',
      'Rules:',
      '- Jika butuh data realtime/fresh, jangan pilih knowledge statis kecuali user bertanya konsep.',
      '- Pilih knowledge viper_system HANYA jika user eksplisit bertanya tentang VIPER, sistem kamu, kemampuan kamu, memory kamu, god mode, offer, confirmation, atau cara kerja internal VIPER.',
      '- Jika tidak ada kandidat knowledge yang relevan dengan entity user, pilih chat/clarify dan jelaskan bahwa knowledge tidak tersedia.',
      '- Jika tidak ada kandidat relevan, pilih chat tanpa key.',
      '- Bedakan role: capability=bertanya kemampuan; how_to=bertanya cara/konsep; why_explanation=bertanya kenapa; history_recall=riwayat; execute=meminta aksi.',
      '- Untuk capability/how_to/why/history, isi blockedResourceActions dengan create_action/schedule_action/write_action bila aksi baru tidak boleh dibuat.',
      '- Jika user merujuk data/hasil/output/laporan/json untuk dianalisis/export, isi dataReference.exists=true.',
      '- Jika activeContext.activeSkill ada DAN user bermaksud menjadwalkan/mengulang ("jalankan setiap hari", "jadwalkan tiap jam", "ulangi besok", "kirim setiap sore"), goal: replay_task, resource: automation_manager, reasoning: sebutkan skill yang akan dijadwalkan ulang.',
      '- Jangan membuat key resource baru.',
      '- Gunakan hanya ENUM intent dan ENUM goal dari system prompt.'
    ].join('\n');
  }

  private formatCandidates(candidates: UnderstandingCandidate[]): string {
    const top = candidates
      .slice()
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_CANDIDATES_PER_TYPE);
    if (top.length === 0) return '[]';
    return JSON.stringify(top.map(c => {
      const entry: any = { key: c.key, score: Number(c.score.toFixed(3)), reason: c.reason };
      if (c.description) entry.description = c.description;
      return entry;
    }));
  }

  private parseAndValidate(raw: string, input: UnderstandingLLMReasonerInput, model?: string): UnderstandingLLMReasonerResult {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start) return { frame: null, rejectReason: 'no_json_object' };

    let parsed: any;
    try {
      parsed = JSON.parse(raw.slice(start, end + 1));
    } catch {
      return { frame: null, rejectReason: 'invalid_json', rawPreview: raw.slice(0, 500) };
    }

    const preferredResource = this.selectPreferredResource(parsed.preferredResource, input);
    if (!preferredResource) return { frame: null, rejectReason: 'invalid_preferred_resource' };

    const fallback = this.deriveIntentGoalFromResource(preferredResource, input);
    const parsedIntent = this.asIntent(parsed.primaryIntent || parsed.intent);
    const parsedGoal = this.asGoal(parsed.primaryGoal || parsed.goal);
    const shouldUseResourceIntent = this.resourceOwnsIntentGoal(preferredResource, parsedIntent, parsedGoal);
    const primaryIntent = shouldUseResourceIntent
      ? fallback.intent
      : parsedIntent || fallback.intent;
    const primaryGoal = shouldUseResourceIntent
      ? fallback.goal
      : parsedGoal || fallback.goal;
    
    if (!primaryIntent || !primaryGoal) return { frame: null, rejectReason: 'invalid_primary_intent_or_goal' };

    const confidence = this.clamp(parsed.confidence, input.deterministicFrame?.confidence ?? 0.5);
    const semanticRole = this.asSemanticRole(parsed.semanticRole) || this.inferSemanticRole(primaryIntent, primaryGoal, input);
    const blockedResourceActions = this.sanitizeBlockedActions(semanticRole, this.stringArray(parsed.blockedResourceActions, 5));
    const dataReference = this.asDataReference(parsed.dataReference) || input.deterministicFrame?.dataReference;
    const mode = parsed.mode === 'multi' ? 'multi' : 'single';
    const rawSegments = Array.isArray(parsed.segments) && parsed.segments.length > 0
      ? parsed.segments
      : [{
          id: 'seg_1',
          textSpan: input.text,
          intent: primaryIntent,
          goal: primaryGoal,
          confidence,
          preferredResource,
          needsFreshData: input.signals?.asksForRealtimeData === true,
          dataReference,
          safetyLevel: primaryGoal === 'run_tool' || primaryGoal === 'run_skill' ? 'write' : 'read',
          semanticRole,
          blockedResourceActions,
          reason: parsed.reason?.summary || `${primaryIntent} -> ${primaryGoal}`
        }];

    const segments = rawSegments
      .slice(0, 4)
      .map((segment: any, index: number) => this.asSegment(segment, index, input))
      .filter(Boolean) as UnderstandingSegment[];
    if (segments.length === 0) return { frame: null, rejectReason: 'invalid_segments' };

    const reason: UnderstandingReason = {
      summary: String(parsed.reason?.summary || `${primaryIntent} -> ${primaryGoal}`).slice(0, 180),
      userGoal: input.deterministicFrame?.reason.userGoal || `Memenuhi permintaan: "${input.text}".`,
      whyThisIntent: this.stringArray(parsed.reason?.whyThisIntent, 3),
      whyNotOthers: this.stringArray(parsed.reason?.whyNotOthers, 3),
      assumptions: this.stringArray(parsed.reason?.assumptions, 3),
      confidenceFactors: [
        { source: 'llm', note: 'candidate-aware low reasoner shadow', weight: 'medium' },
        ...(input.deterministicFrame?.reason.confidenceFactors || []).slice(0, 3)
      ],
      llmUsed: true,
      model,
      mode: 'low'
    };

    const frame: UnderstandingFrame = {
      intent: primaryIntent,
      goal: primaryGoal,
      mode,
      primaryIntent,
      primaryGoal,
      confidence,
      userWantsExecution: primaryIntent === 'execute_action',
      userWantsExplanation: primaryIntent === 'answer_question' || primaryIntent === 'explain_viper',
      isQuestion: input.signals?.isQuestion === true,
      isFollowUp: false,
      isTopicSwitch: false,
      needsFreshData: input.signals?.asksForRealtimeData === true || segments.some(s => s.needsFreshData),
      needsUserData: primaryIntent === 'read_profile',
      dataReference,
      safetyLevel: segments.some(s => s.safetyLevel === 'financial') ? 'financial'
        : segments.some(s => s.safetyLevel === 'external') ? 'external'
          : segments.some(s => s.safetyLevel === 'write') ? 'write'
            : 'read',
      semanticRole,
      blockedResourceActions: blockedResourceActions.length > 0 ? blockedResourceActions : undefined,
      preferredResource,
      candidates: input.candidates,
      ambiguity: input.deterministicFrame?.ambiguity,
      reason,
      evidence: [
        ...(input.deterministicFrame?.evidence || []).slice(0, 5),
        'understanding_llm_shadow'
      ],
      segments
    };

    return { frame };
  }

  private asSegment(segment: any, index: number, input: UnderstandingLLMReasonerInput): UnderstandingSegment | null {
    const preferredResource = this.selectPreferredResource(segment.preferredResource, input);
    if (!preferredResource) return null;

    const fallback = this.deriveIntentGoalFromResource(preferredResource, input);
    const parsedIntent = this.asIntent(segment.intent);
    const parsedGoal = this.asGoal(segment.goal);
    const shouldUseResourceIntent = this.resourceOwnsIntentGoal(preferredResource, parsedIntent, parsedGoal);
    const intent = shouldUseResourceIntent
      ? fallback.intent
      : parsedIntent || fallback.intent;
    const goal = shouldUseResourceIntent
      ? fallback.goal
      : parsedGoal || fallback.goal;
    if (!intent || !goal) return null;

    const safetyLevel = this.asSafetyLevel(segment.safetyLevel, goal);
    const semanticRole = this.asSemanticRole(segment.semanticRole) || this.inferSemanticRole(intent, goal, input);
    const blockedResourceActions = this.sanitizeBlockedActions(semanticRole, this.stringArray(segment.blockedResourceActions, 5));
    const dataReference = this.asDataReference(segment.dataReference) || input.deterministicFrame?.dataReference;
    return {
      id: typeof segment.id === 'string' && segment.id.trim() ? segment.id.slice(0, 32) : `seg_${index + 1}`,
      textSpan: typeof segment.textSpan === 'string' && segment.textSpan.trim() ? segment.textSpan.slice(0, 300) : input.text,
      intent,
      goal,
      confidence: this.clamp(segment.confidence, 0.5),
      preferredResource,
      userWantsExecution: intent === 'execute_action',
      userWantsExplanation: intent === 'answer_question' || intent === 'explain_viper',
      needsFreshData: segment.needsFreshData === true,
      dataReference,
      safetyLevel,
      semanticRole,
      blockedResourceActions: blockedResourceActions.length > 0 ? blockedResourceActions : undefined,
      reason: String(segment.reason || `${intent} -> ${goal}`).slice(0, 180)
    };
  }

  private asPreferredResource(value: any, input: UnderstandingLLMReasonerInput): UnderstandingPreferredResource | null {
    const type = value?.type as UnderstandingResourceType | undefined;
    if (!type || !['tool', 'skill', 'knowledge', 'chat'].includes(type)) return null;

    const key = typeof value?.key === 'string' && value.key.trim() ? value.key.trim() : undefined;
    if (type !== 'chat' && !key) return null;
    if (type !== 'chat' && key && !this.candidateExists(type, key, input)) return null;

    return {
      type,
      key,
      confidence: this.clamp(value?.confidence, input.deterministicFrame?.confidence ?? 0.5),
      source: 'llm'
    };
  }

  private selectPreferredResource(value: any, input: UnderstandingLLMReasonerInput): UnderstandingPreferredResource | null {
    const parsed = this.asPreferredResource(value, input);

    const baselinePreferred = input.deterministicFrame?.preferredResource;
    if (
      parsed?.type === 'chat' &&
      baselinePreferred &&
      baselinePreferred.type !== 'chat' &&
      (
        input.deterministicFrame?.primaryGoal === 'run_tool' ||
        input.deterministicFrame?.primaryGoal === 'run_skill' ||
        input.deterministicFrame?.primaryGoal === 'read_knowledge'
      ) &&
      (baselinePreferred.confidence || 0) >= 0.60
    ) {
      return baselinePreferred;
    }

    const realtimeTool = input.signals?.asksForRealtimeData === true
      ? this.resourceFromTopCandidate('tool', input.candidates.tools)
      : null;
    if (realtimeTool) return realtimeTool;

    if (parsed && parsed.type !== 'chat') return parsed;

    const strongTool = this.resourceFromCandidate(
      'tool',
      input.candidates.tools
        .slice()
        .sort((a, b) => b.score - a.score)
        .find(candidate => candidate.score >= 0.78)
    );
    if (strongTool) return strongTool;

    const strongSkill = this.resourceFromCandidate(
      'skill',
      input.candidates.skills
        .slice()
        .sort((a, b) => b.score - a.score)
        .find(candidate => candidate.score >= 0.80)
    );
    if (strongSkill) return strongSkill;

    const perceptionSkill = input.perception?.skillTarget
      ? this.resourceFromCandidate(
          'skill',
          input.candidates.skills.find(candidate => candidate.key === input.perception?.skillTarget)
        )
      : null;
    if (perceptionSkill) return perceptionSkill;

    const strongKnowledge = this.resourceFromCandidate(
      'knowledge',
      input.candidates.knowledge
        .slice()
        .sort((a, b) => b.score - a.score)
        .find(candidate => candidate.score >= 0.8)
    );
    if (strongKnowledge) return strongKnowledge;

    if (parsed) return parsed;

    return input.deterministicFrame?.preferredResource || null;
  }

  private resourceFromTopCandidate(
    type: Exclude<UnderstandingResourceType, 'chat'>,
    candidates: UnderstandingCandidate[]
  ): UnderstandingPreferredResource | null {
    const top = candidates
      .slice()
      .sort((a, b) => b.score - a.score)[0];
    return this.resourceFromCandidate(type, top);
  }

  private resourceFromCandidate(
    type: Exclude<UnderstandingResourceType, 'chat'>,
    candidate?: UnderstandingCandidate
  ): UnderstandingPreferredResource | null {
    if (!candidate?.key) return null;
    return {
      type,
      key: candidate.key,
      confidence: this.clamp(candidate.score, 0.65),
      source: type === 'skill' ? 'skill_signal' : 'vector'
    };
  }

  private resourceOwnsIntentGoal(
    resource: UnderstandingPreferredResource,
    parsedIntent?: UnderstandingIntent | null,
    parsedGoal?: UnderstandingGoal | null
  ): boolean {
    if (resource.type === 'chat') return false;
    if (!parsedIntent || !parsedGoal) return true;
    if (parsedIntent === 'social' || parsedGoal === 'smalltalk') return true;
    if (resource.type === 'tool' && parsedGoal !== 'run_tool') return true;
    if (resource.type === 'skill') {
      if (resource.key === 'memory_recall' || resource.key === 'user_profile_recall') {
        return parsedIntent === 'execute_action' || parsedGoal === 'run_skill';
      }
      return parsedGoal !== 'run_skill';
    }
    if (resource.type === 'knowledge') {
      return parsedGoal === 'run_tool' || parsedGoal === 'run_skill' || parsedIntent === 'execute_action';
    }
    return false;
  }

  private candidateExists(type: UnderstandingResourceType, key: string, input: UnderstandingLLMReasonerInput): boolean {
    if (type === 'chat') return true;
    const bucket = type === 'tool'
      ? input.candidates.tools
      : type === 'skill'
        ? input.candidates.skills
        : input.candidates.knowledge;
    return bucket.some(candidate => candidate.key === key);
  }

  private deriveIntentGoalFromResource(
    resource: UnderstandingPreferredResource,
    input: UnderstandingLLMReasonerInput
  ): { intent: UnderstandingIntent; goal: UnderstandingGoal } {
    if (resource.type === 'knowledge') {
      return {
        intent: resource.key?.startsWith('viper_system') ? 'explain_viper' : 'answer_question',
        goal: 'read_knowledge'
      };
    }
    if (resource.type === 'tool') {
      return { intent: 'execute_action', goal: 'run_tool' };
    }
    if (resource.type === 'skill') {
      if (resource.key === 'memory_recall') return { intent: 'recall_memory', goal: 'get_information' };
      if (resource.key === 'user_profile_recall') return { intent: 'read_profile', goal: 'get_information' };
      return { intent: 'execute_action', goal: 'run_skill' };
    }
    if (input.perception?.type === 'general_chat' && input.signals?.isQuestion !== true) {
      return { intent: 'social', goal: 'smalltalk' };
    }
    return { intent: 'answer_question', goal: 'get_information' };
  }

  private asIntent(value: unknown): UnderstandingIntent | null {
    const valid: UnderstandingIntent[] = [
      'social',
      'answer_question',
      'execute_action',
      'recall_memory',
      'read_profile',
      'explain_viper',
      'continue_context',
      'select_offer',
      'clarify',
      'correct_previous',
      'unknown'
    ];
    return typeof value === 'string' && valid.includes(value as UnderstandingIntent)
      ? value as UnderstandingIntent
      : null;
  }

  private asGoal(value: unknown): UnderstandingGoal | null {
    const valid: UnderstandingGoal[] = [
      'smalltalk',
      'get_information',
      'run_tool',
      'run_skill',
      'read_knowledge',
      'replay_task',
      'modify_state',
      'inspect_result',
      'choose_option',
      'cancel'
    ];
    return typeof value === 'string' && valid.includes(value as UnderstandingGoal)
      ? value as UnderstandingGoal
      : null;
  }

  private asSemanticRole(value: unknown): UnderstandingSemanticRole | null {
    const valid: UnderstandingSemanticRole[] = [
      'execute',
      'capability',
      'how_to',
      'why_explanation',
      'history_recall',
      'inspect_existing',
      'modify_existing',
      'smalltalk',
      'unknown'
    ];
    return typeof value === 'string' && valid.includes(value as UnderstandingSemanticRole)
      ? value as UnderstandingSemanticRole
      : null;
  }

  private asDataReference(value: any): UnderstandingFrame['dataReference'] | undefined {
    if (!value || value.exists !== true) return undefined;
    const source = ['current_message', 'previous_result', 'tool_result', 'ambiguous'].includes(value.source)
      ? value.source
      : 'ambiguous';
    return {
      exists: true,
      source,
      confidence: this.clamp(value.confidence, 0.5),
      reason: String(value.reason || 'user referenced data').slice(0, 160)
    };
  }

  private inferSemanticRole(
    intent: UnderstandingIntent,
    goal: UnderstandingGoal,
    input: UnderstandingLLMReasonerInput
  ): UnderstandingSemanticRole {
    if (intent === 'social' || goal === 'smalltalk') return 'smalltalk';
    if (intent === 'recall_memory') return 'history_recall';
    if (intent === 'read_profile') return 'inspect_existing';
    if (intent === 'execute_action' || goal === 'run_tool' || goal === 'run_skill') return 'execute';
    if (intent === 'correct_previous') return 'why_explanation';
    if (intent === 'explain_viper' || goal === 'read_knowledge') return 'how_to';
    if (input.signals?.isQuestion === true) return 'how_to';
    return 'unknown';
  }

  private asSafetyLevel(value: unknown, goal: UnderstandingGoal): UnderstandingSegment['safetyLevel'] {
    const valid: UnderstandingSegment['safetyLevel'][] = ['none', 'read', 'write', 'external', 'financial'];
    if (typeof value === 'string' && valid.includes(value as UnderstandingSegment['safetyLevel'])) {
      return value as UnderstandingSegment['safetyLevel'];
    }
    return goal === 'run_tool' || goal === 'run_skill' ? 'write' : 'read';
  }

  private stringArray(value: unknown, max: number): string[] {
    if (!Array.isArray(value)) return [];
    return value
      .filter(item => typeof item === 'string' && item.trim())
      .slice(0, max)
      .map(item => item.slice(0, 160));
  }

  /**
   * blockedResourceActions hanya bermakna untuk role NON-eksekusi (capability/how_to/
   * why_explanation/history_recall/inspect_existing) — yaitu saat user bertanya/menelaah
   * dan TIDAK ingin aksi baru dibuat. Untuk role eksekusi (execute/modify_existing) user
   * justru MEMINTA aksi, sehingga blockedResourceActions yang berisi create/schedule/write
   * bersifat kontradiktif (LLM low-mode kadang salah mengisinya). Kosongkan agar tidak
   * memblokir skill eksekusi yang sah (mis. web_crawling) di semantic boundary layer.
   */
  private sanitizeBlockedActions(role: UnderstandingSemanticRole, actions: string[]): string[] {
    if (role === 'execute' || role === 'modify_existing') return [];
    return actions;
  }

  private clamp(value: unknown, fallback: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(1, Math.max(0, n));
  }

  private buildCacheKey(input: UnderstandingLLMReasonerInput): string {
    const candidateKeys = [
      ...input.candidates.tools.map(c => `t:${c.key}:${c.score.toFixed(2)}`),
      ...input.candidates.skills.map(c => `s:${c.key}:${c.score.toFixed(2)}`),
      ...input.candidates.knowledge.map(c => `k:${c.key}:${c.score.toFixed(2)}`)
    ].sort().join('|');
    const ctx = [
      input.activeContext?.activeIntent,
      input.activeContext?.activeTool,
      input.activeContext?.activeSkill
    ].filter(Boolean).join('|');
    return `${input.appName}::${input.text.trim().toLowerCase()}::${ctx}::${candidateKeys}`;
  }
}

export const understandingLLMReasoner = new UnderstandingLLMReasoner();

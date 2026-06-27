// ============================================================
// UnderstandingStage (low reasoning — v0 deterministik / metadata-only)
// ============================================================
// Mensintesis "pemahaman maksud user" dari evidence yang SUDAH ada (perception hipotesis, sinyal,
// kandidat vector/skill/knowledge, state) menjadi satu UnderstandingFrame + reason kecil ("thinking").
//
// Tahap ini SHADOW: ditulis ke routingEvidence.understanding, TIDAK mengubah route. Tujuannya
// observability + fondasi reason-replay. Versi berikutnya mengganti sintesis ini dengan LLM
// low-reasoner candidate-aware (lihat understanding-stage-low-reasoning-plan.md).
//
// Pure: tanpa I/O, tanpa LLM, tanpa regex domain. Hanya membaca evidence terstruktur.
// ============================================================

import type {
  UnderstandingFrame,
  UnderstandingCandidate,
  UnderstandingReason,
  UnderstandingIntent,
  UnderstandingGoal,
  UnderstandingPreferredResource,
  UnderstandingSegment,
  UnderstandingSemanticRole,
  UnderstandingDataReference
} from '../../../types/understanding.types';
// Konstanta diselaraskan dengan planner.stage (TASK_CONFIDENCE_MEDIUM / KNOWLEDGE_QUESTION_FLOOR).
// Didefinisikan lokal agar stage ini tetap ringan (planner.stage menarik deps berat saat di-import).
const TASK_CONFIDENCE_MEDIUM = 0.60;
const KNOWLEDGE_QUESTION_FLOOR = 0.70;
// Floor lebih tinggi untuk eksekusi tool tanpa sinyal realtime — mencegah query sosial/ambiguous
// yang kebetulan mendapat tool candidate lemah dari vector (0.60) masuk ke execute_action.
const TOOL_EXECUTION_FLOOR = 0.65;
const SKILL_ACTION_FLOOR = 0.40;

const SELF_KNOWLEDGE_PREFIX = 'viper_system';
const RECALL_SKILLS = new Set(['memory_recall', 'user_profile_recall']);

export interface UnderstandingInput {
  text: string;
  signals?: {
    isQuestion?: boolean;
    asksForRealtimeData?: boolean;
    temporalHints?: string[];
    [k: string]: unknown;
  } | null;
  perceptionFrame?: {
    type?: string;
    confidence?: number;
    skillTarget?: { slug?: string } | null;
    skipEmbedding?: boolean;
  } | null;
  /** Vector intent matches (finalVectorHints). */
  vectorHints?: Array<{ intent?: { slug?: string }; score?: number }>;
  /** Direct routing matches (tool/knowledge). */
  directMatches?: Array<{ targetType?: string; targetKey?: string; score?: number }>;
  /** SkillRouter candidates. */
  skillCandidates?: Array<{ slug?: string; confidence?: number }>;
  hasActiveContext?: boolean;
  hasActiveOffer?: boolean;
  /**
   * Apakah query benar-benar terdekomposisi jadi banyak maksud (dari decompose stage).
   * GERBANG multi-segment: tanpa ini, fan-out kandidat tool yang sebenarnya ALTERNATIF dari
   * satu intent (mis. "utilities" → get_weather + get_time, skor seri) salah jadi task paralel.
   * Single-intent → satu segmen (kandidat terbaik); alternatif lain cukup ditandai via ambiguity.
   */
  hasMultipleIntents?: boolean;
}

function topBy<T>(arr: T[] | undefined, score: (t: T) => number): T | undefined {
  if (!arr || arr.length === 0) return undefined;
  return arr.slice().sort((a, b) => score(b) - score(a))[0];
}

export class UnderstandingStage {
  /**
   * Sintesis low-reasoning. Urutan prioritas mencerminkan routing nyata supaya frame metadata-only
   * konsisten dengan keputusan planner saat ini (baseline untuk membandingkan LLM reasoner nanti).
   */
  synthesize(input: UnderstandingInput): UnderstandingFrame {
    const isQuestion = input.signals?.isQuestion === true;
    const needsFreshData = input.signals?.asksForRealtimeData === true;

    // Kumpulkan kandidat dari evidence.
    const knowledge: UnderstandingCandidate[] = (input.directMatches || [])
      .filter(m => m.targetType === 'knowledge' && m.targetKey)
      .map(m => ({ key: m.targetKey as string, score: m.score ?? 0, reason: 'direct routing match' }));
    const tools: UnderstandingCandidate[] = (input.directMatches || [])
      .filter(m => m.targetType === 'tool' && m.targetKey)
      .map(m => ({ key: m.targetKey as string, score: m.score ?? 0, reason: 'direct routing match' }));
    const skills: UnderstandingCandidate[] = (input.skillCandidates || [])
      .filter(c => c.slug)
      .map(c => ({ key: c.slug as string, score: c.confidence ?? 0, reason: 'skill trigger match' }));

    const topKnowledge = topBy(knowledge, k => k.score);
    const topTool = topBy(tools, t => t.score);
    const topSkill = topBy(skills, s => s.score);
    const topVector = topBy(input.vectorHints || [], v => v.score ?? 0);

    const frameType = input.perceptionFrame?.type;
    const skillTarget = input.perceptionFrame?.skillTarget?.slug;
    const isSelfKnowledge = !!topKnowledge && topKnowledge.key.startsWith(SELF_KNOWLEDGE_PREFIX);
    const hasTemporalSignal = Array.isArray(input.signals?.temporalHints) && input.signals.temporalHints.length > 0;

    const evidence: string[] = [];
    const factors: UnderstandingReason['confidenceFactors'] = [];
    const push = (e: string) => evidence.push(e);

    // ---- Keputusan intent/goal/resource (deterministik v0) ----
    let intent: UnderstandingIntent = 'unknown';
    let goal: UnderstandingGoal = 'get_information';
    let preferred: UnderstandingPreferredResource | undefined;
    let confidence = input.perceptionFrame?.confidence ?? 0.5;
    const whyThisIntent: string[] = [];
    const whyNotOthers: string[] = [];

    if (input.hasActiveOffer && frameType === 'offer_response') {
      intent = 'select_offer'; goal = 'choose_option';
      preferred = { type: 'chat', confidence: 0.9, source: 'offer' };
      whyThisIntent.push('Ada offer aktif dan pesan user merespons opsi.');
      push('activeOffer:offer_response');
      factors.push({ source: 'state', note: 'active offer response', weight: 'high' });
    } else if (
      frameType === 'general_chat' &&
      input.perceptionFrame?.skipEmbedding === true &&
      !topTool &&
      !topSkill &&
      !topKnowledge
    ) {
      intent = 'social'; goal = 'smalltalk';
      preferred = { type: 'chat', confidence: confidence, source: 'state' };
      whyThisIntent.push('Pesan sosial murni tanpa sinyal operasional/knowledge.');
      push('social:skipEmbedding');
      factors.push({ source: 'signal', note: 'social chat', weight: 'high' });
    } else if (
      isQuestion &&
      topTool &&
      topTool.score >= TOOL_EXECUTION_FLOOR &&
      (needsFreshData || hasTemporalSignal) &&
      (!topKnowledge || topTool.score >= topKnowledge.score)
    ) {
      intent = 'execute_action'; goal = 'run_tool';
      confidence = topTool.score;
      preferred = { type: 'tool', key: topTool.key, confidence, source: 'vector' };
      whyThisIntent.push('Pertanyaan temporal/current-state lebih cocok dijawab tool daripada knowledge statis.');
      whyNotOthers.push('Knowledge statis tidak menjawab kondisi/waktu saat ini.');
      push(`temporalTool:${topTool.key}@${confidence.toFixed(2)}`);
      factors.push({ source: 'signal', note: 'temporal/current-state question', weight: 'high' });
    } else if (isQuestion && isSelfKnowledge && (topKnowledge as UnderstandingCandidate).score >= TASK_CONFIDENCE_MEDIUM) {
      // Self-inquiry SELALU berupa pertanyaan — gate dengan isQuestion supaya perintah eksekusi yang
      // kebetulan cocok semantik dengan viper_system_capabilities (mis. "crawl https://x") tak salah label.
      intent = 'explain_viper'; goal = 'read_knowledge';
      confidence = (topKnowledge as UnderstandingCandidate).score;
      preferred = { type: 'knowledge', key: topKnowledge!.key, confidence, source: 'vector' };
      whyThisIntent.push('User bertanya tentang Viper sendiri; knowledge viper_system cocok kuat.');
      whyNotOthers.push('Greeting hanya untuk sapaan, bukan penjelasan sistem.');
      push(`selfKnowledge:${topKnowledge!.key}@${confidence.toFixed(2)}`);
      factors.push({ source: 'vector', note: `viper_system knowledge top (${confidence.toFixed(2)})`, weight: 'high' });
    } else if (skillTarget && RECALL_SKILLS.has(skillTarget)) {
      intent = skillTarget === 'user_profile_recall' ? 'read_profile' : 'recall_memory';
      goal = 'get_information';
      preferred = { type: 'skill', key: skillTarget, confidence, source: 'skill_signal' };
      whyThisIntent.push('User menanyakan riwayat/percakapan atau profil dirinya.');
      push(`recall:${skillTarget}`);
      factors.push({ source: 'skill_metadata', note: `recall skill ${skillTarget}`, weight: 'medium' });
    } else if (
      topSkill &&
      topSkill.score >= SKILL_ACTION_FLOOR &&
      (
        frameType === 'direct_task' ||
        input.perceptionFrame?.skipEmbedding === true ||
        !topKnowledge ||
        topSkill.score >= topKnowledge.score
      )
    ) {
      intent = 'execute_action'; goal = 'run_skill';
      confidence = Math.max(topSkill.score, input.perceptionFrame?.confidence ?? 0);
      preferred = { type: 'skill', key: topSkill.key, confidence, source: 'skill_signal' };
      whyThisIntent.push('Skill metadata/trigger memberi evidence aksi yang lebih konkret daripada fallback chat/knowledge.');
      whyNotOthers.push('Tanda tanya di akhir kalimat tidak otomatis menjadikan permintaan aksi sebagai pertanyaan informasi.');
      push(`skillAction:${topSkill.key}@${confidence.toFixed(2)}`);
      factors.push({ source: 'skill_metadata', note: `skill ${topSkill.key} (${topSkill.score.toFixed(2)})`, weight: 'high' });
    } else if (needsFreshData && topTool && topTool.score >= TASK_CONFIDENCE_MEDIUM) {
      intent = 'execute_action'; goal = 'run_tool';
      confidence = topTool.score;
      preferred = { type: 'tool', key: topTool.key, confidence, source: 'vector' };
      whyThisIntent.push('Pertanyaan butuh data real-time; tersedia tool yang cocok.');
      whyNotOthers.push('Knowledge statis tak bisa menjawab data fresh.');
      push(`realtimeTool:${topTool.key}`);
      factors.push({ source: 'signal', note: 'needs fresh data', weight: 'high' });
    } else if (isQuestion && !needsFreshData && topKnowledge && topKnowledge.score >= KNOWLEDGE_QUESTION_FLOOR) {
      intent = 'answer_question'; goal = 'read_knowledge';
      confidence = topKnowledge.score;
      preferred = { type: 'knowledge', key: topKnowledge.key, confidence, source: 'vector' };
      whyThisIntent.push('Pertanyaan informasional dengan knowledge (RAG) yang cocok kuat.');
      whyNotOthers.push('Skill = eksekusi; user bertanya, bukan memerintah.');
      push(`questionKnowledge:${topKnowledge.key}@${confidence.toFixed(2)}`);
      factors.push({ source: 'vector', note: `knowledge ${topKnowledge.key} (${confidence.toFixed(2)})`, weight: 'high' });
    } else if (!isQuestion && topSkill && topSkill.score >= 0.70 && (!topTool || topSkill.score >= topTool.score)) {
      intent = 'execute_action'; goal = 'run_skill';
      confidence = topSkill.score;
      preferred = { type: 'skill', key: topSkill.key, confidence, source: 'skill_signal' };
      whyThisIntent.push('Perintah eksekusi dengan skill yang cocok kuat.');
      push(`skillExec:${topSkill.key}@${confidence.toFixed(2)}`);
      factors.push({ source: 'skill_metadata', note: `skill ${topSkill.key} (${confidence.toFixed(2)})`, weight: 'high' });
    } else if (!isQuestion && topTool && topTool.score >= TOOL_EXECUTION_FLOOR) {
      intent = 'execute_action'; goal = 'run_tool';
      confidence = topTool.score;
      preferred = { type: 'tool', key: topTool.key, confidence, source: 'vector' };
      whyThisIntent.push('Perintah eksekusi dengan tool yang cocok.');
      push(`toolExec:${topTool.key}`);
      factors.push({ source: 'vector', note: `tool ${topTool.key}`, weight: 'medium' });
    } else if (isQuestion) {
      intent = 'answer_question'; goal = 'get_information';
      preferred = { type: 'chat', confidence, source: 'llm' };
      whyThisIntent.push('Pertanyaan tanpa knowledge/tool kuat -> jawab dari pengetahuan umum (hati-hati).');
      push('question:noStrongCandidate');
      factors.push({ source: 'signal', note: 'question without grounding', weight: 'low' });
    } else {
      intent = 'social'; goal = 'smalltalk';
      preferred = { type: 'chat', confidence, source: 'llm' };
      whyThisIntent.push('Tidak ada sinyal operasional/knowledge/pertanyaan yang kuat.');
      push('fallback:chat');
      factors.push({ source: 'signal', note: 'no strong signal', weight: 'low' });
    }

    // Ambiguity: dua kandidat resource teratas berdekatan & sama-sama layak.
    let ambiguity: UnderstandingFrame['ambiguity'];
    const allTop = [topKnowledge && { t: 'knowledge', c: topKnowledge }, topSkill && { t: 'skill', c: topSkill }, topTool && { t: 'tool', c: topTool }]
      .filter(Boolean) as Array<{ t: string; c: UnderstandingCandidate }>;
    const sorted = allTop.sort((a, b) => b.c.score - a.c.score);
    if (sorted.length >= 2 && sorted[0].c.score >= TASK_CONFIDENCE_MEDIUM && (sorted[0].c.score - sorted[1].c.score) < 0.08) {
      ambiguity = {
        exists: true,
        reason: 'Dua kandidat resource berdekatan.',
        options: sorted.slice(0, 2).map(s => ({ label: s.c.key, resourceType: s.t, resourceKey: s.c.key }))
      };
      push('ambiguity:closeCandidates');
    }

    const reason: UnderstandingReason = {
      summary: `${intent} -> ${goal}${preferred?.key ? ` (${preferred.type}:${preferred.key})` : ''}`,
      userGoal: this.describeGoal(input.text, goal),
      whyThisIntent,
      whyNotOthers: whyNotOthers.length > 0 ? whyNotOthers : undefined,
      confidenceFactors: factors,
      llmUsed: false,
      mode: 'low'
    };

    const userWantsExecution = intent === 'execute_action';
    const userWantsExplanation = intent === 'explain_viper' || intent === 'answer_question';
    const safetyLevel = userWantsExecution ? 'write' : 'read';
    const dataReference = this.inferDataReference(input.text);
    const semanticRole = this.inferSemanticRole({
      intent,
      goal,
      isQuestion,
      needsFreshData,
      preferred,
      topKnowledge,
      topSkill,
      frameType
    });
    const blockedResourceActions = this.blockedActionsForRole(semanticRole);
    const segment = this.buildSegment({
      input,
      intent,
      goal,
      confidence,
      preferred,
      needsFreshData,
      userWantsExecution,
      userWantsExplanation,
      safetyLevel,
      semanticRole,
      blockedResourceActions,
      dataReference,
      reasonSummary: reason.summary
    });
    const segments = this.expandSegmentsFromCandidates({
      base: segment,
      intent,
      goal,
      preferred,
      tools,
      skills,
      knowledge,
      // Hanya boleh fan-out ke banyak segmen bila query memang multi-intent (hasil decompose).
      // Single-intent dengan banyak kandidat = ALTERNATIF, bukan task paralel → tetap 1 segmen.
      allowMultiSegment: input.hasMultipleIntents === true
    });

    return {
      intent,
      goal,
      mode: segments.length > 1 ? 'multi' : 'single',
      primaryIntent: intent,
      primaryGoal: goal,
      confidence,
      userWantsExecution,
      userWantsExplanation,
      isQuestion,
      isFollowUp: input.hasActiveContext === true && frameType === 'continuation',
      isTopicSwitch: false,
      needsFreshData,
      needsUserData: intent === 'read_profile',
      dataReference: dataReference.exists ? dataReference : undefined,
      // v0: skill/tool eksekusi ditandai 'write' (planner/safety guard tetap otoritas final).
      safetyLevel,
      semanticRole,
      blockedResourceActions,
      preferredResource: preferred,
      candidates: { tools, skills, knowledge },
      ambiguity,
      reason,
      evidence,
      segments
    };
  }

  private expandSegmentsFromCandidates(params: {
    base: UnderstandingSegment;
    intent: UnderstandingIntent;
    goal: UnderstandingGoal;
    preferred?: UnderstandingPreferredResource;
    tools: UnderstandingCandidate[];
    skills: UnderstandingCandidate[];
    knowledge: UnderstandingCandidate[];
    allowMultiSegment: boolean;
  }): UnderstandingSegment[] {
    // Query single-intent: kandidat lain hanyalah ALTERNATIF dari maksud yang sama, bukan task
    // paralel. Jangan fan-out — biarkan ambiguity yang menyuarakan kedekatan kandidat.
    if (!params.allowMultiSegment) return [params.base];

    const preferredKey = params.preferred?.key;
    const additions: UnderstandingSegment[] = [];
    const add = (
      resource: UnderstandingPreferredResource,
      candidate: UnderstandingCandidate,
      index: number
    ) => {
      if (!resource.key || resource.key === preferredKey) return;
      additions.push({
        ...params.base,
        id: `seg_${index + 2}`,
        confidence: candidate.score,
        preferredResource: resource,
        reason: `${params.intent} -> ${params.goal} (${resource.type}:${resource.key})`
      });
    };

    if (params.intent === 'execute_action' && params.goal === 'run_tool') {
      params.tools
        .filter(candidate => candidate.score >= 0.60)
        .slice(0, 3)
        .forEach((candidate, index) => add({
          type: 'tool',
          key: candidate.key,
          confidence: candidate.score,
          source: 'vector'
        }, candidate, index));
    }

    if (params.intent === 'execute_action' && params.goal === 'run_skill') {
      params.skills
        .filter(candidate => candidate.score >= 0.70)
        .slice(0, 3)
        .forEach((candidate, index) => add({
          type: 'skill',
          key: candidate.key,
          confidence: candidate.score,
          source: 'skill_signal'
        }, candidate, index));
    }

    if (params.goal === 'read_knowledge') {
      params.knowledge
        .filter(candidate => candidate.score >= 0.70)
        .slice(0, 3)
        .forEach((candidate, index) => add({
          type: 'knowledge',
          key: candidate.key,
          confidence: candidate.score,
          source: 'vector'
        }, candidate, index));
    }

    return additions.length > 0 ? [params.base, ...additions].slice(0, 4) : [params.base];
  }

  private buildSegment(params: {
    input: UnderstandingInput;
    intent: UnderstandingIntent;
    goal: UnderstandingGoal;
    confidence: number;
    preferred?: UnderstandingPreferredResource;
    needsFreshData: boolean;
    userWantsExecution: boolean;
    userWantsExplanation: boolean;
    safetyLevel: UnderstandingSegment['safetyLevel'];
    semanticRole: UnderstandingSemanticRole;
    blockedResourceActions: string[];
    dataReference: UnderstandingDataReference;
    reasonSummary: string;
  }): UnderstandingSegment {
    return {
      id: 'seg_1',
      textSpan: params.input.text,
      intent: params.intent,
      goal: params.goal,
      confidence: params.confidence,
      preferredResource: params.preferred,
      userWantsExecution: params.userWantsExecution,
      userWantsExplanation: params.userWantsExplanation,
      needsFreshData: params.needsFreshData,
      dataReference: params.dataReference.exists ? params.dataReference : undefined,
      safetyLevel: params.safetyLevel,
      semanticRole: params.semanticRole,
      blockedResourceActions: params.blockedResourceActions.length > 0 ? params.blockedResourceActions : undefined,
      reason: params.reasonSummary
    };
  }

  private inferSemanticRole(params: {
    intent: UnderstandingIntent;
    goal: UnderstandingGoal;
    isQuestion: boolean;
    needsFreshData: boolean;
    preferred?: UnderstandingPreferredResource;
    topKnowledge?: UnderstandingCandidate;
    topSkill?: UnderstandingCandidate;
    frameType?: string;
  }): UnderstandingSemanticRole {
    if (params.intent === 'social' || params.goal === 'smalltalk') return 'smalltalk';
    if (params.intent === 'recall_memory') return 'history_recall';
    if (params.intent === 'read_profile') return 'inspect_existing';
    if (params.intent === 'execute_action') return 'execute';
    if (params.intent === 'explain_viper' || params.goal === 'read_knowledge') return 'how_to';
    if (params.intent === 'answer_question') return params.needsFreshData ? 'inspect_existing' : 'how_to';
    if (params.intent === 'select_offer') return 'inspect_existing';
    if (params.intent === 'correct_previous') return 'why_explanation';
    return params.isQuestion ? 'how_to' : 'unknown';
  }

  private blockedActionsForRole(role: UnderstandingSemanticRole): string[] {
    switch (role) {
      case 'capability':
      case 'how_to':
      case 'why_explanation':
      case 'history_recall':
        return ['create_action', 'schedule_action', 'write_action'];
      case 'inspect_existing':
        return ['create_action'];
      default:
        return [];
    }
  }

  private inferDataReference(text: string): UnderstandingDataReference {
    const normalized = this.normalize(text);
    const strongPhrases = [
      'data ini',
      'hasil tadi',
      'hasil tool',
      'hasil kendaraan',
      'output tadi',
      'output sebelumnya',
      'laporan ini',
      'data json',
      'json ini'
    ];
    const weakPhrases = [
      'data',
      'hasil',
      'laporan',
      'json',
      'dataset'
    ];

    const strong = strongPhrases.find(phrase => normalized.includes(phrase));
    if (strong) {
      return { exists: true, source: 'ambiguous', confidence: 0.78, reason: `mentions data reference: ${strong}` };
    }

    const weak = weakPhrases.find(phrase => normalized.split(' ').includes(phrase));
    if (weak) {
      return { exists: true, source: 'ambiguous', confidence: 0.48, reason: `mentions possible data reference: ${weak}` };
    }

    return { exists: false, source: 'ambiguous', confidence: 0, reason: 'no data reference' };
  }

  private normalize(value: string): string {
    return String(value || '')
      .toLowerCase()
      .replace(/[\/_-]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private describeGoal(text: string, goal: UnderstandingGoal): string {
    const t = text.trim();
    switch (goal) {
      case 'read_knowledge': return `Memahami/menjelaskan: "${t}".`;
      case 'run_tool': return `Mengambil data untuk: "${t}".`;
      case 'run_skill': return `Menjalankan tindakan untuk: "${t}".`;
      case 'smalltalk': return `Berinteraksi sosial: "${t}".`;
      default: return `Memenuhi permintaan: "${t}".`;
    }
  }
}

export const understandingStage = new UnderstandingStage();

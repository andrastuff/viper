// ============================================================
// PerceptionStage V3 — Deterministic-only, no LLM classifier
// ============================================================
// Layer 1: Deterministic guards (0ms) — 100% reliable cases only
// Layer 2: SkillRouter — score registered skills via triggers
// Layer 3: Default direct_task (no LLM fallback)
//
// No hardcoded domain patterns. All skill recognition is driven
// by registered skill metadata (triggers, category, context).
// ============================================================

import { greetingDetector } from '../../../utils/greeting-detector.util';
import { appLogger } from '../../../utils/logger.util';
import { classifyDeterministicOfferResponse } from '../../../utils/offer-response-classifier.util';
import { detectEmotion } from '../../../utils/emotion-detector.util';
import { detectActiveContextContinuation } from '../../../utils/active-context-continuation.util';
import { skillRouter } from './skill-router.service';
import type {
  PerceptionFrame,
  PerceptionStageInput,
  PerceptionStageResult,
  SkillTarget
} from '../../../types/perception.types';
import type { UserMessageSignals } from '../../query-decomposition.service';
import type { WorkingMemoryData } from '../../../types/working-memory.type';

// ============================================================
// Constants
// ============================================================

const HIGH_CONFIDENCE = 0.92;
const MEDIUM_CONFIDENCE = 0.80;

// ============================================================
// Guard helpers
// ============================================================

function normalizeText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\/_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when text has signals that override social detection */
function hasOperationalSignal(signals: UserMessageSignals): boolean {
  return Boolean(
    signals.actionHints?.length ||
    signals.temporalHints?.length ||
    signals.temporalDetails?.length ||
    signals.entityHints?.length ||
    signals.comparison?.isComparison ||
    signals.skill?.hasStrongSignal
  );
}

/** Offer response guard: active offer + deterministic classifier */
function guardOfferResponse(
  text: string,
  workingMemory?: WorkingMemoryData | null
): PerceptionFrame | null {
  if (!workingMemory?.activeOffer) return null;
  const decision = classifyDeterministicOfferResponse(text, workingMemory.activeOffer);
  if (decision === true) {
    return {
      type: 'offer_response',
      operations: ['execute'],
      confidence: HIGH_CONFIDENCE,
      reasoning: ['Active offer accepted'],
      safety: { requiresConfirmation: false, sideEffectLevel: 'none' }
    };
  }
  if (decision === false) {
    return {
      type: 'offer_response',
      operations: ['clarify'],
      confidence: HIGH_CONFIDENCE,
      reasoning: ['Active offer rejected']
    };
  }
  return null;
}

/** General chat: social signals with no operational intent */
function guardGeneralChat(
  text: string,
  signals: UserMessageSignals
): PerceptionFrame | null {
  if (hasOperationalSignal(signals)) return null;

  const detection = greetingDetector.detect(text);
  if (!detection.isGreeting || detection.confidence < 0.6) return null;

  // SEMUA sapaan/sosial yang terdeteksi → skill_request GREETING (skill orkestrasi yang menangani).
  // Greeting menjadi skill candidate untuk understanding & planner, BUKAN hard-route general_chat.
  // "halo apa kabar"/"makasih"/"selamat pagi" semua dilayani skill greeting (first-class skill).
  return {
    type: 'skill_request',
    operations: ['clarify'],
    confidence: detection.confidence,
    reasoning: [`Greeting/social: ${detection.type} (${detection.reason})`],
    skillTarget: { slug: 'greeting', confidence: detection.confidence }
  };
}

/** Social acknowledgment: pure short reactions ("sip", "mantap", "ok") */
function guardSocialAcknowledgment(
  text: string,
  signals: UserMessageSignals
): PerceptionFrame | null {
  if (hasOperationalSignal(signals)) return null;
  const n = normalizeText(text);
  if (n.split(/\s+/).length > 5) return null;

  const ACKNOWLEDGMENT_RE =
    /^(sip|mantap|keren|bagus|wah+|wow+|oke|ok(ay)?|siap|noted|paham|mengerti|ngerti|i see|got it|clear|jelas|iya|benar|betul|tepat|luar biasa|hebat|menarik|asyik|nice|good|great|perfect|sempurna)(\s+(sekali|banget|bro|ya|sih|deh|gan|boss|dong))?$/;

  if (!ACKNOWLEDGMENT_RE.test(n)) return null;

  return {
    type: 'general_chat',
    operations: ['clarify'],
    confidence: HIGH_CONFIDENCE,
    reasoning: [`Social acknowledgment: "${n}"`]
  };
}

/** Continuation: active context follow-up */
function guardContinuation(
  text: string,
  workingMemory?: WorkingMemoryData | null
): PerceptionFrame | null {
  if (!workingMemory) return null;

  // Active context continuation (util handles contrastive + refine patterns)
  const acc = detectActiveContextContinuation(text, workingMemory);
  if (
    acc.type !== 'none' &&
    acc.type !== 'topic_change' &&
    acc.confidence >= 0.7 &&
    acc.resource
  ) {
    return {
      type: 'continuation',
      operations: ['execute', 'analyze'],
      confidence: acc.confidence,
      reasoning: ['Active context continuation', acc.reason],
      target: {
        resource: acc.resource.type as 'tool' | 'skill' | 'knowledge',
        key: acc.resource.key,
        kind: 'current_context'
      },
      activeContextContinuation: acc
    };
  }

  return null;
}

// ============================================================
// Temporal scope extractor
// ============================================================

function extractTemporalScope(signals: UserMessageSignals): PerceptionFrame['temporalScope'] | undefined {
  const details = signals.temporalDetails;
  if (!details || details.length === 0) {
    if (signals.temporalHints.length > 0) return { raw: signals.temporalHints.join(', ') };
    return undefined;
  }
  const detail = details[0];
  let relativeOffsetDays: number | undefined;
  if (detail.type === 'relative' && detail.normalizedValue) {
    const match = detail.normalizedValue.match(/^(-?\d+)\s*(day|hari|minggu|week|bulan|month)/i);
    if (match) {
      const num = Math.abs(parseInt(match[1], 10));
      const unit = match[2].toLowerCase();
      if (unit === 'hari' || unit === 'day') relativeOffsetDays = num;
      else if (unit === 'minggu' || unit === 'week') relativeOffsetDays = num * 7;
      else if (unit === 'bulan' || unit === 'month') relativeOffsetDays = num * 30;
    }
  }
  return { raw: detail.value, normalized: detail.normalizedValue, relativeOffsetDays };
}

// ============================================================
// PerceptionStage
// ============================================================

export class PerceptionStage {
  /**
   * V3 detection order (no LLM):
   * 1. Deterministic guards (offer_response, general_chat, acknowledgment, continuation)
   * 2. Comparison signal (from decomposition)
   * 3. SkillRouter — score all registered skills via triggers (≥ 0.55)
   * 4. Default → direct_task
   */
  async execute(input: PerceptionStageInput): Promise<PerceptionStageResult> {
    const { text, decomposition, workingMemory } = input;
    const signals = decomposition.signals;
    const emotion = detectEmotion(text);
    const appName = (input as any).appName || '';

    // Embedding selalu jalan — planner yang memutuskan apakah knowledge/skill/tool.

    appLogger.debug('[PerceptionStage V2] Starting', {
      text: text.substring(0, 80),
      hasWorkingMemory: !!workingMemory,
      emotion: emotion.emotion
    });

    // ---- Guard 1: Offer response ----
    const offerFrame = guardOfferResponse(text, workingMemory);
    if (offerFrame) {
      appLogger.debug('[PerceptionStage] → offer_response');
      return { frame: { ...offerFrame, emotion }, skipEmbedding: true };
    }

    // Catatan: routing skill spesifik (user_profile_recall, memory_recall, dll.) TIDAK
    // di-hardcode di sini. Ditangani secara GLOBAL oleh SkillRouter berbasis metadata
    // trigger (Layer 2). Kalau sebuah skill kurang tertangkap, perkuat dengan menambah
    // trigger di metadata skill-nya — bukan menambah guard khusus.

    // ---- Guard 2: General chat (social murni) ----
    // greetingDetector kini hanya menangkap sosial sejati (salam/terima kasih/perpisahan/ack) —
    // pertanyaan kapabilitas/self TIDAK lagi di sini, jadi aman skip embedding (sosial tak butuh RAG).
    const generalChatFrame = guardGeneralChat(text, signals) ?? guardSocialAcknowledgment(text, signals);
    if (generalChatFrame) {
      appLogger.debug('[PerceptionStage] → general_chat', { reason: generalChatFrame.reasoning[0] });
      return { frame: { ...generalChatFrame, emotion }, skipEmbedding: true };
    }

    // ---- Guard 3: Continuation (active context follow-up) ----
    const continuationFrame = guardContinuation(text, workingMemory);
    if (continuationFrame) {
      appLogger.debug('[PerceptionStage] → continuation', { confidence: continuationFrame.confidence });
      return {
        frame: { ...continuationFrame, temporalScope: extractTemporalScope(signals), emotion },
        skipEmbedding: continuationFrame.confidence >= 0.85
      };
    }

    // ---- Guard 4: Comparison (decomposition signal) ----
    if (signals.comparison?.isComparison) {
      appLogger.debug('[PerceptionStage] → comparison');
      return {
        frame: {
          type: 'comparison',
          operations: ['compare', 'analyze'],
          confidence: MEDIUM_CONFIDENCE,
          reasoning: [`Comparison signal: operator=${signals.comparison.operator}`],
          temporalScope: extractTemporalScope(signals),
          emotion
        }
      };
    }

    // ---- Layer 2: SkillRouter ----
    const routeResult = skillRouter.route(text, workingMemory);
    // Compute top candidates once — passed to planner as cognitive signal regardless of which path wins
    const skillCandidates = skillRouter.topCandidates(text, 3).filter(c => c.confidence >= 0.30);

    if (routeResult && routeResult.confidence >= 0.55) {
      const frame = this.buildSkillRequestFrame(routeResult, signals, emotion);
      appLogger.debug('[PerceptionStage] → skill_request', {
        slug: routeResult.slug,
        confidence: routeResult.confidence
      });
      return { frame, skipEmbedding: false, skillCandidates };
    }

    // ---- Default: direct_task ----
    appLogger.debug('[PerceptionStage] → direct_task (default)');
    return {
      frame: {
        type: 'direct_task',
        operations: ['execute'],
        confidence: 0.65,
        reasoning: ['No specific frame matched, defaulting to direct_task'],
        temporalScope: extractTemporalScope(signals),
        emotion
      },
      skillCandidates,
      skipEmbedding: false
    };
  }

  // ============================================================
  // Frame builder helpers
  // ============================================================

  private buildSkillRequestFrame(
    routeResult: NonNullable<ReturnType<typeof skillRouter.route>>,
    signals: UserMessageSignals,
    emotion: ReturnType<typeof detectEmotion>
  ): PerceptionFrame {
    const skillTarget: SkillTarget = {
      slug: routeResult.slug,
      confidence: routeResult.confidence,
      isReplay: routeResult.isReplay
    };

    const frame: PerceptionFrame = {
      type: 'skill_request',
      operations: ['execute'],
      confidence: routeResult.confidence,
      reasoning: [`SkillRouter: ${routeResult.slug} matched [${routeResult.matchedTriggers.join(', ')}]`],
      skillTarget,
      temporalScope: extractTemporalScope(signals),
      emotion
    };

    if (routeResult.isReplay) {
      frame.replay = { requested: true, source: 'memory', autoExecuteIfSingle: true, clarifyIfMultiple: true };
    }

    return frame;
  }
}

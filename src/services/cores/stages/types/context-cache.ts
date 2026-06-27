import type { AllowedOfferNaturalization } from '../../../../types/active-offer.types';
import type { EmotionResult } from '../../../../utils/emotion-detector.util';
import type { RecoveryContext } from '../../../../types/self-correction.types';
import type { HonestyAssessment } from '../../../../types/honesty.types';

// ============================================================
// Context Cache - For passing previous results to ChatStage
// ============================================================
// Allows ChatStage to respond with knowledge of previous tool execution
// ============================================================

export interface ContextCache {
  /**
   * Previous tool/handler execution results
   * Example: { sales: 1000, trend: -0.20, period: 'minggu ini' }
   */
  previousToolResults?: Record<string, unknown>;

  /**
   * Previous intent slug
   * Example: 'sales_report', 'get_weather'
   */
  previousIntent?: string;

  /**
   * Continuation type that led to this context
   * Example: 'export', 'refine', 'detail', 'workflow'
   */
  continuationType?: string;

  /**
   * Extracted entities from previous execution
   * Example: { location: 'jakarta', date: '2024-01-15' }
   */
  entities?: Record<string, unknown>;

  /**
   * Original user query that triggered the execution
   * Example: 'penjualan minggu ini'
   */
  originalQuery?: string;

  /**
   * Timestamp of when context was cached
   */
  timestamp?: number;

  /**
   * Tool/handler slug that produced the cached results
   * Example: 'get_time', 'xls_generator'
   */
  cachedToolSlug?: string;

  /**
   * Flag indicating if cached context is available
   */
  hasCachedContext?: boolean;

  // ✅ OPTIMIZATION: Episodic memories for long-term context
  episodicMemories?: Array<{
    summary?: string;
    content?: string;
    lastAccessedAt?: number;
  }>;

  // ✅ OPTIMIZATION: Working memory for current context
  workingMemory?: {
    activeIntent?: string | null;
    activeEntities?: Record<string, unknown>;
    activeTool?: string;
    continuationHints?: any;
  };

  allowedOffer?: AllowedOfferNaturalization;

  /**
   * Kapabilitas yang sedang aktif (C1). Memungkinkan Viper menjelaskan dirinya saat
   * user bertanya meta ("kok kamu tahu?", "bagaimana caranya?") — bukan menjawab kosong.
   */
  activeCapability?: {
    type: 'tool' | 'skill' | 'knowledge';
    key: string;
    identity: string;
    didWhat?: string;
  };

  /**
   * Tasks that failed or were skipped during execution.
   * Used by naturalization to be honest about partial success
   * instead of silently dropping or claiming full success.
   * Example: [{ key: 'overtime_calc', reason: 'skipped: dependency failed (attendance)', skipped: true }]
   */
  failedTasks?: Array<{ key: string; reason: string; skipped?: boolean }>;

  /**
   * Calibrated confidence tier for tone. Derived from plan/perception/vector confidence
   * + strategy + partial-failure. Lets naturalization speak as confidently as it actually is:
   * high → tegas, medium → hedge ringan, low → akui + tawarkan konfirmasi.
   */
  confidenceTier?: 'high' | 'medium' | 'low';

  /**
   * Response-level epistemic stance. Preferred over raw confidenceTier for naturalization tone.
   * Keeps prompt framing centralized: confident / hedged / clarify / admit_limit / verify.
   */
  honesty?: HonestyAssessment;

  emotion?: EmotionResult;

  recoveryContext?: RecoveryContext;
}

export interface ChatStageOptions {
  /**
   * Context cache from previous execution
   * If provided, ChatStage will include it in LLM prompt
   */
  contextCache?: ContextCache;
}

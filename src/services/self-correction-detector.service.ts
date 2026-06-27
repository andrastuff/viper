import type { SelfCorrectionInput, SelfCorrectionResult, RecoveryTrace, RecoveryType, RecoveryAction } from '../types/self-correction.types';
import {
  countToolResults,
  hasAnalyzerFailure,
  hasOnlyResource,
  hasTask,
  hasTinyGenericResult
} from '../utils/recovery-signal.util';

class SelfCorrectionDetectorService {
  detect(input: SelfCorrectionInput): SelfCorrectionResult {
    const trace: RecoveryTrace[] = [];

    const issue = this.detectFirstIssue(input);
    if (!issue) {
      return {
        shouldRecover: false,
        confidence: 1,
        action: 'continue',
        trace
      };
    }

    const item = this.toTrace(issue.type, issue.action, issue.reason, issue.confidence);
    trace.push(item);

    return {
      shouldRecover: issue.action !== 'continue',
      recoveryType: issue.type,
      reason: issue.reason,
      confidence: issue.confidence,
      action: issue.action,
      clarificationQuestion: issue.clarificationQuestion,
      trace,
      recoveryContext: {
        detectedIssue: issue.type,
        reason: issue.reason,
        recovered: false,
        blockedSuccessClaim: issue.action === 'block_success_claim',
        trace
      }
    };
  }

  private detectFirstIssue(input: SelfCorrectionInput): {
    type: RecoveryType;
    action: RecoveryAction;
    reason: string;
    confidence: number;
    clarificationQuestion?: string;
  } | null {
    const operations = input.perceptionFrame?.operations || [];
    const frameType = input.perceptionFrame?.type;
    const isComparison = frameType === 'comparison'
      || operations.includes('compare')
      || input.decompositionResult?.signals?.comparison?.isComparison === true;

    if (isComparison && (countToolResults(input.executionResult) < 2 || hasAnalyzerFailure(input.executionResult))) {
      return {
        type: 'temporal_mismatch',
        action: 'ask_clarification',
        reason: 'User requested comparison, but execution did not produce both baseline and comparison datasets.',
        confidence: 0.86,
        clarificationQuestion: 'Saya menangkap Anda ingin membandingkan dua periode, tetapi baru satu data yang berhasil saya ambil. Mau saya ambil periode pembandingnya sekarang?'
      };
    }

    if (
      frameType === 'skill_request'
      && input.perceptionFrame?.skillTarget?.slug === 'automation_manager'
      && input.perceptionFrame?.confidence
      && input.perceptionFrame.confidence >= 0.65
      && hasOnlyResource(input.plan, 'tool')
      && !hasTask(input.plan, 'skill', 'automation_manager')
    ) {
      return {
        type: 'wrong_resource',
        action: 'ask_clarification',
        reason: 'Perception detected automation request, but planner selected only operational tool tasks.',
        confidence: 0.82,
        clarificationQuestion: 'Saya menangkap ini sebagai automation, tetapi rencana yang terbentuk masih menjalankan data sekarang. Mau saya buatkan automation dari permintaan ini?'
      };
    }

    // route_mismatch: query butuh DATA SEGAR/REALTIME, tetapi yang dieksekusi adalah resource
    // recall/lookup (memory_recall / user_profile_recall). Mis. "cuaca hari ini" ter-route ke
    // memory_recall. Konservatif — hanya saat sinyal realtime EKSPLISIT & BUKAN self-recall.
    const routeMismatch = this.detectRouteMismatch(input);
    if (routeMismatch) return routeMismatch;

    const hasDataSkillWithDependency = (input.plan.tasks || []).some(task =>
      task.resource === 'skill'
      && task.depends_on?.length > 0
      && /analy(z|s)er|analysis|trend|xls|export/i.test(task.key)
    );

    if (hasDataSkillWithDependency && hasAnalyzerFailure(input.executionResult)) {
      return {
        type: 'missing_dependency_result',
        action: 'ask_clarification',
        reason: 'A data-dependent skill failed because dependency results were incomplete or empty.',
        confidence: 0.8,
        clarificationQuestion: 'Skill analisis membutuhkan data sumber, tetapi data dependensinya belum lengkap. Mau saya ambil ulang data sumbernya dulu?'
      };
    }

    if (hasTinyGenericResult(input.executionResult)) {
      return {
        type: 'result_irrelevant',
        action: 'ask_clarification',
        reason: 'Execution result is too generic to answer the operational request.',
        confidence: 0.72,
        clarificationQuestion: 'Hasil yang saya dapat belum berisi data operasional yang sesuai. Data apa yang ingin saya cek secara spesifik?'
      };
    }

    return null;
  }

  /** Resource kelas recall/lookup — menjawab dari ingatan, bukan data segar. */
  private readonly RECALL_RESOURCES = new Set(['memory_recall', 'user_profile_recall']);

  // SOLUSI anti-"regex domain berlebihan": SATU penanda kesegaran GENERIK & domain-agnostik.
  // Menggantikan kebutuhan whitelist per-domain (cuaca/harga/skor/berita/kurs/...) — apa pun
  // domainnya, "X terkini/terbaru/sekarang/live" menandakan butuh data segar.
  // Sengaja TANPA "hari ini/today" karena itu sering dipakai self-recall ("apa yang saya tanyakan hari ini").
  private readonly FRESH_INFO_MARKERS =
    /\b(sekarang|saat ini|terkini|terbaru|update terbaru|real[\s-]?time|live|now|current|latest)\b/i;

  /**
   * Apakah query butuh data segar/eksternal? Dua sumber, keduanya generik (bukan domain regex):
   *  1) signal bersama `asksForRealtimeData` (sudah dibersihkan dari "status"), DAN/ATAU
   *  2) penanda kesegaran generik di atas — menutup domain yang tak masuk whitelist sempit.
   */
  private needsFreshInfo(input: SelfCorrectionInput): boolean {
    const signals = (input.decompositionResult?.signals || {}) as { asksForRealtimeData?: boolean };
    if (signals.asksForRealtimeData === true) return true;
    return this.FRESH_INFO_MARKERS.test(String(input.input?.text || ''));
  }

  /**
   * Deteksi mismatch jenis-hasil: query minta data segar/realtime tapi dieksekusi recall.
   * KONSERVATIF (cegah false positive): butuh SEMUA — ada task recall, sinyal realtime eksplisit,
   * dan query BUKAN self-recall ("apa yang saya tanyakan ...", "riwayat ...").
   */
  private detectRouteMismatch(input: SelfCorrectionInput): {
    type: RecoveryType; action: RecoveryAction; reason: string; confidence: number; clarificationQuestion?: string;
  } | null {
    const ranRecall = (input.plan?.tasks || []).some(
      task => task.resource === 'skill' && this.RECALL_RESOURCES.has(String(task.key))
    );
    if (!ranRecall) return null;

    const text = String(input.input?.text || '');
    // Self-recall MEMANG memakai recall → jangan ditandai mismatch.
    if (this.isSelfRecallQuery(text)) return null;

    // Sinyal "butuh data segar" harus EKSPLISIT (konservatif). Lihat needsFreshInfo.
    if (!this.needsFreshInfo(input)) return null;

    return {
      type: 'route_mismatch',
      action: 'ask_clarification',
      reason: 'Query needs fresh/realtime info, but execution used a recall/lookup resource (memory).',
      confidence: 0.8,
      clarificationQuestion: 'Sepertinya Anda menanyakan informasi terkini, bukan riwayat percakapan. Saya belum punya kapabilitas data tersebut di sistem ini — boleh perjelas yang Anda butuhkan?'
    };
  }

  /** Query yang menanyakan riwayat/aktivitas user sendiri (legit memakai recall). */
  private isSelfRecallQuery(text: string): boolean {
    const n = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (/\b(riwayat|history)\b/.test(n)) return true;
    return /\bapa(\s+saja)?\b/.test(n)
      && /\b(saya|aku|kita|kamu|viper)\b/.test(n)
      && /\b(tanya|tanyakan|tanyain|kerjakan|kerja|lakukan|bahas|minta|diskusikan)\b/.test(n);
  }

  private toTrace(type: RecoveryType, action: RecoveryAction, reason: string, confidence: number): RecoveryTrace {
    return {
      type,
      action,
      reason,
      confidence,
      timestamp: Date.now()
    };
  }
}

export const selfCorrectionDetectorService = new SelfCorrectionDetectorService();

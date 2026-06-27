import type { PipelineInput } from '../types';
import type { WorkingMemoryData } from '../types/working-memory.type';

export type CorrectionDecision =
  | {
      isCorrection: false;
      reason: string;
    }
  | {
      isCorrection: true;
      action: 'ask_clarification' | 'rewrite';
      reason: string;
      rewrittenText?: string;
      clarificationQuestion?: string;
      clearActiveContext: boolean;
    };

class CorrectionStateService {
  detect(input: PipelineInput, workingMemory?: WorkingMemoryData | null): CorrectionDecision {
    if (input.attributes?.correctionHandled === true) {
      return { isCorrection: false, reason: 'already_handled' };
    }

    const text = String(input.text || '').trim();
    const normalized = this.normalize(text);
    if (!normalized) return { isCorrection: false, reason: 'empty' };

    const rewrittenText = this.extractReplacementText(text);
    if (rewrittenText) {
      return {
        isCorrection: true,
        action: 'rewrite',
        reason: 'explicit_replacement',
        rewrittenText,
        clearActiveContext: true
      };
    }

    if (this.isBareCorrection(normalized)) {
      return {
        isCorrection: true,
        action: 'ask_clarification',
        reason: 'bare_correction',
        clarificationQuestion: this.buildClarificationQuestion(workingMemory),
        clearActiveContext: false
      };
    }

    return { isCorrection: false, reason: 'not_correction' };
  }

  private normalize(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s,.-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private extractReplacementText(text: string): string | null {
    const patterns = [
      /\b(?:maksud\s+saya|maksudnya|yang\s+saya\s+maksud|harusnya|seharusnya)\b\s*[:,\-]?\s*(.+)$/i,
      /^\s*bukan\s+.+?\s*,?\s*(?:tapi|tetapi|melainkan)\s+(.+)$/i,
      /^\s*salah\s*,\s*(.+)$/i
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      const candidate = match?.[1]?.trim();
      if (candidate && this.hasUsefulReplacement(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  private hasUsefulReplacement(text: string): boolean {
    const normalized = this.normalize(text);
    if (!normalized) return false;
    if (this.isBareCorrection(normalized)) return false;
    return normalized.length >= 3;
  }

  private isBareCorrection(normalized: string): boolean {
    return /^(bukan|bukan itu|bukan yang itu|salah|salah itu|nggak itu|nggak begitu|gak itu|ga itu|maksud saya bukan itu|bukan maksud saya)$/.test(normalized);
  }

  private buildClarificationQuestion(workingMemory?: WorkingMemoryData | null): string {
    const lastTarget = workingMemory?.activeTool || workingMemory?.activeSkill || workingMemory?.activeIntent;
    if (lastTarget) {
      return `Baik, saya tangkap ada yang perlu dikoreksi dari konteks ${lastTarget}. Maksud yang benar ingin saya proses apa?`;
    }
    return 'Baik, bagian mana yang ingin dikoreksi? Tulis maksud yang benar agar saya proses ulang.';
  }
}

export const correctionStateService = new CorrectionStateService();

import type { PipelineInput, PipelineResult } from '../types';
import type { ActiveOffer } from '../types/active-offer.types';
import { globalCache } from '../utils/cache-helper.util';
import { PipelineFormatter } from '../utils/pipeline-formatter.util';
import { isExitModeText } from '../utils/text-intent-cleanup.util';
import { handleTradingManager } from '../skills/trading_manager.skill';
import { TRADING_MANAGER_MODE, withTradingManagerMode } from '../utils/trading-manager-mode-guard.util';
import { workingMemoryService } from './memories/workingMemory.service';
import { OfferResolver } from './cores/resolvers/offer.resolver';
import { NaturalizationStage } from './cores/stages/naturalization.stage';
import { agentRepository } from '../repositories/agent.repository';
import { appLogger } from '../utils/logger.util';
import { randomUUID } from 'crypto';

// Pesan terakhir bila formatResult tak mengenali kind. Dipakai juga sebagai penanda
// "perlu naturalisasi LLM" (fast-path: kind dikenal → langsung pakai teks deterministik).
const GENERIC_RESULT_FALLBACK = 'Trading Manager memproses command Anda.';

const TTL_MS = 5 * 60 * 1000;

export interface TradingManagerModeState {
  active: true;
  enteredAt: number;
  lastDraftSessionId?: string;
}

class TradingManagerModeService {
  private offerResolver = new OfferResolver();
  private naturalizationStage = new NaturalizationStage();

  async get(userId: string, appName: string): Promise<TradingManagerModeState | null> {
    return globalCache.get<TradingManagerModeState>(this.key(userId, appName), {
      redisKey: this.key(userId, appName)
    });
  }

  async enter(userId: string, appName: string): Promise<void> {
    const existing = await this.get(userId, appName);
    await globalCache.set(this.key(userId, appName), {
      active: true,
      enteredAt: existing?.enteredAt || Date.now(),
      lastDraftSessionId: existing?.lastDraftSessionId
    }, {
      ttl: TTL_MS,
      redisKey: this.key(userId, appName)
    });
  }

  async exit(userId: string, appName: string): Promise<void> {
    await this.clearTradingOffer(userId, appName);
    await globalCache.del(this.key(userId, appName), {
      redisKey: this.key(userId, appName)
    });
  }

  isEnterIntent(text: string): boolean {
    const normalized = this.normalize(text);
    return normalized === '/trading manager' ||
      normalized === '/trading' ||
      normalized === '/trading-manager';
  }

  isExitIntent(text: string): boolean {
    return isExitModeText(text, ['trading', 'trading manager']);
  }

  async handle(input: PipelineInput, startTotal: number): Promise<PipelineResult> {
    if (this.isExitIntent(input.text)) {
      await this.exit(input.user_id, input.app_name);
      return this.buildEarlyStreamingResponse(input, {
        intent: 'trading_manager_mode_exit',
        score: 1,
        message: 'Mode trading manager sudah ditutup. Sesi trading yang sedang berjalan tetap berjalan sampai dihentikan dari dalam mode trading manager.'
      }, startTotal);
    }

    await this.enter(input.user_id, input.app_name);

    const modeInput = withTradingManagerMode(input);
    const offerResult = await this.tryResolveTradingOffer(modeInput, startTotal);
    if (offerResult) return offerResult;

    const params = { __godMode: TRADING_MANAGER_MODE };
    const result = this.isEnterIntent(input.text)
      ? await handleTradingManager({ ...params, action: 'help' }, modeInput)
      : await handleTradingManager(params, modeInput);

    await this.updateStateFromResult(input.user_id, input.app_name, result);
    await this.updateOfferFromResult(input.user_id, input.app_name, result);
    const message = await this.naturalizeResult(result, modeInput, this.formatResult(result));

    return this.buildEarlyStreamingResponse(input, {
      intent: String((result as any)?.kind || 'trading_manager'),
      score: (result as any)?.success === false ? 0.7 : 1,
      message,
      apiResult: result,
      metadata: {
        executedTasks: 1,
        totalTasks: 1,
        executedTasksDetails: [{ key: TRADING_MANAGER_MODE, resource: 'skill' }]
      }
    }, startTotal);
  }

  private async tryResolveTradingOffer(input: PipelineInput, startTotal: number): Promise<PipelineResult | null> {
    const workingMemory = await workingMemoryService.get(input.user_id, input.app_name);
    const offer = workingMemory?.activeOffer;
    if (!this.isTradingOffer(offer)) return null;

    const resolution = await this.offerResolver.resolve(input, workingMemory);
    if (!resolution.isOfferResponse) return null;

    if (resolution.accepted && resolution.shouldExecute) {
      await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'accepted');
      const result = await handleTradingManager({
        ...(resolution.params || {}),
        __godMode: TRADING_MANAGER_MODE
      }, input);
      await this.updateStateFromResult(input.user_id, input.app_name, result);
      const message = await this.naturalizeResult(result, input, this.formatResult(result));
      return this.buildEarlyStreamingResponse(input, {
        intent: String((result as any)?.kind || 'trading_manager'),
        score: (result as any)?.success === false ? 0.7 : 1,
        message,
        apiResult: result,
        metadata: {
          executedTasks: 1,
          totalTasks: 1,
          executedTasksDetails: [{ key: TRADING_MANAGER_MODE, resource: 'skill' }]
        }
      }, startTotal);
    }

    if (resolution.accepted && !resolution.shouldExecute && resolution.message) {
      return this.buildEarlyStreamingResponse(input, {
        intent: 'active_offer',
        score: resolution.offer?.confidence || 1,
        message: resolution.message
      }, startTotal);
    }

    if (resolution.accepted === false) {
      await workingMemoryService.updateActiveOfferStatus(input.user_id, input.app_name, 'rejected');
      return this.buildEarlyStreamingResponse(input, {
        intent: 'offer_rejected',
        score: 1,
        message: resolution.message || 'Oke, draft trading saya batalkan. Tidak ada order atau sesi baru yang saya jalankan.'
      }, startTotal);
    }

    return null;
  }

  private async naturalizeResult(result: unknown, input: PipelineInput, fallback: string): Promise<string> {
    const record = (result && typeof result === 'object') ? result as Record<string, any> : {};

    if (record.kind === 'trading_mode_required') {
      return fallback;
    }

    // FAST PATH: control surface = teks deterministik `formatResult` sudah rapi & akurat untuk
    // semua kind dikenal. Skip LLM (berat, 12s) → respons instan, konsisten, hemat. LLM HANYA
    // dipakai bila formatResult tak punya pesan khusus (kind tak terduga = fallback generik).
    if (fallback !== GENERIC_RESULT_FALLBACK) {
      return fallback;
    }

    try {
      const agent = await agentRepository.findBySlug(input.app_name);
      if (!agent) return fallback;

      const allowedOffer = record.nextRefine
        ? {
            label: String(record.nextRefine.label || 'Mulai sesi trading'),
            reason: String(record.nextRefine.reason || 'Draft goal trading siap dijalankan.'),
            suggestedText: String(record.nextRefine.suggestedText || 'Mau saya mulai sesi trading ini sekarang?')
          }
        : undefined;

      const naturalized = await this.naturalizationStage.execute(
        { [String(record.kind || TRADING_MANAGER_MODE)]: result },
        withTradingManagerMode(input),
        agent,
        {
          timeout: 12000,
          contextCache: {
            originalQuery: input.text,
            activeCapability: {
              type: 'skill',
              key: TRADING_MANAGER_MODE,
              identity: 'Trading Manager mode',
              didWhat: 'mengelola draft, konfirmasi, status, dan kontrol sesi trading secara terisolasi'
            },
            allowedOffer
          }
        }
      );

      if (!naturalized || this.isRawJsonFallback(naturalized)) return fallback;
      return naturalized;
    } catch (error) {
      appLogger.warn('[TradingManagerMode] Naturalization failed, using deterministic fallback', {
        userId: input.user_id,
        appName: input.app_name,
        kind: record.kind,
        error: error instanceof Error ? error.message : String(error)
      });
      return fallback;
    }
  }

  private buildEarlyStreamingResponse(
    input: PipelineInput,
    decision: {
      intent: string;
      score: number;
      message: string;
      apiResult?: unknown;
      metadata?: Partial<PipelineResult['metadata']>;
    },
    startTotal: number
  ): PipelineResult {
    if (input.streamContext?.stream && decision.message) {
      input.streamContext.emit({ type: 'token', text: decision.message });
    }

    return PipelineFormatter.buildEarly(decision, startTotal);
  }

  private isRawJsonFallback(value: string): boolean {
    const trimmed = String(value || '').trim();
    return trimmed.startsWith('{') || trimmed.startsWith('[');
  }

  private async updateStateFromResult(userId: string, appName: string, result: unknown): Promise<void> {
    const record = (result && typeof result === 'object') ? result as Record<string, any> : {};
    const existing = await this.get(userId, appName);
    if (!existing) return;

    const draftSessionId = record.kind === 'trading_goal_draft'
      ? record.session?.sessionId
      : undefined;
    const shouldClearDraft = [
      'trading_started',
      'trading_stopped',
      'trading_paused',
      'trading_resumed'
    ].includes(String(record.kind || ''));

    await globalCache.set(this.key(userId, appName), {
      active: true,
      enteredAt: existing.enteredAt,
      lastDraftSessionId: shouldClearDraft ? undefined : (draftSessionId || existing.lastDraftSessionId)
    }, {
      ttl: TTL_MS,
      redisKey: this.key(userId, appName)
    });
  }

  private async updateOfferFromResult(userId: string, appName: string, result: unknown): Promise<void> {
    const record = (result && typeof result === 'object') ? result as Record<string, any> : {};
    if (record.kind !== 'trading_goal_draft' || !record.nextRefine) return;

    const refine = record.nextRefine;
    const offer: ActiveOffer = {
      id: `offer_${randomUUID()}`,
      status: 'active',
      type: 'refine_skill',
      scope: 'god-mode',
      requiredGodMode: TRADING_MANAGER_MODE,
      label: String(refine.label || 'Mulai sesi trading'),
      suggestedText: String(refine.suggestedText || 'Mau saya mulai sesi trading ini sekarang?'),
      reason: String(refine.reason || 'Draft goal trading siap dijalankan.'),
      source: {
        resource: 'skill',
        key: TRADING_MANAGER_MODE,
      },
      target: {
        resource: 'skill',
        key: TRADING_MANAGER_MODE,
        paramsPatch: refine.paramsPatch || {},
      },
      expectedAnswer: 'boolean',
      confidence: 0.98,
      safety: {
        requiresConfirmation: true,
        sideEffectLevel: 'external',
      },
      expiresAt: Date.now() + 2 * 60 * 1000,
      createdAt: Date.now(),
    };

    await workingMemoryService.setActiveOffer(userId, appName, offer);
  }

  private async clearTradingOffer(userId: string, appName: string): Promise<void> {
    const memory = await workingMemoryService.get(userId, appName);
    if (this.isTradingOffer(memory?.activeOffer)) {
      await workingMemoryService.updateActiveOfferStatus(userId, appName, 'cleared');
    }
  }

  private isTradingOffer(offer?: ActiveOffer | null): offer is ActiveOffer {
    return offer?.status === 'active' &&
      offer.target?.resource === 'skill' &&
      offer.target?.key === TRADING_MANAGER_MODE;
  }

  private formatResult(result: unknown): string {
    const record = (result && typeof result === 'object') ? result as Record<string, any> : {};

    if (record.kind === 'trading_goal_draft') {
      const session = record.session || {};
      const lines = [
        'Draft goal trading siap dijalankan.',
        '',
        `Target: ${session.target ?? '-'} USDT`,
        `Max loss: ${session.maxLoss ?? '-'} USDT`,
        session.takeProfitPerTrade != null ? `Take profit per open: ${session.takeProfitPerTrade} USDT` : '',
        `Leverage: ${session.leverage ?? '-'}x`,
        `Mode: ${session.mode ?? '-'}`,
        `Market: ${session.marketMode ?? '-'}${session.entryAggression ? ` (${session.entryAggression})` : ''}`,
        session.marketMode === 'volatile'
          ? 'Simbol: dipilih otomatis dari coin teraktif saat mulai.'
          : Array.isArray(session.symbols) ? `Simbol: ${session.symbols.join(', ')}` : '',
        session.trailingStop ? 'Trailing stop: ON (breakeven 0.5R, trail ATR 2x).' : '',
        '',
        'Ini belum berjalan. Jawab `ya` untuk mulai sesi trading ini.'
      ].filter(Boolean);

      if (record.nextRefine?.suggestedText) {
        lines.push('', String(record.nextRefine.suggestedText));
      }

      return lines.join('\n');
    }

    if (typeof record.summary === 'string' && record.summary.trim()) return record.summary;

    if (record.kind === 'trading_goal_needs_market_mode') {
      return 'Goal hampir lengkap. Pilih market terakhir: `stable` atau `volatile`.';
    }

    if (record.kind === 'trading_started') {
      const session = record.session || {};
      const effMode = record.effectiveMode || session.mode || '-';
      const warn = record.effectiveMode === 'live'
        ? '🚨 LIVE — UANG ASLI di Binance mainnet.'
        : record.downgraded
          ? `Catatan: mode ${session.mode} diminta tapi gate/kredensial belum siap → turun ke PAPER (aman).`
          : '';
      return [
        'Sesi trading dimulai.',
        '',
        `Mode eksekusi: ${effMode}`,
        `Market: ${session.marketMode ?? '-'}`,
        `Target: ${session.target ?? '-'} USDT`,
        `Max loss: ${session.maxLoss ?? '-'} USDT`,
        `Leverage: ${session.leverage ?? '-'}x`,
        warn,
        'Cek progres dengan `pnl saya`.'
      ].filter(Boolean).join('\n');
    }

    if (record.kind === 'trading_stopped') {
      return '⏹️ Sesi trading dihentikan. Posisi terbuka ditutup.';
    }
    if (record.kind === 'trading_paused') {
      return '⏸️ Sesi trading dijeda. Posisi tetap dijaga; lanjutkan dengan `resume trading`.';
    }
    if (record.kind === 'trading_resumed') {
      const effMode = record.effectiveMode || record.session?.mode || '-';
      return `▶️ Sesi trading dilanjutkan — monitoring aktif (mode ${effMode}).`;
    }

    if (record.kind === 'trading_help') {
      const commandLines = Array.isArray(record.commands)
        ? record.commands.map((item: any, index: number) => {
            const command = String(item.command || '').trim();
            const purpose = String(item.purpose || '').trim();
            return `${index + 1}. ${command}${purpose ? `\n   ${purpose}` : ''}`;
          })
        : [];

      return [
        record.summary || 'Trading Manager aktif.',
        commandLines.length ? ['', 'Daftar command:', ...commandLines].join('\n') : '',
      ].filter(Boolean).join('\n');
    }

    if (Array.isArray(record.errors) && record.errors.length > 0) {
      return `Trading Manager belum bisa lanjut: ${record.errors.join(', ')}`;
    }

    if (record.kind === 'trading_mode_required') {
      return record.summary || 'Trading Manager hanya bisa digunakan setelah masuk mode `/trading manager`.';
    }

    if (record.kind === 'trading_start_rejected') {
      const hints = record.recommendation?.messageHints;
      if (Array.isArray(hints) && hints.length) return hints.join('\n');
      return '❌ Sesi tidak dapat dimulai.';
    }

    return GENERIC_RESULT_FALLBACK;
  }

  private normalize(text: string): string {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}/\s-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private key(userId: string, appName: string): string {
    return `trading-manager-mode:${appName}:${userId}`;
  }
}

export const tradingManagerModeService = new TradingManagerModeService();

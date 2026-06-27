import type { PipelineInput, PipelineResult } from '../types';
import { globalCache } from '../utils/cache-helper.util';
import { automationModeService } from './automation-mode.service';
import { userProfileModeService } from './user-profile-mode.service';
import { tradingManagerModeService } from './trading-manager-mode.service';
import { broadcastModeChange as broadcastModeChangeUtil } from '../utils/websocket-broadcast.util';
import { appLogger } from '../utils/logger.util';
import { chatWsService, WS_MESSAGE_TYPE } from './chat-ws.service';
import { workingMemoryService } from './memories/workingMemory.service';
import type { ActiveOffer } from '../types/active-offer.types';
import { PipelineFormatter } from '../utils/pipeline-formatter.util';

const TTL_MS = 5 * 60 * 1000;

export type GodModeName =
  | 'automation_manager'
  | 'user_profile'
  | 'trading_manager';

export interface GodModeState {
  active: true;
  mode: GodModeName;
  enteredAt: number;
  expiresAt?: number;
}

interface GodModeHandler {
  mode: GodModeName;
  isEnterIntent(text: string): boolean;
  isExitIntent(text: string): boolean;
  isActive(userId: string, appName: string): Promise<boolean>;
  handle(input: PipelineInput, startTotal: number): Promise<PipelineResult>;
  exit(userId: string, appName: string): Promise<void>;
}

class GodModeManagerService {
  private handlers: GodModeHandler[] = [
    {
      mode: 'automation_manager',
      isEnterIntent: text => automationModeService.isEnterIntent(text),
      isExitIntent: text => automationModeService.isExitIntent(text),
      isActive: async (userId, appName) => !!await automationModeService.get(userId, appName),
      handle: (input, startTotal) => automationModeService.handle(input, startTotal),
      exit: (userId, appName) => automationModeService.exit(userId, appName)
    },
    {
      mode: 'user_profile',
      isEnterIntent: text => userProfileModeService.isEnterIntent(text),
      isExitIntent: text => userProfileModeService.isExitIntent(text),
      isActive: async (userId, appName) => !!await userProfileModeService.get(userId, appName),
      handle: (input, startTotal) => userProfileModeService.handle(input, startTotal),
      exit: (userId, appName) => userProfileModeService.exit(userId, appName)
    },
    {
      mode: 'trading_manager',
      isEnterIntent: text => tradingManagerModeService.isEnterIntent(text),
      isExitIntent: text => tradingManagerModeService.isExitIntent(text),
      isActive: async (userId, appName) => !!await tradingManagerModeService.get(userId, appName),
      handle: (input, startTotal) => tradingManagerModeService.handle(input, startTotal),
      exit: (userId, appName) => tradingManagerModeService.exit(userId, appName)
    }
  ];

  async get(userId: string, appName: string): Promise<GodModeState | null> {
    return globalCache.get<GodModeState>(this.key(userId, appName), {
      redisKey: this.key(userId, appName)
    });
  }

  async shouldHandle(input: PipelineInput): Promise<boolean> {
    return !!await this.get(input.user_id, input.app_name) ||
      this.handlers.some(handler => handler.isEnterIntent(input.text));
  }

  isEnterCommand(text: string): boolean {
    return this.handlers.some(handler => handler.isEnterIntent(text));
  }

  async shouldExitActiveMode(input: PipelineInput): Promise<boolean> {
    const activeState = await this.get(input.user_id, input.app_name);
    if (!activeState) return false;

    const activeHandler = this.handlers.find(handler => handler.mode === activeState.mode);
    return activeHandler?.isExitIntent(input.text) || false;
  }

  async exitActiveMode(input: PipelineInput, startTotal: number): Promise<PipelineResult> {
    const activeState = await this.get(input.user_id, input.app_name);
    await this.clear(input.user_id, input.app_name);

    const modeLabel = activeState?.mode
      ? activeState.mode.replace(/_/g, ' ')
      : 'aktif';

    return PipelineFormatter.buildEarly({
      intent: 'god_mode_exit',
      score: 1,
      message: `Mode ${modeLabel} sudah ditutup.`
    }, startTotal);
  }

  async handle(input: PipelineInput, startTotal: number): Promise<PipelineResult> {
    const activeState = await this.get(input.user_id, input.app_name);
    const enterTarget = this.handlers.find(handler => handler.isEnterIntent(input.text));
    const target = enterTarget ||
      (activeState ? this.handlers.find(handler => handler.mode === activeState.mode) : undefined);

    if (!target) {
      throw new Error('GodModeManagerService.handle called without matching mode');
    }

    // ✅ BROADCAST: Entering god mode
    for (const handler of this.handlers) {
      if (handler.mode !== target.mode) {
        await handler.exit(input.user_id, input.app_name);
      }
    }
    await this.clearIncompatibleActiveOffer(input.user_id, input.app_name, target.mode);

    const enteredAt = activeState?.mode === target.mode ? activeState.enteredAt : Date.now();
    const expiresAt = Date.now() + TTL_MS;
    await this.set(input.user_id, input.app_name, target.mode, enteredAt, expiresAt);

    if (enterTarget || activeState?.mode === target.mode) {
      // Explicit slash enter and active-mode traffic refresh the UI expiry timer.
      this.broadcastModeChange(input.user_id, input.app_name, 'god-mode', target.mode, expiresAt);
    }

    const result = await target.handle(input, startTotal);

    if (target.isExitIntent(input.text)) {
      await this.clear(input.user_id, input.app_name);
    }

    return result;
  }

  async replayActiveModeToClient(
    clientId: string,
    userId: string,
    appName: string
  ): Promise<void> {
    const activeState = await this.get(userId, appName);
    if (!activeState) return;

    const sent = chatWsService.sendToClient(clientId, {
      type: WS_MESSAGE_TYPE.NOTIFICATION,
      event: 'mode_change',
      mode: 'god-mode',
      modeName: activeState.mode,
      godModeName: activeState.mode,
      expiresAt: activeState.expiresAt ?? Date.now() + TTL_MS,
      timestamp: Date.now(),
      message: `Entered ${activeState.mode} mode`,
      replay: true
    });

    appLogger.info('[GodModeManager] Active mode replayed to WebSocket client', {
      clientId,
      userId,
      appName,
      mode: activeState.mode,
      sent
    });
  }

  async clear(userId: string, appName: string): Promise<void> {
    for (const handler of this.handlers) {
      await handler.exit(userId, appName);
    }
    await this.clearIncompatibleActiveOffer(userId, appName, null);

    await globalCache.del(this.key(userId, appName), {
      redisKey: this.key(userId, appName)
    });
    
    // ✅ BROADCAST: Exiting god mode (return to chat mode)
    this.broadcastModeChange(userId, appName, 'chat-mode', null);
  }

  private async set(
    userId: string,
    appName: string,
    mode: GodModeName,
    enteredAt = Date.now(),
    expiresAt = Date.now() + TTL_MS
  ): Promise<void> {
    await globalCache.set(this.key(userId, appName), {
      active: true,
      mode,
      enteredAt,
      expiresAt
    }, {
      ttl: TTL_MS,
      redisKey: this.key(userId, appName)
    });
  }

  private key(userId: string, appName: string): string {
    return `god-mode:${appName}:${userId}`;
  }

  /**
   * Broadcast mode change event to user's WebSocket connections
   */
  private broadcastModeChange(
    userId: string,
    appName: string,
    mode: 'god-mode' | 'chat-mode',
    godModeName: GodModeName | null,
    expiresAt?: number | null
  ): void {
    // ✅ USE REUSABLE UTILS
    broadcastModeChangeUtil(userId, mode, godModeName, expiresAt);
  }

  private async clearIncompatibleActiveOffer(
    userId: string,
    appName: string,
    mode: GodModeName | null
  ): Promise<void> {
    const memory = await workingMemoryService.get(userId, appName);
    const offer = memory?.activeOffer;
    if (!offer || offer.status !== 'active') return;
    if (mode && this.isOfferCompatibleWithMode(offer, mode)) return;

    await workingMemoryService.updateActiveOfferStatus(userId, appName, 'cleared');
    appLogger.info('[GodModeManager] Cleared active offer during mode boundary', {
      userId,
      appName,
      mode,
      offerType: offer.type,
      target: `${offer.target?.resource}:${offer.target?.key}`
    });
  }

  private isOfferCompatibleWithMode(offer: ActiveOffer, mode: GodModeName): boolean {
    if (offer.scope === 'god-mode' && offer.requiredGodMode) {
      return offer.requiredGodMode === mode;
    }

    if (offer.target?.resource !== 'skill') return false;
    if (mode === 'trading_manager') return offer.target.key === 'trading_manager';
    if (mode === 'automation_manager') return offer.target.key === 'automation_manager';
    if (mode === 'user_profile') {
      return offer.target.key === 'user_profile' ||
        offer.target.key === 'user_profile_recall' ||
        offer.target.key === 'user_profile_mode';
    }
    return false;
  }
}

export const godModeManagerService = new GodModeManagerService();

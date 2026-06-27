import type { PipelineInput } from '../types';
import type { PlannerOutput } from '../types/planner.types';

export const TRADING_MANAGER_MODE = 'trading_manager';

export function isTradingManagerTask(resource?: string, key?: string): boolean {
  return resource === 'skill' && key === TRADING_MANAGER_MODE;
}

export function containsTradingManagerTask(plan?: PlannerOutput | null): boolean {
  return !!plan?.tasks?.some(task => isTradingManagerTask(task.resource, task.key));
}

export function isTradingManagerModeActive(input?: PipelineInput | null, params?: Record<string, unknown>): boolean {
  const attributes = input?.attributes || {};
  return attributes.godModeName === TRADING_MANAGER_MODE ||
    attributes.activeGodMode === TRADING_MANAGER_MODE ||
    attributes.tradingManagerModeActive === true ||
    params?.__godMode === TRADING_MANAGER_MODE;
}

export function withTradingManagerMode(input: PipelineInput): PipelineInput {
  return {
    ...input,
    attributes: {
      ...(input.attributes || {}),
      godModeName: TRADING_MANAGER_MODE,
      activeGodMode: TRADING_MANAGER_MODE,
      tradingManagerModeActive: true
    }
  };
}

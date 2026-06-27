import { config } from './config';

const USER_ID_KEY = 'viper_user_id';
const LEGACY_USER_ID_KEY = 'ai_chat_user_id';

function createLocalUserId(): string {
  return `user_${Math.random().toString(36).slice(2, 11)}`;
}

function isInvalidUserId(value: string | null): boolean {
  if (!value) return true;
  const normalized = value.trim().toLowerCase();
  return normalized === 'anonymous' || normalized === 'undefined' || normalized === 'null';
}

export function getSessionUserId(): string {
  try {
    const current = localStorage.getItem(USER_ID_KEY);
    if (!isInvalidUserId(current)) {
      return current!.trim();
    }

    const legacy = localStorage.getItem(LEGACY_USER_ID_KEY);
    const nextUserId = !isInvalidUserId(legacy)
      ? legacy!.trim()
      : config.defaultUserId || createLocalUserId();

    localStorage.setItem(USER_ID_KEY, nextUserId);
    return nextUserId;
  } catch {
    return config.defaultUserId || 'local_user';
  }
}

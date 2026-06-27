// ============================================================
// Storage Manager - LocalStorage Wrapper
// ============================================================
// Handles all LocalStorage operations for chat messages
// ============================================================

import { config } from './config';
import { getSessionUserId } from './session';

export interface StoredMessage {
  id: string;
  type: 'user' | 'ai' | 'system' | 'error';
  text: string;
  timestamp: number;
  status: string;
  metadata?: Record<string, unknown>;
  error?: { message: string; name: string } | null;
  /** Korelasi streaming: menautkan event stream ke bubble yang sama. */
  requestId?: string;
}

class StorageManager {
  private getStorageKey(): string {
    const userId = this.getUserId();
    return `viper_messages_${userId}`;
  }

  getMessages(): StoredMessage[] {
    try {
      const key = this.getStorageKey();
      const json = localStorage.getItem(key);
      if (!json) return [];

      const messages: StoredMessage[] = JSON.parse(json);
      // Buang pending bubble streaming yang belum final (mis. reload di tengah stream) agar
      // tidak nyangkut menampilkan "Memproses…" selamanya.
      return messages
        .filter((m) => m.status !== 'streaming')
        .slice(-config.maxMessages);
    } catch {
      return [];
    }
  }

  saveMessages(messages: StoredMessage[]): boolean {
    try {
      const key = this.getStorageKey();
      const toSave = messages.slice(-config.maxMessages);
      localStorage.setItem(key, JSON.stringify(toSave));
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError') {
        this.clearMessages();
      }
      return false;
    }
  }

  addMessage(message: StoredMessage): boolean {
    const messages = this.getMessages();
    messages.push(message);
    return this.saveMessages(messages);
  }

  clearMessages(): boolean {
    try {
      localStorage.removeItem(this.getStorageKey());
      return true;
    } catch {
      return false;
    }
  }

  deleteMessage(index: number): boolean {
    const messages = this.getMessages();
    if (index < 0 || index >= messages.length) return false;
    messages.splice(index, 1);
    return this.saveMessages(messages);
  }

  getLastMessages(count = config.maxMessages): StoredMessage[] {
    return this.getMessages().slice(-count);
  }

  getMessageCount(): number {
    return this.getMessages().length;
  }

  hasMessages(): boolean {
    return this.getMessageCount() > 0;
  }

  exportMessages(): string {
    return JSON.stringify(this.getMessages(), null, 2);
  }

  importMessages(jsonString: string): boolean {
    try {
      const messages = JSON.parse(jsonString);
      if (!Array.isArray(messages)) return false;
      return this.saveMessages(messages);
    } catch {
      return false;
    }
  }

  private getUserId(): string {
    return getSessionUserId();
  }
}

export const storageManager = new StorageManager();
export default storageManager;

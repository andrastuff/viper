// ============================================================
// Message Handler - Message Processing
// ============================================================
// Handles message creation and formatting
// ============================================================

import { config } from './config';
import type { StoredMessage } from './storage';

export const MessageType = {
  USER: 'user' as const,
  AI: 'ai' as const,
  SYSTEM: 'system' as const,
  ERROR: 'error' as const,
};

type MessageType = typeof MessageType[keyof typeof MessageType];

class MessageHandler {
  createUserMessage(text: string): StoredMessage {
    return {
      id: this.generateMessageId(),
      type: MessageType.USER,
      text: text.trim(),
      timestamp: Date.now(),
      status: 'sent',
    };
  }

  createAiMessage(text: string, metadata: Record<string, unknown> = {}): StoredMessage {
    return {
      id: this.generateMessageId(),
      type: MessageType.AI,
      text: text.trim(),
      timestamp: Date.now(),
      status: 'received',
      metadata: {
        intent: metadata.intent || 'unknown',
        confidence: metadata.confidence || 0,
        responseTime: metadata.responseTime || 0,
        // Phase 6: teruskan metadata clarification select (jika backend mengirimnya) agar
        // UI bisa merender option chips. Hanya disertakan bila ada — boolean offer tidak punya ini.
        ...(metadata.clarificationOptions ? { clarificationOptions: metadata.clarificationOptions } : {}),
        ...(metadata.confirmationFooter ? { confirmationFooter: metadata.confirmationFooter } : {}),
        ...(metadata.actionFooter ? { actionFooter: metadata.actionFooter } : {}),
        ...(metadata.slotFillingFooter ? { slotFillingFooter: metadata.slotFillingFooter } : {}),
        ...(metadata.partialSuccess ? { partialSuccess: metadata.partialSuccess } : {}),
        ...(metadata.completedTasks ? { completedTasks: metadata.completedTasks } : {}),
        ...(metadata.pendingTasks ? { pendingTasks: metadata.pendingTasks } : {}),
      },
    };
  }

  createSystemMessage(text: string): StoredMessage {
    return {
      id: this.generateMessageId(),
      type: MessageType.SYSTEM,
      text,
      timestamp: Date.now(),
      status: 'system',
    };
  }

  createErrorMessage(text: string, error?: Error): StoredMessage {
    return {
      id: this.generateMessageId(),
      type: MessageType.ERROR,
      text,
      timestamp: Date.now(),
      status: 'error',
      error: error ? { message: error.message, name: error.name } : null,
    };
  }

  createLoadingMessage(): StoredMessage {
    return {
      id: this.generateMessageId(),
      type: MessageType.SYSTEM,
      text: config.loadingMessage,
      timestamp: Date.now(),
      status: 'loading',
    };
  }

  formatTimestamp(timestamp: number): string {
    const date = new Date(timestamp);
    const now = new Date();
    const diff = now.getTime() - date.getTime();

    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;

    return date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  generateMessageId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  isValidMessage(message: StoredMessage): boolean {
    if (!message || !message.id || !message.type || !message.timestamp) return false;
    if (message.type !== MessageType.SYSTEM && !message.text) return false;
    return true;
  }

  async copyToClipboard(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback
      const textArea = document.createElement('textarea');
      textArea.value = text;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      return true;
    }
  }

  /**
   * Build chat history untuk payload API (backend).
   * HANYA pesan sebelum current message — current dikirim terpisah di field `text`.
   * BUKAN untuk UI rendering.
   */
  buildChatHistory(messages: StoredMessage[]): Array<{ role: string; content: string }> {
    return messages
      .filter((m) => m.type === MessageType.USER || m.type === MessageType.AI)
      .slice(-config.maxMessages)
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((m) => ({
        role: m.type === MessageType.USER ? 'user' : 'assistant',
        content: m.text,
      }));
  }
}

export const messageHandler = new MessageHandler();
export default messageHandler;

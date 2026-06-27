// ============================================================
// useChat Hook
// ============================================================
// Main chat logic hook — WebSocket PRIMARY, HTTP FALLBACK
// ============================================================

import { useCallback, useEffect, useRef } from 'react';
import { useChatStore } from '@/store/useChatStore';
import { useConnectionStore } from '@/store/useConnectionStore';
import { usePipelineSettingsStore } from '@/store/usePipelineSettingsStore';
import { wsClient } from '@/lib/ws-client';
import { messageHandler } from '@/lib/message-handler';
import { storageManager } from '@/lib/storage';
import { apiClient } from '@/lib/api-client';
import { config } from '@/lib/config';

export function useChat() {
  const messages = useChatStore((s) => s.messages);
  const isLoading = useChatStore((s) => s.isLoading);
  const error = useChatStore((s) => s.error);
  const addMessage = useChatStore((s) => s.addMessage);
  const setLoading = useChatStore((s) => s.setLoading);
  const setMessages = useChatStore((s) => s.setMessages);
  const setError = useChatStore((s) => s.setError);
  const isConnected = useConnectionStore((s) => s.status === 'connected');

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // Load messages from storage on mount
  useEffect(() => {
    const stored = storageManager.getMessages();
    if (stored.length > 0) {
      setMessages(stored);
    }
  }, [setMessages]);

  const sendMessage = useCallback(async (text: string, opts?: { offerId?: string }) => {
    if (!text.trim()) return;

    const userMsg = messageHandler.createUserMessage(text);
    addMessage(userMsg);
    setLoading(true);
    setError(null);

    // Persist user message segera (sebelum AI response async tiba)
    storageManager.saveMessages([...messagesRef.current, userMsg]);

    // Build context dari pesan SEBELUM current — ini payload ke backend, BUKAN UI history.
    const contextHistory = messageHandler.buildChatHistory(messagesRef.current);

    // #2: sertakan offerId pilihan agar backend memvalidasi offer yang ditampilkan (anti stale-click).
    // showThinking: toggle dari Pipeline surface — backend hanya pancarkan event `reasoning` bila != false.
    const showThinking = usePipelineSettingsStore.getState().reasoning;
    const attributes: Record<string, unknown> = {
      ...(opts?.offerId ? { selectedOfferId: opts.offerId } : {}),
      showThinking,
    };

    // Streaming: requestId mengkorelasikan event (stream_started/status/final) ke satu bubble.
    const requestId = `req_${messageHandler.generateMessageId()}`;

    // PRIMARY: WebSocket — always attempt WebSocket first (stream opt-in)
    const wsSent = wsClient.sendChatMessage(text, contextHistory, { attributes, stream: true, requestId });

    // FALLBACK: HTTP POST — only if WebSocket not connected and couldn't queue
    if (!wsSent && !isConnected) {
      try {
        const response = await apiClient.sendChatMessage(text, contextHistory, attributes);
        const aiText = response.response || response.naturalResponse || '';
        const aiMsg = messageHandler.createAiMessage(aiText, {
          intent: response.intent,
          confidence: response.confidence ?? response.score,
          clarificationOptions: (response.metadata as any)?.clarificationOptions,
          confirmationFooter: (response.metadata as any)?.confirmationFooter,
          actionFooter: (response.metadata as any)?.actionFooter,
          slotFillingFooter: (response.metadata as any)?.slotFillingFooter,
          partialSuccess: (response.metadata as any)?.partialSuccess,
          completedTasks: (response.metadata as any)?.completedTasks,
          pendingTasks: (response.metadata as any)?.pendingTasks,
        });
        addMessage(aiMsg);
        setLoading(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to send message');
        setLoading(false);

        const errorMsg = messageHandler.createErrorMessage(
          config.timeoutMessage,
          err instanceof Error ? err : undefined
        );
        addMessage(errorMsg);
      }
    }
    // If wsSent=true, response arrives via WebSocket onMessage callback
  }, [addMessage, setError, setLoading, isConnected]);

  const clearChat = useCallback(() => {
    storageManager.clearMessages();
    useChatStore.getState().clearMessages();
  }, []);

  return {
    messages,
    isLoading,
    error,
    sendMessage,
    clearChat,
  };
}

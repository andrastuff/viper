// ============================================================
// useWebSocket Hook
// ============================================================
// Manages WebSocket connection lifecycle and syncs with stores
// ============================================================

import { useEffect, useRef, useCallback } from 'react';
import { wsClient } from '@/lib/ws-client';
import type { WSMessage, ConnectionStatus } from '@/lib/ws-client';
import { useConnectionStore } from '@/store/useConnectionStore';
import { useChatStore } from '@/store/useChatStore';
import { useGodModeStore } from '@/store/useGodModeStore';
import { messageHandler } from '@/lib/message-handler';
import { storageManager } from '@/lib/storage';
import { playMessageNotification, playGodModeBeep, playExitModeBeep } from '@/lib/sound';

export function useWebSocket() {
  const setStatus = useConnectionStore((s) => s.setStatus);
  const addMessage = useChatStore((s) => s.addMessage);
  const setLoading = useChatStore((s) => s.setLoading);
  const setError = useChatStore((s) => s.setError);
  const isConnected = useConnectionStore((s) => s.status === 'connected');
  const setGodMode = useGodModeStore((s) => s.setMode);
  const exitGodMode = useGodModeStore((s) => s.exit);

  // Use refs to avoid stale closures in callbacks
  const addMessageRef = useRef(addMessage);
  addMessageRef.current = addMessage;
  const setLoadingRef = useRef(setLoading);
  setLoadingRef.current = setLoading;

  useEffect(() => {
    wsClient.onMessage((message: WSMessage) => {
      // AI Response
      if (message.type === 'response' && message.response) {
        setLoadingRef.current(false);
        const aiMsg = messageHandler.createAiMessage(String(message.response), {
          intent: message.intent,
          confidence: (message.payload as any)?.confidence ?? message.confidence,
          clarificationOptions:
            (message.metadata as any)?.clarificationOptions ??
            (message.payload as any)?.metadata?.clarificationOptions,
        });
        addMessageRef.current(aiMsg);

        // Notifikasi suara untuk pesan baru
        playMessageNotification();

        // Deteksi god mode dari intent response
        const intent = message.intent || '';
        if (intent.includes('automation_manager') || intent.includes('user_profile_mode') || intent.includes('trading_manager')) {
          const mode = intent.includes('automation_manager')
            ? 'automation_manager'
            : intent.includes('trading_manager')
              ? 'trading_manager'
              : 'user_profile';
          const previousMode = useGodModeStore.getState().active;
          setGodMode(mode);
          if (previousMode !== mode) playGodModeBeep();
        }
        if (intent.includes('exit') || intent.includes('cancel')) {
          exitGodMode();
          playExitModeBeep();
        }

        // Persist
        const messages = useChatStore.getState().messages;
        storageManager.saveMessages(messages);
        return;
      }

      // God mode enter/exit broadcast from server.
      if (
        message.type === 'notification' &&
        ((message as any).event === 'mode_change' || (message as any).eventType === 'mode_change')
      ) {
        const mode = (message as any).mode;
        const modeName = ((message as any).godModeName || (message as any).modeName || (message as any).payload?.godModeName || (message as any).payload?.modeName) as string | undefined;
        const expiresAt = Number((message as any).expiresAt || (message as any).payload?.expiresAt) || null;

        if (mode === 'god-mode' && modeName) {
          const previousMode = useGodModeStore.getState().active;
          setGodMode(modeName, expiresAt);
          if (previousMode !== modeName) playGodModeBeep();
        } else if (mode === 'chat-mode') {
          exitGodMode();
          playExitModeBeep();
        }
        return;
      }

      // Background notifications, e.g. trading manager order/position events.
      if (message.type === 'notification' && message.text) {
        const aiMsg = messageHandler.createAiMessage(message.text, {
          intent: message.source || 'notification',
          confidence: 1,
          eventType: message.eventType,
          sessionId: message.sessionId,
          data: message.payload || (message as any).data,
        });
        addMessageRef.current(aiMsg);
        playMessageNotification();

        const messages = useChatStore.getState().messages;
        storageManager.saveMessages(messages);
        return;
      }

      // God mode enter/exit dari server
      if (message.type === 'god_mode_enter') {
        const mode = (message.payload?.mode as string) || 'automation_manager';
        const previousMode = useGodModeStore.getState().active;
        const expiresAt = Number((message.payload as any)?.expiresAt) || null;
        setGodMode(mode, expiresAt);
        if (previousMode !== mode) playGodModeBeep();
        return;
      }

      if (message.type === 'god_mode_exit') {
        exitGodMode();
        playExitModeBeep();
        return;
      }

      // Error
      if (message.type === 'error') {
        setLoadingRef.current(false);
        const errorText = (message as any).message || (message as any).error || 'WebSocket error';
        setError(errorText);
        const errorMsg = messageHandler.createErrorMessage(errorText);
        addMessageRef.current(errorMsg);
        const messages = useChatStore.getState().messages;
        storageManager.saveMessages(messages);
      }
    });

    wsClient.onStatusChange((status: ConnectionStatus) => {
      setStatus(status);
      if (status === 'connected') {
        setError(null);
      }
      if (status === 'disconnected') {
        setLoadingRef.current(false);
      }
    });

    wsClient.onError(() => {
      setError('Connection error');
    });

    // Connect on mount
    wsClient.connect();

    return () => {
      wsClient.disconnect();
    };
  }, [setStatus, setError, setGodMode, exitGodMode]);

  const send = useCallback((message: string, chatHistory: Array<{ role: string; content: string }>) => {
    return wsClient.sendChatMessage(message, chatHistory);
  }, []);

  const sendTyping = useCallback((isTyping: boolean) => {
    return wsClient.sendTypingIndicator(isTyping);
  }, []);

  return {
    isConnected,
    send,
    sendTyping,
  };
}

// ============================================================
// useConnection Hook
// ============================================================
// Connection status hook with reconnect action
// ============================================================

import { useCallback } from 'react';
import { useConnectionStore } from '@/store/useConnectionStore';
import { wsClient } from '@/lib/ws-client';

export function useConnection() {
  const status = useConnectionStore((s) => s.status);
  const lastError = useConnectionStore((s) => s.lastError);
  const reconnectAttempts = useConnectionStore((s) => s.reconnectAttempts);
  const setStatus = useConnectionStore((s) => s.setStatus);

  const connect = useCallback(() => {
    setStatus('connecting');
    wsClient.connect();
  }, [setStatus]);

  const disconnect = useCallback(() => {
    wsClient.disconnect();
  }, []);

  return {
    status,
    lastError,
    reconnectAttempts,
    isConnected: status === 'connected',
    isConnecting: status === 'connecting' || status === 'reconnecting',
    isDisconnected: status === 'disconnected',
    connect,
    disconnect,
  };
}
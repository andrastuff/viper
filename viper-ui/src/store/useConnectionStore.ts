// ============================================================
// Connection Store - Zustand
// ============================================================
// Manages WebSocket connection state
// ============================================================

import { create } from 'zustand';
import type { ConnectionStatus } from '@/lib/ws-client';

export interface ConnectionState {
  // State
  status: ConnectionStatus;
  lastError: string | null;
  reconnectAttempts: number;

  // Actions
  setStatus: (status: ConnectionStatus) => void;
  setError: (error: string | null) => void;
  setReconnectAttempts: (attempts: number) => void;
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  status: 'disconnected',
  lastError: null,
  reconnectAttempts: 0,

  setStatus: (status) => set({ status }),
  setError: (lastError) => set({ lastError }),
  setReconnectAttempts: (reconnectAttempts) => set({ reconnectAttempts }),
}));
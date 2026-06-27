// ============================================================
// Chat Store - Zustand
// ============================================================
// Manages chat messages, loading, typing, and error states
// ============================================================

import { create } from 'zustand';
import type { StoredMessage } from '@/lib/storage';

export interface ChatState {
  // State
  messages: StoredMessage[];
  isLoading: boolean;
  isTyping: boolean;
  error: string | null;

  // Actions
  setMessages: (messages: StoredMessage[]) => void;
  addMessage: (message: StoredMessage) => void;
  /** Replace pesan dengan id sama (untuk streaming/pending bubble); append bila belum ada. */
  upsertMessage: (message: StoredMessage) => void;
  setLoading: (loading: boolean) => void;
  setTyping: (typing: boolean) => void;
  setError: (error: string | null) => void;
  clearMessages: () => void;
  removeLastMessage: () => void;
}

export const useChatStore = create<ChatState>((set) => ({
  messages: [],
  isLoading: false,
  isTyping: false,
  error: null,

  setMessages: (messages) => set({ messages }),
  addMessage: (message) => set((state) => ({
    messages: [...state.messages, message],
  })),
  upsertMessage: (message) => set((state) => {
    const idx = state.messages.findIndex((m) => m.id === message.id);
    if (idx === -1) return { messages: [...state.messages, message] };
    const next = state.messages.slice();
    next[idx] = message;
    return { messages: next };
  }),
  setLoading: (isLoading) => set({ isLoading }),
  setTyping: (isTyping) => set({ isTyping }),
  setError: (error) => set({ error }),
  clearMessages: () => set({ messages: [], error: null }),
  removeLastMessage: () => set((state) => ({
    messages: state.messages.slice(0, -1),
  })),
}));
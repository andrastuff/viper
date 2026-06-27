// ============================================================
// God Mode Store - Zustand
// ============================================================
// Tracks whether user is in a special mode (automation_manager, user_profile, trading_manager, etc.)
// ============================================================

import { create } from 'zustand';

export type GodModeName = string | null;

interface GodModeState {
  active: GodModeName;
  enteredAt: number | null;
  expiresAt: number | null;

  setMode: (mode: GodModeName, expiresAt?: number | null) => void;
  exit: () => void;
}

export const useGodModeStore = create<GodModeState>((set) => ({
  active: null,
  enteredAt: null,
  expiresAt: null,

  setMode: (active, expiresAt = null) => set({ active, enteredAt: active ? Date.now() : null, expiresAt: active ? expiresAt : null }),
  exit: () => set({ active: null, enteredAt: null, expiresAt: null }),
}));

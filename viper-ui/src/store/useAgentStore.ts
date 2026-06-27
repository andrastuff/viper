// ============================================================
// Active Agent Store - Zustand (persisted)
// ============================================================
// Tracks the currently selected/switched agent across the dashboard.
// ============================================================

import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface ActiveAgent {
  id: string;
  name: string;
  slug: string;
}

interface AgentState {
  activeAgent: ActiveAgent | null;
  setActiveAgent: (agent: ActiveAgent | null) => void;
  clearActiveAgent: () => void;
}

export const useAgentStore = create<AgentState>()(
  persist(
    (set) => ({
      activeAgent: null,

      setActiveAgent: (activeAgent) => set({ activeAgent }),

      clearActiveAgent: () => set({ activeAgent: null }),
    }),
    {
      name: "active-agent-storage",
    }
  )
);
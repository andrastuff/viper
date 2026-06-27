import { create } from "zustand";
import { persist } from "zustand/middleware";

interface AuthState {
  name: string | null;
  email: string | null;
  token: string | null;
  secondary_id: string | null;
  user_id: string | null;
  role: string[];
  permissions: string[];
  hasHydrated: boolean;

  setAuth: (authData: Partial<AuthState>) => void;
  clearAuth: () => void;
  setHasHydrated: (state: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      name: null,
      email: null,
      token: null,
      secondary_id: null,
      user_id: null,
      role: [],
      permissions: [],
      hasHydrated: false,

      setAuth: (authData) => set((state) => ({ ...state, ...authData })),

      clearAuth: () =>
        set({
          name: null,
          email: null,
          token: null,
          secondary_id: null,
          user_id: null,
          role: [],
          permissions: [],
        }),

      setHasHydrated: (state) => set({ hasHydrated: state }),
    }),
    {
      name: "auth-storage",

      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);
// ============================================================
// Pipeline Settings Store - Zustand
// ============================================================
// Toggle fitur pipeline VIPER dari UI (Pipeline surface di RightSidebar).
// `reasoning` = tampilkan jejak "thinking" sebelum jawaban. Dirancang extensible:
// tambah toggle baru (mis. memory) cukup tambah field + default di sini.
// Persist ke localStorage (SSR-safe: hanya akses window di client).
// ============================================================

import { create } from 'zustand';

const STORAGE_KEY = 'viper.pipelineSettings';

export interface PipelineSettings {
  reasoning: boolean;
  // Ke depan: memory?: boolean; automation?: boolean; recovery?: boolean;
}

const DEFAULTS: PipelineSettings = {
  reasoning: true,
};

function loadPersisted(): PipelineSettings {
  if (typeof window === 'undefined') return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<PipelineSettings>) };
  } catch {
    return DEFAULTS;
  }
}

function persist(settings: PipelineSettings) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore quota/security errors */
  }
}

export interface PipelineSettingsState extends PipelineSettings {
  setReasoning: (on: boolean) => void;
  toggle: (key: keyof PipelineSettings) => void;
}

export const usePipelineSettingsStore = create<PipelineSettingsState>((set, get) => ({
  ...loadPersisted(),

  setReasoning: (on) =>
    set(() => {
      const next = { ...currentSettings(get()), reasoning: on };
      persist(next);
      return next;
    }),

  toggle: (key) =>
    set(() => {
      const cur = currentSettings(get());
      const next = { ...cur, [key]: !cur[key] };
      persist(next);
      return next;
    }),
}));

function currentSettings(s: PipelineSettingsState): PipelineSettings {
  return { reasoning: s.reasoning };
}

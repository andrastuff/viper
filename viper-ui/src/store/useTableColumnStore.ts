import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ColumnVisibilityMap = Record<string, boolean>;

interface TableSettings {
  showCheckbox?: boolean;
  showAutoNumber?: boolean;
  showActions?: boolean;
  sorting?: { column: string; order: "asc" | "desc" } | null;
}

interface TableColumnState {
  tables: Record<string, ColumnVisibilityMap>;
  settings: Record<string, TableSettings>;

  getVisibility: (tableKey: string) => ColumnVisibilityMap;
  setVisibility: (tableKey: string, visibility: ColumnVisibilityMap) => void;

  getSettings: (tableKey: string) => TableSettings;
  setSettings: (tableKey: string, settings: Partial<TableSettings>) => void;

  resetTable: (tableKey: string) => void;
}

export const useTableColumnStore = create<TableColumnState>()(
  persist(
    (set, get) => ({
      tables: {},
      settings: {},

      getVisibility: (tableKey) => {
        return get().tables[tableKey] ?? {};
      },

      setVisibility: (tableKey, visibility) =>
        set((state) => ({
          tables: {
            ...state.tables,
            [tableKey]: visibility,
          },
        })),

      getSettings: (tableKey) => {
        return get().settings[tableKey] ?? {};
      },

      setSettings: (tableKey, settings) =>
        set((state) => ({
          settings: {
            ...state.settings,
            [tableKey]: {
              ...(state.settings[tableKey] ?? {}),
              ...settings,
            },
          },
        })),

      resetTable: (tableKey) =>
        set((state) => {
          const newTables = { ...state.tables };
          const newSettings = { ...state.settings };

          delete newTables[tableKey];
          delete newSettings[tableKey];

          return {
            tables: newTables,
            settings: newSettings,
          };
        }),
    }),
    {
      name: "table-column-visibility",
    }
  )
);
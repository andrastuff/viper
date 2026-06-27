"use client";

import { useState, useMemo } from "react";

export type FilterValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | { id?: string | number }
  | Array<unknown>;

function isValidObjectWithId(
  value: unknown
): value is { id?: string | number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    Boolean((value as { id?: string | number }).id)
  );
}

function buildCleanFilters<T extends Record<string, FilterValue>>(
  draftFilters: T
): T {
  const result = {} as T;

  (Object.keys(draftFilters) as Array<keyof T>).forEach((key) => {
    const value = draftFilters[key];

    if (value == null) return;

    if (typeof value === "string" && value.trim() === "") return;

    if (isValidObjectWithId(value)) {
      result[key] = value;
      return;
    }

    if (Array.isArray(value)) {
      if (value.length > 0) {
        result[key] = value;
      }
      return;
    }

    result[key] = value;
  });

  return result;
}

export function useTableFilter<T extends Record<string, FilterValue>>(
  initialValue?: T
) {
  const [draftFilters, setDraftFilters] = useState<T>(
    initialValue ?? ({} as T)
  );

  // ✅ tetap undefined di awal supaya table tidak fetch
  const [filters, setFilters] = useState<T | undefined>(undefined);

  const [showFilterMenu, setShowFilterMenu] = useState(false);

  const applyFilters = () => {
    const cleanFilters = buildCleanFilters(draftFilters);

    // ✅ force new reference
    setFilters({ ...cleanFilters });

    if (Object.keys(cleanFilters).length === 0) {
      setShowFilterMenu(false);
    }
  };

  const clearFilters = () => {
    setDraftFilters({} as T);

    // ⚠️ jangan undefined — supaya table tahu ini clear
    setFilters({} as T);

    setShowFilterMenu(false);
  };

  const activeFiltersCount = useMemo(() => {
    return Object.keys(buildCleanFilters(draftFilters)).length;
  }, [draftFilters]);

  return {
    draftFilters,
    setDraftFilters,
    filters,
    setFilters,
    showFilterMenu,
    setShowFilterMenu,
    applyFilters,
    clearFilters,
    activeFiltersCount,
  };
}
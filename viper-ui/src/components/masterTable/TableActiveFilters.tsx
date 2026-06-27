"use client";

import { Filter, X } from "lucide-react";

/**
 * Generic filter item shape (sesuai implementasi di MasterTable)
 */
export interface TableFilterItem {
  id?: string;
  name?: string;
}

interface TableActiveFiltersProps<TFilters extends Record<string, TableFilterItem | undefined>> {
  filters?: TFilters;
  activeFiltersCount: number;
  onClearFilter?: (key: keyof TFilters) => void;
  onClearAllFilters?: () => void;
}

export default function TableActiveFilters<
  TFilters extends Record<string, TableFilterItem | undefined>
>({
  filters,
  activeFiltersCount,
  onClearFilter,
  onClearAllFilters,
}: TableActiveFiltersProps<TFilters>) {
  if (!filters || activeFiltersCount === 0) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-2 text-sm font-medium text-gray-700 px-3 py-1.5 bg-gray-100 rounded-lg">
        <Filter size={14} />
        Active Filters:
      </span>

      {Object.entries(filters).map(([key, value]) => {
        const filterItem = value as TableFilterItem | undefined;

        if (!filterItem || (!filterItem.id && !filterItem.name)) return null;

        // Helper to format key labels
        const formatLabel = (k: string) => {
          const map: Record<string, string> = {
            from_date: "From",
            to_date: "To",
            status: "Status",
          };
          return map[k] || k.replace(/_id$/g, "").replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());
        };

        return (
          <div
            key={key}
            className="inline-flex items-center gap-2 px-3 py-1.5 bg-gradient-to-r from-indigo-50 to-blue-50 text-indigo-700 text-sm font-medium rounded-lg border border-indigo-100"
          >
            <span className="font-semibold">{formatLabel(key)}:</span>

            <span className="truncate max-w-[150px]">
              {filterItem.name && filterItem.name !== filterItem.id ? filterItem.name : filterItem.name || filterItem.id}
            </span>

            {onClearFilter && (
              <button
                onClick={() => onClearFilter(key as keyof TFilters)}
                className="ml-1 hover:bg-indigo-200 rounded-full p-0.5 transition-colors"
              >
                <X size={12} />
              </button>
            )}
          </div>
        );
      })}

      {onClearAllFilters && (
        <button
          onClick={onClearAllFilters}
          className="text-sm cursor-pointer text-indigo-600 hover:text-indigo-800 font-medium px-2 py-1 hover:bg-indigo-50 rounded-lg transition-colors"
        >
          Clear All
        </button>
      )}
    </div>
  );
}

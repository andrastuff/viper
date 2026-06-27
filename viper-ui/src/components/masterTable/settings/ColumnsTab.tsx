// components/masterTable/settings/ColumnsTab.tsx
import React from 'react';
import { Eye } from "lucide-react";

interface ColumnsTabProps {
  groupedColumns: Record<string, string[]>;
  isChecked: (colId: string) => boolean;
  onToggle: (colId: string, checked: boolean) => void;
  getColumnLabel: (colId: string) => string;
  getSortAliasForColumn?: (colId: string) => string | undefined;
}

export const ColumnsTab: React.FC<ColumnsTabProps> = ({
  groupedColumns,
  isChecked,
  onToggle,
  getColumnLabel
}) => {
  return (
      <div className="space-y-3 sm:space-y-4">
        {Object.entries(groupedColumns).map(([category, columns]) => (
          <div key={category}>
            <h4 className="text-[9px] sm:text-xs font-medium text-gray-400 uppercase tracking-wider mb-1 sm:mb-2 bg-white py-1 z-10">
              {category} <span className="text-gray-300">({columns.length})</span>
            </h4>
            <div className="grid grid-cols-2 gap-1 sm:gap-1.5">
              {columns.map((colId) => {
                const label = getColumnLabel(colId);
                const checked = isChecked(colId);

                return (
                  <label
                    key={colId}
                    className={`flex items-center gap-1 sm:gap-2 px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg cursor-pointer transition-all duration-150 ${
                      checked 
                        ? 'bg-indigo-50 border border-indigo-100' 
                        : 'hover:bg-gray-50 border border-transparent'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => onToggle(colId, e.target.checked)}
                      className="w-3 h-3 sm:w-4 sm:h-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 focus:ring-offset-0 flex-shrink-0"
                    />
                    <div className="flex flex-col flex-1 min-w-0">
                      <span className={`text-[10px] sm:text-[11px] truncate ${checked ? 'text-gray-900 font-medium' : 'text-gray-600'}`}>
                        {label}
                      </span>
                    </div>
                    {checked && (
                      <Eye size={10} className="text-indigo-400 flex-shrink-0 sm:w-3.5 sm:h-3.5" />
                    )}
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
  );
};
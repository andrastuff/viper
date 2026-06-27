// components/masterTable/settings/SortingTab.tsx
import React from 'react';
import { BaseTab } from './BaseTab';

interface SortingTabProps {
  columns: string[];
  sortConfig: { column: string; order: 'asc' | 'desc' } | null;
  onSortChange: (column: string, order: 'asc' | 'desc') => void;
  getColumnLabel: (colId: string) => string;
  getSortAliasForColumn: (colId: string) => string | undefined;
}

export const SortingTab: React.FC<SortingTabProps> = ({
  columns,
  sortConfig,
  onSortChange,
  getColumnLabel,
  getSortAliasForColumn
}) => {
  // Filter out system columns that shouldn't be sortable
  const sortableColumns = columns.filter(colId => 
    !['actions', 'select', 'autoNumber'].includes(colId)
  );

  return (
    <BaseTab 
      title="Table Default Sort"
    >
      {/* Active Sort Card dengan visual yang jelas */}
      {sortConfig ? (
        <div className="mb-4 p-2.5 bg-gradient-to-r from-indigo-50 to-blue-50 rounded-lg border border-indigo-100">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[9px] sm:text-xs text-indigo-600">ACTIVE SORT</span>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-[9px] sm:text-xs font-medium text-gray-900">
                  {getColumnLabel(sortConfig.column)}
                </span>
                <span className={`
                  px-2 py-0.5 rounded-full text-[9px] sm:text-xs
                  ${sortConfig.order === 'asc' 
                    ? 'bg-green-100 text-green-700' 
                    : 'bg-orange-100 text-orange-700'
                  }
                `}>
                  {sortConfig.order === 'asc' ? '↑ ASC' : '↓ DESC'}
                </span>
              </div>
            </div>
            <button
              onClick={() => onSortChange('', 'asc')}
              className="text-[9px] sm:text-xs text-gray-400 hover:text-gray-600 underline"
            >
              Clear
            </button>
          </div>
        </div>
      ) : (
        <div className="mb-4 p-4 bg-gray-50 rounded-xl border border-dashed border-gray-300">
          <p className="text-[9px] sm:text-xs text-gray-500 text-center">
            ✨ Click on any column below to set default sorting
          </p>
        </div>
      )}

      {/* Column Selection with direct ASC/DESC buttons */}
      <div className="space-y-2">
        <h5 className="text-[9px] sm:text-xs font-medium text-gray-400">Select Column</h5>
        <div className="grid grid-cols-1 gap-1 p-1">
          {sortableColumns.map(colId => {
            const label = getColumnLabel(colId);
            const sortAlias = getSortAliasForColumn(colId);
            const isActive = sortConfig !== null && (
              sortConfig.column === colId || 
              sortConfig.column === sortAlias
            );

            return (
              <div
                key={colId}
                className={`p-2 rounded-lg border transition-all duration-150 ${
                  isActive 
                    ? 'border-indigo-200 bg-indigo-50' 
                    : 'border-gray-200 hover:border-indigo-200 hover:bg-gray-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-[10px] sm:text-[11px] ${isActive ? 'font-medium text-indigo-700' : 'text-gray-700'}`}>
                    {label}
                  </span>
                  
                  {/* Always show ASC/DESC buttons for all columns */}
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => onSortChange(sortAlias || colId, 'asc')}
                      className={`px-2 py-1 text-[8px] sm:text-[10px] rounded-l-md transition-colors ${
                        isActive && sortConfig?.order === 'asc'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                    >
                      ASC
                    </button>
                    <button
                      onClick={() => onSortChange(sortAlias || colId, 'desc')}
                      className={`px-2 py-1 text-[8px] sm:text-[10px] rounded-r-md transition-colors ${
                        isActive && sortConfig?.order === 'desc'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                      }`}
                    >
                      DESC
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </BaseTab>
  );
};
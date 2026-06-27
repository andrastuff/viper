// components/masterTable/components/ColumnVisibilityHeader.tsx
import React from 'react';
import { Columns, Settings } from "lucide-react";

interface ColumnVisibilityHeaderProps {
  activeCount: number;
  totalColumns: number;
  activeTab: 'controls' | 'columns' | 'sorting';
}

export const ColumnVisibilityHeader: React.FC<ColumnVisibilityHeaderProps> = ({ 
  activeCount, 
  totalColumns, 
  activeTab 
}) => {
  return (
    <div className="px-3 sm:px-5 py-2 sm:py-4 border-b border-gray-200 bg-white">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-[11px] sm:text-base font-semibold text-gray-900">Table Settings</h3>
          <div className="flex items-center gap-2 sm:gap-3 mt-0.5 sm:mt-1">
            <span className="text-[9px] sm:text-xs font-medium text-indigo-700 bg-indigo-50 px-1.5 sm:px-2.5 py-0.5 rounded-full">
              {activeCount} Active
            </span>
            <span className="text-[9px] sm:text-xs text-gray-500">
              {totalColumns} Total Column
            </span>
          </div>
        </div>
        <div className="h-7 w-7 sm:h-10 sm:w-10 rounded-lg sm:rounded-xl bg-indigo-50 flex items-center justify-center">
          {activeTab === 'columns' ? (
            <Columns size={14} className="text-indigo-600 sm:w-[18px] sm:h-[18px]" />
          ) : (
            <Settings size={14} className="text-indigo-600 sm:w-[18px] sm:h-[18px]" />
          )}
        </div>
      </div>
    </div>
  );
};
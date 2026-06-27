// components/masterTable/components/ColumnVisibilityFooter.tsx
import React from 'react';
import { Button } from "@/components/ui/button";

interface ColumnVisibilityFooterProps {
  onReset: () => void;
  onSelectAll: () => void;
}

export const ColumnVisibilityFooter: React.FC<ColumnVisibilityFooterProps> = ({ 
  onReset, 
  onSelectAll 
}) => {
  return (
    <div className="p-2 sm:p-4 bg-gray-50 border-t border-gray-200 flex gap-1.5 sm:gap-3 sticky bottom-0">
      <Button
        variant="outline"
        size="sm"
        onClick={onReset}
        className="flex-1 text-[10px] sm:text-[11px] font-medium border-gray-300 hover:bg-gray-100 hover:text-gray-900 h-7 sm:h-10 px-1 sm:px-4"
      >
        Reset
      </Button>
      <Button
        variant="default"
        size="sm"
        onClick={onSelectAll}
        className="flex-1 text-[10px] sm:text-[11px] font-medium bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm h-7 sm:h-10 px-1 sm:px-4"
      >
        Show All
      </Button>
    </div>
  );
};
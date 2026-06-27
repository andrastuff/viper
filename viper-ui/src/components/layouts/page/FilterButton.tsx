"use client";

import React from "react";
import { Filter } from "lucide-react";

interface FilterButtonProps {
  activeCount?: number;        // jumlah filter aktif
  onClick: () => void;
  disabled?: boolean;
}

const FilterButton: React.FC<FilterButtonProps> = ({
  activeCount = 0,
  onClick,
  disabled = false,
}) => {
  const isActive = activeCount > 0;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-2 px-4 py-2 border rounded-lg cursor-pointer
        transition-all active:scale-[0.98]
        ${isActive
          ? "border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
          : "border-gray-300 text-gray-700 hover:bg-gray-50"}
        disabled:opacity-50 disabled:cursor-not-allowed
      `}
    >
      <Filter
        size={16}
        className={isActive ? "text-indigo-600" : "text-gray-600"}
      />

      <span className="text-sm font-medium">Filter</span>

      {isActive && (
        <span
          className="ml-1 h-5 min-w-[20px] px-1
                     bg-indigo-600 text-white text-xs
                     rounded-full flex items-center justify-center"
        >
          {activeCount}
        </span>
      )}
    </button>
  );
};

export default FilterButton;

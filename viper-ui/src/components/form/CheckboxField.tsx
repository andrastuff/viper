"use client";

import React from "react";
import { cn } from "@/lib/utils";

interface CheckboxFieldProps {
  id: string;
  label: string;
  description?: string;
  checked?: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  disabled?: boolean;
}

export const CheckboxField: React.FC<CheckboxFieldProps> = ({
  id,
  label,
  description,
  checked,
  onChange,
  className,
  disabled = false,
}) => {
  return (
    <div
      className={cn(
        "group flex items-start gap-2 p-2 rounded-lg border transition-all duration-200",
        checked 
          ? "bg-indigo-50/50 border-indigo-200 shadow-sm" 
          : "bg-transparent border-transparent hover:bg-gray-50",
        disabled && "opacity-60 cursor-not-allowed hover:bg-transparent",
        !disabled && "cursor-pointer",
        className
      )}
      onClick={() => {
        if (disabled) return;
        onChange(!checked);
      }}
    >
      <div className="relative flex items-center mt-0.5">
        <input
          type="checkbox"
          id={id}
          checked={checked}
          disabled={disabled}
          onChange={(e) => {
            if (disabled) return;
            onChange(e.target.checked);
          }}
          onClick={(e) => e.stopPropagation()} // Mencegah double trigger saat div diklik
          className={cn(
            "peer h-5 w-5 appearance-none rounded-md border-2 border-gray-300 transition-all",
            "checked:bg-indigo-600 checked:border-indigo-600 focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2",
            "hover:border-indigo-400",
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          )}
        />
        {/* Ikon Checkmark Custom */}
        <svg
          className="absolute h-3.5 w-3.5 text-white opacity-0 peer-checked:opacity-100 pointer-events-none top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 transition-opacity"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </div>

      <div className="flex-1 select-none">
        <label
          htmlFor={id}
          className={cn(
            "block text-sm font-semibold transition-colors",
            checked ? "text-indigo-900" : "text-gray-700 group-hover:text-indigo-600",
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {label}
        </label>
        {description && (
          <p className={cn(
            "text-xs mt-1 transition-colors leading-relaxed",
            checked ? "text-indigo-600/80" : "text-gray-500"
          )}>
            {description}
          </p>
        )}
      </div>
    </div>
  );
};
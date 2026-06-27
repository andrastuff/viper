"use client";

import React from "react";
import { ListCheck } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

export interface BulkActionItem {
  key: string;
  label: string;
  permission?: string;
  icon?: React.ReactNode;
  variant?: "default" | "danger" | "primary" | "success";
  onClick?: () => void;
}

interface BulkActionDropdownProps {
  actions: BulkActionItem[];
  selectedCount?: number;
  disabled?: boolean;
  title?: string;
}

export default function BulkActionDropdown({
  actions,
  selectedCount = 0,
  disabled = false,
  title = "Choose Action",
}: BulkActionDropdownProps) {
  const isDisabled = disabled;

  return (
    <DropdownMenu>
      {/* Trigger */}
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={isDisabled}
          className="
            flex items-center gap-2 px-4 py-2 cursor-pointer
            border border-gray-300 rounded-lg
            hover:bg-gray-50 active:scale-[0.98]
            transition-all disabled:opacity-50
          "
        >
          <ListCheck size={16} className="text-gray-600" />

          <span className="text-sm font-medium text-gray-700">
            {title}
          </span>

          {selectedCount > 0 && (
            <span
              className="
                ml-1 inline-flex items-center justify-center
                min-w-[25px] h-[22px]
                rounded-full
                bg-indigo-600 text-white
                text-xs font-semibold
              "
            >
              {selectedCount}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>

      {/* Content */}
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="
          w-60
          rounded-xl
          border border-gray-200
          shadow-lg
          p-1
          bg-white
          animate-in fade-in zoom-in-95
        "
      >
        {actions.map((action, index) => {
          // Handle separator
          if (action.key === "separator") {
            return <DropdownMenuSeparator key={`separator-${index}`} className="my-1" />;
          }

          const isDanger = action.variant === "danger";
          const isPrimary = action.variant === "primary";
          const isSuccess = action.variant === "success";

          return (
            <DropdownMenuItem
              key={action.key}
              onClick={action.onClick}
              className={`
                flex items-center gap-3 px-4 py-2.5
                rounded-lg cursor-pointer transition
                ${
                  isDanger
                    ? "text-red-600 hover:bg-red-50 active:bg-red-100"
                    : isPrimary
                    ? "text-indigo-600 hover:bg-indigo-50 active:bg-indigo-100"
                    : isSuccess
                    ? "text-green-600 hover:bg-green-50 active:bg-green-100"
                    : "hover:bg-gray-50 active:bg-gray-100"
                }
              `}
            >
              {action.icon}
              <span>{action.label}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

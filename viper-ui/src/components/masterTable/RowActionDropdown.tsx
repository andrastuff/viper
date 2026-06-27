// components/masterTable/RowActionDropdown.tsx
"use client";

import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { MoreHorizontal } from "lucide-react";
import { RowAction } from "./types/rowAction";
import clsx from "clsx";

interface RowActionDropdownProps<T> {
  row: T;
  actions: RowAction<T>[];
}

export default function RowActionDropdown<T>({
  row,
  actions,
}: RowActionDropdownProps<T>) {
  const visibleActions = actions.filter(
    (action) => action.type === "separator" || !action.hidden?.(row)
  );

  const normalizedActions = visibleActions.filter((action, idx, arr) => {
    if (action.type !== "separator") return true;
    if (idx === 0) return false;
    if (idx === arr.length - 1) return false;
    if (arr[idx - 1]?.type === "separator") return false;
    return true;
  });

  if (normalizedActions.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center cursor-pointer justify-center p-2 rounded-xl hover:bg-indigo-50 text-gray-500 hover:text-indigo-600 transition-all duration-200 active:scale-90 border border-transparent hover:border-indigo-100">
          <MoreHorizontal size={20} />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        sideOffset={12}
        className="
          w-60
          rounded-2xl
          border border-gray-100
          shadow-[0_20px_50px_rgba(0,0,0,0.15)]
          p-2
          bg-white/95
          backdrop-blur-md
          animate-in fade-in zoom-in duration-200
        "
      >
        <div className="px-3 py-2 mb-1">
          <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Available Actions</p>
        </div>

        {normalizedActions.map((action, idx) => {
          if (action.type === "separator") {
            return (
              <DropdownMenuSeparator
                key={`sep-${idx}`}
                className="my-1.5 h-px bg-gray-100"
              />
            );
          }

          const Icon = action.icon;
          const isDisabled = typeof action.disabled === "function" ? action.disabled(row) : action.disabled;
          const isDestructive = action.type === "action" && action.variant === "destructive";

          const itemClass = clsx(
            "flex items-center gap-3 px-2 py-2 text-sm rounded-xl transition-all duration-200 cursor-pointer outline-none mb-0.5 last:mb-0",
            isDestructive
              ? "text-red-600 focus:bg-red-50 focus:text-red-700"
              : "text-gray-700 focus:bg-indigo-50 focus:text-indigo-700",
            isDisabled && "opacity-40 pointer-events-none grayscale"
          );

          const iconClass = clsx(
            "flex items-center justify-center w-8 h-8 rounded-lg transition-transform duration-200",
            isDestructive
              ? "bg-red-100/50 text-red-600 group-focus:scale-110"
              : "bg-indigo-50/50 text-indigo-600 group-focus:scale-110"
          );

          const Content = (
            <>
              {Icon && (
                <span className={iconClass}>
                  <Icon size={16} strokeWidth={2.5} />
                </span>
              )}
              <span className="font-semibold tracking-tight">{action.label}</span>
            </>
          );

          if (action.type === "link") {
            return (
              <DropdownMenuItem key={idx} asChild className={itemClass}>
                <Link href={action.href} target={action.external ? "_blank" : "_self"}>
                  {Content}
                </Link>
              </DropdownMenuItem>
            );
          }

          return (
            <DropdownMenuItem
              key={idx}
              onClick={() => action.onClick(row)}
              className={itemClass}
            >
              {Content}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
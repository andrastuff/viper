"use client";

import React, { useState, useRef, useEffect } from "react";
import { cn } from "@/lib/utils";
import {
  Calendar,
  Bot,
  Cpu,
  MoreHorizontal,
  Pencil,
  ToggleLeft,
  ToggleRight,
  ArrowRightLeft,
} from "lucide-react";

// ============================================================
// Types
// ============================================================

export interface Agent {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isActive?: boolean;
  llmModel?: string;
  temperature?: number;
  createdAt?: string;
  updatedAt?: string;
}

// AgentColor kept for backward-compat but no longer used visually
export type AgentColor = "emerald" | "violet" | "rose" | "amber" | "sky" | "fuchsia";

export interface AgentCardProps {
  agent: Agent;
  isSelected?: boolean;
  color?: AgentColor;
  onEdit?: (agent: Agent) => void;
  onToggleActive?: (agent: Agent) => void;
  onSwitchAgent?: (agent: Agent) => void;
  className?: string;
}

// ============================================================
// Helpers
// ============================================================

function formatDate(dateStr?: string): string {
  if (!dateStr) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
}

// ============================================================
// Context Menu
// ============================================================

function ContextMenu({
  isActive,
  onEdit,
  onToggleActive,
}: {
  isActive: boolean;
  onEdit?: () => void;
  onToggleActive?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={cn(
          "flex items-center justify-center h-8 w-8 rounded-lg",
          "text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100",
          "dark:text-zinc-500 dark:hover:text-zinc-300 dark:hover:bg-zinc-800",
          "transition-colors cursor-pointer",
          open && "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
        )}
      >
        <MoreHorizontal size={16} />
      </button>

      {open && (
        <div
          className={cn(
            "absolute right-0 top-full mt-1.5 w-44 z-20",
            "rounded-xl border border-zinc-200 dark:border-zinc-700",
            "bg-white dark:bg-zinc-800",
            "shadow-lg shadow-zinc-100 dark:shadow-black/20",
            "py-1"
          )}
        >
          {onEdit && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onEdit();
              }}
              className={cn(
                "flex w-full items-center gap-3 px-4 py-2.5 text-[13px]",
                "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50",
                "dark:text-zinc-300 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/60",
                "transition-colors cursor-pointer"
              )}
            >
              <Pencil size={13} className="shrink-0 text-zinc-400" />
              Update
            </button>
          )}
          {onToggleActive && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onToggleActive();
              }}
              className={cn(
                "flex w-full items-center gap-3 px-4 py-2.5 text-[13px]",
                "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50",
                "dark:text-zinc-300 dark:hover:text-zinc-100 dark:hover:bg-zinc-700/60",
                "transition-colors cursor-pointer"
              )}
            >
              {isActive ? (
                <>
                  <ToggleRight size={13} className="shrink-0 text-zinc-400" />
                  Deactivate
                </>
              ) : (
                <>
                  <ToggleLeft size={13} className="shrink-0 text-zinc-400" />
                  Activate
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================
// Main Component
// ============================================================

export default function AgentCard({
  agent,
  isSelected = false,
  onEdit,
  onToggleActive,
  onSwitchAgent,
  className,
}: AgentCardProps) {
  const isActive = agent.isActive ?? true;

  return (
    <div
      className={cn(
        "group relative flex flex-col rounded-xl",
        "bg-white dark:bg-zinc-900",
        "border transition-all duration-200",
        isSelected
          ? "border-indigo-300 dark:border-indigo-600 shadow-sm"
          : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 shadow-sm hover:shadow-md",
        className
      )}
    >
      {/* Selected accent bar */}
      {isSelected && (
        <div className="absolute left-0 top-4 bottom-4 w-[3px] rounded-full bg-indigo-500" />
      )}

      {/* Header */}
      <div className="flex items-start gap-3 px-5 pt-5 pb-3">
        {/* Icon */}
        <div className={cn(
          "shrink-0 flex items-center justify-center h-9 w-9 rounded-lg",
          "bg-zinc-100 dark:bg-zinc-800"
        )}>
          <Bot size={16} className="text-zinc-500 dark:text-zinc-400" />
        </div>

        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-center gap-2">
            <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {agent.name}
            </h3>
            {isSelected && (
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400 shrink-0">
                Active
              </span>
            )}
            {/* Status dot */}
            <span
              className={cn(
                "inline-flex h-2 w-2 rounded-full shrink-0",
                isActive ? "bg-emerald-400" : "bg-zinc-300 dark:bg-zinc-600"
              )}
              title={isActive ? "Active" : "Inactive"}
            />
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500 font-mono truncate">
            {agent.slug}
          </p>
        </div>

        <ContextMenu
          isActive={isActive}
          onEdit={onEdit ? () => onEdit(agent) : undefined}
          onToggleActive={onToggleActive ? () => onToggleActive(agent) : undefined}
        />
      </div>

      {/* Description */}
      <div className="px-5 pb-4">
        <p className="text-[13px] text-zinc-500 dark:text-zinc-400 leading-relaxed line-clamp-2">
          {agent.description || (
            <span className="text-zinc-300 dark:text-zinc-600 italic">No description</span>
          )}
        </p>
      </div>

      {/* LLM Model */}
      <div className="px-5 pb-4">
        <div className="flex items-center gap-2">
          <Cpu size={12} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
          <span className="text-[12px] text-zinc-500 dark:text-zinc-400">
            {agent.llmModel || "—"}
          </span>
        </div>
      </div>

      <div className="flex-1" />

      {/* Footer */}
      <div className="flex items-center justify-between px-5 py-3 border-t border-zinc-100 dark:border-zinc-800">
        <div className="flex items-center gap-1.5">
          <Calendar size={11} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
            {formatDate(agent.createdAt)}
          </span>
        </div>

        {onSwitchAgent && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onSwitchAgent(agent);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors cursor-pointer",
              isSelected
                ? "bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
                : "border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
            )}
          >
            <ArrowRightLeft size={11} />
            {isSelected ? "Active" : "Switch"}
          </button>
        )}
      </div>
    </div>
  );
}

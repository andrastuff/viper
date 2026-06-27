"use client";

import React, { useState, useRef, useEffect } from "react";
import { cn } from "@/lib/utils";
import {
  Calendar,
  Zap,
  BookOpen,
  MoreHorizontal,
  Pencil,
  Trash2,
  ExternalLink,
  Layers,
} from "lucide-react";

// ============================================================
// Types
// ============================================================

export interface CapabilityTool {
  id: string;
  name: string;
  slug: string;
}

export interface CapabilityKnowledge {
  id: string;
  title: string;
  slug: string;
}

export interface Capability {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  tools?: CapabilityTool[];
  knowledge?: CapabilityKnowledge[];
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CapabilityCardProps {
  capability: Capability;
  onEdit?: (capability: Capability) => void;
  onDelete?: (capability: Capability) => void;
  onManageResources?: (capability: Capability) => void;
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
  onEdit,
  onDelete,
}: {
  onEdit?: () => void;
  onDelete?: () => void;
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
          "flex items-center justify-center h-8 w-8 rounded-xl",
          "text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100/80",
          "dark:text-zinc-500 dark:hover:text-zinc-300 dark:hover:bg-zinc-800",
          "transition-all duration-200 cursor-pointer",
          open && "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
        )}
      >
        <MoreHorizontal size={17} />
      </button>

      {open && (
        <div
          className={cn(
            "absolute right-0 top-full mt-1.5 w-40 z-20",
            "rounded-xl border border-zinc-200/80 dark:border-zinc-700/60",
            "bg-white dark:bg-zinc-800",
            "shadow-xl shadow-zinc-200/60 dark:shadow-black/30",
            "py-1.5",
            "animate-in fade-in slide-in-from-top-2 duration-150"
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
                "flex w-full items-center gap-3 px-4 py-2.5 text-[13px] font-medium",
                "text-zinc-600 hover:text-indigo-600 hover:bg-indigo-50/70",
                "dark:text-zinc-300 dark:hover:text-indigo-400 dark:hover:bg-indigo-500/10",
                "transition-colors cursor-pointer"
              )}
            >
              <Pencil size={14} className="shrink-0" />
              Update
            </button>
          )}
          {onDelete && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onDelete();
              }}
              className={cn(
                "flex w-full items-center gap-3 px-4 py-2.5 text-[13px] font-medium",
                "text-zinc-600 hover:text-red-600 hover:bg-red-50/70",
                "dark:text-zinc-300 dark:hover:text-red-400 dark:hover:bg-red-500/10",
                "transition-colors cursor-pointer"
              )}
            >
              <Trash2 size={14} className="shrink-0" />
              Delete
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

export default function CapabilityCard({
  capability,
  onEdit,
  onDelete,
  onManageResources,
  className,
}: CapabilityCardProps) {
  const tools = capability.tools ?? [];
  const knowledge = capability.knowledge ?? [];
  const isActive = capability.isActive ?? true;

  return (
    <div
      className={cn(
        // Base
        "group relative flex flex-col overflow-hidden rounded-2xl",
        "bg-white dark:bg-zinc-900",
        "border border-zinc-200/60 dark:border-zinc-800",
        "shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:shadow-none",
        "transition-all duration-300",
        // Hover
        "hover:shadow-[0_8px_30px_rgba(0,0,0,0.08)] dark:hover:shadow-[0_8px_30px_rgba(99,102,241,0.08)]",
        "hover:border-zinc-300/80 dark:hover:border-zinc-700",
        "hover:-translate-y-0.5",
        className
      )}
    >
      {/* Left accent strip — appears on hover */}
      <div
        className={cn(
          "absolute left-0 top-4 bottom-4 w-[3px] rounded-full",
          "bg-gradient-to-b from-indigo-400 via-purple-400 to-rose-400",
          "dark:from-indigo-500 dark:via-purple-500 dark:to-rose-500",
          "opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0",
          "transition-all duration-400"
        )}
      />

      {/* ================================ */}
      {/* Header */}
      {/* ================================ */}
      <div className="relative flex items-start gap-4 px-5 pt-5 pb-3">
        {/* Icon */}
        <div
          className={cn(
            "shrink-0 flex items-center justify-center h-10 w-10 rounded-xl",
            "bg-gradient-to-br from-indigo-50 to-purple-50",
            "dark:from-indigo-500/10 dark:to-purple-500/10",
            "ring-1 ring-inset ring-indigo-200/40 dark:ring-indigo-500/20"
          )}
        >
          <Layers size={18} className="text-indigo-500 dark:text-indigo-400" />
        </div>

        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-center gap-2.5">
            <h3 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100 truncate leading-snug">
              {capability.name}
            </h3>
            {/* Status dot */}
            <span
              className="relative flex h-2 w-2 shrink-0"
              title={isActive ? "Active" : "Inactive"}
            >
              <span
                className={cn(
                  "absolute inline-flex h-full w-full rounded-full opacity-75",
                  isActive
                    ? "bg-emerald-400 animate-ping"
                    : "bg-zinc-300 dark:bg-zinc-600"
                )}
              />
              <span
                className={cn(
                  "relative inline-flex h-2 w-2 rounded-full",
                  isActive ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600"
                )}
              />
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500 font-mono tracking-tight truncate">
            {capability.slug}
          </p>
        </div>

        {/* 3-dot menu */}
        <ContextMenu
          onEdit={onEdit ? () => onEdit(capability) : undefined}
          onDelete={onDelete ? () => onDelete(capability) : undefined}
        />
      </div>

      {/* ================================ */}
      {/* Description */}
      {/* ================================ */}
      <div className="relative px-5 pb-4">
        <p className="text-[13px] text-zinc-500 dark:text-zinc-400 leading-relaxed line-clamp-2">
          {capability.description || (
            <span className="text-zinc-300 dark:text-zinc-600 italic">
              No description
            </span>
          )}
        </p>
      </div>

      {/* ================================ */}
      {/* Stats */}
      {/* ================================ */}
      <div className="relative flex items-center gap-4 px-5 pb-2">
        {/* Tools count */}
        <div className="flex items-center gap-2">
          <div className="flex items-center justify-center h-8 w-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/10">
            <Zap size={14} className="text-indigo-500 dark:text-indigo-400" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-zinc-800 dark:text-zinc-200 tabular-nums leading-none">
              {tools.length}
            </span>
            <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500 uppercase tracking-wider leading-none mt-1">
              {tools.length === 1 ? "Tool" : "Tools"}
            </span>
          </div>
        </div>

        {/* Divider */}
        <div className="h-8 w-px bg-zinc-200 dark:bg-zinc-800" />

        {/* Knowledge count */}
        <div className="flex items-center gap-2">
          <div className="flex items-center justify-center h-8 w-8 rounded-lg bg-amber-50 dark:bg-amber-500/10">
            <BookOpen size={14} className="text-amber-500 dark:text-amber-400" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-zinc-800 dark:text-zinc-200 tabular-nums leading-none">
              {knowledge.length}
            </span>
            <span className="text-[10px] font-medium text-zinc-400 dark:text-zinc-500 uppercase tracking-wider leading-none mt-1">
              {knowledge.length === 1 ? "Source" : "Sources"}
            </span>
          </div>
        </div>
      </div>

      {/* ================================ */}
      {/* Spacer */}
      {/* ================================ */}
      <div className="flex-1" />

      {/* ================================ */}
      {/* Footer */}
      {/* ================================ */}
      <div
        className={cn(
          "relative flex items-center justify-between px-5 py-3.5 mt-1",
          "border-t border-zinc-100 dark:border-zinc-800/80"
        )}
      >
        <div className="flex items-center gap-2">
          <Calendar size={12} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
          <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
            Created {formatDate(capability.createdAt)}
          </span>
        </div>

        {onManageResources && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onManageResources(capability);
            }}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5",
              "text-[11px] font-medium",
              "text-zinc-500 hover:text-indigo-600 hover:bg-indigo-50/70",
              "dark:text-zinc-400 dark:hover:text-indigo-400 dark:hover:bg-indigo-500/10",
              "transition-all duration-200 cursor-pointer"
            )}
          >
            <ExternalLink size={11} />
            Manage Resources
          </button>
        )}
      </div>
    </div>
  );
}
"use client";

import React, { useState } from "react";
import { X, Trash2, AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { deleteRow } from "@/services/capabilities.service";
import type { Capability } from "./CapabilityCard";

interface CapabilityDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  capability: Capability | null;
}

export default function CapabilityDeleteModal({
  isOpen,
  onClose,
  onSuccess,
  capability,
}: CapabilityDeleteModalProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  if (!isOpen || !capability) return null;

  const handleDelete = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await deleteRow(capability.id);
      if (res.success) {
        onSuccess?.();
        onClose();
      } else {
        setErrorMsg(res.message || "Failed to delete");
      }
    } catch {
      setErrorMsg("Unexpected error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div
        className="fixed inset-0 bg-slate-900/30 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          className={cn(
            "relative w-full max-w-sm bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl",
            "border border-zinc-200/60 dark:border-zinc-800"
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100 dark:border-zinc-800">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center justify-center h-8 w-8 rounded-lg bg-red-50 dark:bg-red-950/30">
                <AlertTriangle size={15} className="text-red-500" />
              </div>
              <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                Delete Capability
              </h2>
            </div>
            <button
              onClick={onClose}
              className="flex items-center justify-center h-7 w-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X size={15} className="text-zinc-500" />
            </button>
          </div>

          {/* Body */}
          <div className="px-5 py-5">
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Are you sure you want to delete{" "}
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                {capability.name}
              </span>
              ? This action cannot be undone.
            </p>
            <p className="mt-1.5 text-xs text-zinc-400 font-mono">{capability.slug}</p>

            {errorMsg && (
              <p className="mt-3 text-[12px] text-red-500 bg-red-50 dark:bg-red-950/20 rounded-lg px-3 py-2">
                {errorMsg}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 mt-5">
              <button
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2 text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
              >
                {loading ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Trash2 size={14} />
                )}
                Delete
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

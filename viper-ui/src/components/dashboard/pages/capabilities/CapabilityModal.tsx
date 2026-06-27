"use client";

import React, { useState, useEffect } from "react";
import { X, Layers, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { create, update, get } from "@/services/capabilities.service";
import { useAgentStore } from "@/store/useAgentStore";

// ============================================================
// Styles
// ============================================================

const inputBase =
  "w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors bg-white dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder:text-zinc-500";
const inputNormal = "border-gray-200 hover:border-gray-300 dark:hover:border-zinc-600";
const inputError  = "border-red-300 bg-red-50 dark:border-red-500 dark:bg-red-950/20";
const labelBase   = "block text-xs font-semibold text-gray-500 dark:text-zinc-400 mb-1.5 uppercase tracking-wide";

// ============================================================
// Types
// ============================================================

export interface CapabilityFormData {
  name: string;
  slug: string;
  description: string;
  isActive: boolean;
}

interface CapabilityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  capabilityId?: string;
}

// ============================================================
// Slug helper
// ============================================================

function toSlug(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, "")
    .replace(/\s+/g, "_")
    .replace(/-+/g, "_");
}

// ============================================================
// Modal
// ============================================================

export default function CapabilityModal({
  isOpen,
  onClose,
  onSuccess,
  capabilityId,
}: CapabilityModalProps) {
  const isEditMode = Boolean(capabilityId);
  const activeAgent = useAgentStore((s) => s.activeAgent);

  const [form, setForm] = useState<CapabilityFormData>({
    name: "",
    slug: "",
    description: "",
    isActive: true,
  });
  const [errors, setErrors] = useState<Partial<CapabilityFormData>>({});
  const [slugManual, setSlugManual] = useState(false);

  const [loading, setLoading]       = useState(false);
  const [fetchLoading, setFetchLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg]     = useState("");
  const [isAnimating, setIsAnimating] = useState(false);

  // Animation
  useEffect(() => {
    if (isOpen) {
      setIsAnimating(true);
    } else {
      const t = setTimeout(() => setIsAnimating(false), 280);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  // Reset + fetch on open
  useEffect(() => {
    if (!isOpen) return;
    setErrors({});
    setSuccessMsg("");
    setErrorMsg("");
    setSlugManual(false);

    if (!isEditMode) {
      setForm({ name: "", slug: "", description: "", isActive: true });
      return;
    }

    setFetchLoading(true);
    get(capabilityId!)
      .then((res) => {
        if (res.success && res.data) {
          const d = res.data as any;
          setForm({
            name: d.name ?? "",
            slug: d.slug ?? "",
            description: d.description ?? "",
            isActive: d.isActive ?? true,
          });
          setSlugManual(true);
        } else {
          setErrorMsg(res.message || "Failed to load capability");
        }
      })
      .catch(() => setErrorMsg("Failed to load capability"))
      .finally(() => setFetchLoading(false));
  }, [isOpen, capabilityId, isEditMode]);

  if (!isOpen && !isAnimating) return null;

  // ── Field change ────────────────────────────────────────────

  const handleChange = (field: keyof CapabilityFormData, value: any) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "name" && !slugManual) {
        next.slug = toSlug(value);
      }
      return next;
    });
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  // ── Validate ────────────────────────────────────────────────

  const validate = (): boolean => {
    const errs: Partial<CapabilityFormData> = {};
    if (!form.name.trim()) errs.name = "Name is required" as any;
    if (!form.slug.trim()) errs.slug = "Slug is required" as any;
    else if (!/^[a-z0-9_-]+$/.test(form.slug)) errs.slug = "Only a-z, 0-9, _ allowed" as any;
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  // ── Submit ──────────────────────────────────────────────────

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");

    try {
      const payload: any = {
        name: form.name.trim(),
        slug: form.slug.trim(),
        description: form.description.trim() || null,
        isActive: form.isActive,
        ...(activeAgent && !isEditMode ? { agentId: activeAgent.id } : {}),
      };

      const res = isEditMode
        ? await update(capabilityId!, payload)
        : await create(payload);

      if (res.success) {
        setSuccessMsg(isEditMode ? "Capability updated." : "Capability created.");
        onSuccess?.();
        setTimeout(() => handleClose(), 900);
      } else {
        setErrorMsg(res.message || "Failed to save");
      }
    } catch {
      setErrorMsg("Unexpected error");
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    setIsAnimating(false);
    setTimeout(() => onClose(), 280);
  };

  // ── Render ──────────────────────────────────────────────────

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 bg-slate-900/25 backdrop-blur-sm transition-opacity duration-280",
          isAnimating ? "opacity-100" : "opacity-0"
        )}
        onClick={handleClose}
      />

      <div className="flex min-h-full items-center justify-center p-4">
        <div
          className={cn(
            "relative w-full max-w-lg bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl",
            "border border-zinc-200/60 dark:border-zinc-800",
            "transition-all duration-280",
            isAnimating
              ? "opacity-100 scale-100 translate-y-0"
              : "opacity-0 scale-95 translate-y-4"
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 dark:border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-50 to-purple-50 dark:from-indigo-500/10 dark:to-purple-500/10 ring-1 ring-inset ring-indigo-200/40 dark:ring-indigo-500/20">
                <Layers size={16} className="text-indigo-500 dark:text-indigo-400" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                  {isEditMode ? "Update Capability" : "Add Capability"}
                </h2>
                <p className="text-xs text-zinc-400 dark:text-zinc-500">
                  {isEditMode ? "Edit intent details" : "Create a new intent/capability"}
                </p>
              </div>
            </div>
            <button
              onClick={handleClose}
              className="flex items-center justify-center h-8 w-8 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X size={16} className="text-zinc-500 dark:text-zinc-400" />
            </button>
          </div>

          {/* Body */}
          <div className="px-6 py-5">
            {fetchLoading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 size={24} className="animate-spin text-indigo-500" />
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {/* Name */}
                <div>
                  <label className={labelBase}>Name <span className="text-red-400">*</span></label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => handleChange("name", e.target.value)}
                    placeholder="e.g. Employee Management"
                    className={cn(inputBase, (errors as any).name ? inputError : inputNormal)}
                  />
                  {(errors as any).name && (
                    <p className="mt-1 text-[11px] text-red-500">{(errors as any).name}</p>
                  )}
                </div>

                {/* Slug */}
                <div>
                  <label className={labelBase}>Slug <span className="text-red-400">*</span></label>
                  <input
                    type="text"
                    value={form.slug}
                    onChange={(e) => {
                      setSlugManual(true);
                      handleChange("slug", e.target.value);
                    }}
                    placeholder="e.g. employee_management"
                    className={cn(inputBase, (errors as any).slug ? inputError : inputNormal, "font-mono")}
                  />
                  {(errors as any).slug && (
                    <p className="mt-1 text-[11px] text-red-500">{(errors as any).slug}</p>
                  )}
                  <p className="mt-1 text-[11px] text-zinc-400">Lowercase letters, numbers, underscores only.</p>
                </div>

                {/* Description */}
                <div>
                  <label className={labelBase}>Description</label>
                  <textarea
                    value={form.description}
                    onChange={(e) => handleChange("description", e.target.value)}
                    rows={3}
                    placeholder="What does this capability do?"
                    className={cn(inputBase, inputNormal, "resize-none")}
                  />
                </div>

                {/* Active toggle */}
                <div className="flex items-center justify-between rounded-xl border border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-800/40 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Active</p>
                    <p className="text-xs text-zinc-400">Enable this capability for routing</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleChange("isActive", !form.isActive)}
                    className={cn(
                      "relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer",
                      form.isActive ? "bg-indigo-500" : "bg-zinc-300 dark:bg-zinc-600"
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                        form.isActive ? "translate-x-6" : "translate-x-1"
                      )}
                    />
                  </button>
                </div>

                {/* Feedback */}
                {successMsg && (
                  <div className="flex items-center gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900 px-3 py-2.5">
                    <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />
                    <p className="text-[13px] text-emerald-700 dark:text-emerald-400">{successMsg}</p>
                  </div>
                )}
                {errorMsg && (
                  <div className="flex items-center gap-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-100 dark:border-red-900 px-3 py-2.5">
                    <AlertCircle size={14} className="text-red-500 shrink-0" />
                    <p className="text-[13px] text-red-700 dark:text-red-400">{errorMsg}</p>
                  </div>
                )}

                {/* Actions */}
                <div className="flex items-center justify-end gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleClose}
                    disabled={loading}
                    className="px-4 py-2 text-sm font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex items-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    {loading && <Loader2 size={14} className="animate-spin" />}
                    {isEditMode ? "Save Changes" : "Create"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

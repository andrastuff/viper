"use client";

import React, { useState, useEffect } from "react";
import { X, BookOpen, Plus, Trash2, ChevronDown, Loader2, ExternalLink } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { get, update } from "@/services/knowledge.service";
import type { KnowledgeTypeValue, RoutingExample } from "./KnowledgeForm";

// ============================================================
// Styles
// ============================================================

const inputBase =
  "w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors bg-white dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder:text-zinc-500";
const inputNormal = "border-gray-200 hover:border-gray-300 dark:hover:border-zinc-600";
const inputError = "border-red-300 bg-red-50 dark:border-red-500 dark:bg-red-950/20";
const labelBase = "block text-xs font-semibold text-gray-500 dark:text-zinc-400 mb-1.5 uppercase tracking-wide";

const TYPE_OPTIONS: { value: KnowledgeTypeValue; label: string; color: string }[] = [
  { value: "faq",     label: "FAQ",     color: "bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-700" },
  { value: "article", label: "Article", color: "bg-violet-50 text-violet-700 border-violet-300 dark:bg-violet-950/30 dark:text-violet-400 dark:border-violet-700" },
  { value: "policy",  label: "Policy",  color: "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-700" },
];

// ============================================================
// Section header card
// ============================================================

function SectionHeader({ title, required, badge }: { title: string; required?: boolean; badge?: number }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className="text-xs font-bold text-gray-700 dark:text-zinc-200 uppercase tracking-wider">{title}</span>
      {required && (
        <span className="text-[10px] font-semibold text-red-400 bg-red-50 dark:bg-red-950/30 px-1.5 py-0.5 rounded">Required</span>
      )}
      {badge !== undefined && badge > 0 && (
        <span className="ml-auto text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-100 dark:border-emerald-900">
          {badge}
        </span>
      )}
    </div>
  );
}

// ============================================================
// Props
// ============================================================

interface KnowledgeEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  knowledgeId?: string;
  intentId?: string;
  onSaved?: () => void;
}

// ============================================================
// Modal
// ============================================================

export default function KnowledgeEditModal({
  isOpen,
  onClose,
  knowledgeId,
  intentId,
  onSaved,
}: KnowledgeEditModalProps) {
  const [isAnimating, setIsAnimating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [type, setType] = useState<KnowledgeTypeValue>("article");
  const [description, setDesc] = useState("");
  const [slug, setSlug] = useState("");
  const [routingExamples, setRoutingExamples] = useState<RoutingExample[]>([{ text: "", language: "id" }]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Load knowledge data when modal opens
  useEffect(() => {
    if (!isOpen || !knowledgeId) return;
    setLoadingData(true);
    setError(null);
    get(knowledgeId).then(res => {
      if (res.success && res.data) {
        const k = res.data as any;
        setTitle(k.title ?? "");
        setType(k.type ?? "article");
        setDesc(k.description ?? "");
        setSlug(k.slug ?? "");
        setRoutingExamples(
          Array.isArray(k.routingExamples) && k.routingExamples.length > 0
            ? k.routingExamples.map((e: any) => ({ text: e.text ?? "", language: e.language ?? "id" }))
            : [{ text: "", language: "id" }]
        );
      } else {
        setError(res.message ?? "Failed to load knowledge");
      }
    }).finally(() => setLoadingData(false));
  }, [isOpen, knowledgeId]);

  useEffect(() => {
    if (isOpen) {
      setIsAnimating(true);
      setErrors({});
      setError(null);
    } else {
      const t = setTimeout(() => setIsAnimating(false), 300);
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  if (!isOpen && !isAnimating) return null;

  const handleClose = () => {
    setIsAnimating(false);
    setTimeout(onClose, 300);
  };

  const addExample = () => setRoutingExamples(p => [...p, { text: "", language: "id" }]);
  const removeExample = (idx: number) => setRoutingExamples(p => p.filter((_, i) => i !== idx));
  const updateExample = (idx: number, field: keyof RoutingExample, value: string) =>
    setRoutingExamples(p => p.map((e, i) => i === idx ? { ...e, [field]: value } : e));

  const validate = () => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = "Title is required";
    if (routingExamples.filter(ex => ex.text.trim()).length === 0) {
      e.routingExamples = "At least one routing example is required";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = async () => {
    if (!validate() || !knowledgeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await update(knowledgeId, {
        title,
        type,
        description: description || undefined,
        routingExamples: routingExamples.filter(ex => ex.text.trim()),
      });
      if (!res.success) throw new Error(res.message ?? "Failed to update");
      onSaved?.();
      handleClose();
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div
        className={`fixed inset-0 bg-slate-900/20 backdrop-blur-sm cursor-pointer transition-opacity duration-300 ${
          isAnimating ? "opacity-100" : "opacity-0"
        }`}
        onClick={handleClose}
      />

      <div className="flex min-h-full items-start justify-center p-4 pt-12">
        <div
          className={`relative w-full max-w-2xl bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl p-6 transition-all duration-300 ${
            isAnimating ? "opacity-100 scale-100 translate-y-0" : "opacity-0 scale-95 translate-y-4"
          }`}
        >
          {/* Header */}
          <div className="pb-4 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 bg-emerald-100 dark:bg-emerald-950/50 rounded-xl flex items-center justify-center">
                <BookOpen size={18} className="text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-zinc-100">Edit Knowledge</h2>
                {slug && <p className="text-xs font-mono text-gray-400 dark:text-zinc-500">{slug}</p>}
              </div>
            </div>
            <button onClick={handleClose} className="p-2 hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer">
              <X size={20} className="text-gray-500 dark:text-zinc-400" />
            </button>
          </div>

          {/* Error banner */}
          {error && (
            <div className="mt-4 px-4 py-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {/* Body */}
          <div className="pt-4 max-h-[68vh] overflow-y-auto pr-1 space-y-5">
            {loadingData ? (
              <div className="flex items-center justify-center py-12 text-zinc-400">
                <Loader2 size={20} className="animate-spin mr-2" /> Loading…
              </div>
            ) : (
              <>
                {/* Basic Info */}
                <div className="rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden shadow-sm">
                  <div className="flex items-center gap-2.5 px-4 py-3 bg-gray-50/80 dark:bg-zinc-800/60 border-b border-gray-200 dark:border-zinc-800">
                    <span className="text-xs font-bold text-gray-700 dark:text-zinc-200 uppercase tracking-wider">Basic Info</span>
                  </div>
                  <div className="p-4 space-y-4 bg-white dark:bg-zinc-900">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className={labelBase}>Title <span className="text-red-400 normal-case font-medium">*</span></label>
                        <input
                          className={`${inputBase} ${errors.title ? inputError : inputNormal}`}
                          value={title}
                          onChange={e => { setTitle(e.target.value); if (errors.title) setErrors(p => ({ ...p, title: "" })); }}
                          placeholder="e.g. Refund Policy"
                        />
                        {errors.title && <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1"><span className="inline-block h-1 w-1 rounded-full bg-red-400" />{errors.title}</p>}
                      </div>
                      <div>
                        <label className={labelBase}>Slug <span className="text-zinc-400 normal-case font-normal">(read-only)</span></label>
                        <input
                          className={`${inputBase} font-mono text-[13px] ${inputNormal} opacity-60 cursor-not-allowed`}
                          value={slug}
                          readOnly
                        />
                      </div>
                    </div>

                    <div>
                      <label className={labelBase}>Type</label>
                      <div className="flex gap-2">
                        {TYPE_OPTIONS.map(opt => (
                          <button
                            key={opt.value} type="button"
                            onClick={() => setType(opt.value)}
                            className={cn(
                              "px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer",
                              type === opt.value ? opt.color + " shadow-sm" : "bg-zinc-50 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600"
                            )}
                          >{opt.label}</button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className={labelBase}>Description</label>
                      <textarea
                        rows={2}
                        className={`${inputBase} ${inputNormal} resize-none`}
                        placeholder="Brief description of this knowledge entry"
                        value={description}
                        onChange={e => setDesc(e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                {/* Routing Examples */}
                <div className="rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden shadow-sm">
                  <div className="flex items-center gap-2.5 px-4 py-3 bg-gray-50/80 dark:bg-zinc-800/60 border-b border-gray-200 dark:border-zinc-800">
                    <span className="text-xs font-bold text-gray-700 dark:text-zinc-200 uppercase tracking-wider">Routing Examples</span>
                    <span className="text-[10px] font-semibold text-red-400 bg-red-50 dark:bg-red-950/30 px-1.5 py-0.5 rounded">Required</span>
                    {routingExamples.length > 0 && (
                      <span className="ml-auto text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-100 dark:border-emerald-900">
                        {routingExamples.length}
                      </span>
                    )}
                  </div>
                  <div className="p-4 space-y-4 bg-white dark:bg-zinc-900">
                    {errors.routingExamples && (
                      <p className="text-xs text-red-500 flex items-center gap-1">
                        <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
                        {errors.routingExamples}
                      </p>
                    )}
                    <div className="space-y-3">
                      {routingExamples.map((example, idx) => (
                        <div key={idx} className="relative rounded-lg border border-gray-100 dark:border-zinc-800 bg-gray-50/40 dark:bg-zinc-800/30 overflow-hidden">
                          <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-emerald-400/60 dark:bg-emerald-600/60 rounded-l-lg" />
                          <div className="pl-4 pr-3 py-3 space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">Example #{idx + 1}</span>
                              <button
                                type="button" onClick={() => removeExample(idx)}
                                className="h-6 w-6 flex items-center justify-center rounded-md text-gray-300 hover:text-red-400 hover:bg-red-50 dark:text-zinc-600 dark:hover:text-red-400 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                              ><Trash2 size={12} /></button>
                            </div>
                            <div className="grid grid-cols-4 gap-3">
                              <div className="col-span-3">
                                <label className={labelBase}>Example Text <span className="text-red-400 normal-case font-medium">*</span></label>
                                <input
                                  type="text" value={example.text}
                                  onChange={e => updateExample(idx, "text", e.target.value)}
                                  placeholder="e.g. Apa kebijakan refund kalian?"
                                  className={`${inputBase} ${inputNormal}`}
                                />
                              </div>
                              <div>
                                <label className={labelBase}>Language</label>
                                <div className="relative">
                                  <select
                                    value={example.language}
                                    onChange={e => updateExample(idx, "language", e.target.value)}
                                    className={`${inputBase} ${inputNormal} appearance-none cursor-pointer pr-8`}
                                  >
                                    <option value="en">English</option>
                                    <option value="id">Indonesia</option>
                                  </select>
                                  <ChevronDown size={12} className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400" />
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                      <button
                        type="button" onClick={addExample}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300 cursor-pointer transition-colors group"
                      >
                        <span className="flex items-center justify-center h-5 w-5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 group-hover:bg-emerald-100 transition-colors">
                          <Plus size={11} className="text-emerald-600 dark:text-emerald-400" />
                        </span>
                        Add Example
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Footer */}
          <div className="pt-4 border-t border-gray-100 dark:border-zinc-800 mt-2 flex items-center justify-between">
            {intentId ? (
              <Link
                href={`/dashboard/capabilities/${intentId}/resources/knowledge/create`}
                onClick={handleClose}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
              >
                <ExternalLink size={12} />
                Open as full page
              </Link>
            ) : <div />}

            <div className="flex items-center gap-3">
              <button
                type="button" onClick={handleClose} disabled={loading}
                className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-zinc-300 border border-gray-200 dark:border-zinc-700 hover:bg-gray-50 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button" onClick={handleSave} disabled={loading || loadingData}
                className={cn(
                  "flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-all cursor-pointer",
                  !loading && !loadingData
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-200 dark:shadow-none"
                    : "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed"
                )}
              >
                {loading && <Loader2 size={15} className="animate-spin" />}
                Save Changes
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

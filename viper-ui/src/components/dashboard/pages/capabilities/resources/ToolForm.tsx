"use client";

import React, { useState } from "react";
import { Plus, Trash2, Info, Globe, ShieldCheck, SlidersHorizontal, MessageSquareText, ChevronDown, CheckCircle2, XCircle, Loader2, AlertTriangle } from "lucide-react";
import UrlInput from "@/components/ui/UrlInput";
import { cn } from "@/lib/utils";
import type { ToolFormData, ToolParam, RoutingExample } from "./ToolModal";
import { validateToolUrl, IDLE_RESULT, type UrlValidationResult } from "@/utils/validateToolUrl";
import ConfirmModal from "@/components/ui/ConfirmModal";

// ============================================================
// Types
// ============================================================

interface ToolFormProps {
  onSubmit?: (data: ToolFormData) => void;
  onCancel?: () => void;
  loading?: boolean;
  initialData?: ToolFormData;
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const AUTH_TYPES = [
  { value: "none", label: "None" },
  { value: "bearer", label: "Bearer Token" },
  { value: "api_key", label: "API Key" },
];
const PARAM_TYPES = ["string", "number", "boolean", "date", "select", "text", "email", "phone"];

const METHOD_STYLES: Record<string, string> = {
  GET:    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800",
  POST:   "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-800",
  PUT:    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800",
  PATCH:  "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/30 dark:text-violet-400 dark:border-violet-800",
  DELETE: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800",
};

const emptyParam = (): ToolParam => ({
  name: "",
  type: "string",
  description: "",
  isRequired: false,
  defaultValue: "",
  extractPrompt: "",
});

const emptyExample = (): RoutingExample => ({
  text: "",
  language: "id",
});

// ============================================================
// Shared styles
// ============================================================

const inputBase =
  "w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors bg-white dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder:text-zinc-500";
const inputError = "border-red-300 bg-red-50 dark:border-red-500 dark:bg-red-950/20";
const inputNormal = "border-gray-200 hover:border-gray-300 dark:hover:border-zinc-600";
const labelBase = "block text-xs font-semibold text-gray-500 dark:text-zinc-400 mb-1.5 uppercase tracking-wide";

// ============================================================
// Section wrapper
// ============================================================

function Section({
  icon: Icon,
  title,
  badge,
  required,
  children,
}: {
  icon: React.ElementType;
  title: string;
  badge?: number;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden shadow-sm">
      <div className="flex items-center gap-2.5 px-4 py-3 bg-gray-50/80 dark:bg-zinc-800/60 border-b border-gray-200 dark:border-zinc-800">
        <div className="flex items-center justify-center h-6 w-6 rounded-md bg-emerald-50 dark:bg-emerald-950/40 shrink-0">
          <Icon size={13} className="text-emerald-600 dark:text-emerald-400" />
        </div>
        <span className="text-xs font-bold text-gray-700 dark:text-zinc-200 uppercase tracking-wider">
          {title}
        </span>
        {required && (
          <span className="text-[10px] font-semibold text-red-400 bg-red-50 dark:bg-red-950/30 px-1.5 py-0.5 rounded">
            Required
          </span>
        )}
        {badge !== undefined && badge > 0 && (
          <span className="ml-auto text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-100 dark:border-emerald-900">
            {badge}
          </span>
        )}
      </div>
      <div className="p-4 space-y-4 bg-white dark:bg-zinc-900">
        {children}
      </div>
    </div>
  );
}

// ============================================================
// Method Selector
// ============================================================

function MethodSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "w-full appearance-none pl-3 pr-8 py-2 rounded-lg border text-xs font-bold cursor-pointer outline-none",
          "focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors",
          METHOD_STYLES[value] ?? inputNormal
        )}
      >
        {METHODS.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
      <ChevronDown size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-50" />
    </div>
  );
}

// ============================================================
// Form
// ============================================================

// ============================================================
// URL Validation Badge
// ============================================================

function UrlValidationBadge({ result, onCheck, checking }: {
  result: UrlValidationResult;
  onCheck: () => void;
  checking: boolean;
}) {
  const statusConfig = {
    idle: null,
    checking: { icon: <Loader2 size={12} className="animate-spin" />, text: "Checking…", cls: "text-zinc-400 bg-zinc-50 border-zinc-200 dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-400" },
    valid: { icon: <CheckCircle2 size={12} />, text: "Valid — returns JSON", cls: "text-emerald-700 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-400" },
    invalid: { icon: <XCircle size={12} />, text: "Invalid", cls: "text-red-600 bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-800 dark:text-red-400" },
    error: { icon: <AlertTriangle size={12} />, text: "Error", cls: "text-amber-600 bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-400" },
  };

  const cfg = statusConfig[result.status];

  return (
    <div className="flex items-center gap-2 mt-2">
      <button
        type="button"
        onClick={onCheck}
        disabled={checking}
        className={cn(
          "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50",
          "text-zinc-600 bg-white border-zinc-200 hover:bg-zinc-50 hover:border-zinc-300",
          "dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-700"
        )}
      >
        {checking ? <Loader2 size={11} className="animate-spin" /> : <Globe size={11} />}
        {checking ? "Checking…" : "Test URL"}
      </button>

      {cfg && (
        <div className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium", cfg.cls)}>
          {cfg.icon}
          <span>{cfg.text}</span>
          {result.statusCode && <span className="opacity-60">· {result.statusCode}</span>}
          {result.responseTimeMs && <span className="opacity-60">· {result.responseTimeMs}ms</span>}
        </div>
      )}

      {result.status === "invalid" && result.message && (
        <span className="text-[11px] text-red-500 dark:text-red-400 truncate max-w-[220px]" title={result.message}>
          {result.message}
        </span>
      )}
    </div>
  );
}

// ============================================================
// Form
// ============================================================

const defaultForm = (): ToolFormData => ({
  name: "",
  slug: "",
  description: "",
  method: "GET",
  url: "",
  authType: "none",
  authConfig: "",
  parameters: [emptyParam()],
  routingExamples: [emptyExample()],
});

export default function ToolForm({ onSubmit, onCancel, loading = false, initialData }: ToolFormProps) {
  const [form, setForm] = useState<ToolFormData>(initialData ?? defaultForm());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [urlValidation, setUrlValidation] = useState<UrlValidationResult>(IDLE_RESULT);
  const [showSaveConfirm, setShowSaveConfirm] = useState(false);

  React.useEffect(() => {
    setForm(initialData ?? defaultForm());
    setErrors({});
    setUrlValidation(IDLE_RESULT);
  }, [initialData]);

  const handleCheckUrl = async () => {
    if (!form.url.trim()) return;
    setUrlValidation({ ...IDLE_RESULT, status: "checking" });
    const result = await validateToolUrl(form.url, form.method);
    setUrlValidation(result);
  };

  // ============================================================
  // Handlers
  // ============================================================

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: "" }));
    if (name === "url" || name === "method") setUrlValidation(IDLE_RESULT);
  };

  const handleSlugFromName = () => {
    if (!form.slug && form.name) {
      const slug = form.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      setForm((prev) => ({ ...prev, slug }));
    }
  };

  const addParam = () => {
    setForm((prev) => ({ ...prev, parameters: [...prev.parameters, emptyParam()] }));
  };

  const removeParam = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      parameters: prev.parameters.filter((_, i) => i !== idx),
    }));
  };

  const updateParam = (idx: number, field: keyof ToolParam, value: any) => {
    setForm((prev) => ({
      ...prev,
      parameters: prev.parameters.map((p, i) => (i === idx ? { ...p, [field]: value } : p)),
    }));
  };

  const addExample = () => {
    setForm((prev) => ({
      ...prev,
      routingExamples: [...prev.routingExamples, emptyExample()],
    }));
  };

  const removeExample = (idx: number) => {
    setForm((prev) => ({
      ...prev,
      routingExamples: prev.routingExamples.filter((_, i) => i !== idx),
    }));
  };

  const updateExample = (idx: number, field: keyof RoutingExample, value: string) => {
    setForm((prev) => ({
      ...prev,
      routingExamples: prev.routingExamples.map((e, i) =>
        i === idx ? { ...e, [field]: value } : e
      ),
    }));
  };

  // ============================================================
  // Validation
  // ============================================================

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Name is required";
    if (!form.slug.trim()) e.slug = "Slug is required";
    if (!form.url.trim()) e.url = "URL is required";
    if (form.routingExamples.filter((ex) => ex.text.trim()).length === 0) {
      e.routingExamples = "At least one routing example is required";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const doSubmit = () => {
    if (onSubmit) onSubmit(form);
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!validate()) return;
    // Warn if URL was not validated or is invalid/error
    if (urlValidation.status !== "valid") {
      setShowSaveConfirm(true);
      return;
    }
    doSubmit();
  };

  // ============================================================
  // Render
  // ============================================================

  return (
    <>
    <form onSubmit={handleSubmit} className="space-y-4">

      {/* ── Basic Info ─────────────────────────────────────── */}
      <Section icon={Info} title="Basic Info">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelBase}>
              Name <span className="text-red-400 normal-case font-medium">*</span>
            </label>
            <input
              type="text" name="name" value={form.name}
              onChange={handleChange} onBlur={handleSlugFromName}
              placeholder="e.g. Get Invoice"
              className={`${inputBase} ${errors.name ? inputError : inputNormal}`}
            />
            {errors.name && (
              <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
                {errors.name}
              </p>
            )}
          </div>

          <div>
            <label className={labelBase}>
              Slug <span className="text-red-400 normal-case font-medium">*</span>
            </label>
            <input
              type="text" name="slug" value={form.slug} onChange={handleChange}
              placeholder="get-invoice"
              className={`${inputBase} font-mono text-[13px] ${errors.slug ? inputError : inputNormal}`}
            />
            {errors.slug && (
              <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
                {errors.slug}
              </p>
            )}
          </div>
        </div>

        <div>
          <label className={labelBase}>Description</label>
          <textarea
            name="description" value={form.description} onChange={handleChange}
            rows={2} placeholder="Brief description of what this tool does"
            className={`${inputBase} ${inputNormal} resize-none`}
          />
        </div>
      </Section>

      {/* ── Endpoint ───────────────────────────────────────── */}
      <Section icon={Globe} title="Endpoint">
        <div className="flex gap-3 items-end">
          <div className="w-28 shrink-0">
            <label className={labelBase}>Method</label>
            <MethodSelect
              value={form.method}
              onChange={(v) => {
                setForm((prev) => ({ ...prev, method: v as any }));
                setUrlValidation(IDLE_RESULT);
              }}
            />
          </div>
          <div className="flex-1">
            <label className={labelBase}>
              URL <span className="text-red-400 normal-case font-medium">*</span>
            </label>
            <UrlInput
              value={form.url}
              onChange={(url) => {
                setForm((prev) => ({ ...prev, url }));
                if (errors.url) setErrors((prev) => ({ ...prev, url: "" }));
                setUrlValidation(IDLE_RESULT);
              }}
              placeholder="api.example.com/endpoint"
              error={Boolean(errors.url)}
            />
            {errors.url && (
              <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
                {errors.url}
              </p>
            )}
          </div>
        </div>

        <UrlValidationBadge
          result={urlValidation}
          checking={urlValidation.status === "checking"}
          onCheck={handleCheckUrl}
        />
      </Section>

      {/* ── Authentication ─────────────────────────────────── */}
      <Section icon={ShieldCheck} title="Authentication">
        <div>
          <label className={labelBase}>Auth Type</label>
          <div className="relative">
            <select name="authType" value={form.authType} onChange={handleChange}
              className={`${inputBase} ${inputNormal} appearance-none cursor-pointer pr-8`}>
              {AUTH_TYPES.map((a) => (<option key={a.value} value={a.value}>{a.label}</option>))}
            </select>
            <ChevronDown size={12} className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400" />
          </div>
        </div>

        {form.authType !== "none" && (
          <div>
            <label className={labelBase}>
              Auth Config{" "}
              <span className="text-gray-400 dark:text-zinc-500 normal-case font-normal tracking-normal">— JSON format</span>
            </label>
            <textarea
              name="authConfig" value={form.authConfig} onChange={handleChange}
              rows={3} placeholder='{"token": "{{env.API_TOKEN}}", "headerName": "Authorization"}'
              className={`${inputBase} ${inputNormal} font-mono text-[12px] resize-none`}
            />
          </div>
        )}
      </Section>

      {/* ── Parameters ─────────────────────────────────────── */}
      <Section icon={SlidersHorizontal} title="Parameters" badge={form.parameters.length}>
        <div className="space-y-3">
          {form.parameters.map((param, idx) => (
            <div
              key={idx}
              className="relative rounded-lg border border-gray-100 dark:border-zinc-800 bg-gray-50/40 dark:bg-zinc-800/30 overflow-hidden"
            >
              {/* Left accent bar */}
              <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-emerald-400/60 dark:bg-emerald-600/60 rounded-l-lg" />

              <div className="pl-4 pr-3 py-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
                    Param #{idx + 1}
                    {param.isRequired && (
                      <span className="ml-1.5 text-red-400 normal-case font-semibold tracking-normal">required</span>
                    )}
                  </span>
                  <button
                    type="button" onClick={() => removeParam(idx)}
                    className="h-6 w-6 flex items-center justify-center rounded-md text-gray-300 hover:text-red-400 hover:bg-red-50 dark:text-zinc-600 dark:hover:text-red-400 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelBase}>Name</label>
                    <input
                      type="text" value={param.name}
                      onChange={(e) => updateParam(idx, "name", e.target.value)}
                      placeholder="e.g. invoiceId"
                      className={`${inputBase} ${inputNormal} font-mono text-[13px]`}
                    />
                  </div>
                  <div>
                    <label className={labelBase}>Type</label>
                    <div className="relative">
                      <select
                        value={param.type}
                        onChange={(e) => updateParam(idx, "type", e.target.value)}
                        className={`${inputBase} ${inputNormal} appearance-none cursor-pointer pr-8`}
                      >
                        {PARAM_TYPES.map((t) => (<option key={t} value={t}>{t}</option>))}
                      </select>
                      <ChevronDown size={12} className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400" />
                    </div>
                  </div>
                </div>

                <div>
                  <label className={labelBase}>Description</label>
                  <input
                    type="text" value={param.description}
                    onChange={(e) => updateParam(idx, "description", e.target.value)}
                    placeholder="What this parameter represents"
                    className={`${inputBase} ${inputNormal}`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelBase}>Default Value</label>
                    <input
                      type="text" value={param.defaultValue}
                      onChange={(e) => updateParam(idx, "defaultValue", e.target.value)}
                      placeholder="—"
                      className={`${inputBase} ${inputNormal}`}
                    />
                  </div>
                  <div>
                    <label className={labelBase}>Extract Prompt</label>
                    <input
                      type="text" value={param.extractPrompt}
                      onChange={(e) => updateParam(idx, "extractPrompt", e.target.value)}
                      placeholder="How to extract from user input"
                      className={`${inputBase} ${inputNormal}`}
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 cursor-pointer w-fit group">
                  <div className={cn(
                    "h-4 w-4 rounded border flex items-center justify-center transition-colors",
                    param.isRequired
                      ? "bg-emerald-500 border-emerald-500"
                      : "border-gray-300 dark:border-zinc-600 group-hover:border-emerald-400"
                  )}>
                    {param.isRequired && (
                      <svg className="h-2.5 w-2.5 text-white" fill="none" viewBox="0 0 12 12">
                        <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    )}
                  </div>
                  <input
                    type="checkbox" checked={param.isRequired}
                    onChange={(e) => updateParam(idx, "isRequired", e.target.checked)}
                    className="sr-only"
                  />
                  <span className="text-xs font-medium text-gray-500 dark:text-zinc-400">Required field</span>
                </label>
              </div>
            </div>
          ))}

          <button
            type="button" onClick={addParam}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 hover:text-emerald-700 dark:text-emerald-400 dark:hover:text-emerald-300 cursor-pointer transition-colors group"
          >
            <span className="flex items-center justify-center h-5 w-5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 group-hover:bg-emerald-100 transition-colors">
              <Plus size={11} className="text-emerald-600 dark:text-emerald-400" />
            </span>
            Add Parameter
          </button>
        </div>
      </Section>

      {/* ── Routing Examples ───────────────────────────────── */}
      <Section icon={MessageSquareText} title="Routing Examples" required badge={form.routingExamples.length}>
        {errors.routingExamples && (
          <p className="text-xs text-red-500 -mt-2 flex items-center gap-1">
            <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
            {errors.routingExamples}
          </p>
        )}

        <div className="space-y-3">
          {form.routingExamples.map((example, idx) => (
            <div
              key={idx}
              className="relative rounded-lg border border-gray-100 dark:border-zinc-800 bg-gray-50/40 dark:bg-zinc-800/30 overflow-hidden"
            >
              <div className="absolute left-0 top-0 bottom-0 w-[3px] bg-emerald-400/60 dark:bg-emerald-600/60 rounded-l-lg" />

              <div className="pl-4 pr-3 py-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">
                    Example #{idx + 1}
                  </span>
                  <button
                    type="button" onClick={() => removeExample(idx)}
                    className="h-6 w-6 flex items-center justify-center rounded-md text-gray-300 hover:text-red-400 hover:bg-red-50 dark:text-zinc-600 dark:hover:text-red-400 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-3">
                  <div className="col-span-3">
                    <label className={labelBase}>
                      Example Text <span className="text-red-400 normal-case font-medium">*</span>
                    </label>
                    <input
                      type="text" value={example.text}
                      onChange={(e) => updateExample(idx, "text", e.target.value)}
                      placeholder="e.g. Tampilkan invoice saya bulan ini"
                      className={`${inputBase} ${inputNormal}`}
                    />
                  </div>
                  <div>
                    <label className={labelBase}>Language</label>
                    <div className="relative">
                      <select
                        value={example.language}
                        onChange={(e) => updateExample(idx, "language", e.target.value)}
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
      </Section>

      {/* ── Actions ────────────────────────────────────────── */}
      <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100 dark:border-zinc-800">
        <button
          type="button" onClick={onCancel} disabled={loading}
          className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-zinc-300 border border-gray-200 dark:border-zinc-700 hover:bg-gray-50 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit" disabled={loading}
          className="px-5 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center gap-2 shadow-sm shadow-emerald-200 dark:shadow-none"
        >
          {loading ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              Saving...
            </>
          ) : (
            "Save Tool"
          )}
        </button>
      </div>
    </form>

    <ConfirmModal
      isOpen={showSaveConfirm}
      title="URL Not Verified"
      description={
        urlValidation.status === "invalid"
          ? `URL validation failed: ${urlValidation.message}. Save anyway?`
          : urlValidation.status === "error"
          ? `Could not reach the URL: ${urlValidation.message}. Save anyway?`
          : "This URL has not been tested. It may not return JSON or may be unreachable. Save anyway?"
      }
      confirmLabel="Save Anyway"
      cancelLabel="Back to Edit"
      onConfirm={() => { setShowSaveConfirm(false); doSubmit(); }}
      onCancel={() => setShowSaveConfirm(false)}
    />
    </>
  );
}

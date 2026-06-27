"use client";

import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  Globe,
  FileText,
  AlignLeft,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Eye,
  RotateCcw,
  File,
  UploadCloud,
  X,
  Info,
  ChevronDown,
  Layers,
  MessageSquareText,
  Plus,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import UrlInput from "@/components/ui/UrlInput";
import { previewSource } from "@/services/knowledge.service";

// ============================================================
// Types
// ============================================================

export type SourceType = "web" | "pdf" | "docx" | "text";
export type KnowledgeTypeValue = "faq" | "article" | "policy";

export interface RoutingExample {
  text: string;
  language: string;
}

export interface KnowledgeFormData {
  title: string;
  slug: string;
  type: KnowledgeTypeValue;
  description: string;
  sourceType: SourceType;
  sourceUrl: string;
  sourceContent: string;
  routingExamples: RoutingExample[];
}

interface KnowledgeFormProps {
  onSubmit: (data: KnowledgeFormData) => Promise<void>;
  onCancel: () => void;
  loading?: boolean;
  initialData?: Partial<KnowledgeFormData>;
}

// ============================================================
// Helpers
// ============================================================

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-");

const toBase64 = (file: File): Promise<string> =>
  new Promise((res, rej) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => res((reader.result as string).split(",")[1]);
    reader.onerror = rej;
  });

// ============================================================
// Shared style constants (mirror ToolForm)
// ============================================================

const inputBase =
  "w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-colors bg-white dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-100 dark:placeholder:text-zinc-500";
const inputError = "border-red-300 bg-red-50 dark:border-red-500 dark:bg-red-950/20";
const inputNormal = "border-gray-200 hover:border-gray-300 dark:hover:border-zinc-600";
const labelBase = "block text-xs font-semibold text-gray-500 dark:text-zinc-400 mb-1.5 uppercase tracking-wide";

// ============================================================
// Section (card style — matches ToolForm)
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
// Type options
// ============================================================

const TYPE_OPTIONS: { value: KnowledgeTypeValue; label: string; color: string }[] = [
  { value: "faq",     label: "FAQ",     color: "bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-700" },
  { value: "article", label: "Article", color: "bg-violet-50 text-violet-700 border-violet-300 dark:bg-violet-950/30 dark:text-violet-400 dark:border-violet-700" },
  { value: "policy",  label: "Policy",  color: "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-700" },
];

const SOURCE_OPTIONS: { value: SourceType; icon: React.ElementType; label: string; desc: string }[] = [
  { value: "web",  icon: Globe,     label: "Web URL",  desc: "Scrape a webpage"       },
  { value: "pdf",  icon: FileText,  label: "PDF",      desc: "Upload a PDF file"      },
  { value: "docx", icon: File,      label: "DOCX",     desc: "Upload a Word doc"      },
  { value: "text", icon: AlignLeft, label: "Manual",   desc: "Paste text directly"    },
];

// ============================================================
// Main Form
// ============================================================

export default function KnowledgeForm({
  onSubmit,
  onCancel,
  loading = false,
  initialData,
}: KnowledgeFormProps) {
  const [title, setTitle]          = useState(initialData?.title ?? "");
  const [slug, setSlug]            = useState(initialData?.slug ?? "");
  const [type, setType]            = useState<KnowledgeTypeValue>(initialData?.type ?? "article");
  const [description, setDesc]     = useState(initialData?.description ?? "");
  const [slugTouched, setSlugTouched] = useState(false);

  const [sourceType, setSourceType]     = useState<SourceType>(initialData?.sourceType ?? "web");
  const [webUrl, setWebUrl]             = useState(initialData?.sourceUrl ?? "https://");
  const [webMode, setWebMode]           = useState<"single" | "crawl">("single");
  const [maxPages, setMaxPages]         = useState(20);
  const [maxDepth, setMaxDepth]         = useState(2);
  const [textContent, setTextContent]   = useState("");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver]     = useState(false);

  const [preview, setPreview] = useState<{
    status: "idle" | "loading" | "done" | "error";
    content: string;
    wordCount: number;
    charCount: number;
    message: string;
    meta?: { totalPages?: number; truncated?: boolean; domain?: string };
  }>({ status: "idle", content: "", wordCount: 0, charCount: 0, message: "" });

  const [routingExamples, setRoutingExamples] = useState<RoutingExample[]>([{ text: "", language: "id" }]);

  const addExample = () => setRoutingExamples(p => [...p, { text: "", language: "id" }]);
  const removeExample = (idx: number) => setRoutingExamples(p => p.filter((_, i) => i !== idx));
  const updateExample = (idx: number, field: keyof RoutingExample, value: string) =>
    setRoutingExamples(p => p.map((e, i) => i === idx ? { ...e, [field]: value } : e));

  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!slugTouched) setSlug(slugify(title));
  }, [title, slugTouched]);

  const handleSourceTypeChange = (t: SourceType) => {
    setSourceType(t);
    setPreview({ status: "idle", content: "", wordCount: 0, charCount: 0, message: "" });
    setUploadedFile(null);
    setWebUrl("https://");
    setTextContent("");
  };

  const handleFileChange = (file: File | null) => {
    setUploadedFile(file);
    setPreview({ status: "idle", content: "", wordCount: 0, charCount: 0, message: "" });
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileChange(file);
  }, []);

  const handleExtractPreview = async () => {
    setPreview({ status: "loading", content: "", wordCount: 0, charCount: 0, message: "" });

    try {
      let payload: any = { type: sourceType };

      if (sourceType === "web") {
        payload.url = webUrl;
        payload.mode = webMode;
        if (webMode === "crawl") {
          payload.maxPages = maxPages;
          payload.maxDepth = maxDepth;
        }
      } else if (sourceType === "text") {
        payload.content = textContent;
      } else if (uploadedFile) {
        payload.base64 = await toBase64(uploadedFile);
      } else {
        setPreview({ status: "error", content: "", wordCount: 0, charCount: 0, message: "Please select a file first." });
        return;
      }

      const result = await previewSource(payload);

      if (result.success && result.data) {
        setPreview({
          status: "done",
          content: result.data.content,
          wordCount: result.data.wordCount,
          charCount: result.data.charCount,
          message: "",
          meta: (result.data as any).meta,
        });
      } else {
        setPreview({ status: "error", content: "", wordCount: 0, charCount: 0, message: result.message ?? "Extraction failed" });
      }
    } catch (err: any) {
      setPreview({ status: "error", content: "", wordCount: 0, charCount: 0, message: err.message ?? "Unexpected error" });
    }
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!title.trim()) e.title = "Title is required";
    if (!slug.trim())  e.slug  = "Slug is required";
    if (preview.status !== "done") e.preview = "Please extract & preview the source before saving";
    if (routingExamples.filter(ex => ex.text.trim()).length === 0) {
      e.routingExamples = "At least one routing example is required";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (!validate()) return;
    await onSubmit({
      title, slug, type, description,
      sourceType,
      sourceUrl: sourceType === "web" ? webUrl : "",
      sourceContent: preview.content,
      routingExamples: routingExamples.filter(ex => ex.text.trim()),
    });
  };

  const canExtract =
    (sourceType === "web" && webUrl.length > 8) ||
    (sourceType === "text" && textContent.trim().length > 0) ||
    ((sourceType === "pdf" || sourceType === "docx") && uploadedFile !== null);

  return (
    <form onSubmit={handleSubmit} className="space-y-4">

      {/* ── Basic Info ── */}
      <Section icon={Info} title="Basic Info">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className={labelBase}>
              Title <span className="text-red-400 normal-case font-medium">*</span>
            </label>
            <input
              className={`${inputBase} ${errors.title ? inputError : inputNormal}`}
              placeholder="e.g. Refund Policy"
              value={title}
              onChange={(e) => { setTitle(e.target.value); if (errors.title) setErrors(p => ({ ...p, title: "" })); }}
            />
            {errors.title && (
              <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                <span className="inline-block h-1 w-1 rounded-full bg-red-400" />{errors.title}
              </p>
            )}
          </div>

          <div>
            <label className={labelBase}>
              Slug <span className="text-red-400 normal-case font-medium">*</span>
            </label>
            <input
              className={`${inputBase} font-mono text-[13px] ${errors.slug ? inputError : inputNormal}`}
              placeholder="refund-policy"
              value={slug}
              onChange={(e) => { setSlug(e.target.value); setSlugTouched(true); if (errors.slug) setErrors(p => ({ ...p, slug: "" })); }}
            />
            {errors.slug && (
              <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                <span className="inline-block h-1 w-1 rounded-full bg-red-400" />{errors.slug}
              </p>
            )}
          </div>
        </div>

        {/* Type selector */}
        <div>
          <label className={labelBase}>Type</label>
          <div className="flex gap-2">
            {TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setType(opt.value)}
                className={cn(
                  "px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer",
                  type === opt.value
                    ? opt.color + " shadow-sm"
                    : "bg-zinc-50 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600"
                )}
              >
                {opt.label}
              </button>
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
            onChange={(e) => setDesc(e.target.value)}
          />
        </div>
      </Section>

      {/* ── Source ── */}
      <Section icon={UploadCloud} title="Source" required>
        {/* Source type cards */}
        <div className="grid grid-cols-4 gap-2">
          {SOURCE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = sourceType === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSourceTypeChange(opt.value)}
                className={cn(
                  "flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 text-center transition-all cursor-pointer",
                  active
                    ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30"
                    : "border-gray-200 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-800 hover:border-gray-300 dark:hover:border-zinc-600"
                )}
              >
                <Icon size={17} className={active ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-400 dark:text-zinc-500"} />
                <span className={cn("text-[11px] font-semibold", active ? "text-emerald-700 dark:text-emerald-400" : "text-zinc-500 dark:text-zinc-400")}>
                  {opt.label}
                </span>
                <span className="text-[10px] text-zinc-400 dark:text-zinc-500 leading-tight">{opt.desc}</span>
              </button>
            );
          })}
        </div>

        {/* Source input */}
        {sourceType === "web" && (
          <div className="space-y-3">
            {/* Mode toggle */}
            <div>
              <label className={labelBase}>Mode</label>
              <div className="flex gap-2">
                {([
                  { value: "single", icon: Globe,  label: "Single Page", desc: "Hanya 1 halaman" },
                  { value: "crawl",  icon: Layers,  label: "Crawl Domain", desc: "Seluruh halaman" },
                ] as const).map((opt) => {
                  const Icon = opt.icon;
                  const active = webMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => { setWebMode(opt.value); setPreview(p => ({ ...p, status: "idle" })); }}
                      className={cn(
                        "flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-all cursor-pointer",
                        active
                          ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-700"
                          : "border-gray-200 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:border-gray-300 dark:hover:border-zinc-600"
                      )}
                    >
                      <Icon size={13} />
                      <span>{opt.label}</span>
                      <span className="font-normal opacity-60">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* URL input */}
            <div>
              <label className={labelBase}>URL</label>
              <UrlInput
                value={webUrl}
                onChange={(url) => { setWebUrl(url); setPreview(p => ({ ...p, status: "idle" })); }}
                placeholder="example.com/docs/refund-policy"
              />
            </div>

            {/* Crawl options */}
            {webMode === "crawl" && (
              <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-gray-50 dark:bg-zinc-800/50 border border-gray-200 dark:border-zinc-700">
                <div>
                  <label className={labelBase}>Max Pages <span className="normal-case font-normal opacity-60">(1–100)</span></label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={maxPages}
                    onChange={(e) => setMaxPages(Math.min(100, Math.max(1, Number(e.target.value))))}
                    className={`${inputBase} ${inputNormal}`}
                  />
                </div>
                <div>
                  <label className={labelBase}>Max Depth <span className="normal-case font-normal opacity-60">(1–5)</span></label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={maxDepth}
                    onChange={(e) => setMaxDepth(Math.min(5, Math.max(1, Number(e.target.value))))}
                    className={`${inputBase} ${inputNormal}`}
                  />
                </div>
                <p className="col-span-2 text-[11px] text-zinc-400 dark:text-zinc-500 -mt-1">
                  Crawl berjalan di server — waktu tergantung jumlah halaman dan kecepatan domain.
                </p>
              </div>
            )}
          </div>
        )}

        {(sourceType === "pdf" || sourceType === "docx") && (
          <div>
            <label className={labelBase}>{sourceType === "pdf" ? "PDF File" : "DOCX File"}</label>
            <div
              onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "relative flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed cursor-pointer transition-all",
                isDragOver
                  ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-950/20"
                  : uploadedFile
                  ? "border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/10"
                  : "border-gray-200 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-800 hover:border-gray-300 dark:hover:border-zinc-600"
              )}
            >
              {uploadedFile ? (
                <>
                  <CheckCircle2 size={20} className="text-emerald-500" />
                  <div className="text-center">
                    <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">{uploadedFile.name}</p>
                    <p className="text-[11px] text-zinc-400">{(uploadedFile.size / 1024).toFixed(1)} KB</p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleFileChange(null); }}
                    className="absolute top-2 right-2 p-1 rounded-md hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-400 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </>
              ) : (
                <>
                  <UploadCloud size={20} className="text-zinc-400" />
                  <div className="text-center">
                    <p className="text-sm font-medium text-zinc-600 dark:text-zinc-300">Drop file here or click to browse</p>
                    <p className="text-[11px] text-zinc-400">{sourceType === "pdf" ? ".pdf" : ".docx, .doc"} files accepted</p>
                  </div>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              accept={sourceType === "pdf" ? ".pdf" : ".docx,.doc"}
              onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
            />
          </div>
        )}

        {sourceType === "text" && (
          <div>
            <label className={labelBase}>Content</label>
            <textarea
              rows={7}
              className={`${inputBase} ${inputNormal} resize-none font-mono text-xs`}
              placeholder="Paste your text content here…"
              value={textContent}
              onChange={(e) => { setTextContent(e.target.value); setPreview(p => ({ ...p, status: "idle" })); }}
            />
          </div>
        )}

        {/* Extract button + status */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExtractPreview}
            disabled={!canExtract || preview.status === "loading"}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all cursor-pointer",
              canExtract && preview.status !== "loading"
                ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-200 dark:shadow-none"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed"
            )}
          >
            {preview.status === "loading" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Eye size={14} />
            )}
            {preview.status === "loading" ? "Extracting…" : "Extract & Preview"}
          </button>

          {preview.status === "done" && (
            <>
              <button
                type="button"
                onClick={() => setPreview(p => ({ ...p, status: "idle", content: "" }))}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 transition-colors cursor-pointer"
              >
                <RotateCcw size={12} />
                Re-extract
              </button>
              <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                <CheckCircle2 size={13} />
                {preview.meta?.totalPages && preview.meta.totalPages > 1
                  ? `${preview.meta.totalPages} pages · `
                  : ""}
                {preview.wordCount.toLocaleString()} words · {preview.charCount.toLocaleString()} chars
              </div>
              {preview.meta?.truncated && (
                <div className="flex items-center gap-1 text-xs text-amber-500 font-medium">
                  <AlertCircle size={12} />
                  Batas halaman tercapai — naikkan Max Pages untuk hasil lebih lengkap
                </div>
              )}
            </>
          )}

          {preview.status === "error" && (
            <div className="flex items-center gap-1.5 text-xs text-red-500 font-medium">
              <AlertCircle size={13} />
              {preview.message}
            </div>
          )}
        </div>

        {errors.preview && preview.status !== "done" && (
          <p className="text-xs text-red-500 flex items-center gap-1">
            <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
            {errors.preview}
          </p>
        )}
      </Section>

      {/* ── Preview ── */}
      {preview.status === "done" && (
        <Section icon={Eye} title="Extracted Content">
          <div className="relative">
            <textarea
              readOnly
              rows={10}
              value={preview.content}
              className="w-full px-3 py-2.5 text-xs font-mono bg-gray-50 dark:bg-zinc-950 border border-gray-200 dark:border-zinc-700 rounded-lg text-zinc-700 dark:text-zinc-300 resize-none outline-none"
            />
            <div className="absolute top-2 right-2 px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold rounded-md border border-emerald-200 dark:border-emerald-800">
              READ ONLY
            </div>
          </div>
          <p className="text-[11px] text-gray-400 dark:text-zinc-500">
            This content will be chunked and embedded into the vector store when you save.
          </p>
        </Section>
      )}

      {/* ── Routing Examples ── */}
      <Section icon={MessageSquareText} title="Routing Examples" required badge={routingExamples.length}>
        {errors.routingExamples && (
          <p className="text-xs text-red-500 -mt-2 flex items-center gap-1">
            <span className="inline-block h-1 w-1 rounded-full bg-red-400" />
            {errors.routingExamples}
          </p>
        )}

        <div className="space-y-3">
          {routingExamples.map((example, idx) => (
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
                      placeholder="e.g. Apa kebijakan refund kalian?"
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

      {/* ── Actions ── */}
      <div className="flex items-center justify-end gap-3 pt-3 border-t border-gray-100 dark:border-zinc-800">
        <button
          type="button"
          onClick={onCancel}
          disabled={loading}
          className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-zinc-300 border border-gray-200 dark:border-zinc-700 hover:bg-gray-50 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={loading || preview.status !== "done"}
          className={cn(
            "flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-all cursor-pointer",
            preview.status === "done" && !loading
              ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-200 dark:shadow-none"
              : "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed"
          )}
        >
          {loading && <Loader2 size={15} className="animate-spin" />}
          Save & Ingest
        </button>
      </div>
    </form>
  );
}

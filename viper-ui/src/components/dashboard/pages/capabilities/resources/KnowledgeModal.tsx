"use client";

import React, { useState, useEffect } from "react";
import { X, BookOpen, ExternalLink } from "lucide-react";
import Link from "next/link";
import KnowledgeForm, { type KnowledgeFormData } from "./KnowledgeForm";
import { create as createKnowledge, createSource } from "@/services/knowledge.service";

interface KnowledgeModalProps {
  isOpen: boolean;
  onClose: () => void;
  intentId?: string;
  onSaved?: () => void;
}

export default function KnowledgeModal({
  isOpen,
  onClose,
  intentId,
  onSaved,
}: KnowledgeModalProps) {
  const [isAnimating, setIsAnimating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIsAnimating(true);
      setSubmitError(null);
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

  const handleSave = async (data: KnowledgeFormData) => {
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // Step 1: create knowledge record
      const createRes = await createKnowledge({
        title: data.title,
        slug: data.slug,
        type: data.type,
        description: data.description || undefined,
        intentId: intentId || undefined,
        routingExamples: data.routingExamples.length > 0 ? data.routingExamples : undefined,
      });

      if (!createRes.success || !createRes.data?.id) {
        throw new Error(createRes.message ?? "Failed to create knowledge");
      }

      const knowledgeId: string = createRes.data.id;

      // Step 2: create source → triggers async ingestion via RabbitMQ
      const sourcePayload: Parameters<typeof createSource>[0] = {
        knowledgeId,
        type: data.sourceType === "web" ? "url" : data.sourceType,
      };

      if (data.sourceType === "web") {
        sourcePayload.url = data.sourceUrl;
        sourcePayload.content = data.sourceContent; // store crawled/extracted content so restart skips re-scrape
      } else {
        sourcePayload.content = data.sourceContent;
      }

      const sourceRes = await createSource(sourcePayload);

      if (!sourceRes.success) {
        throw new Error(sourceRes.message ?? "Failed to queue ingestion");
      }

      onSaved?.();
      handleClose();
    } catch (err: any) {
      setSubmitError(err.message ?? "Something went wrong");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-slate-900/20 backdrop-blur-sm cursor-pointer transition-opacity duration-300 ${
          isAnimating ? "opacity-100" : "opacity-0"
        }`}
        onClick={handleClose}
      />

      {/* Panel */}
      <div className="flex min-h-full items-start justify-center p-4 pt-12">
        <div
          className={`relative w-full max-w-3xl bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl p-6 transition-all duration-300 ${
            isAnimating
              ? "opacity-100 scale-100 translate-y-0"
              : "opacity-0 scale-95 translate-y-4"
          }`}
        >
          {/* Header */}
          <div className="pb-4 border-b border-gray-100 dark:border-zinc-800">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-emerald-100 dark:bg-emerald-950/50 rounded-xl flex items-center justify-center">
                  <BookOpen size={18} className="text-emerald-600 dark:text-emerald-400" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-gray-900 dark:text-zinc-100">
                    Add Knowledge
                  </h2>
                  <p className="text-sm text-gray-500 dark:text-zinc-400">
                    Import from web, PDF, DOCX, or write manually
                  </p>
                </div>
              </div>

              <button
                onClick={handleClose}
                className="p-2 hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
              >
                <X size={20} className="text-gray-500 dark:text-zinc-400" />
              </button>
            </div>
          </div>

          {/* Error banner */}
          {submitError && (
            <div className="mt-4 px-4 py-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-600 dark:text-red-400">
              {submitError}
            </div>
          )}

          {/* Body — scrollable */}
          <div className="pt-4 max-h-[68vh] overflow-y-auto pr-1">
            <KnowledgeForm
              onSubmit={handleSave}
              onCancel={handleClose}
              loading={isSubmitting}
            />
          </div>

          {/* Footer link — open full page */}
          {intentId && (
            <div className="pt-3 border-t border-gray-100 dark:border-zinc-800 mt-2">
              <Link
                href={`/dashboard/capabilities/${intentId}/resources/knowledge/create`}
                onClick={handleClose}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
              >
                <ExternalLink size={12} />
                Open as full page
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

"use client";

import React, { useState, useEffect } from "react";
import { X, ExternalLink } from "lucide-react";
import Link from "next/link";
import ToolForm from "./ToolForm";
import { get as getTool } from "@/services/tools.service";

// ============================================================
// Types
// ============================================================

export interface ToolParam {
  name: string;
  type: string;
  description: string;
  isRequired: boolean;
  defaultValue: string;
  extractPrompt: string;
}

export interface RoutingExample {
  text: string;
  language: string;
}

export interface ToolFormData {
  name: string;
  slug: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  authType: "none" | "bearer" | "api_key";
  authConfig: string;
  parameters: ToolParam[];
  routingExamples: RoutingExample[];
}

interface ToolModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave?: (data: ToolFormData) => Promise<void>;
  toolId?: string;
  intentId?: string;
}

// ============================================================
// Map API response → ToolFormData
// ============================================================

function mapToFormData(raw: any): ToolFormData {
  return {
    name: raw.name ?? "",
    slug: raw.slug ?? "",
    description: raw.description ?? "",
    method: raw.method ?? "GET",
    url: raw.url ?? "",
    authType: raw.authType ?? "none",
    authConfig: raw.authConfig ? JSON.stringify(raw.authConfig, null, 2) : "",
    parameters: Array.isArray(raw.parameters)
      ? raw.parameters.map((p: any) => ({
          name: p.name ?? "",
          type: p.type ?? "string",
          description: p.description ?? "",
          isRequired: p.isRequired ?? false,
          defaultValue: p.defaultValue ?? "",
          extractPrompt: p.extractPrompt ?? "",
        }))
      : [],
    routingExamples: Array.isArray(raw.routingExamples)
      ? raw.routingExamples.map((e: any) => ({
          text: e.text ?? "",
          language: e.language ?? "en",
        }))
      : [],
  };
}

// ============================================================
// Modal
// ============================================================

export default function ToolModal({ isOpen, onClose, onSave, toolId, intentId }: ToolModalProps) {
  const isEditMode = Boolean(toolId);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);
  const [initialData, setInitialData] = useState<ToolFormData | undefined>(undefined);
  const [fetchLoading, setFetchLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsAnimating(true);
    } else {
      const timer = setTimeout(() => setIsAnimating(false), 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Fetch existing tool data when in edit mode
  useEffect(() => {
    if (!isOpen || !toolId) {
      setInitialData(undefined);
      return;
    }

    setFetchLoading(true);
    getTool(toolId)
      .then((res) => {
        if (res.success && res.data) {
          setInitialData(mapToFormData(res.data));
        }
      })
      .catch((err) => console.error("Failed to fetch tool:", err))
      .finally(() => setFetchLoading(false));
  }, [isOpen, toolId]);

  if (!isOpen && !isAnimating) return null;

  const handleSave = async (data: ToolFormData) => {
    if (!onSave) return;
    setIsSubmitting(true);
    try {
      await onSave(data);
      onClose();
    } catch (error) {
      console.error("Save failed:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setIsAnimating(false);
    setTimeout(() => onClose(), 300);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      {/* Backdrop */}
      <div
        className={`fixed inset-0 bg-slate-900/20 cursor-pointer backdrop-blur-sm transition-opacity duration-300 ${
          isAnimating ? "opacity-100" : "opacity-0"
        }`}
        onClick={handleClose}
      />

      {/* Panel */}
      <div className="flex min-h-full items-center justify-center p-4">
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
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-zinc-100">
                  {isEditMode ? "Update Tool" : "Add New Tool"}
                </h2>
                <p className="text-sm text-gray-500 dark:text-zinc-400 font-medium">
                  {isEditMode
                    ? "Edit the tool configuration"
                    : "Configure a new API tool with parameters and examples"}
                </p>
              </div>

              <button
                onClick={handleClose}
                className="p-2 hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer"
              >
                <X size={20} className="text-gray-500 dark:text-zinc-400" />
              </button>
            </div>
          </div>

          {/* Body — scrollable */}
          <div className="pt-4 max-h-[68vh] overflow-y-auto pr-1">
            {fetchLoading ? (
              <div className="flex items-center justify-center py-20">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-zinc-200 border-t-emerald-600" />
              </div>
            ) : (
              <ToolForm
                onSubmit={handleSave}
                onCancel={handleClose}
                loading={isSubmitting}
                initialData={initialData}
              />
            )}
          </div>

          {/* Footer link — open full page */}
          {intentId && !toolId && (
            <div className="pt-3 border-t border-gray-100 dark:border-zinc-800 mt-2">
              <Link
                href={`/dashboard/capabilities/${intentId}/resources/tools/create`}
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

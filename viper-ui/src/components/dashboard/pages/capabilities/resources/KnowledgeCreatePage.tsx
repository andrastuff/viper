"use client";

import React, { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { BookOpen, ArrowLeft } from "lucide-react";
import Link from "next/link";
import PageHeader from "@/components/layouts/page/PageHeader";
import KnowledgeForm, { type KnowledgeFormData } from "./KnowledgeForm";
import { create as createKnowledge, createSource } from "@/services/knowledge.service";

export default function KnowledgeCreatePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const intentId = params?.id ?? "";
  const backUrl = `/dashboard/capabilities/${intentId}/resources`;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (data: KnowledgeFormData) => {
    setLoading(true);
    setError(null);

    try {
      const createRes = await createKnowledge({
        title: data.title,
        slug: data.slug,
        type: data.type,
        description: data.description || undefined,
        intentId: intentId || undefined,
      });

      if (!createRes.success || !createRes.data?.id)
        throw new Error(createRes.message ?? "Failed to create knowledge");

      const knowledgeId: string = createRes.data.id;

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
      if (!sourceRes.success) throw new Error(sourceRes.message ?? "Failed to queue ingestion");

      router.push(backUrl);
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-12 gap-y-4 gap-x-6">

      {/* ── Header ── */}
      <div className="col-span-12">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <PageHeader
            title="Add Knowledge"
            description="Import from web, PDF, DOCX, or write manually"
            icon={BookOpen}
          />

          <div className="flex items-center gap-3">
            <Link
              href={backUrl}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 border border-slate-200 bg-white hover:bg-slate-50 hover:border-emerald-400 hover:text-emerald-600 rounded-lg transition-all shadow-sm"
            >
              <ArrowLeft size={15} />
              Back to Resources
            </Link>
          </div>
        </div>
      </div>

      {/* ── Error banner ── */}
      {error && (
        <div className="col-span-12 px-4 py-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {/* ── Form ── */}
      <div className="col-span-12">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-sm p-6">
          <KnowledgeForm
            onSubmit={handleSubmit}
            onCancel={() => router.push(backUrl)}
            loading={loading}
          />
        </div>
      </div>

    </div>
  );
}

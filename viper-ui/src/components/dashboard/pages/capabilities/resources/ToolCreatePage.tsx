"use client";

import React, { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Wrench, ArrowLeft } from "lucide-react";
import Link from "next/link";
import PageHeader from "@/components/layouts/page/PageHeader";
import ToolForm from "./ToolForm";
import type { ToolFormData } from "./ToolModal";
import { create as createTool } from "@/services/tools.service";

export default function ToolCreatePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const intentId = params?.id ?? "";
  const backUrl = `/dashboard/capabilities/${intentId}/resources`;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildPayload = (data: ToolFormData) => {
    const payload: any = {
      name: data.name,
      slug: data.slug,
      description: data.description || null,
      method: data.method,
      url: data.url,
      authType: data.authType,
      intentId,
    };

    if (data.authConfig.trim()) {
      try { payload.authConfig = JSON.parse(data.authConfig); }
      catch { throw new Error("Invalid JSON in Auth Config"); }
    }

    if (data.parameters.length > 0)
      payload.parameters = data.parameters.filter((p) => p.name.trim());

    if (data.routingExamples.length > 0)
      payload.routingExamples = data.routingExamples.filter((e) => e.text.trim());

    return payload;
  };

  const handleSubmit = async (data: ToolFormData) => {
    setLoading(true);
    setError(null);
    try {
      const payload = buildPayload(data);
      const res = await createTool(payload);
      if (!res.success) throw new Error(res.message ?? "Failed to create tool");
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
            title="Add New Tool"
            description="Configure a new API tool with parameters and routing examples"
            icon={Wrench}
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
          <ToolForm
            onSubmit={handleSubmit}
            onCancel={() => router.push(backUrl)}
            loading={loading}
          />
        </div>
      </div>

    </div>
  );
}

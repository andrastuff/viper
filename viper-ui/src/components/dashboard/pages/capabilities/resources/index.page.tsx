"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { Trash2, Wrench, BookOpen, Plus, AlertTriangle, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import PageHeader from "@/components/layouts/page/PageHeader";
import DataTable from "@/components/dashboard/pages/capabilities/resources/ToolTable";
import KnowledgeTable from "@/components/dashboard/pages/capabilities/resources/KnowledgeTable";
import { deleteRow as deleteKnowledge, getMissingEmbeddings, reingest } from "@/services/knowledge.service";
import BulkActionDropdown from "@/components/layouts/page/BulkActionDropdown";
import FilterButton from "@/components/layouts/page/FilterButton";
import ExportDropdown, { ExportType } from "@/components/layouts/page/ExportDropdown";
import type { Tool as DataType, FilterState } from "@/app/types/tools.type";
import { usePermission } from "@/hooks/usePermission";
import ToolModal, { type ToolFormData } from "./ToolModal";
import KnowledgeModal from "./KnowledgeModal";
import KnowledgeEditModal from "./KnowledgeEditModal";
import { create as createTool, update as updateTool, deleteRow as deleteTool } from "@/services/tools.service";

// ============================================================
// Tab definitions
// ============================================================

type TabKey = "tools" | "knowledge";

const tabs: { key: TabKey; label: string; icon: React.ElementType }[] = [
  { key: "tools", label: "Tools", icon: Wrench },
  { key: "knowledge", label: "Knowledge", icon: BookOpen },
];

// ============================================================
// Resources Page
// ============================================================

export default function ResourcesPage() {
  const { hasPermission } = usePermission();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const intentId = params?.id ?? "";
  
  const pageTitle = "Manage Resources";
  const pageDescription = "Configure tools and knowledge for capability";

  const [exports, setExports] = useState<ExportType>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editToolId, setEditToolId] = useState<string | undefined>(undefined);
  const [isKnowledgeModalOpen, setIsKnowledgeModalOpen] = useState(false);
  const [editKnowledgeId, setEditKnowledgeId] = useState<string | undefined>(undefined);
  const [isKnowledgeEditModalOpen, setIsKnowledgeEditModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>("tools");
  const [filters] = useState<FilterState>({});
  const [selectedRows, setSelectedRows] = useState<DataType[]>([]);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [missingEmbeddings, setMissingEmbeddings] = useState<any[]>([]);
  const [reingestingIds, setReingestingIds] = useState<Set<string>>(new Set());
  const [reingestAllLoading, setReingestAllLoading] = useState(false);

  const fetchMissing = useCallback(async () => {
    const res = await getMissingEmbeddings(intentId || undefined);
    if (res.success) setMissingEmbeddings(res.data ?? []);
  }, [intentId]);

  useEffect(() => {
    if (activeTab === "knowledge") fetchMissing();
  }, [activeTab, refreshKey, fetchMissing]);

  const handleReingest = async (row: any) => {
    setReingestingIds(prev => new Set(prev).add(row.id));
    try {
      await reingest(row.id);
      setTimeout(() => {
        setRefreshKey(k => k + 1);
        fetchMissing();
      }, 1000);
    } finally {
      setReingestingIds(prev => { const s = new Set(prev); s.delete(row.id); return s; });
    }
  };

  const handleReingestAll = async () => {
    setReingestAllLoading(true);
    try {
      await Promise.all(missingEmbeddings.map(k => reingest(k.id)));
      setTimeout(() => {
        setRefreshKey(k => k + 1);
        fetchMissing();
      }, 1000);
    } finally {
      setReingestAllLoading(false);
    }
  };

  const handleAddNew = () => {
    if (activeTab === "knowledge") {
      setIsKnowledgeModalOpen(true);
    } else {
      setEditToolId(undefined);
      setIsModalOpen(true);
    }
  };

  const handleEditTool = (row: DataType) => {
    setEditToolId(row.id);
    setIsModalOpen(true);
  };

  const buildPayload = (data: ToolFormData) => {
    const payload: any = {
      name: data.name,
      slug: data.slug,
      description: data.description || null,
      method: data.method,
      url: data.url,
      authType: data.authType,
    };

    if (data.authConfig.trim()) {
      try {
        payload.authConfig = JSON.parse(data.authConfig);
      } catch {
        throw new Error("Invalid JSON in Auth Config");
      }
    }

    if (data.parameters.length > 0) {
      payload.parameters = data.parameters.filter((p) => p.name.trim());
    }

    if (data.routingExamples.length > 0) {
      payload.routingExamples = data.routingExamples.filter((e) => e.text.trim());
    }

    return payload;
  };

  const handleSaveTool = async (data: ToolFormData) => {
    const payload = buildPayload(data);

    const response = editToolId
      ? await updateTool(editToolId, payload)
      : await createTool(payload);

    if (response.success) {
      setIsModalOpen(false);
      setEditToolId(undefined);
      setRefreshKey((k) => k + 1);
    } else {
      throw new Error(response.message || (editToolId ? "Failed to update tool" : "Failed to create tool"));
    }
  };
  const handleExport = (type: ExportType) => {
    setExports(type);
  };

  //  useEffect(() => {
  //   const parsed = getFilterQuery<FilterState>(searchParams);

  //   setDraftFilters(parsed);
  //   setFilters(parsed);

  //   if (Object.keys(parsed).length > 0) {
  //     setShowFilterMenu(true);
  //   }
  // }, []);

  // useEffect(() => {
  //   if (filters === undefined) return;

  //   const query = buildFilterQuery(filters);

  //   router.replace(
  //     query ? `?${query}` : window.location.pathname,
  //     { scroll: false }
  //   );
  // }, [filters]);

  const allActions = [
    {
      key: "delete",
      label: "Delete",
      permission: "designation-delete",
      variant: "danger" as const,
      icon: <Trash2 size={16} />,
      onClick: () => setShowBulkDeleteModal(true),
    },
  ];

  const allowedActions = allActions.filter(action =>
    hasPermission(action.permission)
  );

  return (
    <div className="grid grid-cols-12 gap-y-4 gap-x-6">
      {/* ================================ */}
      {/* Header */}
      {/* ================================ */}
      <div className="col-span-12">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <PageHeader
              title={pageTitle}
              description={pageDescription}
              icon={BookOpen}
            />

            <div className="flex items-center gap-3 text-sm">
              {selectedRows.length > 0 && (
                <BulkActionDropdown
                  selectedCount={selectedRows.length}
                  disabled={selectedRows.length === 0}
                  actions={allowedActions}
                />
              )}

              <ExportDropdown onExport={handleExport} />
              
                <button
                  onClick={handleAddNew}
                  className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors cursor-pointer"
                >
                  <Plus size={16} />
                  Add New
                </button>
              
            </div>
          </div>
        </div>

      {/* ================================ */}
      {/* Tabs */}
      {/* ================================ */}
      <div className="col-span-12">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800 w-fit">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;

            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all duration-200 cursor-pointer",
                  isActive
                    ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                )}
              >
                <Icon size={15} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ================================ */}
      {/* Tab Content */}
      {/* ================================ */}
      <div className="col-span-12">
        {activeTab === "tools" && (
          <DataTable
            filters={filters}
            refreshKey={refreshKey}
            intentId={intentId}
            onEdit={handleEditTool}
            onDelete={async (id) => { await deleteTool(id); }}
            onClearFilters={() => {}}
            onSelectedRows={() => {}}
          />
        )}

        {activeTab === "knowledge" && (
          <div className="space-y-3">
            {missingEmbeddings.length > 0 && (
              <div className="flex items-start gap-3 px-4 py-3 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
                <AlertTriangle size={16} className="text-amber-500 shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                    {missingEmbeddings.length} knowledge missing from vector store
                  </p>
                  <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5 truncate">
                    {missingEmbeddings.map(k => k.title).join(", ")}
                  </p>
                </div>
                <button
                  onClick={handleReingestAll}
                  disabled={reingestAllLoading}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 dark:hover:bg-amber-900/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-700 transition-colors disabled:opacity-60 cursor-pointer shrink-0"
                >
                  <RefreshCw size={12} className={reingestAllLoading ? "animate-spin" : ""} />
                  {reingestAllLoading ? "Ingesting…" : "Ingest All"}
                </button>
              </div>
            )}

            <KnowledgeTable
              intentId={intentId}
              refreshKey={refreshKey}
              onEdit={(row) => { setEditKnowledgeId(row.id); setIsKnowledgeEditModalOpen(true); }}
              onDelete={async (id) => { await deleteKnowledge(id); }}
              onReingest={handleReingest}
              onClearFilters={() => {}}
              onSelectedRows={() => {}}
            />
          </div>
        )}
      </div>

      {/* Tool Modal */}
      <ToolModal
        isOpen={isModalOpen && activeTab === "tools"}
        toolId={editToolId}
        intentId={intentId}
        onClose={() => {
          setIsModalOpen(false);
          setEditToolId(undefined);
        }}
        onSave={handleSaveTool}
      />

      {/* Knowledge Modal */}
      <KnowledgeModal
        isOpen={isKnowledgeModalOpen}
        intentId={intentId}
        onClose={() => setIsKnowledgeModalOpen(false)}
        onSaved={() => setRefreshKey((k) => k + 1)}
      />

      {/* Knowledge Edit Modal */}
      <KnowledgeEditModal
        isOpen={isKnowledgeEditModalOpen}
        knowledgeId={editKnowledgeId}
        intentId={intentId}
        onClose={() => { setIsKnowledgeEditModalOpen(false); setEditKnowledgeId(undefined); }}
        onSaved={() => setRefreshKey((k) => k + 1)}
      />
    </div>
  );
}
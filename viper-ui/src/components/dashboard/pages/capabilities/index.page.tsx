"use client";

import React, { useState, useEffect } from "react";
import { Plus, Briefcase, Trash2 } from "lucide-react";
import PageHeader from "@/components/layouts/page/PageHeader";
import FilterButton from "@/components/layouts/page/FilterButton";
import BulkActionDropdown from "@/components/layouts/page/BulkActionDropdown";

import { useTableRefresh } from "@/hooks/tableMaster/useTableRefresh";

import FilterWrapper from "@/components/layouts/page/FilterWrapper";
import DynamicSelect from "@/components/form/DynamicSelect";
import DatePickerInput from "@/components/form/DatePickerInput";

import { useRouter } from "next/navigation";
import { useSearchParams } from "next/navigation";
import { getFilterQuery, buildFilterQuery } from "@/utils/getFilterQuery";
import { usePermission } from "@/hooks/usePermission";
import { useTableFilter } from "@/hooks/tableMaster/useTableFilter";
import type { Tool as DataType, FilterState } from "@/app/types/tools.type";
import { useAgentStore } from "@/store/useAgentStore";
import { useRowsList } from "@/hooks/dashboard/useCapabilities";

import CapabilityCard, { type Capability } from "./CapabilityCard";
import CapabilityModal from "./CapabilityModal";
import CapabilityDeleteModal from "./CapabilityDeleteModal";

// ============================================================
// Mapper: Backend capability → Card shape
// ============================================================

function mapToCardCapability(raw: any): Capability {
  const toolMappings = raw.toolMappings ?? [];
  const knowledgeMappings = raw.knowledgeMappings ?? [];

  return {
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    description: raw.description ?? null,
    isActive: raw.isActive,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    tools: toolMappings.map((m: any) => ({
      id: m.tool?.id ?? m.id,
      name: m.tool?.name ?? "",
      slug: m.tool?.slug ?? "",
    })),
    knowledge: knowledgeMappings.map((m: any) => ({
      id: m.knowledge?.id ?? m.id,
      title: m.knowledge?.title ?? "",
      slug: m.knowledge?.slug ?? "",
    })),
  };
}

export default function Index() {
  const { hasPermission } = usePermission();
  const activeAgent = useAgentStore((s) => s.activeAgent);

  const pageTitle = activeAgent ? `Capabilities — ${activeAgent.name}` : "Capabilities";
  const pageDescription = "Manage your capabilities data.";

  const [selectedRows, setSelectedRows] = useState<DataType[]>([]);
  const { refreshKey, triggerRefresh } = useTableRefresh();

  const {
    draftFilters,
    setDraftFilters,
    setFilters,
    filters,
    showFilterMenu,
    setShowFilterMenu,
    applyFilters,
    clearFilters,
    activeFiltersCount,
  } = useTableFilter<FilterState>();

  const searchParams = useSearchParams();
  const router = useRouter();

  const { data, loading, refresh } =
    useRowsList({ agent_id: activeAgent?.id, page: 1, limit: 10 }, true);

  const capabilities: Capability[] = data.map(mapToCardCapability);

  // ── Modal state ──────────────────────────────────────────────
  const [formOpen, setFormOpen]           = useState(false);
  const [editCapabilityId, setEditCapabilityId] = useState<string | undefined>();
  const [deleteOpen, setDeleteOpen]       = useState(false);
  const [deleteTarget, setDeleteTarget]   = useState<Capability | null>(null);

  // ── Handlers ─────────────────────────────────────────────────

  const handleAddNew = () => {
    setEditCapabilityId(undefined);
    setFormOpen(true);
  };

  const handleEdit = (capability: Capability) => {
    setEditCapabilityId(capability.id);
    setFormOpen(true);
  };

  const handleDelete = (capability: Capability) => {
    setDeleteTarget(capability);
    setDeleteOpen(true);
  };

  const handleManageResources = (capability: Capability) => {
    router.push(`/dashboard/capabilities/${capability.id}/resources`);
  };

  // ── Filter sync ──────────────────────────────────────────────

  useEffect(() => {
    const parsed = getFilterQuery<FilterState>(searchParams);
    setDraftFilters(parsed);
    setFilters(parsed);
    if (Object.keys(parsed).length > 0) setShowFilterMenu(true);
  }, []);

  useEffect(() => {
    if (filters === undefined) return;
    const query = buildFilterQuery(filters);
    router.replace(query ? `?${query}` : window.location.pathname, { scroll: false });
  }, [filters]);

  // ── Bulk actions ─────────────────────────────────────────────

  const allActions = [
    {
      key: "delete",
      label: "Delete",
      permission: "tool-delete",
      variant: "danger" as const,
      icon: <Trash2 size={16} />,
      onClick: () => {},
    },
  ];
  const allowedActions = allActions.filter((a) => hasPermission(a.permission));

  // ── Render ───────────────────────────────────────────────────

  return (
    <>
      <div className="grid grid-cols-12 gap-y-3 gap-x-6">
        <div className="col-span-12">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <PageHeader title={pageTitle} description={pageDescription} icon={Briefcase} />

            <div className="flex items-center gap-3">
              {selectedRows.length > 0 && (
                <BulkActionDropdown
                  selectedCount={selectedRows.length}
                  disabled={selectedRows.length === 0}
                  actions={allowedActions}
                />
              )}
              <FilterButton
                activeCount={Object.keys(filters || {}).length}
                onClick={() => setShowFilterMenu((prev) => !prev)}
              />
              <button
                onClick={handleAddNew}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors cursor-pointer text-sm font-medium"
              >
                <Plus size={16} />
                Add New
              </button>
            </div>
          </div>
        </div>

        <div className="col-span-12">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-300 border-t-indigo-600" />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                {capabilities.map((capability) => (
                  <CapabilityCard
                    key={capability.id}
                    capability={capability}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onManageResources={handleManageResources}
                  />
                ))}
              </div>

              {capabilities.length === 0 && !loading && (
                <div className="flex flex-col items-center justify-center py-20 text-gray-400">
                  <Briefcase size={48} className="mb-3 opacity-30" />
                  <p className="text-sm font-medium">No capabilities found</p>
                  <p className="text-xs mt-1">Click &quot;Add New&quot; to create your first capability.</p>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Add / Edit modal */}
      <CapabilityModal
        isOpen={formOpen}
        onClose={() => setFormOpen(false)}
        onSuccess={() => refresh()}
        capabilityId={editCapabilityId}
      />

      {/* Delete confirm modal */}
      <CapabilityDeleteModal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onSuccess={() => refresh()}
        capability={deleteTarget}
      />
    </>
  );
}

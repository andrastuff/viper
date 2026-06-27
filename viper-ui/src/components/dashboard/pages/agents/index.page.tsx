"use client";

import React, { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Bot, Trash2 } from "lucide-react";
import PageHeader from "@/components/layouts/page/PageHeader";
import FilterButton from "@/components/layouts/page/FilterButton";
import BulkActionDropdown from "@/components/layouts/page/BulkActionDropdown";
import { useTableRefresh } from "@/hooks/tableMaster/useTableRefresh";
import FilterWrapper from "@/components/layouts/page/FilterWrapper";
import DatePickerInput from "@/components/form/DatePickerInput";
import { getFilterQuery, buildFilterQuery } from "@/utils/getFilterQuery";
import { usePermission } from "@/hooks/usePermission";
import { useTableFilter } from "@/hooks/tableMaster/useTableFilter";
import { useAgentStore } from "@/store/useAgentStore";
import { useRowsList } from "@/hooks/dashboard/useAgents";
import AgentCard, { type Agent } from "./AgentCard";

type FilterState = {
  from_date?: { id?: string; name?: string };
  to_date?: { id?: string; name?: string };
};

// ============================================================
// Mapper: Backend agent → Card shape
// ============================================================

function mapToCardAgent(raw: any): Agent {
  return {
    id: raw.id,
    name: raw.name,
    slug: raw.slug,
    description: raw.description ?? null,
    isActive: raw.isActive,
    llmModel: raw.llmModel?.name ?? raw.llmModel?.modelCode ?? undefined,
    temperature: raw.temperature,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

// ============================================================
// Page
// ============================================================

export default function Index() {
  const { hasPermission } = usePermission();
  const pageTitle = "Agents";
  const pageDescription = "Manage your AI agents.";

  const {
    data,
    meta,
    loading,
    updateParams,
    resetParams,
    params,
    refresh,
  } = useRowsList({
    page: 1,
    limit: 10,
  }, true);

  const agents: Agent[] = data.map(mapToCardAgent);

  const [selectedRows, setSelectedRows] = useState<Agent[]>([]);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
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

  const setActiveAgent = useAgentStore((s) => s.setActiveAgent);
  const activeAgent = useAgentStore((s) => s.activeAgent);

  const handleAddNew = () => {
    router.push("/dashboard/agent/add");
  };

  const handleEdit = (data: Agent) => {
    router.push(`/dashboard/agent/${data.id}/edit`);
  };

  const handleToggleActive = (data: Agent) => {
    console.log("Toggle active:", data.id, !data.isActive);
    triggerRefresh();
  };

  const handleSwitchAgent = (data: Agent) => {
    setActiveAgent({
      id: data.id,
      name: data.name,
      slug: data.slug,
    });
  };

  const allActions = [
    {
      key: "delete",
      label: "Delete",
      permission: "agent-delete",
      variant: "danger" as const,
      icon: <Trash2 size={16} />,
      onClick: () => setShowBulkDeleteModal(true),
    },
  ];

  const allowedActions = allActions.filter((action) =>
    hasPermission(action.permission)
  );

  return (
    <div className="grid grid-cols-12 gap-y-3 gap-x-6">
      <div className="col-span-12">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <PageHeader
            title={pageTitle}
            description={pageDescription}
            icon={Bot}
          />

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
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors cursor-pointer"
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
              {agents.map((agent) => (
                <AgentCard
                  key={agent.id}
                  agent={agent}
                  isSelected={activeAgent?.id === agent.id}
                  onEdit={handleEdit}
                  onToggleActive={handleToggleActive}
                  onSwitchAgent={handleSwitchAgent}
                />
              ))}
            </div>

            {agents.length === 0 && !loading && (
              <div className="flex flex-col items-center justify-center py-20 text-zinc-400 dark:text-zinc-500">
                <Bot size={48} className="mb-3 opacity-30" />
                <p className="text-sm font-medium">No agents found</p>
                <p className="text-xs mt-1">
                  Click &quot;Add New&quot; to create your first agent.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
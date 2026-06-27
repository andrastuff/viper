"use client";

import React, { useMemo, useEffect, useState } from "react";
import { Trash2, Pencil, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import MasterTable from "@/components/masterTable/MasterTable";
import { ColumnDef } from "@tanstack/react-table";
import RowActionDropdown from "@/components/masterTable/RowActionDropdown";
import { useTableFields } from "@/hooks/tableMaster/useTableFields";
import { transformToMasterColumns } from "@/components/masterTable/utils/tableColumnHelper";
import {
  deriveAttributes,
  filterAvailableColumns,
  resolveDisplayAttributes,
} from "@/components/masterTable/utils/tableAttributeHelper";
import { mapFiltersToParams } from "@/components/masterTable/utils/mapFiltersToParams";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Knowledge as DataType, FilterState, IngestionStatus, KnowledgeType } from "@/app/types/knowledge.type";
import { useRowsList as useTableList } from "@/hooks/dashboard/useKnowledges";
import { usePermission } from "@/hooks/usePermission";

// ============================================================
// Type badge
// ============================================================

const TYPE_STYLES: Record<KnowledgeType, string> = {
  faq:     "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-800",
  article: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/30 dark:text-violet-400 dark:border-violet-800",
  policy:  "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800",
};

const INGESTION_STYLES: Record<IngestionStatus, string> = {
  idle:       "bg-zinc-50 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700",
  processing: "bg-blue-50 text-blue-600 border-blue-200 dark:bg-blue-950/30 dark:text-blue-400 dark:border-blue-800",
  completed:  "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800",
  failed:     "bg-red-50 text-red-600 border-red-200 dark:bg-red-950/30 dark:text-red-400 dark:border-red-800",
};

function TypeBadge({ type }: { type?: KnowledgeType }) {
  if (!type) return <span className="text-zinc-400 text-xs">—</span>;
  return (
    <span className={cn("inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold uppercase tracking-wide", TYPE_STYLES[type])}>
      {type}
    </span>
  );
}

function IngestionBadge({ status }: { status?: IngestionStatus }) {
  if (!status) return <span className="text-zinc-400 text-xs">—</span>;
  const dot = status === "processing"
    ? "animate-pulse bg-blue-500"
    : status === "completed"
    ? "bg-emerald-500"
    : status === "failed"
    ? "bg-red-500"
    : "bg-zinc-400";

  return (
    <span className={cn("inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium", INGESTION_STYLES[status])}>
      <span className={cn("h-1.5 w-1.5 rounded-full shrink-0", dot)} />
      {status}
    </span>
  );
}

// ============================================================
// Table
// ============================================================

type ExportType = "excel" | "pdf" | "csv" | "copy" | null;

interface KnowledgeTableProps {
  refreshKey?: number;
  intentId?: string;
  filters?: FilterState;
  exports?: ExportType;
  onExportHandled?: () => void;
  onEdit?: (row: DataType) => void;
  onDelete?: (id: string) => Promise<void> | void;
  onReingest?: (row: DataType) => Promise<void> | void;
  onClearFilters?: () => void;
  onSelectedRows?: (rows: DataType[]) => void;
}

export default function KnowledgeTable({
  refreshKey,
  intentId,
  filters,
  exports,
  onExportHandled,
  onEdit,
  onDelete,
  onReingest,
  onClearFilters,
  onSelectedRows,
}: KnowledgeTableProps) {
  const { hasPermission } = usePermission();
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [selectRow, setSelectedRow] = useState<DataType | undefined>(undefined);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const tableKey = "knowledge-table";
  const columnOrder = ["title", "type", "ingestionStatus", "createdAt"];
  const virtualFields = useMemo(() => [], []);
  const excludeFields = useMemo(() => ["id", "content"], []);
  const requiredFields = useMemo(() => [], []);

  const { safeVirtualFields, fieldsString } = useTableFields({
    tableKey,
    defaultVisibleColumns: columnOrder,
    virtualFields,
    requiredFields,
  });

  const {
    data,
    availableColumns,
    attribute,
    meta,
    loading,
    updateParams,
    resetParams,
    params,
    refresh,
  } = useTableList(
    { page: 1, limit: 10, fields: fieldsString, intent_id: intentId },
    true
  );

  const handleDeleteConfirm = async () => {
    if (!selectRow) return;
    setDeleteLoading(true);
    try {
      await onDelete?.(selectRow.id);
      setDeleteModalOpen(false);
      setSelectedRow(undefined);
      refresh();
    } finally {
      setDeleteLoading(false);
    }
  };

  const derivedAttribute = useMemo(
    () => deriveAttributes(attribute, safeVirtualFields),
    [attribute, safeVirtualFields]
  );

  const filteredAvailableColumns = useMemo(
    () =>
      filterAvailableColumns(availableColumns, {
        excludeFields,
        virtualFields: safeVirtualFields,
        excludeIdSuffix: true,
      }),
    [availableColumns, safeVirtualFields, excludeFields]
  );

  const displayAttributes = useMemo(
    () => resolveDisplayAttributes(derivedAttribute, { exclude: excludeFields }),
    [derivedAttribute, excludeFields]
  );

  const orderedAttributes = useMemo(() => {
    const remaining = [...displayAttributes];
    return [
      ...columnOrder.filter((col) => remaining.includes(col)),
      ...remaining.filter((col) => !columnOrder.includes(col)),
    ];
  }, [displayAttributes]);

  const columns = useMemo(() => {
    const customRenders: Record<string, Partial<ColumnDef<DataType>>> = {
      title: {
        header: "Title",
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
              {row.original.title}
            </p>
            {row.original.slug && (
              <p className="text-[11px] text-zinc-400 font-mono truncate">{row.original.slug}</p>
            )}
          </div>
        ),
      },
      type: {
        header: "Type",
        cell: ({ row }) => <TypeBadge type={row.original.type} />,
      },
      ingestionStatus: {
        header: "Ingestion",
        cell: ({ row }) => <IngestionBadge status={row.original.ingestionStatus} />,
      },
    };

    return transformToMasterColumns(orderedAttributes, safeVirtualFields, customRenders, {
      onImageClick: () => {},
    });
  }, [orderedAttributes, safeVirtualFields]);

  useEffect(() => {
    if (!exports) return;
    onExportHandled?.();
  }, [exports, data, orderedAttributes]);

  useEffect(() => {
    if (!updateParams || filters === undefined) return;
    const mappedFilters = mapFiltersToParams(filters);
    if (Object.keys(mappedFilters).length === 0) {
      resetParams();
      return;
    }
    updateParams({ page: 1, ...mappedFilters });
  }, [filters]);

  useEffect(() => {
    if (!refreshKey) return;
    refresh();
  }, [refreshKey]);

  return (
    <>
      <MasterTable
        tableKey={tableKey}
        refreshKey={refreshKey}
        virtualFields={virtualFields}
        loading={loading}
        data={data}
        columns={columns}
        availableColumns={filteredAvailableColumns}
        attribute={orderedAttributes}
        params={params}
        meta={meta}
        updateParams={updateParams}
        filters={filters}
        showCheckbox={true}
        showAutoNumber={false}
        onRowSelectionChange={onSelectedRows}
        onRefresh={refresh}
        onClearAllFilters={onClearFilters}
        renderRowActions={(row) => {
          const allActions = [
            {
              type: "action" as const,
              label: "Update",
              icon: Pencil,
              permission: "",
              onClick: () => onEdit?.(row),    // passes full DataType row
            },
            {
              type: "action" as const,
              label: "Reingest",
              icon: RefreshCw,
              permission: "",
              onClick: () => onReingest?.(row),
            },
            { type: "separator" as const },
            {
              type: "action" as const,
              label: "Delete",
              icon: Trash2,
              permission: "",
              variant: "destructive" as const,
              onClick: () => { setSelectedRow(row); setDeleteModalOpen(true); },
            },
          ];

          const filtered = allActions.filter((a) => !a.permission || hasPermission(a.permission));
          const final = filtered.filter((a, i, arr) => {
            if (a.type !== "separator") return true;
            if (i === arr.length - 1) return false;
            if (arr[i + 1]?.type === "separator") return false;
            return true;
          });

          return <RowActionDropdown row={row} actions={final} />;
        }}
      />

      <ConfirmModal
        isOpen={deleteModalOpen}
        title="Delete Knowledge"
        description={`Are you sure you want to delete "${selectRow?.title}"? This action cannot be undone.`}
        confirmLabel="Delete"
        loading={deleteLoading}
        onConfirm={handleDeleteConfirm}
        onCancel={() => { setDeleteModalOpen(false); setSelectedRow(undefined); }}
      />
    </>
  );
}

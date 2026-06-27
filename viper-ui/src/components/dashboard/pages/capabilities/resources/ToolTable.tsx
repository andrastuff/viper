"use client";

import React, { useMemo, useEffect, useState } from "react";
import { Calendar, Clock, MapPin, User, CheckCircle2, XCircle, Trash2, Pencil, Eye } from "lucide-react";
import MasterTable from "@/components/masterTable/MasterTable";

import { ColumnDef } from '@tanstack/react-table';
import RowActionDropdown from "@/components/masterTable/RowActionDropdown";
import { useTableFields } from "@/hooks/tableMaster/useTableFields";
import { transformToMasterColumns } from "@/components/masterTable/utils/tableColumnHelper";

import {
  deriveAttributes,
  filterAvailableColumns,
  resolveDisplayAttributes
} from "@/components/masterTable/utils/tableAttributeHelper";
import { mapFiltersToParams } from "@/components/masterTable/utils/mapFiltersToParams";
import ConfirmModal from "@/components/ui/ConfirmModal";
import { Tool as DataType, FilterState } from "@/app/types/tools.type"
import { useRowsList as useTableList } from "@/hooks/dashboard/useTools"
import { usePermission } from "@/hooks/usePermission";

// import {
//   exportToCSV,
//   exportToExcel,
//   exportToPDF,
//   exportToClipboard
// } from "@/utils/tableExport";
// import { transformDesignationExportData } from "@/utils/tableExportParser";


type ExportType = "excel" | "pdf" | "csv" | "copy" | null;

interface DataTableProps {
  refreshKey?: number;
  intentId?: string;
  filters?: FilterState;
  exports?: ExportType;
  onExportHandled?: () => void;
  onEdit?: (rowData: DataType) => void;
  onDelete?: (rowId: string) => Promise<void> | void;
  onClearFilters?: () => void;
  onSelectedRows?: (selectedRows: DataType[]) => void;
}

export default function DataTable({
  refreshKey,
  intentId,
  filters,
  exports,
  onExportHandled,
  onEdit,
  onDelete,
  onClearFilters,
  onSelectedRows,
}: DataTableProps) {
  const { hasPermission } = usePermission();
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [selectRow, setSelectedRow] = useState<DataType | undefined>(undefined);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const tableKey = "designation-table";
  const columnOrder = ["createdAt"]; // Bisa [] atau [""] 
  const virtualFields = useMemo(() => [], []); // virtual fields untuk agarr tidak fetch ke backend
  const excludeFields = useMemo(() => ["id"], []);//exclude id biar gak muncul di kolom
  const requiredFields = useMemo(() => [], []); // yang wajib di fetch ke backend

  // hook default visibility and fields custom
  const { safeVirtualFields, fieldsString } = useTableFields({
    tableKey,
    defaultVisibleColumns: columnOrder, // Bisa [] atau [""] 
    virtualFields: virtualFields,
    requiredFields: requiredFields,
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
    refresh 
  } = useTableList({
    page: 1,
    limit: 10,
    fields: fieldsString,
    intent_id: intentId
  }, true);

  const handleRefresh = () => {
    refresh();
  };

  const handleClearFilters = () => {
    onClearFilters?.();
  }

  const handleEditClick = (row: DataType) => {
    onEdit?.(row);
  };

  const handleDeleteClick = (row: DataType) => {
    setSelectedRow(row);
    setDeleteModalOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!selectRow) return;
    setDeleteLoading(true);
    try {
      if (onDelete) {
        await onDelete(selectRow.id);
      }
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
    () =>
      resolveDisplayAttributes(derivedAttribute, {
        exclude: excludeFields,
      }),
    [derivedAttribute]
  );

  // Urutkan attributes sesuai columnOrder
  const orderedAttributes = useMemo(() => {
    const remaining = [...displayAttributes];
    return [
      ...columnOrder.filter(col => remaining.includes(col)),
      ...remaining.filter(col => !columnOrder.includes(col))
    ];
  }, [displayAttributes, columnOrder]);

    useEffect(() => {
    if (!exports) return;

    // const parsedData = transformToolsExportData(data, orderedAttributes);

    // const exportKeys = parsedData.length
    //   ? Object.keys(parsedData[0])
    //   : orderedAttributes;

    // const options = {
    //   data: parsedData,
    //   columns: exportKeys.map(key => ({
    //     key,
    //     header: key.replace(/_/g, " ").toUpperCase()
    //   })),
    //   filename: tableKey,
    // };

    // switch (exports) {
    //   case "csv":
    //     exportToCSV({ ...options});
    //     break;
    //   case "excel":
    //     exportToExcel({ ...options});
    //     break;
    //   case "pdf":
    //     exportToPDF({ ...options});
    //     break;
    //   case "copy":
    //     exportToClipboard(options);
    //     break;
    // }

    onExportHandled?.();
  }, [exports, data, orderedAttributes]);


  // KONFIGURASI KOLOM: Cukup definisikan apa yang spesial saja
  const columns = useMemo(() => {
    const customRenders: Record<string, Partial<ColumnDef<DataType>>> = {
      name: {
        header: "Tool Name",
        cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
      },
      // createdAt tidak perlu ditulis dan yang butuh format tanggal standar (sudah dihandle util)
    };

    return transformToMasterColumns(orderedAttributes, safeVirtualFields, customRenders,
      {
      onImageClick: (url) => {
        console.log("IMAGE CLICKED:", url);
        // imagePreview.openPreview(url);
      }
      }
    );
  }, [orderedAttributes, safeVirtualFields]);

  //fetch api when filters change
  useEffect(() => {
    if (!updateParams) return;
    if (filters === undefined) return; 
    const mappedFilters = mapFiltersToParams(filters);
    if (Object.keys(mappedFilters).length === 0) {
      resetParams();
      return;
    }
    updateParams({
      page: 1,
      ...mappedFilters,
    });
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
        renderRowActions={(row) => {
          const allActions = [
            {
              type: "action" as const,
              label: "Update",
              icon: Pencil,
              permission: "", // Key permission
              onClick: () => handleEditClick(row),
            },
            {
              type: "separator" as const,
              
            },
            {
              type: "action" as const,
              label: "Delete",
              icon: Trash2,
              permission: "", 
              variant: "destructive" as const,
              onClick: () => handleDeleteClick(row),
            },
          ];

          const filteredActions = allActions.filter((action) => {
            if (!action.permission) return true;
            return hasPermission(action.permission);
          });

          const finalActions = filteredActions.filter((action, index, self) => {
            if (action.type !== "separator") return true;
            if (index === self.length - 1) return false;
            if (self[index + 1]?.type === "separator") return false;
            return true;
          });

          return (
            <RowActionDropdown
              row={row}
              actions={finalActions}
            />
          );
        }}
      onRefresh={handleRefresh}
      onClearAllFilters={handleClearFilters} // Logic hapus semua
      />

      <ConfirmModal
        isOpen={deleteModalOpen}
        title="Delete Tool"
        description={`Are you sure you want to delete "${selectRow?.name}"? This action cannot be undone.`}
        confirmLabel="Delete"
        loading={deleteLoading}
        onConfirm={handleDeleteConfirm}
        onCancel={() => {
          setDeleteModalOpen(false);
          setSelectedRow(undefined);
        }}
      />
    </>
  );
}

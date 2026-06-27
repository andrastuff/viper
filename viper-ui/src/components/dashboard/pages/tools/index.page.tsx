"use client";

import React, { useState, useEffect } from "react";
import { useApp } from "@/components/providers/AppProvider";
import { Plus, Briefcase, Trash2 } from "lucide-react";
import PageHeader from "@/components/layouts/page/PageHeader";
import DataTable from "@/components/dashboard/pages/capabilities/resources/ToolTable";
import FilterButton from "@/components/layouts/page/FilterButton";
import ExportDropdown, { ExportType } from "@/components/layouts/page/ExportDropdown";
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

export default function Index() {
  const { hasPermission } = usePermission();
  const pageTitle = "Tools";
  const pageDescription = "Manage your tools data.";

  const [ formUrl, setFormUrl] = useState("/dashboard/tools/add");

  const [exports, setExports] = useState<ExportType>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalData, setModalData] = useState<DataType | undefined>(undefined);
  const [selectedRows, setSelectedRows] = useState<DataType[]>([]);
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
    activeFiltersCount
  } = useTableFilter<FilterState>();

  const searchParams = useSearchParams();
  const router = useRouter();


  const handleAddNew = () => {
    setModalData(undefined);
    setIsModalOpen(true);
  };

  const handleSave = async (data: DataType) => {
    try {
      // Prepare payload sesuai backend
      const payload: any = {
        

      };

      let response;
      if (data.id && data.id.trim() !== "") {
        // Update existing department
        // response = await updateDesignation(data.id, payload);
      } else {
        // Create new department
        // response = await createDesignation(payload);
      }

    //   if (response.success) {
    //     addAlert(
    //       "success",
    //       data.id ? "Designation Updated" : "Designation Created",
    //       response.message || (data.id ? "Designation has been updated successfully" : "Designation has been created successfully")
    //     );
    //     setIsModalOpen(false);
    //     triggerRefresh();
    //   }
    } catch (error: any) {
    //   console.error("Error saving designation:", error);
    //   addAlert(
    //     "danger",
    //     "Error",
    //     error.message || "Failed to save designation"
    //   );
    }
  };

  const handleExport = (type: ExportType) => {
    setExports(type);
  };

  const handleEdit = async (data: DataType) => {
    // if (!data.id) {
    //   addAlert("danger", "Error", "Designation ID is required");
    //   return;
    // }

    try {
      // Fetch latest department data
    //   const response = await getDesignation(data.id);
    //   if (response.success && response.data) {
    //     setModalData(response.data);
    //     setDesignationFormUrl("/dashboard/employees/designation/update/" + data.id);
    //     setIsModalOpen(true);
    //   } else {
    //     addAlert("danger", "Error", response.message || "Failed to load designation data");
    //   }
    } catch (error: any) {
    //   console.error("Error fetching designation:", error);
    //   addAlert(
    //     "danger",
    //     "Error",
    //     error.message || "Failed to load designation data"
    //   );
    }
  };

  const handleDelete = async (rowId: string) => {
    try {
    //   const response = await deleteDesignation(rowId);
    //   if (response.success) {
    //     addAlert(
    //       "success",
    //       "Designation Deleted",
    //       "Designation has been deleted successfully"
    //     );
    //     triggerRefresh();
    //   }
    } catch (error: any) {
    //   console.error("Error deleting designation:", error);
    //   addAlert(
    //     "danger",
    //     "Error",
    //     error.message || "Failed to delete designation"
    //   );
    }
  };

  const handleBulkDelete = async (rows: DataType[]) => {
    const ids = rows.map((r) => r.id).filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;
    try {
    //   const result = await bulkDeleteDesignation(ids);
    //   if (result?.success) {
    //     addAlert("success", "Success", result?.message || `${ids.length} designation(s) deleted successfully`);
    //     setSelectedRows([]);
    //     setShowBulkDeleteModal(false);
    //     triggerRefresh();
    //   }
    } catch (error: any) {
      setShowBulkDeleteModal(false);
    }
  };

  useEffect(() => {
    const parsed = getFilterQuery<FilterState>(searchParams);

    setDraftFilters(parsed);
    setFilters(parsed);

    if (Object.keys(parsed).length > 0) {
      setShowFilterMenu(true);
    }
  }, []);

  useEffect(() => {
    if (filters === undefined) return;

    const query = buildFilterQuery(filters);

    router.replace(
      query ? `?${query}` : window.location.pathname,
      { scroll: false }
    );
  }, [filters]);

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
      <div className="grid grid-cols-12 gap-y-3 gap-x-6">
        <div className="col-span-12">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <PageHeader
              title={pageTitle}
              description={pageDescription}
              icon={Briefcase}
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

              <ExportDropdown onExport={handleExport} />
              {hasPermission("designation-create") && (
                <button
                  onClick={handleAddNew}
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg transition-colors cursor-pointer"
                >
                  <Plus size={16} />
                  Add New
                </button>
              )}
            </div>
          </div>

          {showFilterMenu && (
            <FilterWrapper
                onClose={() => setShowFilterMenu(false)}
                onApply={applyFilters}
                onClear={() => setDraftFilters({})}
                activeFiltersCount={activeFiltersCount}
              >
                
                {/* Filter */}
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    From Date
                  </label>
                  <DatePickerInput
                    value={draftFilters.from_date?.id || ""}
                    onChange={(val) =>
                      setDraftFilters((prev) => ({
                        ...prev,
                        from_date: val ? { id: val, name: val } : undefined,
                      }))
                    }
                    placeholder="Select date"
                  />
                </div>
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    To Date
                  </label>
                  <DatePickerInput
                    value={draftFilters.to_date?.id || ""}
                    onChange={(val) =>
                      setDraftFilters((prev) => ({
                        ...prev,
                        to_date: val ? { id: val, name: val } : undefined,
                      }))
                    }
                    placeholder="Select date"
                  />
                </div>

            </FilterWrapper>
          )}
        </div>

        <div className="col-span-12">
          <DataTable
            refreshKey={refreshKey}
            filters={filters}
            exports={exports}
            onExportHandled={() => setExports(null)}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onClearFilters={clearFilters}
            onSelectedRows={(rows) => setSelectedRows(rows)}
          />
        </div>
      </div>
  );
}


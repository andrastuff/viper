// components/masterTable/ColumnVisibilityMenu.tsx
import { Table } from "@tanstack/react-table";
import { Eye, Columns, Settings, ArrowUpDown } from "lucide-react";
import React, { useMemo, useState, useEffect } from "react";
import { DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { useTableColumnStore } from "@/store/useTableColumnStore";
import { ColumnVisibilityHeader } from "./settings/ColumnVisibilityHeader";
import { ColumnVisibilityFooter } from "./settings/ColumnVisibilityFooter";
import { ControlsTab } from "./settings/ControlsTab";
import { SortingTab } from "./settings/SortingTab";
import { ColumnsTab } from "./settings/ColumnsTab";

interface ColumnVisibilityMenuProps<TData> {
  table: Table<TData>;
  availableColumns: string[];
  attribute: string[];
  tableKey: string;
  updateParams?: (params: { fields?: string; sort?: string; order?: 'asc' | 'desc' }) => void;
  virtualFields?: string[];
  onClearAllFilters?: () => void;
  useSortSetting?: boolean;
}

export const getSafeColumn = <T,>(
  table: Table<T>,
  columnId: string
) => {
  return table
    .getAllColumns()
    .find((col) => col.id === columnId);
};

export default function ColumnVisibilityMenu<TData>({
  table,
  availableColumns,
  attribute,
  tableKey,
  updateParams,
  onClearAllFilters,
  virtualFields = [],
  useSortSetting = false,
}: ColumnVisibilityMenuProps<TData>) {
  const [activeTab, setActiveTab] = useState<'controls' | 'columns' | 'sorting'>(
    useSortSetting ? 'columns' : 'columns' // Tetap columns sebagai default
  );
  const [sortConfig, setSortConfig] = useState<{
    column: string;
    order: 'asc' | 'desc';
  } | null>(null);
  
  const {
    getVisibility,
    setVisibility,
    getSettings,
    setSettings,
    resetTable
  } = useTableColumnStore();
  const settings = getSettings(tableKey);
  const storedVisibility = getVisibility(tableKey);

  // Load initial sorting from settings
  useEffect(() => {
    if (settings?.sorting) {
      setSortConfig(settings.sorting);
    }
  }, [settings]);

  // Enhanced getColumnLabel yang bisa mengambil dari header atau sortAlias
  const getColumnLabel = (colId: string, column?: any) => {
    if (colId === "actions") return "Action Bars";
    if (colId === "select") return "Select Checkbox";
    if (colId === "autoNumber") return "Auto Number";

    // Coba ambil dari header dulu
    if (typeof column?.columnDef?.header === "string") {
      return column.columnDef.header;
    }

    // Coba ambil dari sortAlias jika ada
    const sortAlias = column?.columnDef?.meta?.sortAlias;
    if (sortAlias) {
      return sortAlias
        .replace(/([A-Z])/g, " $1")
        .replace(/_/g, " ")
        .replace(/\b\w/g, (l: string) => l.toUpperCase())
        .trim();
    }

    const lowerId = colId.toLowerCase();

    if (lowerId.startsWith("company_id_rel")) {
      return "Company";
    }

    if (lowerId.startsWith("employee_id_rel")) {
      return "Employee";
    }

    return colId
      .replace(/([A-Z])/g, " $1")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (l) => l.toUpperCase())
      .trim();
  };

  // Helper untuk mendapatkan sortAlias dari column
  const getSortAliasForColumn = (colId: string): string | undefined => {
    const column = getSafeColumn(table, colId);
    // Gunakan type assertion
    return (column?.columnDef?.meta as any)?.sortAlias;
  };

  const allMenuOptions = useMemo(() => {
    const options = [...availableColumns];

    return options.sort((a, b) => {
      const colA = getSafeColumn(table, a);
      const colB = getSafeColumn(table, b);

      const labelA = getColumnLabel(a, colA);
      const labelB = getColumnLabel(b, colB);

      return labelA.localeCompare(labelB, "en", { sensitivity: "base" });
    });
  }, [availableColumns, table]);

  const isColumnExist = (id: string) =>
    table.getAllColumns().some((c) => c.id === id);

  const isChecked = (colId: string) => {
    return storedVisibility[colId] ?? attribute.includes(colId);
  };

  const backendAttribute = useMemo(
    () => attribute.filter(
      (attr) =>
        attr !== "actions" &&
        !virtualFields.includes(attr)
    ),
    [attribute, virtualFields]
  );

  const requestBackendIfNeeded = (next: string[]) => {
    if (!updateParams) return;

    const backendFields = next.filter(
      (c) =>
        c !== "actions" &&
        !virtualFields.includes(c)
    );

    const missingBackendFields = backendFields.filter(
      (c) => !backendAttribute.includes(c)
    );

    if (missingBackendFields.length === 0) return;

    const allFields = [...new Set([
      ...backendAttribute, 
      ...missingBackendFields,
      ...virtualFields
    ])];

    updateParams({
      fields: allFields.join(","),
    });
  };

  const handleToggle = (colId: string, checked: boolean) => {
    const currentActive = allMenuOptions.filter(isChecked);

    const next = checked
      ? [...new Set([...currentActive, colId])]
      : currentActive.filter((c) => c !== colId);

    setVisibility(
      tableKey,
      Object.fromEntries(allMenuOptions.map((c) => [c, next.includes(c)]))
    );
    
    if (isColumnExist(colId)) {
      table.getColumn(colId)?.toggleVisibility(checked);
    }

    if (colId !== "actions" && checked && !attribute.includes(colId)) {
      requestBackendIfNeeded(next.filter(c => c !== "actions"));
    }
  };

  const handleSelectAll = () => {
    setVisibility(
      tableKey,
      Object.fromEntries(
        availableColumns.map((c) => [c, true])
      )
    );

    table.getAllColumns().forEach((c) => c.toggleVisibility(true));

    requestBackendIfNeeded(availableColumns);
  };

  const tableSettings = {
    showCheckbox: settings.showCheckbox ?? true,
    showAutoNumber: settings.showAutoNumber ?? false,
    showActions: settings.showActions ?? true
  };

  const handleShowCheckboxToggle = (enabled: boolean) => {
    setSettings(tableKey, { showCheckbox: enabled });
    table.setColumnVisibility((prev) => ({
      ...prev,
      select: enabled
    }));
  };

  const handleShowAutoNumberToggle = (enabled: boolean) => {
    setSettings(tableKey, { showAutoNumber: enabled });
    table.setColumnVisibility((prev) => ({
      ...prev,
      autoNumber: enabled
    }));
  };

  const handleShowActionsToggle = (enabled: boolean) => {
    setSettings(tableKey, { showActions: enabled });

    setVisibility(tableKey, {
      ...storedVisibility,
      actions: enabled,
    });
  };

  const handleSortChange = (column: string, order: 'asc' | 'desc') => {
    if (!column) {
      setSortConfig(null);
      setSettings(tableKey, { ...settings, sorting: null });
      return;
    }

    const newSort = { column, order };
    setSortConfig(newSort);
    setSettings(tableKey, { ...settings, sorting: newSort });
  };

  const handleReset = () => {
    resetTable(tableKey);
    setSortConfig(null);
    onClearAllFilters?.();
  };

  const activeCount = allMenuOptions.filter(isChecked).length;

  // Group columns by category
  const groupedColumns = useMemo(() => {
    const groups: Record<string, typeof allMenuOptions> = {
      'Default': [],
      'Relations': [],
      'Others': []
    };

    allMenuOptions.forEach(colId => {
      if (colId === 'actions' || colId === 'select' || colId === 'autoNumber') {
        groups['Default'].push(colId);
      } else if (colId.includes('_rel') || colId.includes('IdRel')) {
        groups['Relations'].push(colId);
      } else {
        groups['Others'].push(colId);
      }
    });

    // Filter out empty groups
    return Object.fromEntries(
      Object.entries(groups).filter(([_, cols]) => cols.length > 0)
    );
  }, [allMenuOptions]);

  return (
    <DropdownMenuContent
      align="end"
      sideOffset={12}
      className="w-[90vw] sm:w-[560px] bg-white rounded-xl shadow-xl border border-gray-200 overflow-hidden animate-in fade-in zoom-in duration-200"
    >
      <ColumnVisibilityHeader 
        activeCount={activeCount}
        totalColumns={allMenuOptions.length}
        activeTab={activeTab}
      />

      {/* Tabs Navigation */}
      <div className="flex border-b border-gray-200 px-2 sm:px-4">
        <button
          onClick={() => setActiveTab('columns')}
          className={`flex items-center gap-1 sm:gap-2 py-1.5 sm:py-3 px-2 sm:px-4 text-[10px] sm:text-[11px] font-medium transition-all duration-200 relative ${
            activeTab === 'columns'
              ? 'text-indigo-600'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <Columns size={12} className="sm:w-4 sm:h-4" />
          <span>Columns</span>
          <span className="text-[8px] sm:text-xs text-gray-400 ml-0.5">({allMenuOptions.length})</span>
          {activeTab === 'columns' && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-full" />
          )}
        </button>
        <button
          onClick={() => setActiveTab('controls')}
          className={`flex items-center gap-1 sm:gap-2 py-1.5 sm:py-3 px-2 sm:px-4 text-[10px] sm:text-[11px] font-medium transition-all duration-200 relative ${
            activeTab === 'controls'
              ? 'text-indigo-600'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <Settings size={12} className="sm:w-4 sm:h-4" />
          <span>Controls</span>
          {activeTab === 'controls' && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-full" />
          )}
        </button>
        {useSortSetting && (
        <button
          onClick={() => setActiveTab('sorting')}
          className={`flex items-center gap-1 sm:gap-2 py-1.5 sm:py-3 px-2 sm:px-4 text-[10px] sm:text-[11px] font-medium transition-all duration-200 relative ${
            activeTab === 'sorting'
              ? 'text-indigo-600'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <ArrowUpDown size={12} className="sm:w-4 sm:h-4" />
          <span>Sorting</span>
          {sortConfig && (
            <span className="ml-1 w-1.5 h-1.5 bg-indigo-600 rounded-full" />
          )}
          {activeTab === 'sorting' && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-full" />
          )}
        </button>
        )}
      </div>

      {/* Content dengan fixed height dan scroll */}
      <div className="flex flex-col h-[300px] sm:h-[400px] min-h-0">
        <div
          style={{
            scrollbarWidth: 'thin',
            scrollbarColor: '#c7d2fe #f1f5f9'
          }}
          className="flex-1 overflow-y-auto min-h-0 px-2 sm:px-4 py-2 sm:py-4"
        >
          {activeTab === 'controls' ? (
            <ControlsTab
              settings={tableSettings}
              onToggleCheckbox={handleShowCheckboxToggle}
              onToggleAutoNumber={handleShowAutoNumberToggle}
              onToggleActions={handleShowActionsToggle}
            />
           ) : activeTab === 'sorting' && useSortSetting ? ( 
            <SortingTab
              columns={allMenuOptions}
              sortConfig={sortConfig}
              onSortChange={handleSortChange}
              getColumnLabel={(colId) => getColumnLabel(colId, getSafeColumn(table, colId))}
              getSortAliasForColumn={getSortAliasForColumn}
            />
          ) : (
            <ColumnsTab
              groupedColumns={groupedColumns}
              isChecked={isChecked}
              onToggle={handleToggle}
              getColumnLabel={(colId) => getColumnLabel(colId, getSafeColumn(table, colId))}
              getSortAliasForColumn={getSortAliasForColumn}
            />
          )}
        </div>

        <ColumnVisibilityFooter 
          onReset={handleReset}
          onSelectAll={handleSelectAll}
        />
      </div>
    </DropdownMenuContent>
  );
}
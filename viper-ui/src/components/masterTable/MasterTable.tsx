// components/masterTable/MasterTable.tsx
"use client";

import React, { useState, useMemo } from "react";
import { cn } from "@/lib/utils";
import { useEffect, useRef } from "react";
import {
  useReactTable,
  getCoreRowModel,
  ColumnDef,
  SortingState,
  VisibilityState,
  flexRender,
  Row,
  getPaginationRowModel,
} from "@tanstack/react-table";

import {
  DndContext,
  closestCenter,
  DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors
} from "@dnd-kit/core";

import {
  SortableContext,
  horizontalListSortingStrategy,
  // useSortable
} from "@dnd-kit/sortable";

import {
  CheckSquare,
  Square,
} from "lucide-react";

// Import sub-components
import TableHeader from "./TableHeader";
import TableActionBar from "./TableActionBar";
import TableActiveFilters from "./TableActiveFilters";
// import TableSortMenu from "./TableSortMenu";
import PaginationControls from "./PaginationControls";
import TableLoadingSkeleton from "./TableLoadingSkeleton";
import TableEmptyState from "./TableEmptyState";
import DraggableHeader from "./DraggableHeader";

import { GetAllPayload, Meta } from "./types/apiResponses";
import { useTableColumnStore } from "@/store/useTableColumnStore";

// Definisi Interface Filter (Sesuai request)
export interface FilterState {
  [key: string]: { id?: string; name?: string } | undefined;
}

interface MasterTableProps<TData, TFilters = any> {
  tableKey: string;
  loading?: boolean;
  data: TData[];
  columns: ColumnDef<TData, any>[];
  availableColumns?: string[];
  attribute?: string[];
  virtualFields?: string[];
  params?: GetAllPayload;
  meta?: Meta;
  refreshKey?: number;
  updateParams?: (newParams: Partial<GetAllPayload>) => void;
  filters?: TFilters;
  maxHeight?: number | string;
  title?: string;
  isHideActionsColumn?: boolean;
  stickyColumn?: string[];
  onRefresh?: () => void;
  renderRowActions?: (row: TData) => React.ReactNode;
  showAutoNumber?: boolean;
  showSettingMenu?: boolean;
  showCheckbox?: boolean;
  showSortSetting?: boolean;
  onRowSelectionChange?: (selectedRows: TData[]) => void;
  selectedRowIds?: string[];
  enableRowSelection?: boolean | ((row: Row<TData>) => boolean);
  onClearFilter?: (key: keyof TFilters) => void; 
  onClearAllFilters?: () => void;
}

export default function MasterTable<TData, TFilters extends FilterState>({
  tableKey,
  data,
  columns,
  availableColumns = [],
  attribute = [],
  virtualFields,
  params = {},
  meta,
  refreshKey,
  updateParams,
  filters,
  loading = false, // Default false
  maxHeight = 600,
  title = "",
  isHideActionsColumn = false,
  stickyColumn = [],
  onRefresh,
  renderRowActions,
  showSettingMenu = true,
  showAutoNumber = false,
  showCheckbox = false,
  onRowSelectionChange,
  selectedRowIds,
  enableRowSelection = true,
  showSortSetting,
  onClearFilter,
  onClearAllFilters,
}: MasterTableProps<TData, TFilters>) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [globalFilter, setGlobalFilter] = useState("");
  const [rowSelection, setRowSelection] = useState<Record<string, boolean>>({});
  const [columnOrder, setColumnOrder] = useState<string[]>([]);
  const { getVisibility, getSettings } = useTableColumnStore();
  const storedVisibility = getVisibility(tableKey);
  const tableSettings = getSettings(tableKey);

  const finalShowCheckbox =
  tableSettings.showCheckbox ?? showCheckbox;
  const finalShowAutoNumber =
    tableSettings.showAutoNumber ?? showAutoNumber;

  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isFirstSearchRender = useRef(true);
  const isFirstRender = useRef(true);

  useEffect(() => {
    const nextVisibility: VisibilityState = {};

    availableColumns.forEach((col) => {
      if (storedVisibility[col] !== undefined) {
        // Jika sudah ada pilihan user di store, pakai itu
        nextVisibility[col] = storedVisibility[col];
      } else {
        // Jika store kosong (render pertama kali selamanya)
        nextVisibility[col] = attribute.includes(col);
      }
    });

    nextVisibility["actions"] = storedVisibility["actions"] ?? true;

    setColumnVisibility((prev) => {
      const same =
        Object.keys(nextVisibility).length === Object.keys(prev).length &&
        Object.keys(nextVisibility).every(
          (k) => prev[k] === nextVisibility[k]
        );

      return same ? prev : nextVisibility;
    });
  }, [availableColumns, attribute, storedVisibility]);


  useEffect(() => {
    if (!updateParams) return;

    if (isFirstSearchRender.current) {
      isFirstSearchRender.current = false;
      return;
    }

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }

    searchTimeoutRef.current = setTimeout(() => {
      const nextSearch = globalFilter || undefined;

      if (params?.search === nextSearch) return;
       
      updateParams({
        search: nextSearch,
        page: 1,
      });
    }, 500);

    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
    };
  }, [globalFilter]);

  const paginationState = useMemo(() => ({
    pageIndex: (meta?.currentPage ?? 1) - 1,
    pageSize: meta?.perPage ?? 10,
  }), [meta?.currentPage, meta?.perPage]);

  const pageCount = useMemo(() => meta?.totalPages ?? -1, [meta?.totalPages]);

  const table = useReactTable({
    data,
    columns,
    manualPagination: true,
    manualSorting: true,
    pageCount: pageCount,
    getRowId: (row: any) => String(row.id), 
    state: {
      sorting,
      columnVisibility,
      columnOrder,
      globalFilter,
      rowSelection: finalShowCheckbox ? rowSelection : {},
      pagination: paginationState,
    },
    onSortingChange: setSorting,
    getPaginationRowModel: getPaginationRowModel(),
    onColumnVisibilityChange: (updater) => {
      setColumnVisibility((prev) =>
        typeof updater === "function" ? updater(prev) : updater
      );
    },
    onRowSelectionChange: (updater) => {
      // 1. Hitung state selection berikutnya
      const nextSelection = typeof updater === "function" 
        ? updater(rowSelection) 
        : updater;

      // 2. Update state lokal
      setRowSelection(nextSelection);

      // 3. Sinkronisasi ke parent (Ini yang memperbaiki bug single select)
      if (finalShowCheckbox) {
        syncSelectionToParent(nextSelection);
      }
    },
    getCoreRowModel: getCoreRowModel(),
    enableRowSelection: finalShowCheckbox ? enableRowSelection : false,
  });

  const currentPageRows = table.getPaginationRowModel().rows;

  const isAllCurrentPageSelected =
    currentPageRows.length > 0 &&
    currentPageRows.every(row => !row.getCanSelect() || row.getIsSelected());

  const isSomeCurrentPageSelected =
    currentPageRows.some(row => row.getCanSelect() && row.getIsSelected());

  // 1. Buat ref untuk menyimpan data yang pernah di-load
  const allLoadedDataRef = useRef<Map<string, TData>>(new Map());

  // 2. Simpan data baru ke dalam Map setiap kali data berubah
  useEffect(() => {
    data.forEach((item: any) => {
      if (item.id) allLoadedDataRef.current.set(item.id, item);
    });
  }, [data]);

  // 3. Update handler Selection
  const toggleSelectAllCurrentPage = () => {
    const pageRows = table.getPaginationRowModel().rows;
    const selectableRows = pageRows.filter(row => row.getCanSelect());
    const isAllPageSelected =
      selectableRows.length > 0 &&
      selectableRows.every(row => row.getIsSelected());
    const newSelection = { ...rowSelection };

    selectableRows.forEach(row => {
      if (isAllPageSelected) {
        delete newSelection[row.id];
      } else {
        newSelection[row.id] = true;
      }
    });

    setRowSelection(newSelection);

    if (onRowSelectionChange) {
      const selectedIds = Object.keys(newSelection).filter(id => newSelection[id]);
      // Ambil data dari Map (akumulasi), bukan dari variable 'data' saja
      const selectedRowsData = selectedIds
        .map(id => allLoadedDataRef.current.get(id))
        .filter(Boolean) as TData[];
      
      onRowSelectionChange(selectedRowsData);
    }
  };

  const syncSelectionToParent = (currentSelection: Record<string, boolean>) => {
    if (onRowSelectionChange) {
      const selectedIds = Object.keys(currentSelection).filter(id => currentSelection[id]);
      const selectedRowsData = selectedIds
        .map(id => allLoadedDataRef.current.get(id))
        .filter(Boolean) as TData[];
      
      onRowSelectionChange(selectedRowsData);
    }
  };

  useEffect(() => {
    if (!finalShowCheckbox) return;

    setRowSelection({});
  }, [refreshKey]);

  useEffect(() => {
    if (!finalShowCheckbox) return;

    const nextSelection = Object.fromEntries(
      (selectedRowIds || []).filter(Boolean).map((id) => [id, true])
    );

    setRowSelection((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(nextSelection);
      const isSame =
        prevKeys.length === nextKeys.length &&
        nextKeys.every((key) => prev[key] === nextSelection[key]);

      return isSame ? prev : nextSelection;
    });
  }, [finalShowCheckbox, selectedRowIds]);

  // const selectedRowCount = Object.keys(rowSelection).length;
  const selectedRowCount = Object.values(rowSelection).filter(Boolean).length;

  // Logic untuk mengecek apakah ada filter aktif (diupdate untuk struktur object nested)
  const activeFiltersCount = filters 
    ? Object.values(filters).filter((val) => val && (val.id || val.name)).length 
    : 0;

  // Helper untuk menghitung total kolom (untuk colspan skeleton/empty state)
  const totalColumnsCount = columns.length + (finalShowCheckbox ? 1 : 0) + (finalShowAutoNumber ? 1 : 0) + 1;
  

  useEffect(() => {
    if (!updateParams) return;
    
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (sorting.length === 0) {
      // clear sorting
      return;
    }

    const currentSort = sorting[0];

    // 1. Cari kolom asli berdasarkan ID sorting saat ini
    const column = table.getColumn(currentSort.id);
    
    // 2. Ambil sortAlias dari meta (jika ada)
    const sortAlias = (column?.columnDef.meta as any)?.sortAlias;

    // 3. Cek apakah ini virtual field (untuk local sort saja)
    const isVirtual = virtualFields?.includes(currentSort.id);

    if (isVirtual && !sortAlias) {
      // Jika virtual dan TIDAK ada alias, biarkan local sort (jangan kirim ke server)
      return;
    }

    updateParams({
      sort: sortAlias || currentSort.id,
      order: currentSort.desc ? "DESC" : "ASC",
      page: 1, // reset page saat sorting berubah
      });
  }, [sorting]);

  const handleRefresh = () => {
    if (onRefresh) {
      onRowSelectionChange?.([]);
      setRowSelection({});
      onRefresh();
    }
  }

  const showActionsColumn = columnVisibility.actions !== false && !isHideActionsColumn;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (!over || active.id === over.id) return;

    setColumnOrder((prev) => {
      const oldIndex = prev.indexOf(active.id as string);
      const newIndex = prev.indexOf(over.id as string);

      const newOrder = [...prev];
      newOrder.splice(oldIndex, 1);
      newOrder.splice(newIndex, 0, active.id as string);

      return newOrder;
    });
  };

  useEffect(() => {
    const columnIds = columns
    .map((col: any) => col.id ?? col.accessorKey)
    .filter(Boolean);
    setColumnOrder(columnIds);
  }, [columns]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 }
    })
  );


  return (
    <div className="rounded-xl shadow-lg border border-gray-100 overflow-hidden">
      {/* Enhanced Header Section */}
      <div className="px-6 py-5 border-b border-gray-100 bg-gradient-to-r from-gray-50 to-white">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex-1 min-w-0">
            <TableHeader
              title={title}
              loading={loading}
              totalRecords={meta?.totalItems  ?? 0}
              filteredRecords={meta?.totalItems ?? 0}
              showCheckbox={finalShowCheckbox}
              selectedRowCount={selectedRowCount}
            />

            {/* Enhanced Active Filters Display */}
            <TableActiveFilters
              filters={filters}
              activeFiltersCount={activeFiltersCount}
              onClearFilter={onClearFilter}
              onClearAllFilters={onClearAllFilters}
            />
          </div>
          
          {/* Enhanced Action Bar */}
          <TableActionBar
            tableKey={tableKey}
            table={table}
            availableColumns={availableColumns} // Pass availableColumns ke menu
            attribute={attribute}
            virtualFields={virtualFields}
            globalFilter={globalFilter}
            setGlobalFilter={setGlobalFilter}
            loading={loading}
            onRefresh={handleRefresh}
            updateParams={updateParams}
            onClearAllFilters={onClearAllFilters}
            showSettingMenu={showSettingMenu}
            useSortSetting={showSortSetting}
          />
        </div>
      </div>

      {/* Modern Table Container with Glass Effect */}
      <div className="relative bg-white/60 backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-300">
        {/* Glass Overlay Effect for Top Scroll */}
        <div className="absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-white to-transparent pointer-events-none z-20"></div>
        
        <div
          className="overflow-x-auto overflow-y-auto relative"
          style={{ 
            height: typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight,
            scrollbarWidth: 'thin',
            scrollbarColor: '#c7d2fe #f1f5f9'
          }}
        >
          <DndContext
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
              sensors={sensors}
            >
          <table key={refreshKey} className="w-full">
              <SortableContext
                items={table.getAllLeafColumns().map(c => c.id)}
                strategy={horizontalListSortingStrategy}
              >
            <thead className="sticky top-0 z-10">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id} className="bg-gradient-to-r from-gray-50 to-gray-100">
                  {/* Checkbox Header */}
                  {finalShowCheckbox && (
                    <th className="w-[100px] px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider bg-gradient-to-r from-gray-100 to-gray-200 first:rounded-l-lg">
                      <div className="flex items-center justify-center">
                        <button
                          type="button"
                          onClick={toggleSelectAllCurrentPage}
                          className="p-1 hover:bg-gray-200 rounded"
                        >
                          {isAllCurrentPageSelected ? (
                            <CheckSquare size={16} className="text-indigo-600" />
                          ) : isSomeCurrentPageSelected ? (
                            <CheckSquare size={16} className="text-indigo-300" />
                          ) : (
                            <Square size={16} className="text-gray-400" />
                          )}
                        </button>
                      </div>
                    </th>
                  )}
                  
                  {/* Auto Number Header */}
                  {finalShowAutoNumber && (
                    <th className="w-[100px] px-6 py-4 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider bg-gradient-to-r from-gray-100 to-gray-200">
                      No.
                    </th>
                  )}
                  
                  {/* Data Headers */}
                  {/* {headerGroup.headers.map((header, index) => {
                    const meta = header.column.columnDef.meta as any;
                    const isStickyColumn = stickyColumn.includes(header.column.id);

                    const isRedDay =
                     (meta?.isAttendanceDay || meta?.isShiftDay || meta?.isActivityDay) && (meta?.isWeekend || meta?.isHoliday);

                    return (
                      <th
                        key={header.id}
                        className={cn(
                          "px-6 py-4 text-left text-xs font-semibold uppercase tracking-wider",
                          isRedDay ? "bg-red-50 text-red-700" : "text-gray-700",
                          isStickyColumn && "sticky left-0 z-20 bg-gradient-to-r from-gray-50 to-gray-100 shadow-[4px_0_6px_-1px_rgba(0,0,0,0.05)] transition-shadow"
                        )}
                      >
                        <TableSortMenu
                          column={header.column}
                          title={flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                          onResetSort={() => {
                            updateParams?.({
                              sort: undefined,
                              order: undefined,
                              page: 1,
                            });
                          }}
                        />

                        {header.column.getCanFilter() && (
                          <div className="mt-1 h-0.5 w-0 group-hover:w-full bg-indigo-300 transition-all duration-300"></div>
                        )}
                      </th>
                    );
                  })} */}
                  {headerGroup.headers.map((header) => (
                      <DraggableHeader
                        key={header.id}
                        header={header}
                        stickyColumn={stickyColumn}
                        updateParams={updateParams}
                      />
                    ))}

                  
                  {/* Actions Header */}
                  {showActionsColumn && (
                  <th className="w-[100px] px-6 py-4 text-left text-xs font-bold text-gray-700 uppercase tracking-wider bg-gradient-to-r from-gray-100 to-gray-200 last:rounded-r-lg">
                    Actions
                  </th>
                  )}
                </tr>
              ))}
            </thead>
            </SortableContext>
            
            
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                // --- LOADING STATE ---
                <TableLoadingSkeleton
                    columns={columns}
                    showCheckbox={finalShowCheckbox}
                    showAutoNumber={finalShowAutoNumber}
                  />
              ) : table.getRowModel().rows.length > 0 ? (
                // --- DATA STATE ---
                  table.getRowModel().rows.map((row, index) => {
                  const { pageIndex, pageSize } = table.getState().pagination;
                  const rowNumber = pageIndex * pageSize + index + 1;
                  
                  return (
                    <tr
                      key={row.id}
                      className={`hover:bg-gradient-to-r hover:from-indigo-50/30 hover:to-white transition-all duration-200 ${
                        index % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'
                      } ${row.getIsSelected() ? 'bg-indigo-50/50' : ''}`}
                    >
                      {/* Checkbox Cell */}
                      {finalShowCheckbox && (
                        <td className="px-5 py-3 whitespace-nowrap text-sm text-gray-800">
                          <div className="flex items-center justify-center">
                            {row.getCanSelect() ? (
                              <button
                                onClick={row.getToggleSelectedHandler()}
                                className={`p-1 rounded transition-colors ${
                                  row.getIsSelected()
                                    ? 'bg-indigo-100 text-indigo-600'
                                    : 'hover:bg-gray-100 text-gray-400'
                                }`}
                              >
                                {row.getIsSelected() ? <CheckSquare size={16} /> : <Square size={16} />}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled
                                className="p-1 rounded opacity-40 cursor-not-allowed text-gray-300"
                              >
                                <Square size={16} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                      
                      {/* Auto Number Cell */}
                      {finalShowAutoNumber && (
                        <td className="max-w-[100px] px-5 py-3 whitespace-nowrap text-sm text-gray-800 text-center">
                          <div className="max-w-[100px] inline-flex items-center justify-center h-6 w-6 bg-gray-100 text-gray-700 font-medium rounded-full text-xs">
                            {rowNumber}
                          </div>
                        </td>
                      )}
                      
                      {/* Data Cells */}
                      {row.getVisibleCells().map((cell, index) => {
                        const meta = cell.column.columnDef.meta as any;
                        const isStickyColumn = stickyColumn.includes(cell.column.id);
                        const isEvenRow = row.index % 2 === 0;
                        const isRedDay =
                          (meta?.isAttendanceDay || meta?.isShiftDay || meta?.isActivityDay) && (meta?.isWeekend || meta?.isHoliday);

                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              "px-5 py-3 whitespace-nowrap text-sm text-gray-800 group",
                              isRedDay && "bg-red-50/40",
                              isStickyColumn &&
                              cn(
                                "sticky left-0 z-5 shadow-[4px_0_6px_-1px_rgba(0,0,0,0.05)]",
                                isEvenRow ? "bg-white" : "bg-gray-50"
                              ),

                            )}
                          >
                            <div className="relative">
                              {flexRender(
                                cell.column.columnDef.cell,
                                cell.getContext()
                              )}
                              <div className="absolute bottom-0 left-0 h-0.5 w-0 group-hover:w-full bg-indigo-100 transition-all duration-300"></div>
                            </div>
                          </td>
                        );
                      })}

                      
                      {/* Actions Cell */}
                      {showActionsColumn && (
                      <td className="px-5 py-3 whitespace-nowrap relative">
                        {renderRowActions ? (
                          renderRowActions(row.original)
                        ) : (
                          <span className="text-sm text-gray-400">No actions</span>
                        )}
                      </td>
                      )}
                    </tr>
                  );
                })
              ) : (
                // --- EMPTY STATE ---
                <TableEmptyState colSpan={totalColumnsCount} />
              )}
            </tbody>
          </table>
          </DndContext>
        </div>
        
        {/* Glass Overlay Effect for Bottom Scroll */}
        <div className="absolute bottom-0 left-0 right-0 h-4 bg-gradient-to-t from-white to-transparent pointer-events-none z-20"></div>
      </div>

      {/* Enhanced Pagination (Sembunyikan saat loading atau kosong agar rapi, atau tetap tampilkan terserah preferensi) */}
      {meta && (
        <PaginationControls
          meta={meta as Meta}
          updateParams={updateParams}
        />
      )}
    </div>
  );
}

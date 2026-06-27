// components/masterTable/TableActionBar.tsx

"use client";

import { Table } from "@tanstack/react-table";
import React, { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { Search, X, RefreshCw, Settings } from "lucide-react";
import ColumnVisibilityMenu from "./ColumnVisibilityMenu";

interface TableActionBarProps<TData> {
  tableKey: string;
  table: Table<TData>;
  globalFilter: string;
  setGlobalFilter: (value: string) => void;
  loading?: boolean;
  onRefresh?: () => void;
  showSettingMenu?: boolean;
  availableColumns: string[];
  attribute: string[];
  virtualFields?: string[];
  updateParams?: (params: { fields?: string }) => void;
  onClearAllFilters?: () => void;
  useSortSetting?: boolean;
}

export default function TableActionBar<TData>({
  tableKey,
  table,
  globalFilter,
  setGlobalFilter,
  loading = false,
  onRefresh,
  showSettingMenu,
  availableColumns,
  attribute,
  virtualFields,
  updateParams,
  onClearAllFilters,
  useSortSetting
}: TableActionBarProps<TData>) {

  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      {/* Backdrop */}
      {menuOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-[1px] z-40"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <div className="relative z-30 grid grid-cols-12 gap-2 items-center">

        {/* Search */}
        <div className="col-span-9 sm:col-span-9 ml-auto">
          <div className="relative group w-full">

            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-4 w-4 text-gray-400 group-focus-within:text-indigo-500 transition-colors mb-1" />
            </div>

            <input
              type="text"
              placeholder="Search here..."
              value={globalFilter ?? ""}
              onChange={(e) => setGlobalFilter(e.target.value)}
              className="pl-10 pr-10 py-1.5 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent w-full sm:w-64 transition-all duration-200 hover:border-gray-400 bg-white shadow-sm"
            />

            {globalFilter && (
              <button
                onClick={() => setGlobalFilter("")}
                className="absolute inset-y-0 right-0 pr-3 flex items-center"
              >
                <X className="h-4 w-4 text-gray-400 hover:text-gray-600 transition-colors" />
              </button>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="col-span-3 sm:col-span-3 flex justify-end">
          <div className="flex items-center gap-1 bg-gray-50 p-1 rounded-xl">

            {/* Refresh */}
            <button
              onClick={onRefresh}
              disabled={loading}
              className={`p-2.5 text-gray-600 hover:text-indigo-600 hover:bg-white rounded-lg transition-all duration-200 hover:shadow-sm ${
                loading ? "opacity-50 cursor-not-allowed" : ""
              }`}
              title="Refresh"
            >
              <RefreshCw
                size={18}
                className={loading ? "animate-spin" : ""}
              />
            </button>

            {/* Column Dropdown */}
            {showSettingMenu && (
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <button
                  className="p-2.5 text-gray-600 hover:text-indigo-600 hover:bg-white rounded-lg transition-all duration-200 hover:shadow-sm"
                  title="Customize Columns"
                >
                  <Settings size={18} />
                </button>
              </DropdownMenuTrigger>

              <ColumnVisibilityMenu
                tableKey={tableKey}
                table={table}
                availableColumns={availableColumns}
                attribute={attribute}
                virtualFields={virtualFields}
                updateParams={updateParams}
                onClearAllFilters={onClearAllFilters}
                useSortSetting={useSortSetting}
              />
            </DropdownMenu>
            )}
          </div>
        </div>

      </div>
    </>
  );
}
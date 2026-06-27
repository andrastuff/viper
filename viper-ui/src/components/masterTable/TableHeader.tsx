"use client";

import React from "react";
import { Loader2, Check } from "lucide-react";

interface TableHeaderProps {
  title?: string;
  loading?: boolean;
  totalRecords: number;
  filteredRecords: number;
  showCheckbox?: boolean;
  selectedRowCount: number;
}

export default function TableHeader({
  title = "",
  loading = false,
  totalRecords,
  filteredRecords,
  showCheckbox = false,
  selectedRowCount,
}: TableHeaderProps) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-1 h-8 bg-gradient-to-b from-indigo-500 to-purple-500 rounded-full"></div>

      <div className="flex-1">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-gray-900">
            {loading && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-medium border border-blue-100">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Preparing your data...</span>
                </span>
            )}
            </h2>

            <p className="text-sm text-gray-500 mt-1">
              {!loading && (
                <>
                  Total {filteredRecords} records
                  {filteredRecords !== totalRecords &&
                    ` (filtered from ${totalRecords})`}
                </>
              )}
            </p>
          </div>

        </div>
      </div>
    </div>
  );
}

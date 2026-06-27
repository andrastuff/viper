// components/masterTable/TableLoadingState.tsx
import React from "react";
import { ColumnDef } from "@tanstack/react-table";

interface TableLoadingStateProps<TData> {
  columns: ColumnDef<TData, any>[];
  showCheckbox?: boolean;
  showAutoNumber?: boolean;
  rowCount?: number;
}

export default function TableLoadingState<TData>({
  columns,
  showCheckbox = false,
  showAutoNumber = false,
  rowCount = 10, // Default 10 rows loading
}: TableLoadingStateProps<TData>) {
  // Hitung total kolom untuk colspan
  const totalColumns = columns.length + 
    (showCheckbox ? 1 : 0) + 
    (showAutoNumber ? 1 : 0) + 
    1; // +1 untuk kolom actions

  // Buat array rows untuk skeleton
  const skeletonRows = Array.from({ length: rowCount }, (_, index) => index);

  return (
    <>
      {/* Header Skeleton */}
      <tr className="animate-pulse">
        {showCheckbox && (
          <th className="px-6 py-4 bg-gray-100">
            <div className="h-6 w-6 bg-gray-300 rounded"></div>
          </th>
        )}
        {showAutoNumber && (
          <th className="px-6 py-4 bg-gray-100">
            <div className="h-6 w-12 bg-gray-300 rounded"></div>
          </th>
        )}
        {columns.map((_, colIndex) => (
          <th key={`header-${colIndex}`} className="px-6 py-4 bg-gray-100">
            <div className={`h-6 bg-gray-300 rounded ${colIndex % 2 === 0 ? 'w-24' : 'w-32'}`}></div>
          </th>
        ))}
        <th className="px-6 py-4 bg-gray-100">
          <div className="h-6 w-20 bg-gray-300 rounded"></div>
        </th>
      </tr>

      {/* Body Skeleton */}
      {skeletonRows.map((rowIndex) => (
        <tr key={`row-${rowIndex}`} className="animate-pulse border-b border-gray-100">
          {/* Checkbox Cell */}
          {showCheckbox && (
            <td className="px-6 py-4">
              <div className="flex justify-center">
                <div className="h-5 w-5 bg-gray-200 rounded"></div>
              </div>
            </td>
          )}
          
          {/* Auto Number Cell */}
          {showAutoNumber && (
            <td className="px-6 py-4">
              <div className="flex justify-center">
                <div className="h-6 w-8 bg-gray-200 rounded"></div>
              </div>
            </td>
          )}
          
          {/* Data Cells */}
          {columns.map((_, cellIndex) => (
            <td key={`cell-${rowIndex}-${cellIndex}`} className="px-6 py-4">
              <div className={`h-5 bg-gray-100 rounded ${cellIndex === 0 ? 'w-16' : 'w-24'}`}></div>
            </td>
          ))}
          
          {/* Actions Cell */}
          <td className="px-6 py-4">
            <div className="flex space-x-2">
              <div className="h-8 w-8 bg-gray-200 rounded"></div>
              <div className="h-8 w-8 bg-gray-200 rounded"></div>
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}
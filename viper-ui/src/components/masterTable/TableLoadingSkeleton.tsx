"use client";

import React from "react";

interface TableLoadingSkeletonProps {
  columns: any[];
  rowspan?: number;
  showCheckbox?: boolean;
  showAutoNumber?: boolean;
}

export default function TableLoadingSkeleton({
  columns,
  rowspan = 25,
  showCheckbox = false,
  showAutoNumber = false,
}: TableLoadingSkeletonProps) {
  return (
    <>
      {Array.from({ length: rowspan }).map((_, idx) => (
        <tr
          key={`skeleton-${idx}`}
          className="animate-pulse bg-white border-b border-gray-100"
        >
          {/* Checkbox Skeleton */}
          {showCheckbox && (
            <td className="px-6 py-4">
              <div className="h-4 w-4 bg-gray-200 rounded" />
            </td>
          )}

          {/* Auto Number Skeleton */}
          {showAutoNumber && (
            <td className="px-6 py-4">
              <div className="h-4 w-6 bg-gray-200 rounded mx-auto" />
            </td>
          )}

          {/* Data Columns Skeleton */}
          {columns.map((_, i) => (
            <td key={i} className="px-6 py-4">
              <div
                className="h-4 bg-gray-200 rounded"
                style={{
                  width: `${Math.floor(
                    Math.random() * (80 - 40 + 1) + 40
                  )}%`,
                }}
              />
            </td>
          ))}

          {/* Actions Skeleton */}
          <td className="px-6 py-4">
            <div className="h-8 w-8 bg-gray-200 rounded-lg ml-auto mr-auto" />
          </td>
        </tr>
      ))}
    </>
  );
}

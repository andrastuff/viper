"use client";

import { useState } from "react";
import { Column } from "@tanstack/react-table";
import {
  ArrowUp,
  ArrowDown,
  ChevronsUpDown,
  RotateCcw,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface TableSortMenuProps<TData> {
  column: Column<TData, any>;
  title: React.ReactNode;
  onResetSort?: () => void;
  isCalendarColumn?: boolean;
}

export default function TableSortMenu<TData>({
  column,
  title,
  onResetSort,
  isCalendarColumn = false,
}: TableSortMenuProps<TData>) {

  const [open, setOpen] = useState(false);

  const isSorted = column.getIsSorted();

  const sortIcon =
    isSorted === "asc" ? (
      <ArrowUp className="h-4 w-4 text-indigo-600" />
    ) : isSorted === "desc" ? (
      <ArrowDown className="h-4 w-4 text-indigo-600" />
    ) : (
      <ChevronsUpDown className="h-4 w-4 text-slate-400" />
    );

  if (isCalendarColumn) {
    return (
      <div className="flex w-full items-center gap-2">
        <span className="font-bold text-gray-700 truncate uppercase">
          {title}
        </span>
      </div>
    );
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="flex items-center gap-2 focus:outline-none"
        >
          <span className="font-bold text-gray-700 truncate uppercase">
            {title}
          </span>

          {sortIcon}
        </button>
      </DropdownMenuTrigger>

      {column.getCanSort() && (
        <DropdownMenuContent
          align="start"
          className="
            w-52 rounded-xl
            bg-white/90 backdrop-blur-lg
            border border-indigo-200/40
            shadow-xl shadow-indigo-500/10
            p-2
          "
        >
          <DropdownMenuItem
            onClick={() => {
              column.toggleSorting(false);
              setOpen(false);
            }}
            className="
              rounded-lg px-3 py-2
              hover:bg-indigo-100/60
              focus:bg-indigo-100/60 cursor-pointer
            "
          >
            <ArrowUp className="mr-2 h-4 w-4 text-indigo-600" />
            Sort Ascending
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => {
              column.toggleSorting(true);
              setOpen(false);
            }}
            className="
              rounded-lg px-3 py-2
              hover:bg-indigo-100/60
              focus:bg-indigo-100/60 cursor-pointer
            "
          >
            <ArrowDown className="mr-2 h-4 w-4 text-indigo-600" />
            Sort Descending
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => {
              column.clearSorting();
              onResetSort?.();
              setOpen(false);
            }}
            className="
              rounded-lg px-3 py-2
              text-red-500
              hover:bg-red-100/60
              focus:bg-red-100/60
              focus:text-red-600 cursor-pointer
            "
          >
            <RotateCcw className="mr-2 h-4 w-4" />
            Reset Sort
          </DropdownMenuItem>
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}
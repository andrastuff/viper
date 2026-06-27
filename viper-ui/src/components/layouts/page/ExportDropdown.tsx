"use client";

import React from "react";
import {
  Download,
  FileSpreadsheet,
  FileText,
  Table,
  Copy,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

export type ExportType = "excel" | "pdf" | "csv" | "copy" | null;

interface ExportDropdownProps {
  onExport: (type: ExportType) => void;
  disabled?: boolean;
}

export default function ExportDropdown({
  onExport,
  disabled = false,
}: ExportDropdownProps) {
  return (
    <DropdownMenu>
      {/* Trigger */}
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="
            flex items-center gap-2 px-4 py-2 cursor-pointer
            border border-gray-300 rounded-lg
            hover:bg-gray-50 active:scale-[0.98]
            transition-all disabled:opacity-50
          "
        >
          <Download size={16} className="text-gray-600" />
          <span className="text-sm font-medium text-gray-700">Export</span>
        </button>
      </DropdownMenuTrigger>

      {/* Content */}
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="
          w-52
          rounded-xl
          border border-gray-200
          shadow-lg
          p-1
          bg-white
          animate-in fade-in zoom-in-95
        "
      >
        <ExportItem
          icon={<FileSpreadsheet size={16} className="text-green-600" />}
          label="Export Excel"
          onClick={() => onExport("excel")}
        />

        <ExportItem
          icon={<FileText size={16} className="text-red-600" />}
          label="Export PDF"
          onClick={() => onExport("pdf")}
        />

        <ExportItem
          icon={<Table size={16} className="text-orange-600" />}
          label="Export CSV"
          onClick={() => onExport("csv")}
        />

        <DropdownMenuSeparator className="my-1 border-gray-200/60" />

        <ExportItem
          icon={<Copy size={16} className="text-blue-600" />}
          label="Copy Data"
          onClick={() => onExport("copy")}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* =======================
   Sub Component
======================= */

interface ExportItemProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}

function ExportItem({ icon, label, onClick }: ExportItemProps) {
  return (
    <DropdownMenuItem
      onClick={onClick}
      className="
        flex items-center gap-3 px-4 py-2.5
        hover:bg-gray-50 active:bg-gray-100
        transition rounded-lg cursor-pointer
      "
    >
      {icon}
      <span>{label}</span>
    </DropdownMenuItem>
  );
}

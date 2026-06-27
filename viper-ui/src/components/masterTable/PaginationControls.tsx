// components/masterTable/PaginationControls.tsx
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { GetAllPayload, Meta } from "./types/apiResponses";

interface PaginationControlsProps {
  meta: Meta;
  className?: string;
  updateParams?: (params: Partial<GetAllPayload | any>) => void;
}

export default function PaginationControls({
  meta,
  className,
  updateParams,
}: PaginationControlsProps) {
  const {
    currentPage,
    totalPages,
    perPage,
    totalItems,
    hasNextPage,
    hasPrevPage,
  } = meta;
  
  const startItem = (currentPage - 1) * perPage + 1;
  const endItem = Math.min(currentPage * perPage, totalItems);

  const goToPage = (page: number) => {
    if (!updateParams) return;
    updateParams({ page });
  };

  const changePageSize = (limit: number) => {
    if (!updateParams) return;
    updateParams({ limit, page: 1 });
  };

  const MAX_VISIBLE_PAGES = 5;

  const half = Math.floor(MAX_VISIBLE_PAGES / 2);

  let startPage = Math.max(1, currentPage - half);
  let endPage = startPage + MAX_VISIBLE_PAGES - 1;

  if (endPage > totalPages) {
    endPage = totalPages;
    startPage = Math.max(1, endPage - MAX_VISIBLE_PAGES + 1);
  }

  const pages = Array.from(
    { length: endPage - startPage + 1 },
    (_, i) => startPage + i
  );

return (
  <div
    className={`px-6 py-6 border-t border-gray-100 ${
      className ? className : "bg-gradient-to-r from-gray-50 to-white"
    }`}
  >
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      
      {/* LEFT SECTION (Showing + Dropdown) */}
      <div className="flex items-center justify-between sm:justify-start gap-4 w-full sm:w-auto">
        
        {/* Showing */}
        <div className="text-sm text-gray-600 whitespace-nowrap">
          Showing{" "}
          <span className="font-semibold text-gray-900">{startItem}</span>{" "}
          to{" "}
          <span className="font-semibold text-gray-900">{endItem}</span>{" "}
          of{" "}
          <span className="font-semibold text-gray-900">{totalItems}</span>{" "}
          results
        </div>

        {/* Rows per page */}
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-600 hidden sm:inline">
            Rows per page:
          </span>

          <select
            value={perPage}
            onChange={(e) => changePageSize(Number(e.target.value))}
            className="px-2 py-1.5 border border-gray-300 rounded-lg bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {[10, 20, 30, 40, 50].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* RIGHT SECTION (Pagination Navigation) */}
      <div className="flex items-center justify-center sm:justify-end gap-1 w-full sm:w-auto overflow-x-auto">
        
        <button
          onClick={() => goToPage(1)}
          disabled={!hasPrevPage}
          className="p-2 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          <ChevronsLeft size={16} />
        </button>

        <button
          onClick={() => goToPage(currentPage - 1)}
          disabled={!hasPrevPage}
          className="p-2 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          <ChevronLeft size={16} />
        </button>

        <div className="flex items-center gap-1 mx-2">
          {pages.map((page) => (
            <button
              key={page}
              onClick={() => goToPage(page)}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all cursor-pointer ${
                currentPage === page
                  ? "bg-gradient-to-r from-indigo-500 to-purple-500 text-white"
                  : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              {page}
            </button>
          ))}
        </div>

        <button
          onClick={() => goToPage(currentPage + 1)}
          disabled={!hasNextPage}
          className="p-2 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          <ChevronRight size={16} />
        </button>

        <button
          onClick={() => goToPage(totalPages)}
          disabled={!hasNextPage}
          className="p-2 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          <ChevronsRight size={16} />
        </button>

      </div>
    </div>
  </div>
);
}

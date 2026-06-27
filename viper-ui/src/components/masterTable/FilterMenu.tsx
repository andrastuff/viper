// components/MasterTable/FilterMenu.tsx
import { Table } from "@tanstack/react-table";
import { X, Filter as FilterIcon } from "lucide-react";
import { useState } from "react";

interface FilterMenuProps<TData> {
  table: Table<TData>;
  onClose: () => void;
}

export default function FilterMenu<TData>({
  table,
  onClose,
}: FilterMenuProps<TData>) {
  const [selectedColumn, setSelectedColumn] = useState<string>("");

  const columns = table.getAllColumns().filter((col) => col.getCanFilter());

  const renderFilterInput = (columnId: string) => {
    const column = table.getColumn(columnId);
    if (!column) return null;

    const columnFilterValue = column.getFilterValue();

    return (
      <input
        type="text"
        value={(columnFilterValue ?? "") as string}
        onChange={(e) => column.setFilterValue(e.target.value)}
        placeholder={`Filter ${column.id}...`}
        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
      />
    );
  };

  return (
    <div className="absolute right-4 mt-2 w-72 bg-white rounded-xl shadow-lg border border-gray-200 z-50">
      <div className="p-4">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <FilterIcon size={18} className="text-indigo-600" />
            <h3 className="font-medium text-gray-900">Filters</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X size={18} className="text-gray-500" />
          </button>
        </div>

        <div className="space-y-4">
          {/* Column Selection */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Select Column
            </label>
            <select
              value={selectedColumn}
              onChange={(e) => setSelectedColumn(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
            >
              <option value="">Choose a column...</option>
              {columns.map((column) => (
                <option key={column.id} value={column.id}>
                  {typeof column.columnDef.header === "string"
                    ? column.columnDef.header
                    : column.id}
                </option>
              ))}
            </select>
          </div>

          {/* Filter Input */}
          {selectedColumn && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Filter Value
              </label>
              {renderFilterInput(selectedColumn)}
            </div>
          )}

          {/* Active Filters */}
          {table.getState().columnFilters.length > 0 && (
            <div>
              <h4 className="text-sm font-medium text-gray-700 mb-2">
                Active Filters
              </h4>
              <div className="space-y-2">
                {table.getState().columnFilters.map((filter, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between bg-gray-50 px-3 py-2 rounded-lg"
                  >
                    <div>
                      <span className="text-sm font-medium text-gray-900">
                        {filter.id}:
                      </span>
                      <span className="text-sm text-gray-600 ml-2">
                        {filter.value as string}
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        table.setColumnFilters((filters) =>
                          filters.filter((_, i) => i !== index)
                        );
                      }}
                      className="text-red-600 hover:text-red-800 text-sm"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex gap-2 pt-4 border-t border-gray-200">
            <button
              onClick={() => {
                table.resetColumnFilters();
                setSelectedColumn("");
              }}
              className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Clear All
            </button>
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
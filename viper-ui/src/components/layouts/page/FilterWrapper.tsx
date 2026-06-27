import React from "react";
import { X, Filter } from "lucide-react";
import { Button } from "@/components/ui/button";

interface FilterWrapperProps {
  onClose?: () => void;
  onApply: () => void;
  onClear: () => void;
  activeFiltersCount: number;
  children: React.ReactNode;
}

export default function FilterWrapper({
  onClose,
  onApply,
  onClear,
  activeFiltersCount,
  children,
}: FilterWrapperProps) {
  return (
    <div className="relative mt-4 overflow-hidden rounded-2xl border border-white/60 bg-white/70 shadow-md backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-300">

      {/* ─── Gradient Background Ornaments ─── */}
      <div className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-indigo-100/40 blur-3xl pointer-events-none" />
      <div className="absolute -left-20 -bottom-20 h-64 w-64 rounded-full bg-sky-100/30 blur-3xl pointer-events-none" />

      {/* ─── Dot Pattern Overlay ─── */}
      <div
        className="absolute inset-0 opacity-[0.05] pointer-events-none"
        style={{
          backgroundImage: `radial-gradient(#4f46e5 0.5px, transparent 0.5px)`,
          backgroundSize: '12px 12px'
        }}
      />

      <div className="relative z-10 flex flex-col">
        {/* ─── Header ─── */}
        <div className="flex items-center justify-between px-6 py-3 border-b border-gray-100/50 bg-white/40">
          <div className="flex items-center gap-2.5">

            <div>
              <h3 className="text-md font-bold text-gray-900 tracking-tight">Advanced Filters</h3>
            </div>
          </div>

          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-white/80 text-gray-400 hover:text-red-500 cursor-pointer transition-all shadow-sm border border-transparent hover:border-gray-100"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* ─── Content Area ─── */}
        <div className="px-6 py-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {children}
          </div>
        </div>

        {/* ─── Footer ─── */}
        <div className="flex flex-col sm:flex-row justify-between items-center gap-4 px-6 py-3 border-t border-gray-100/50 bg-white/40">

          <div className="text-[11px] font-semibold uppercase tracking-wider">
            {activeFiltersCount > 0 ? (
              <span className="flex items-center gap-2 text-indigo-600">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-indigo-500"></span>
                </span>
                {activeFiltersCount} active filter(s)
              </span>
            ) : (
              <span className="text-gray-400 font-normal">No filters applied</span>
            )}
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Button
              variant="ghost"
              onClick={onClear}
              className="flex-1 sm:flex-none"
            >
              Reset
            </Button>
            <Button
              variant="default"
              onClick={onApply}
              className="flex-1 sm:flex-none"
            >
              Apply Filters
            </Button>
          </div>

        </div>
      </div>
    </div>
  );
}

"use client";

import Select from "react-select";
import { Loader2 } from "lucide-react";
import React, { useMemo } from "react";

/* ================= TYPES ================= */

export interface LocalOption {
  id: string;
  label: string;
}

interface SearchableSelectProps {
  value?: string;
  options: LocalOption[];

  onChange: (opt?: LocalOption | null) => void;
  onReset?: () => void;

  placeholder?: string;
  isClearable?: boolean;
  isDisabled?: boolean;
  className?: string;
}

/* ================= COMPONENT ================= */

export default function SearchableSelect({
  value,
  options,
  onChange,
  onReset,

  placeholder = "Select one...",
  isClearable = true,
  isDisabled = false,
  className,
}: SearchableSelectProps) {
  const mappedOptions = useMemo(
    () =>
      options.map((o) => ({
        value: o.id,
        label: o.label,
      })),
    [options]
  );

  const selected =
    mappedOptions.find((o) => o.value === value) || null;

  return (
    <div className={className}>
      <Select
        options={mappedOptions}
        value={selected}
        isClearable={isClearable}
        isDisabled={isDisabled}
        placeholder={placeholder}
        onChange={(opt) => {
          if (!opt) {
            onReset?.();
            onChange(null);
            return;
          }

          const found = options.find(
            (o) => o.id === opt.value
          );
          onChange(found);
        }}
        noOptionsMessage={({ inputValue }) =>
          inputValue ? "No results found" : "No options"
        }
        styles={{
          menuPortal: (base) => ({
            ...base,
            zIndex: 9999,
          }),
          control: (base, state) => {
            // Cek jika className mengandung border-red-300 atau border-red-500
            const isRed300 = className?.includes("border-red-300");
            const isRed500 = className?.includes("border-red-500");
            const borderColor = isRed500
              ? "#ef4444" // tailwind red-500
              : isRed300
                ? "#fca5a5" // tailwind red-300
                : base.borderColor;
            const boxShadow = state.isFocused
              ? (isRed500
                  ? "0 0 0 1px #ef4444"
                  : isRed300
                    ? "0 0 0 1px #fca5a5"
                    : "0 0 0 1px #4f46e5")
              : base.boxShadow;
            return {
              ...base,
              minHeight: 38,
              borderRadius: 10,
              fontSize: 14,
              marginTop: 2,
              borderColor,
              backgroundColor: className?.includes("bg-red-50") ? "#fef2f2" : base.backgroundColor,
              boxShadow,
              "&:hover": {
                borderColor: isRed500
                  ? "#ef4444"
                  : isRed300
                    ? "#fca5a5"
                    : (state.isFocused ? "#4f46e5" : "#9ca3af"),
              },
            };
          },
          option: (base) => ({
            ...base,
            fontSize: 14,
          }),
          singleValue: (base) => ({
            ...base,
            fontSize: 14,
          }),
          placeholder: (base) => ({
            ...base,
            fontSize: 14,
          }),
        }}
        menuPortalTarget={
          typeof document !== "undefined"
            ? document.body
            : null
        }
        components={{
          LoadingIndicator: () => (
            <Loader2
              size={16}
              className="animate-spin text-indigo-600"
            />
          ),
        }}
      />
    </div>
  );
}

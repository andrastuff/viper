"use client";

import React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

type Protocol = "https://" | "http://";

interface UrlInputProps {
  value: string;
  onChange: (url: string) => void;
  placeholder?: string;
  error?: boolean;
  className?: string;
  inputClassName?: string;
  readOnly?: boolean;
}

function parseUrl(url: string): { protocol: Protocol; rest: string } {
  if (url.startsWith("http://")) return { protocol: "http://", rest: url.slice(7) };
  if (url.startsWith("https://")) return { protocol: "https://", rest: url.slice(8) };
  return { protocol: "https://", rest: url };
}

export default function UrlInput({
  value,
  onChange,
  placeholder = "api.example.com/endpoint",
  error = false,
  className,
  inputClassName,
  readOnly = false,
}: UrlInputProps) {
  const { protocol, rest } = parseUrl(value);

  const handleProtocol = (p: Protocol) => onChange(p + rest);
  const handleRest = (r: string) => onChange(protocol + r);

  const borderCls = error
    ? "border-red-300 dark:border-red-500"
    : "border-gray-200 dark:border-zinc-700 hover:border-gray-300 dark:hover:border-zinc-600 focus-within:border-emerald-500 dark:focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20";

  return (
    <div
      className={cn(
        "flex items-stretch rounded-lg border overflow-hidden transition-all bg-white dark:bg-zinc-900",
        borderCls,
        className
      )}
    >
      {/* Protocol selector */}
      <div className="relative flex items-center shrink-0 border-r border-gray-200 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-800">
        <select
          value={protocol}
          onChange={(e) => handleProtocol(e.target.value as Protocol)}
          disabled={readOnly}
          className="appearance-none pl-2.5 pr-6 py-2 text-xs font-mono font-semibold text-zinc-600 dark:text-zinc-300 bg-transparent outline-none cursor-pointer disabled:cursor-default"
        >
          <option value="https://">https://</option>
          <option value="http://">http://</option>
        </select>
        <ChevronDown size={11} className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-400" />
      </div>

      {/* Path input */}
      <input
        type="text"
        value={rest}
        readOnly={readOnly}
        onChange={(e) => handleRest(e.target.value)}
        placeholder={placeholder}
        className={cn(
          "flex-1 px-3 py-2 text-sm font-mono bg-transparent outline-none text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500",
          inputClassName
        )}
      />
    </div>
  );
}

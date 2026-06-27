// utils/tableColumnHelper.tsx
import React from "react";
import { ColumnDef } from "@tanstack/react-table";
import { formatDateTimeStyle } from "./formatDate";
import { Download } from "lucide-react";

const isStatusField = (key: string) => /status|type|is_active/i.test(key) && !/name/i.test(key);

export const transformToMasterColumns = <T,>(
  attribute: string[],
  safeVirtualFields: string[],
  customRenders: Record<string, Partial<ColumnDef<T>>>,
  options?: {
    onImageClick?: (url: string) => void;
  },
  enableSorting?: boolean
): ColumnDef<T>[] => {
  if (!attribute?.length) return [];

  const keys = Array.from(
    new Set([...attribute, ...safeVirtualFields])
  ).filter(
    k =>
      k &&
      k !== "id" &&
      k !== "company_id" &&
      !k.endsWith("_id")
  );

  const renderOrder = Object.keys(customRenders);

  const sortedKeys = [
    // 1️⃣ ambil yang ada di customRenders, urut sesuai definisi
    ...renderOrder.filter(
      k => keys.includes(k) && !isStatusField(k)
    ),

    // 2️⃣ sisanya (yang tidak custom), urutan asli backend
    ...keys.filter(
      k => !renderOrder.includes(k) && !isStatusField(k)
    ),

    ...keys.filter(isStatusField),
  ];

  return sortedKeys.map((key) => {
    const custom = customRenders[key];

    return {
      accessorKey: key,
      id: key,
      header: custom?.header ?? generateHeader(key),
      cell: custom?.cell ?? resolveGlobalCell(key, options), // ✅ PASS OPTIONS
      meta: custom?.meta,
      enableSorting: custom?.enableSorting ?? enableSorting ?? true,
    } as ColumnDef<T>;
  });
};


const generateHeader = (key: string) =>
  key
    .replace(/([A-Z])/g, " $1")
    .replace(/_/g, " ")
    .replace(/\b\w/g, l => l.toUpperCase())
    .trim();

const resolveGlobalCell = (key: string, options?: { onImageClick?: (url: string) => void }): ColumnDef<any>["cell"] => {
  // DATE / TIMESTAMP
  if (/_at$|At$/.test(key)) {
    return ({ getValue }) => {
      const v = getValue();
      return v ? formatDateTimeStyle(new Date(v as string | number | Date)) : "-";
    };
  }

  // TIME (HH:mm:ss)
  if (/time_|checkin|checkout/.test(key)) {
    return ({ getValue }) => {
      const v = getValue();
      if (!v) return "-";
      const [h, m] = String(v).split(":");
      return `${h}:${m}`;
    };
  }

  // LATLONG
  if (/latlong|latitude|longitude/.test(key)) {
    return ({ getValue }) => getValue() || "-";
  }

  if (/photo|avatar|image|img|attachment|image_url/.test(key)) {
    return ({ getValue }) => {
      const v = getValue();

      if (!v || typeof v !== "string") return "-";

      // IMAGE
      if (isImageUrl(v)) {
        return (
          <img
            src={v}
            alt="thumbnail"
            onClick={() => options?.onImageClick?.(v)}
            className="
              w-9 h-9
              rounded-md
              object-cover
              border
              border-gray-200
              cursor-pointer
              hover:scale-105
              hover:shadow-sm
              transition
            "
          />
        );
      }

      // NON IMAGE FILE → DOWNLOAD LINK
      return (
        <a
          href={v}
          target="_blank"
          rel="noopener noreferrer"
          download
          className="
            inline-flex items-center gap-1
            text-indigo-600 text-sm
            hover:underline
          "
        >
          <Download size={14} />
          {getFilenameFromUrl(v)}
        </a>
      );
    };
  }


  // STATUS / ENUM
  if (/status|type/.test(key)) {
    return ({ getValue }) => {
      const v = getValue();
      return v
        ? String(v).replace(/_/g, " ").toUpperCase()
        : "-";
    };
  }

  // NUMBER
  return ({ getValue }) => {
    const v = getValue();

    if (v == null) return "-";

    // 🔥 AUTO DATE DETECTION BY VALUE
      if (isDateLike(v)) {
        return formatDateTimeStyle(new Date(v));
      }

    return String(v);
  };
};

export const isImageUrl = (url: string) => {
  return /\.(jpg|jpeg|png|gif|webp|bmp|svg)$/i.test(url);
};

export const getFilenameFromUrl = (url: string) => {
  try {
    return decodeURIComponent(url.split("/").pop() || "Download file");
  } catch {
    return "Download file";
  }
};

const isDateLike = (v: unknown): v is string | number | Date => {
  if (!v) return false;

  // Date object
  if (v instanceof Date && !isNaN(v.getTime())) return true;

  // Timestamp number (10 / 13 digits)
  if (typeof v === "number") {
    return (
      (v > 1e9 && v < 1e10) ||      // seconds
      (v > 1e12 && v < 1e13)        // milliseconds
    );
  }

  // ISO / common date string
  if (typeof v === "string") {
    return (
      /^\d{4}-\d{2}-\d{2}/.test(v) || // YYYY-MM-DD
      /^\d{4}\/\d{2}\/\d{2}/.test(v) ||
      /^\d{2}-\d{2}-\d{4}/.test(v) ||
      /^\d{2}\/\d{2}\/\d{4}/.test(v)
    );
  }

  return false;
};


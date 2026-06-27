// hooks/useTableFields.ts
import { useMemo } from "react";
import { useTableColumnStore } from "@/store/useTableColumnStore";

interface UseTableFieldsProps {
  tableKey: string;
  defaultVisibleColumns: string[];
  virtualFields?: string[];
  requiredFields?: string[];
}

export const useTableFields = ({
  tableKey,
  defaultVisibleColumns,
  virtualFields = [],
  requiredFields = [],
}: UseTableFieldsProps) => {
  const { getVisibility } = useTableColumnStore();

  // 1️⃣ Sanitasi Virtual Fields
  const safeVirtualFields = useMemo(
    () => (virtualFields || []).filter(f => f && f.trim() !== ""),
    [virtualFields]
  );

  // 2️⃣ Sanitasi Required Fields
  const safeRequiredFields = useMemo(
    () => (requiredFields || []).filter(f => f && f.trim() !== ""),
    [requiredFields]
  );

  const storedVisibility = getVisibility(tableKey);

  // 3️⃣ Tentukan Fields untuk Backend
  const initialFields = useMemo(() => {
    let fields: string[] = [];

    if (storedVisibility && Object.keys(storedVisibility).length > 0) {
      fields = Object.entries(storedVisibility)
        .filter(([, visible]) => visible)
        .map(([key]) => key)
        .filter(
          key =>
            key &&
            key !== "actions" &&
            !safeVirtualFields.includes(key)
        );
    } else {
      // Filter virtual fields dari defaultVisibleColumns
      fields = defaultVisibleColumns.filter(
        key =>
          key &&
          key !== "actions" &&
          !safeVirtualFields.includes(key)
      );
    }

    // 4️⃣ WAJIB INCLUDE (force add)
    const merged = new Set([
      ...fields,
      ...safeRequiredFields,
    ]);

    return Array.from(merged);
  }, [
    storedVisibility,
    defaultVisibleColumns,
    safeVirtualFields,
    safeRequiredFields,
  ]);

  return {
    safeVirtualFields,
    fieldsString: initialFields.join(","),
  };
};

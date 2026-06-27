import { useState, useEffect, useCallback } from "react";
import { gets as fetchData } from "@/services/knowledge.service";
import { GetAllPayload, Meta } from "@/components/masterTable/types/apiResponses";
import { Knowledge as DataType } from "@/app/types/knowledge.type";

export const useRowsList = (initialParams: GetAllPayload, defaultEnabled: boolean = true) => {
  const [data, setData] = useState<DataType[]>([]);
  const [meta, setMeta] = useState<Meta>();
  const [columns, setColumns] = useState<string[]>([]);
  const [attribute, setAttribute] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(defaultEnabled);
  const [params, setParams] = useState<GetAllPayload>(initialParams);

  const fetchServices = useCallback(async () => {
    if (!enabled) return;

    setLoading(true);
    setError(null);
    try {
      const response = await fetchData(params);

      if (response && "success" in response && response.success) {
        setData(response.data);
        setMeta(response.meta);
        setColumns(response.columns);
        setAttribute(response.attributes);
      } else {
        setError(response.message || "Failed to fetch knowledge");
      }
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred");
    } finally {
      setLoading(false);
      setEnabled(false);
    }
  }, [params, enabled]);

  useEffect(() => {
    fetchServices();
  }, [fetchServices]);

  const updateParams = (newParams: Partial<GetAllPayload>) => {
    setEnabled(true);
    setParams((prev) => ({ ...prev, ...newParams }));
  };

  const refresh = useCallback(() => {
    setEnabled(true);
    setParams((prev) => ({ ...prev }));
  }, []);

  const resetParams = () => {
    setEnabled(true);
    setParams(initialParams);
  };

  return {
    data,
    meta,
    availableColumns: columns,
    attribute,
    loading,
    error,
    params,
    resetParams,
    updateParams,
    refresh,
  };
};

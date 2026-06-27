import { useCallback, useState } from "react";

/**
 * Generic refresh trigger for table-like components
 * Parent triggers refresh, child decides what to do
 */
export function useTableRefresh() {
  const [refreshKey, setRefreshKey] = useState(0);

  const triggerRefresh = useCallback(() => {
    setRefreshKey(prev => prev + 1);
  }, []);

  return {
    refreshKey,
    triggerRefresh,
  };
}

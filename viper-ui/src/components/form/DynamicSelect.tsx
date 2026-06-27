"use client";

import React, {
  useEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
} from "react";
import Select from "react-select";
import { Loader2 } from "lucide-react";

import { DynamicOption } from "@/app/types/searchableSelect";
import {
  useCacheStore,
  // getValidCache,
} from "@/store/useCacheStore";

/* ================= TYPES ================= */

interface DynamicSelectProps {
  value?: string;
  dependOn?: Record<string, any>;
  options: DynamicOption[];
  loading?: boolean;
  page?: number;
  hasNextPage?: boolean;

  onMount?: (enable: boolean) => void;

  updateParams?: (params: { page: number; search?: string }) => void;
  onChange: (opt?: DynamicOption | null) => void;
  onReset?: () => void;
  useShowAll?: boolean;
  placeholder?: string;
  searchDelay?: number;

  autoFetch?: boolean;
  useCache?: boolean;
  cacheKey?: string;
  resetCacheOnSearch?: boolean;
  className?: string;
  disabled?: boolean;
}

const showAllOption: DynamicOption = {
  id: "show_all",
  label: "Show All",
};

/* ================= COMPONENT ================= */

export default function DynamicSelect({
  value,
  dependOn,
  options,
  loading = false,
  page = 1,
  hasNextPage = false,
  useShowAll = false,
  onMount,
  updateParams,
  onChange,
  onReset,

  placeholder = "Select one...",
  searchDelay = 500,
  autoFetch = false,
  useCache = false,
  cacheKey = "dynamic-select",
  resetCacheOnSearch = false,
  className = "",
  disabled = false,
}: DynamicSelectProps) {
  const [search, setSearch] = useState("");
  const [allOptions, setAllOptions] = useState<DynamicOption[]>([]);

  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const optionsReadyRef = useRef(false);
  const expiredFetchedRef = useRef(false);
  const isSearchActive = !!search;

  const dependencyKey = useMemo(() => {
    if (!dependOn) return "";
    return Object.keys(dependOn)
      .sort()
      .map(k => `${k}:${dependOn[k]}`)
      .join("|");
  }, [dependOn]);

  const resolvedKey = `${cacheKey}::${dependencyKey}`;

  const computedOptions = useMemo(() => {
    if (!useShowAll) return allOptions;

    const exists = allOptions.some(o => o.id === showAllOption.id);

    if (exists) return allOptions;

    return [showAllOption, ...allOptions];

  }, [allOptions, useShowAll]);


  const withDependency = useCallback(
    (base: { page: number; search?: string }) => {
      return {
        ...base,
        ...(dependOn || {}),
      };
    },
    [dependOn]
  );

  /* ================= CACHE ================= */

  const {
    setCache,
    clearCache,
    hasHydrated,
  } = useCacheStore();

  const cacheItem = useCacheStore(
    useCallback(state => state.cache[resolvedKey], [resolvedKey])
  );

  const safeCached = useMemo(() => {
    if (!useCache || !hasHydrated || !cacheItem) return null;
    return cacheItem; // atau validasi TTL di sini
  }, [useCache, hasHydrated, cacheItem]);


  const effectivePage = useMemo(() => {
    if (!useCache) return page;
    return safeCached?.page ?? page;
  }, [useCache, page, safeCached?.page]);

  const effectiveHasNext = useMemo(() => {
    if (!useCache) return hasNextPage;
    return safeCached?.hasNextPage ?? hasNextPage;
  }, [useCache, hasNextPage, safeCached?.hasNextPage]);

  const fetchRetryCountRef = useRef(0);
  const MAX_AUTO_RESOLVE_RETRIES = 10;
  const prevValueRef = useRef<string | undefined>(value);
  const initialValueSetRef = useRef(false);
  const lastResolvedKeyRef = useRef(resolvedKey);
  const lastAutoFetchKeyRef = useRef<string | null>(null);
  const cacheDataRef = useRef<DynamicOption[]>([]);
  const isResolvingRef = useRef(false);
  const lastFetchedPageRef = useRef<number>(page);
  const prevUseCacheRef = useRef<boolean>(useCache);

  useEffect(() => {
    lastFetchedPageRef.current = effectivePage;
  }, [effectivePage]);

  /** 🔥 Execute onMount callback if provided */
  useEffect(() => {
    if (onMount) {
      onMount(true);
    }
  }, [onMount]);

  /* ================= SELECTED ================= */
  const selected = useMemo(() => {
    if (useShowAll && value === "show_all") return showAllOption;
    if (!value) return null;

    let found = allOptions.find(o => o.id === value);
    if (found) return found;

    if (useCache && safeCached?.data) {
      found = safeCached.data.find(o => o.id === value);
    }

    return found || null;
  }, [allOptions, value, useCache, safeCached, useShowAll]);

  /* ================= EFFECTS ================= */

  /** 🔥 hydrate from cache */
  useEffect(() => {
    if (!useCache) {
      optionsReadyRef.current = true;
      return;
    }

    if (!hasHydrated) return;

    if (!safeCached || !safeCached.data?.length) {
      optionsReadyRef.current = true;
      return;
    }

    // 🔥 Guard penting
    if (lastResolvedKeyRef.current !== resolvedKey) return;

    setAllOptions(safeCached.data);
    cacheDataRef.current = safeCached.data;
    optionsReadyRef.current = true;
  }, [hasHydrated, safeCached, useCache, resolvedKey]);

  useEffect(() => {
    if (safeCached?.data) {
      cacheDataRef.current = safeCached.data;
    }
  }, [safeCached]);

  /** 🔥 Tambahkan/Pastikan Effect ini ada untuk Sync Cache ke State Lokal */
  useEffect(() => {
    if (useCache && hasHydrated && safeCached?.data) {
      // Gunakan JSON.stringify atau length check untuk menghindari infinite loop
      if (allOptions.length !== safeCached.data.length) {
        setAllOptions(safeCached.data);
        cacheDataRef.current = safeCached.data;
        optionsReadyRef.current = true;
      }
    }
  }, [safeCached?.data, useCache, hasHydrated, allOptions.length]);

  /** 🔥 Gunakan Ref untuk mengunci proses fetch yang sedang berjalan */
  const isFetchingRef = useRef<string | null>(null);

  /** 🔥 Autofetch yang diperbaiki */
  useEffect(() => {
    // 1. Guard Dasar
    if (!autoFetch || (useCache && !hasHydrated) || search || loading || selected || value === "show_all") return;

    // 2. Logic Cache
    if (useCache && safeCached?.data && safeCached.data.length > 0) return;

    // 3. STRICT LOCK: Cek apakah key ini sedang atau sudah pernah di-fetch
    // Jika key sama dengan isFetchingRef, berarti sedang ada request berjalan.
    if (lastAutoFetchKeyRef.current === resolvedKey || isFetchingRef.current === resolvedKey) {
      return;
    }

    // KUNCI SEKARANG JUGA
    isFetchingRef.current = resolvedKey;
    lastAutoFetchKeyRef.current = resolvedKey;

    // console.log("🚀 Running Autofetch for:", resolvedKey);

    // Gunakan callback atau timeout minimal jika parent state lambat
    updateParams?.(withDependency({ page: 1, search }));

  }, [
    autoFetch, useCache, hasHydrated, loading,
    safeCached?.data?.length, selected, resolvedKey,
    withDependency, search, value
  ]);

  /* ================= AUTO RESOLVE SELECTED VALUE ================= */
  const lastRequestedPageRef = useRef<number | null>(null);

  useEffect(() => {
    if (!autoFetch) return;

    if (value === "show_all" || !value || selected || loading) {
      return;
    }

    const exists = allOptions.some(opt => opt.id === value);
    if (exists) return;

    const foundInCache = useCache && safeCached?.data?.some(opt => opt.id === value);
    if (foundInCache) return;

    if (autoFetch && hasNextPage === false) return;

    // console.log("hasNextPage:", hasNextPage);

    const lastResolvedPage = useCache ? (safeCached?.page || 0) : 0;
    const currentPage = Math.max(lastResolvedPage, lastFetchedPageRef.current, page);
    const nextPage = currentPage + 1;

    if (!effectiveHasNext) return;
    if (loading) return;

    lastFetchedPageRef.current = nextPage;
    fetchRetryCountRef.current += 1;

    if (value !== prevValueRef.current) {
      prevValueRef.current = value;
      fetchRetryCountRef.current = 0;
      lastRequestedPageRef.current = null; // 🔥 reset
    }

    if (fetchRetryCountRef.current >= MAX_AUTO_RESOLVE_RETRIES) return;

    updateParams?.(withDependency({ page: nextPage, search }));

  }, [
    value,
    selected,
    loading,
    effectivePage,
    effectiveHasNext,
    hasNextPage,
    allOptions,
    search,
    page,
    autoFetch,
    withDependency
  ]);

  // Reset flag ketika search berubah (karena konteks berbeda)
  useEffect(() => {
    if (lastResolvedKeyRef.current !== resolvedKey) {
      lastResolvedKeyRef.current = resolvedKey;
      // Reset States
      setAllOptions([]);
      // setSearch("");

      // Reset Refs (Penting!)
      cacheDataRef.current = [];
      lastResolvedKeyRef.current = resolvedKey;
      lastFetchedPageRef.current = 1;
      fetchRetryCountRef.current = 0;

      // Reset Lock Fetching
      lastAutoFetchKeyRef.current = null;
      lastRequestedPageRef.current = null;

      initialValueSetRef.current = false;
    }
  }, [resolvedKey]);

  /** 🔥 Merge API result yang dioptimasi */
  useEffect(() => {
    isResolvingRef.current = false;
    optionsReadyRef.current = true;
    // console.log("here option", options.length, resolvedKey)
    if (!Array.isArray(options) || options.length === 0) return;
    // if (!useCache && value === "show_all") return;
    setAllOptions(prev => {
      if (isSearchActive) {
        // Replace with fresh search results so they're visible in the dropdown
        return options;
      }

      const ids = new Set(prev.map(o => o.id));
      const newOptions = options.filter(o => !ids.has(o.id));

      return [...prev, ...newOptions];
    });

    // console.log("here 2", resolvedKey)

    // Sinkronkan ke Cache Store
    if (useCache && !isSearchActive) {
      const existingData = cacheDataRef.current;
      const ids = new Set(existingData.map(o => o.id));
      const filteredNew = options.filter(o => !ids.has(o.id));

      const shouldReplace = existingData.length === 0;

      const mergedData = shouldReplace
        ? options
        : [...existingData, ...filteredNew];

      setCache(resolvedKey, {
        data: mergedData,
        page: Math.max(page, effectivePage),
        hasNextPage
      });

      cacheDataRef.current = mergedData;
    }
  }, [options, page, hasNextPage, useCache, resolvedKey]);

  useEffect(() => {
    if (prevUseCacheRef.current && !useCache) {
      setAllOptions([]);
      cacheDataRef.current = [];
    }
    prevUseCacheRef.current = useCache;
  }, [useCache]);

  /** cleanup debounce */
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  /* ================= HANDLERS ================= */

  const handleMenuOpen = () => {
    setSearch("");
    // setAllOptions([]);
    if (loading || isResolvingRef.current) return;
    // TUNGGU hydration
    if (useCache && !hasHydrated) {
      return;
    }
    // console.log("useCache", resolvedKey,)
    // // jika cache ada → render cache saja
    if (useCache && hasHydrated) {
      if (safeCached?.data?.length) {
        // console.log("useCache", resolvedKey, safeCached.data)
        setAllOptions(safeCached.data);
        return;
      }
    }

    // 2. LOGIKA REFRESH: Jika ada dependOn ATAU data kosong, paksa fetch ulang
    const shouldRefresh = !!dependOn || allOptions.length === 0 || value === "show_all";
    // console.log("shouldRefresh", resolvedKey, shouldRefresh)
    if (shouldRefresh) {
      // Langsung eksekusi: jangan tunggu state update
      setAllOptions([]);
      cacheDataRef.current = [];
      // lastFetchedPageRef.current = 1; // Tandai bahwa page 1 sedang diproses

      updateParams?.(withDependency({ page: 1, search }));
      return;
    }
  };

  const handleScrollToBottom = useCallback(() => {
    if (loading) return;

    const hasMore = effectiveHasNext !== false;
    if (!hasMore) return;

    const nextPage = effectivePage + 1;

    if (lastRequestedPageRef.current === nextPage) return;

    lastRequestedPageRef.current = nextPage;

    updateParams?.(withDependency({
      page: nextPage,
      search,
    }));

  }, [loading, effectiveHasNext, effectivePage, search, withDependency]);

  const handleInputChange = (input: string, meta: any) => {
    if (meta.action !== "input-change") return;
    setSearch(input);
    if (!updateParams) return;
    if (!useCache) {
      setAllOptions([]);
    }

    // cacheDataRef.current = [];
    initialValueSetRef.current = false;
    expiredFetchedRef.current = false;
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    debounceRef.current = setTimeout(() => {
      if (useCache && resetCacheOnSearch) {
        clearCache(resolvedKey);
      }

      updateParams?.(withDependency({
        page: 1,
        search: input || undefined,
      }));
    }, searchDelay);
  };

  const handleClear = () => {
    setSearch("");
    // We only clear the search, but we don't clear allOptions or cache.
    // This allows the user to re-select without hitting the API again.
    if (useShowAll) {
      onChange(showAllOption);
    } else {
      onChange(null);
    }
  };

  const isError = className?.includes("border-red");


  /* =====================================================
     Render
  ===================================================== */
  return (
    <Select
      key={resolvedKey} // reset internal state ketika key berubah
      options={computedOptions}
      getOptionValue={(opt) => opt.id}
      getOptionLabel={(opt) => opt.label}
      formatOptionLabel={(option: any) => (
        <div className="flex flex-col leading-tight">
          <span className="text-sm">{option.label}</span>
          {option.subLabel && (
            <span className="text-xs text-gray-500">{option.subLabel}</span>
          )}
        </div>
      )}
      value={selected}
      onChange={(opt, meta) => {
        if (meta.action === "clear") {
          handleClear();
          return;
        }

        if (useShowAll && opt.id === "show_all") {
          onChange(showAllOption);
          return;
        }

        // If selected from search results, add to allOptions so label persists after search clears
        if (opt && isSearchActive) {
          setAllOptions(prev => {
            if (prev.some(o => o.id === opt.id)) return prev;
            return [...prev, opt];
          });
        }

        onChange(opt);
      }}
      onMenuOpen={handleMenuOpen}
      onMenuScrollToBottom={handleScrollToBottom}
      onInputChange={handleInputChange}
      isLoading={loading}
      isDisabled={disabled}
      isClearable
      placeholder={placeholder}
      noOptionsMessage={({ inputValue }) =>
        inputValue
          ? "No results found"
          : "Type to search..."
      }
      menuPortalTarget={
        typeof document !== "undefined"
          ? document.body
          : null
      }
      styles={{
        menuPortal: (base) => ({
          ...base,
          zIndex: 9999,
        }),
        control: (base, state) => ({
          ...base,
          minHeight: 38,
          borderRadius: 10,
          fontSize: 14,
          // borderColor: className?.includes("border-red-500") ? "#ef4444" : base.borderColor,
          // boxShadow: state.isFocused
          //   ? (className?.includes("border-red-500") ? "0 0 0 1px #ef4444" : "0 0 0 1px #4f46e5")
          //   : base.boxShadow,
          // "&:hover": {
          //   borderColor: className?.includes("border-red-500") ? "#ef4444" : (state.isFocused ? "#4f46e5" : "#9ca3af"),
          // }
          borderColor: isError ? "#ef4444" : base.borderColor,
          boxShadow: state.isFocused
            ? (isError ? "0 0 0 1px #ef4444" : "0 0 0 1px #4f46e5")
            : base.boxShadow,
          backgroundColor: isError ? "#fef2f2" : base.backgroundColor,
          "&:hover": {
            borderColor: isError ? "#ef4444" : (state.isFocused ? "#4f46e5" : "#9ca3af"),
          }
        }),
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
      components={{
        LoadingIndicator: () => (
          <Loader2
            size={16}
            className="animate-spin text-indigo-600"
          />
        ),
      }}
      className={className}
    />
  );
}

export const getFilterQuery = <T extends Record<string, any>>(
  query: URLSearchParams
): Partial<T> => {
  const result: Partial<T> = {};

  query.forEach((value, key) => {
    (result as any)[key] = { id: value, name: value };
  });

  return result;
};

export const buildFilterQuery = <T extends Record<string, any>>(
  filters: Partial<T>
): string => {
  const params = new URLSearchParams();

  Object.entries(filters).forEach(([key, value]) => {
    if (value?.id) {
      params.set(key, String(value.id));
    }
  });

  return params.toString();
};


export const buildSafeQuery = (params: Record<string, any>) => {
  const query = Object.entries(params)
      .filter(([_, value]) => value !== undefined && value !== null && value !== "")
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("&");

    return query ? `?${query}` : "";
  
}
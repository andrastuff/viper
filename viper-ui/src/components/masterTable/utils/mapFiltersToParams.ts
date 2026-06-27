// utils/mapFiltersToParams.ts
export const mapFiltersToParams = (
  filters?: Record<string, any>
): Record<string, any> => {
  if (!filters) return {};

  return Object.entries(filters).reduce((acc, [key, value]) => {
    if (!value) return acc;

    if (typeof value === "object" && "id" in value) {
      acc[key] = value.id;
    } else {
      acc[key] = value;
    }

    return acc;
  }, {} as Record<string, any>);
};

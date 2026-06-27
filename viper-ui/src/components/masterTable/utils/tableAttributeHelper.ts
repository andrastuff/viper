/**
 * Gabungkan attribute API + virtual fields
 */
export const deriveAttributes = (
  attribute?: string[],
  virtualFields: string[] = []
): string[] => {
  if (!attribute?.length) return [];
  return Array.from(new Set([...attribute, ...virtualFields])).filter(Boolean);
};

/**
 * Filter kolom untuk Column Settings
 */
export const filterAvailableColumns = (
  availableColumns?: string[],
  options?: {
    excludeFields?: string[];
    virtualFields?: string[];
    excludeIdSuffix?: boolean;
  }
): string[] => {
  if (!availableColumns?.length) return [];

  const {
    excludeFields = [],
    virtualFields = [],
    excludeIdSuffix = true,
  } = options || {};

  const base = availableColumns.filter(col => {
    if (excludeFields.includes(col)) return false;
    if (excludeIdSuffix && /_id$/.test(col)) return false;
    return true;
  });

  return Array.from(new Set([...base, ...virtualFields])).filter(Boolean);
};

/**
 * Attribute final yang benar-benar dirender di table
 */
export const resolveDisplayAttributes = (
  attributes?: string[],
  options?: {
    exclude?: string[];
  }
): string[] => {
  if (!attributes?.length) return [];

  const exclude = options?.exclude ?? ["id"];

  return attributes.filter(attr => !exclude.includes(attr));
};

// ============================================================
// getPaginatedDataOffset — Type-safe Offset Pagination Utility
// ============================================================
// Generic pagination helper for Sequelize models with:
// - Safe page/limit defaults
// - Column sanitization with exclude support
// - External join resolution (batch resolver pattern)
// - Type-safe meta information
// ============================================================

import { Op, type Model, type ModelStatic, type FindAndCountOptions, type Includeable } from 'sequelize';

// ============================================================
// Types
// ============================================================

export interface PaginationParams {
  where?: Record<string, unknown>;
  limit?: number;
  page?: number;
  sort?: string;
  order?: 'ASC' | 'DESC';
  subQuery?: boolean;
  attributes?: string[];
  exclude?: string[];
  include?: Includeable[];
  externalJoin?: ExternalJoin[];
}

export interface ExternalJoin {
  /** Column key on the primary row to match against */
  key: string;
  /** Batch resolver: receives an array of unique IDs, returns enriched records */
  resolver: (ids: string[]) => Promise<Array<Record<string, unknown>>>;
  /** Property name for the merged data on each row */
  as: string;
}

export interface PaginationMeta {
  totalItems: number;
  totalPages: number;
  currentPage: number;
  perPage: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PaginatedResult<T = Record<string, unknown>> {
  data: T[];
  columns: string[];
  attributes: string[];
  meta: PaginationMeta;
}

// ============================================================
// Helpers
// ============================================================

function clamp(value: number, min: number): number {
  return Math.max(min, Math.trunc(value) || min);
}

function parseSort(sort: string, order: 'ASC' | 'DESC'): Array<[string | string[], string]> {
  // Support dotted sort: "user.name" → [["user", "name"], "ASC"]
  if (sort.includes('.')) {
    const parts = sort.split('.');
    return [[parts, order]];
  }
  return [[sort, order]];
}

function resolveAttributes(
  model: ModelStatic<Model>,
  requested: string[] | undefined,
  exclude: string[]
): string[] | { exclude: string[] } {
  const validColumns = Object.keys(model.rawAttributes);

  if (!requested || requested.length === 0) {
    return { exclude };
  }

  const sanitized = requested
    .filter((attr) => !exclude.includes(attr))
    .filter((attr) => validColumns.includes(attr));

  return sanitized.length > 0 ? sanitized : { exclude };
}

async function applyExternalJoins<T extends Record<string, unknown>>(
  data: T[],
  joins: ExternalJoin[]
): Promise<T[]> {
  if (joins.length === 0 || data.length === 0) return data;

  let enriched = [...data];

  for (const join of joins) {
    const ids = [...new Set(enriched.map((row) => row[join.key]).filter(Boolean))] as string[];
    if (ids.length === 0) continue;

    const externalData = await join.resolver(ids);
    const lookup = new Map(externalData.map((item) => [item.id, item]));

    enriched = enriched.map((row) => ({
      ...row,
      [join.as]: lookup.get(row[join.key] as string) ?? null,
    }));
  }

  return enriched;
}

// ============================================================
// Main Function
// ============================================================

export async function getPaginatedDataOffset<T extends Model = Model>(
  model: ModelStatic<T>,
  params: PaginationParams = {}
): Promise<PaginatedResult> {
  const {
    where = {},
    limit = 10,
    page = 1,
    sort = 'createdAt',
    order = 'DESC',
    subQuery = false,
    attributes: requestedAttrs,
    exclude = [],
    include = [],
    externalJoin = [],
  } = params;

  const safePage = clamp(page, 1);
  const safeLimit = clamp(limit, 1);
  const offset = (safePage - 1) * safeLimit;

  const queryAttributes = resolveAttributes(model, requestedAttrs, exclude);

  const { count, rows } = await model.findAndCountAll({
    where,
    attributes: queryAttributes,
    include,
    subQuery,
    limit: safeLimit,
    offset,
    order: parseSort(sort, order),
  } as FindAndCountOptions<T>);

  const totalPages = Math.ceil(count / safeLimit);
  const allColumns = Object.keys(model.rawAttributes);
  const columns = allColumns.filter((col) => !exclude.includes(col));

  let data: Record<string, unknown>[] = rows.map((r) => (r as any).toJSON?.() ?? (r as any).get?.() ?? r);

  data = await applyExternalJoins(data, externalJoin);

  return {
    data,
    columns,
    attributes: Array.isArray(queryAttributes) ? queryAttributes : columns,
    meta: {
      totalItems: count,
      totalPages,
      currentPage: safePage,
      perPage: safeLimit,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1,
    },
  };
}
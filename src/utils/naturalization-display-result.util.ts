export function toNaturalizationDisplayResult(apiResult: unknown): unknown {
  if (!apiResult || typeof apiResult !== 'object') return apiResult;

  const result = apiResult as Record<string, unknown>;
  if (isMemoryRecallResult(result)) {
    return compactMemoryRecallResult(result);
  }

  const hasNestedMemoryRecall = Object.values(result).some(
    value => value && typeof value === 'object' && isMemoryRecallResult(value as Record<string, unknown>)
  );

  if (!hasNestedMemoryRecall && !isMultiResult(result)) {
    return compactNaturalizationValue(apiResult);
  }

  return Object.fromEntries(
    Object.entries(result).map(([key, value]) => [
      key,
      compactNaturalizationValue(value)
    ])
  );
}

function compactNaturalizationValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  const record = value as Record<string, unknown>;
  if (isMemoryRecallResult(record)) return compactMemoryRecallResult(record);
  if (Array.isArray(value)) return value.map(item => compactNaturalizationValue(item));
  const offerLike = isOfferLikeInternalObject(record);

  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => !isInternalNaturalizationKey(key) && !(offerLike && isOfferInternalKey(key)))
      .map(([key, nested]) => [key, compactNaturalizationValue(nested)])
  );
}

function isInternalNaturalizationKey(key: string): boolean {
  return INTERNAL_NATURALIZATION_KEYS.has(key);
}

const INTERNAL_NATURALIZATION_KEYS = new Set([
  'nextRefine',
  'taskPlan',
  'toolsUsed',
  'flowTrace',
  'paramsPatch',
  'clearParams',
  'promptForParam',
  'inheritParams',
  'dependsOnLastResult',
  'createdFromText',
  'selectionOptions'
]);

const OFFER_INTERNAL_KEYS = new Set(['target', 'source', 'safety']);

function isOfferInternalKey(key: string): boolean {
  return OFFER_INTERNAL_KEYS.has(key);
}

function isOfferLikeInternalObject(record: Record<string, unknown>): boolean {
  return (
    ('expectedAnswer' in record || 'suggestedText' in record || 'selectionOptions' in record)
    && ('target' in record || 'source' in record || 'safety' in record)
  );
}

function isMemoryRecallResult(value: Record<string, unknown>): boolean {
  return value.kind === 'memory_recall' && Array.isArray(value.items);
}

function compactMemoryRecallResult(value: Record<string, unknown>): Record<string, unknown> {
  const metadata = value.metadata && typeof value.metadata === 'object'
    ? value.metadata as Record<string, unknown>
    : {};

  return {
    kind: 'memory_recall',
    query: value.query,
    range: value.range,
    summary: value.summary,
    isEmpty: value.isEmpty,
    items: (value.items as unknown[]).map((item, index) => {
      if (!item || typeof item !== 'object') {
        return {
          no: index + 1,
          summary: String(item ?? '')
        };
      }

      const record = item as Record<string, unknown>;
      return {
        no: index + 1,
        topic: record.topicLabel || record.topicKey || record.intent,
        summary: record.summary,
        created_at: record.created_at,
        updated_at: record.updated_at
      };
    }),
    metadata: {
      returnedCount: metadata.returnedCount,
      totalMatched: metadata.totalMatched,
      hasMore: metadata.hasMore
    }
  };
}

function isMultiResult(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;

  const obj = result as Record<string, unknown>;
  const keys = Object.keys(obj);

  if (keys.length === 0) return false;
  if (keys.length === 1) return false;

  const singleResultKeys = ['error', 'message', 'data', 'status', 'code', 'result'];
  if (keys.every(k => singleResultKeys.includes(k))) return false;

  const looksLikeSlugs = keys.every(k => /^[a-z_]+$/.test(k));
  if (looksLikeSlugs) return true;

  return keys.length > 3;
}

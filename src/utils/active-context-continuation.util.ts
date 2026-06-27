import type { WorkingMemoryData, ActiveContextFrame, ActiveContextResourceType } from '../types/working-memory.type';

export type ActiveContextContinuationType =
  | 'explicit'
  | 'implicit'
  | 'refinement'
  | 'topic_change'
  | 'none';

export interface ActiveContextContinuationResult {
  type: ActiveContextContinuationType;
  confidence: number;
  inheritParams: boolean;
  reason: string;
  scopeHint?: string;
  resource?: {
    type: ActiveContextResourceType;
    key: string;
  };
  inheritedParams?: Record<string, unknown>;
}

const EXPLICIT_PATTERNS = [
  /\b(lebih\s+dalam|inspek\s+lebih|lebih\s+detail|lebih\s+lengkap|lebih\s+rinci)\b/i,
  /\b(lanjutkan|lanjut|teruskan|yang\s+tadi|itu\s+tadi|yang\s+itu|yang\s+sama)\b/i,
  /\b(coba\s+lagi|ulangi|retry|redo|continue|go\s+deeper|dig\s+deeper|more\s+detail)\b/i,
];

const REFINEMENT_PATTERNS = [
  /\b(bagian|tentang|fokus\s+ke|khusus|spesifik|filter|scope)\s+((?:[\p{L}\p{N}_-]+(?:\s+[\p{L}\p{N}_-]+){0,3}))/iu,
  /\b(authentication|auth|login|api|endpoint|pricing|security|error|jadwal|status|detail)\b/i,
];

const RESET_PATTERNS = [
  /\b(sekarang\s+coba|ganti\s+ke|beda\s+topik|topik\s+baru|alih\s+ke|switch\s+to)\b/i,
];

export function detectActiveContextContinuation(
  query: string,
  workingMemory?: WorkingMemoryData | null
): ActiveContextContinuationResult {
  const context = getUsableActiveContext(workingMemory);
  if (!context) {
    return { type: 'none', confidence: 0, inheritParams: false, reason: 'no_active_context' };
  }

  const normalized = normalizeText(query);
  if (!normalized) {
    return { type: 'none', confidence: 0, inheritParams: false, reason: 'empty_query' };
  }

  const urls = extractUrls(query);
  if (urls.length > 0 && hasDifferentPrimaryEntity(urls[0], context)) {
    return {
      type: 'topic_change',
      confidence: 0.94,
      inheritParams: false,
      reason: 'new_url_detected'
    };
  }

  if (RESET_PATTERNS.some(pattern => pattern.test(normalized))) {
    return {
      type: 'topic_change',
      confidence: 0.82,
      inheritParams: false,
      reason: 'explicit_topic_shift'
    };
  }

  const explicit = EXPLICIT_PATTERNS.some(pattern => pattern.test(normalized));
  const scopeHint = extractScopeHint(normalized);
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;

  if (explicit) {
    return {
      type: scopeHint ? 'refinement' : 'explicit',
      confidence: scopeHint ? 0.9 : 0.88,
      inheritParams: true,
      reason: scopeHint ? 'explicit_follow_up_with_scope' : 'explicit_follow_up',
      scopeHint,
      resource: context.resource,
      inheritedParams: buildInheritedParams(context, scopeHint, normalized)
    };
  }

  if (scopeHint && wordCount <= 8 && !hasStrongFreshTaskSignal(normalized)) {
    return {
      type: 'refinement',
      confidence: 0.78,
      inheritParams: true,
      reason: 'scope_refinement_on_active_context',
      scopeHint,
      resource: context.resource,
      inheritedParams: buildInheritedParams(context, scopeHint, normalized)
    };
  }

  const DEICTIC_RE = /\b(itu|ini|tadi|yang\s+tadi|yang\s+itu|that|this|it)\b/i;
  if (wordCount <= 4 && DEICTIC_RE.test(normalized) && !hasStrongFreshTaskSignal(normalized)) {
    return {
      type: 'implicit',
      confidence: 0.7,
      inheritParams: true,
      reason: 'short_query_with_active_context',
      resource: context.resource,
      inheritedParams: buildInheritedParams(context, undefined, normalized)
    };
  }

  // "kalau X", "terus kalau X", "lalu kalau X" → contrastive follow-up ("what about X?")
  const CONTRASTIVE_RE = /^(kalau|terus\s+kalau|lalu\s+kalau|gimana\s+kalau|bagaimana\s+kalau|what\s+about|how\s+about)\b/i;
  if (wordCount <= 5 && CONTRASTIVE_RE.test(normalized) && !hasStrongFreshTaskSignal(normalized)) {
    const scopeWord = normalized.replace(CONTRASTIVE_RE, '').trim().split(/\s+/)[0];
    return {
      type: 'implicit',
      confidence: 0.68,
      inheritParams: true,
      reason: 'contrastive_follow_up',
      scopeHint: scopeWord || undefined,
      resource: context.resource,
      inheritedParams: buildInheritedParams(context, scopeWord || undefined, normalized)
    };
  }

  return { type: 'none', confidence: 0, inheritParams: false, reason: 'self_contained_or_new_task' };
}

export function buildActiveContextFromExecution(input: {
  params?: Record<string, unknown>;
  activeTool?: string | null;
  activeSkill?: string | null;
  activeKnowledge?: string | null;
  existing?: WorkingMemoryData | null;
}): ActiveContextFrame | null {
  const params = compactMeaningfulParams(input.params || {});
  const now = Date.now();
  const resource = resolveContextResource(input);
  if (!resource) return null;

  const topic = resolveTopic(params, resource);

  return {
    topicKey: topic.topicKey,
    topicType: topic.topicType,
    subject: topic.subject,
    resource,
    params,
    supportedOperations: inferSupportedOperations(resource, params),
    confidence: 0.86,
    createdAt: input.existing?.activeContext?.createdAt || now,
    updatedAt: now,
    expiresAt: now + 30 * 60 * 1000
  };
}

function getUsableActiveContext(workingMemory?: WorkingMemoryData | null): ActiveContextFrame | null {
  const context = workingMemory?.activeContext;
  if (!context?.resource?.key) return null;
  if (context.expiresAt && context.expiresAt <= Date.now()) return null;
  return context;
}

function resolveContextResource(input: {
  activeTool?: string | null;
  activeSkill?: string | null;
  activeKnowledge?: string | null;
}): ActiveContextFrame['resource'] | null {
  if (input.activeTool) return { type: 'tool', key: input.activeTool };
  if (input.activeSkill) return { type: 'skill', key: input.activeSkill };
  if (input.activeKnowledge) return { type: 'knowledge', key: input.activeKnowledge };
  return null;
}

function resolveTopic(
  params: Record<string, unknown>,
  resource: ActiveContextFrame['resource']
): Pick<ActiveContextFrame, 'topicKey' | 'topicType' | 'subject'> {
  const url = firstString(params, ['url', 'link', 'website']);
  if (url) return { topicKey: normalizeUrl(url), topicType: 'url', subject: url };

  const employee = firstString(params, ['employee_id', 'employeeId', 'nik', 'user_id']);
  if (employee) return { topicKey: employee, topicType: 'employee', subject: employee };

  const document = firstString(params, ['document_id', 'documentId', 'file_id', 'fileId']);
  if (document) return { topicKey: document, topicType: 'document', subject: document };

  const search = firstString(params, ['search', 'query', 'topic', 'name']);
  if (search) return { topicKey: `${resource.type}:${resource.key}:${search}`, topicType: 'tool_result', subject: search };

  return {
    topicKey: `${resource.type}:${resource.key}`,
    topicType: resource.type === 'knowledge' ? 'knowledge_topic' : resource.type === 'skill' ? 'skill_context' : 'tool_result',
    subject: resource.key
  };
}

function buildInheritedParams(
  context: ActiveContextFrame,
  scopeHint: string | undefined,
  query: string
): Record<string, unknown> {
  const params = { ...(context.params || {}) };

  if (scopeHint) {
    params.scope = scopeHint;
    params.topic = scopeHint;
    params.search = params.search || scopeHint;
  }

  if (context.topicType === 'url' && /\b(lebih\s+dalam|inspek\s+lebih|crawl|go\s+deeper|dig\s+deeper)\b/i.test(query)) {
    params.mode = params.mode === 'single' ? 'crawl' : (params.mode || 'crawl');
    params.depth = params.depth || 2;
  }

  return params;
}

function compactMeaningfulParams(params: Record<string, unknown>): Record<string, unknown> {
  const blocked = new Set(['__dateBlind', '__temporalQuestionType']);
  const compact: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(params)) {
    if (blocked.has(key)) continue;
    if (value === undefined || value === null || value === '') continue;
    if (typeof value === 'object' && !Array.isArray(value)) continue;
    compact[key] = value;
  }

  return compact;
}

function inferSupportedOperations(
  resource: ActiveContextFrame['resource'],
  params: Record<string, unknown>
): string[] {
  const ops = ['explain', 'summarize', 'analyze'];
  if (resource.type === 'tool') ops.push('refine', 'export');
  // Skills bisa dijalankan ulang dengan parameter yang dipersempit/diperdalam
  // (mis. memory_recall dgn date/limit, web_crawler dgn depth). Tandai refine-capable.
  if (resource.type === 'skill') ops.push('refine');
  if (resource.type === 'knowledge') ops.push('expand');
  if (params.url) ops.push('crawl_deeper', 'inspect_scope');
  return Array.from(new Set(ops));
}

const SCOPE_STOP_WORDS = /^(gimana|bagaimana|sih|dong|kan|ya|itu|ini|tuh|nih|how|what|why)$/i;

function extractScopeHint(text: string): string | undefined {
  for (const pattern of REFINEMENT_PATTERNS) {
    const match = text.match(pattern);
    if (!match) continue;
    const raw = match[2] || match[1];
    if (!raw) continue;

    const words = raw
      .split(/\s+/)
      .map(w => w.toLowerCase().replace(/-?(nya|ku|mu)$/i, '').trim())
      .filter(w => w.length >= 3 && !SCOPE_STOP_WORDS.test(w));

    if (words.length === 0) continue;
    const result = words.join(' ');
    if (result.length >= 3) return result;
  }
  return undefined;
}

function hasDifferentPrimaryEntity(entity: string, context: ActiveContextFrame): boolean {
  if (context.topicType !== 'url') return true;
  return normalizeUrl(entity) !== normalizeUrl(context.topicKey);
}

function hasStrongFreshTaskSignal(text: string): boolean {
  return /\b(buat|buatkan|ingatkan|jadwalkan|hapus|pause|resume|siapa\s+saya|email\s+saya|company_id|automation|reminder|bandingkan|vs)\b/i.test(text);
}

function extractUrls(text: string): string[] {
  return String(text || '').match(/https?:\/\/[^\s]+/gi) || [];
}

function firstString(params: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = params[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}:/.?&=_\-\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUrl(value: string): string {
  return String(value || '').trim().replace(/\/+$/, '').toLowerCase();
}

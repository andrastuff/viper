import { ollamaService } from './llm/ollama.service'
import { openAiService } from './llm/openAi.service'
import type { PlannerInput, Intent } from '../types'
import type { PlannerOutput } from '../types/planner.types'
import { trimChatHistory } from '../utils/trim-chat';
import { appLogger } from '../utils/logger.util';
import { config, isOpenAiProvider } from '../config';

// ============================================================
// Confidence Thresholds (shared with PlannerStage)
// ============================================================

const TASK_CONFIDENCE_HIGH = 0.80;
const TASK_CONFIDENCE_MEDIUM = 0.60;

// ============================================================
// Options for planner configuration
// ============================================================

export interface PlannerOptions {
  includeReasoning?: boolean;
  includeConfidence?: boolean;
  includeClarification?: boolean;
  confidenceThreshold?: number;
}

class ToolPlannerService {

  async plan(input: PlannerInput, options?: PlannerOptions): Promise<PlannerOutput> {
    appLogger.debug('[ToolPlanner] Planning started', {
      candidatesCount: {
        skills: input.candidates.skillsDetails?.length || 0,
        tools: input.candidates.toolsDetails?.length || 0,
        knowledge: input.candidates.knowledgeDetails?.length || 0
      },
      options
    });

    const provider = config.default?.provider || 'ollama'

    const prompt = this.buildPrompt(input, options);
    console.log('[ToolPlanner] Raw prompt received', prompt);
    let raw: string;
     if (isOpenAiProvider(provider)) {
        raw = await openAiService.generateJson(prompt, { temperature: 0, num_predict: 2048 }, config.brain.model);
     } else {
        raw = await ollamaService.generateJson(prompt, { temperature: 0, num_predict: 2048 });
     }
    try {
      const result = this.safeParse(raw, input, options);
      
      appLogger.info('[ToolPlanner] Planning completed', {
        tasksCount: result.tasks.length,
        mode: result.mode,
        confidence: result.confidence,
        needsClarification: result.needsClarification,
        raw
      });
      
      return result;
    } catch (err) {
      appLogger.error('[ToolPlanner] Planning failed', {
        error: err instanceof Error ? err.message : err
      });
      throw err;
    }
  }

  private buildPrompt(input: PlannerInput, options?: PlannerOptions): string {
    const rq = input.resourceQuality;
    const hasQuality = !!(rq && (
      (rq.skills?.length || 0) + (rq.tools?.length || 0) + (rq.knowledge?.length || 0) > 0
    ));

    // Planner-centric: planner cukup memakai understanding_hint (intent/goal/reason hasil sintesis) +
    // CANDIDATES (resource quality) untuk memilih resource. Perception & trigger TIDAK dikirim di main
    // path — keduanya sudah DICERNA oleh understanding (understanding_hint) dan oleh resource quality
    // (goal alignment, trigger evidence). History USER minimal dipertahankan sbg jaring pengaman
    // query referensial; history assistant dihapus (redundan dgn understanding reason).
    const trimmedHistory = trimChatHistory(input.input.chat_history, {
      maxMessages: 5,
      maxLength: 120,
      filterRole: 'user'
    });

    const contextParts: string[] = [];

    if (trimmedHistory?.length) {
      contextParts.push(`recent_user_msgs=${JSON.stringify(trimmedHistory)}`);
    }

    // understanding_hint = satu-satunya hint yang dibutuhkan di main path (sudah mencakup perception/trigger).
    if (input.understandingHint) {
      contextParts.push(`understanding_hint=${input.understandingHint}`);
    }

    // FALLBACK degraded (resource quality absen): baru pakai sinyal trigger mentah sbg jaring pengaman.
    if (!hasQuality) {
      if (input.recommendedResource) {
        contextParts.push(`recommended_resource=${input.recommendedResource}`);
      }
      if (input.skillCandidates && input.skillCandidates.length > 0) {
        const top = input.skillCandidates
          .slice(0, 3)
          .map(c => `${c.slug}(score=${c.confidence.toFixed(2)})`)
          .join(', ');
        contextParts.push(`trigger_candidates=[${top}]`);
      }
    }

    // CANDIDATES terpadu — ganti dua blok redundan (RESOURCES katalog + resource_quality JSON) jadi satu.
    const candidatesBlock = hasQuality
      ? this.buildScoredCandidates(rq!)
      : this.buildCatalogFallback(input);

    return `
Kamu AI Task Planner. Susun graph task MINIMAL & relevan HANYA dari CANDIDATES.

Mode: single_step (1 task) / multi_step (>1 maksud atau ada dependency).
Prioritas saat seri: tool > skill > knowledge > chat.

Aturan inti:
- CANDIDATES = SUMBER KEBENARAN. Pilih kandidat ber-whyThis TERKUAT yang cocok maksud user, LINTAS jenis resource.
  understanding_hint.goal hanya PETUNJUK jenis (run_tool~tool, run_skill~skill, read_knowledge/explain_viper~knowledge,
  smalltalk/social~chat); bila goal BENTROK dengan kandidat ber-whyThis kuat, UTAMAKAN kandidat itu. Skor rendah bukan
  alasan menolak kandidat yang jelas cocok maksud user.
- blockedByUnderstanding terisi -> JANGAN pilih.
- missingEvidence kosong -> siap dipakai langsung (data dianggap tersedia; tak perlu tool sumber/klarifikasi).
  missingEvidence terisi -> pilih HANYA bila ada task lain di graph yang BENAR-BENAR memenuhinya; bila tak ada
  pemenuh relevan, jangan paksa & jangan mengarang task pemenuh.
- Buat 1 task per maksud user (multi_step bila >1 maksud). Skill yang butuh output task lain -> depends_on task itu.
- ID task "1","2",... berurutan; satu key cukup dijalankan sekali.
- chat=true HANYA jika tidak ada kandidat eligible yang cocok. Jika ada skill/tool/knowledge eligible dengan whyThis kuat, pilih task itu; jangan jawab chat.

CANDIDATES
${candidatesBlock}

CONTEXT
${contextParts.length ? contextParts.join('\n') : 'none'}

Pesan User ="${this.compact(input.input.text, 320)}"

OUTPUT JSON ONLY (tanpa markdown):
{
  "mode":"single_step|multi_step",
  "chat":boolean,
  "tasks":[
    {
      "id":"string",
      "resource":"tool|skill|knowledge",
      "key":"string",
      "depends_on":["string"]${options?.includeConfidence ? ',\n      "confidence":0.0' : ''}
    }
  ]${options?.includeReasoning ? ',\n  "reasoning":"string"' : ''}
}
`.trim();
  }

  private buildSkillsDetails(skills: any[]): string {
    if (!skills.length) return "- none"
    return skills
      .slice(0, 30)
      .map(skill => {
        const triggers = skill.capabilities?.triggers || []
        return `- ${skill.slug}: ${this.compact(skill.description || '-', 96)} | tags=${this.compactList(skill.tags || [], 4)} | triggers=${this.compactList(triggers, 5)}`
      })
      .join('\n')
  }

  private buildToolsDetails(tools: any[]): string {
    if (!tools.length) return "- none"
    return tools
      .slice(0, 40)
      .map(tool => {
        const examples = this.compactList(tool.examples || [], 3)
        return `- ${tool.slug}: ${this.compact(tool.description || '-', 100)} | examples=${examples}`
      })
      .join('\n')
  }

  private buildKnowledgeDetails(knowledge: any[]): string {
    if (!knowledge.length) return "- none"
    return knowledge
      .slice(0, 30)
      .map(k => {
        const examples = this.compactList(k.examples || [], 3)
        return `- ${k.slug}: ${this.compact(k.description || '-', 100)} | examples=${examples}`
      })
      .join('\n')
  }

  /**
   * CANDIDATES terpadu (main path). Satu daftar ber-skor yang menggantikan dua blok redundan lama
   * (RESOURCES katalog + resource_quality JSON). Tiap baris human-readable, hanya memuat field yang
   * RELEVAN untuk keputusan LLM (whyThis/whyNot/missingEvidence/blockedByUnderstanding) — evidence
   * mentah DIHAPUS (dipakai guard deterministik di safeParse, bukan oleh LLM). whyThis = deskripsi
   * de-facto kandidat (planner.stage memetakan description<-whyThis), jadi tak perlu katalog terpisah.
   */
  private buildScoredCandidates(rq: NonNullable<PlannerInput['resourceQuality']>): string {
    const line = (c: any): string => {
      const blockedReasons = c.blockedByUnderstanding || [];
      const blocked = Array.isArray(blockedReasons) && blockedReasons.length > 0;
      const parts = [
        `- ${c.resource}:${c.key} (score=${Number(c.confidence || 0).toFixed(2)} risk=${c.riskLevel} data=${c.requiresData ? 'yes' : 'no'}${blocked ? ' selectable=no' : ' selectable=yes'})`
      ];
      const whyThis = this.compactList(c.whyThis || [], 2);
      if (whyThis !== '-') parts.push(`whyThis=[${whyThis}]`);
      const whyNot = this.compactList(c.whyNot || [], 1);
      if (whyNot !== '-') parts.push(`whyNot=[${whyNot}]`);
      const missing = this.compactList(c.missingEvidence || [], 2);
      if (missing !== '-') parts.push(`missingEvidence=[${missing}]`);
      const blockedText = this.compactList(blockedReasons, 1);
      if (blockedText !== '-') parts.push(`blockedByUnderstanding=[${blockedText}]`);
      return parts.join(' ');
    };

    const sortByScore = (items: any[]) => [...items]
      .sort((a: any, b: any) => (Number(b.confidence) || 0) - (Number(a.confidence) || 0))
      .slice(0, 4)
      .map(line);

    const groups = [
      ['skills', sortByScore(rq.skills || [])],
      ['tools', sortByScore(rq.tools || [])],
      ['knowledge', sortByScore(rq.knowledge || [])]
    ] as Array<[string, string[]]>;

    const rendered = groups
      .filter(([, items]) => items.length > 0)
      .map(([label, items]) => `${label}:\n${items.join('\n')}`);

    return rendered.length ? rendered.join('\n') : '- none';
  }
  /** Fallback degraded (tanpa resource quality): katalog mentah skill/tool/knowledge sbg jaring pengaman. */
  private buildCatalogFallback(input: PlannerInput): string {
    return [
      `skills:\n${this.buildSkillsDetails(input.candidates.skillsDetails || [])}`,
      `tools:\n${this.buildToolsDetails(input.candidates.toolsDetails || [])}`,
      `knowledge:\n${this.buildKnowledgeDetails(input.candidates.knowledgeDetails || [])}`
    ].join('\n');
  }

  private compact(value: string, maxLen: number): string {
    const normalized = String(value || '').replace(/\s+/g, ' ').trim();
    if (normalized.length <= maxLen) return normalized;
    return `${normalized.slice(0, Math.max(0, maxLen - 1))}…`;
  }

  private compactList(values: string[], maxItems: number): string {
    if (!Array.isArray(values) || values.length === 0) return '-';
    return values.slice(0, maxItems).join(',');
  }

  // ===============================
  // SAFE JSON PARSING
  // ===============================
private safeParse(raw: string, input?: PlannerInput, options?: PlannerOptions): PlannerOutput {
  const debugMeta = {
    repaired: false,
    removedInvalidTasks: 0,
    removedDependencies: 0,
    deduplicatedTasks: 0
  }

  // 1. STRIP MARKDOWN
  const clean = raw.replace(/```json|```/g, '').trim()
  const match = clean.match(/\{[\s\S]*\}/)
  if (!match) throw new Error("Planner JSON not found")

  let parsed: any
  try {
    parsed = JSON.parse(match[0])
  } catch {
    throw new Error("Planner invalid JSON")
  }

  // 2. VALID RESOURCE KEYS
  const validSkillKeys = new Set(input?.candidates.skillsDetails?.map(s => s.slug))
  const validToolKeys = new Set(input?.candidates.toolsDetails?.map(t => t.slug))
  const validKnowledgeKeys = new Set(input?.candidates.knowledgeDetails?.map(k => k.slug))

  const isValidKey = (resource: string, key: string) => {
    if (!key) return false
    // NOTE: Tool & knowledge keys are dynamic, validated at runtime by execution layer
    if (resource === "tool") return true
    if (resource === "skill") return validSkillKeys.has(key)
    if (resource === "knowledge") return true
    return false
  }

  // 3. VALIDATE TASK STRUCTURE
  if (!Array.isArray(parsed.tasks)) parsed.tasks = []

  let tasks = parsed.tasks
    .filter((t: any) => t && typeof t === "object")
    .map((t: any, i: number) => {
      const key = String(t.key ?? "").trim()
      let resource = ["tool","skill","knowledge"].includes(t.resource) ? t.resource : "tool"

      return {
        id: String(t.id ?? i + 1),
        resource,
        key,
        depends_on: Array.isArray(t.depends_on) ? t.depends_on.map((d: any) => String(d)) : [],
        confidence: typeof t.confidence === 'number'
          ? Math.max(0, Math.min(1, t.confidence))
          : undefined
      }
    })

  // 4. REMOVE INVALID KEYS
  const beforeFilter = tasks.length
  tasks = tasks.filter((t: any) => isValidKey(t.resource, t.key))
  debugMeta.removedInvalidTasks += beforeFilter - tasks.length

  // 5. DEDUPLICATE TASKS
  const seen = new Set<string>()
  tasks = tasks.filter((t: any) => {
    const hash = `${t.resource}:${t.key}`
    if (seen.has(hash)) {
      debugMeta.deduplicatedTasks++
      return false
    }
    seen.add(hash)
    return true
  })

  // 6. RESOURCE QUALITY BLOCKERS
  const blockedTasks = this.buildBlockedTaskSet(input?.resourceQuality);
  if (blockedTasks.size > 0) {
    const before = tasks.length;
    tasks = tasks.filter((t: any) => !blockedTasks.has(`${t.resource}:${t.key}`));
    debugMeta.removedInvalidTasks += before - tasks.length;
    if (before !== tasks.length) debugMeta.repaired = true;
  }

  // 6.5 FABRICATED DATA-CHAIN GUARD (deterministik, defense-in-depth).
  // Cegah plan "mengarang" sumber data: skill yang butuh data (requiresData + missingEvidence
  // previous_result/data) TIDAK boleh dipenuhi oleh tool yang tak benar-benar dirujuk user.
  // Tool sah sebagai sumber data hanya jika punya evidence referensi nyata (trigger/action_type/
  // example/parameter), bukan sekadar vector match. Sumber utama bug ini ada di PlannerStage
  // (buildToolDataSkillPlan/selectSourceToolsForDataSkill) dan sudah diperbaiki di sana; guard
  // ini menangkap kasus serupa bila LLM planner memproduksi rantai data karangan.
  {
    const before = tasks.length;
    tasks = this.stripFabricatedDataChains(tasks, input?.resourceQuality);
    if (before !== tasks.length) {
      debugMeta.removedInvalidTasks += before - tasks.length;
      debugMeta.repaired = true;
    }
  }

  // 8. IF EMPTY ? CHAT MODE (cek lebih awal agar guard di atas bisa memicu chat)
  if (tasks.length === 0) {
    return { mode: "single_step", chat: true, tasks: [], meta: debugMeta };
  }

  // 7. BUSINESS RULES
  const hasTool = tasks.some((t: any) => t.resource === "tool")
  const hasXlsGenerator = tasks.some(
    (t: any) => (t.resource === "skill") && t.key === "xls_generator"
  )
  // xls_generator butuh data; biasanya dari tool. TAPI bila data SUDAH tersedia (user melampirkan
  // payload ? evidence data_reference / missing data kosong), xls_generator boleh jalan tanpa tool.
  const xlsHasData = this.candidateHasDataAvailable(input?.resourceQuality, 'xls_generator');
  if (hasXlsGenerator && !hasTool && !xlsHasData) {
    const before = tasks.length
    tasks = tasks.filter(
      (t: any) => !((t.resource === "skill") && t.key === "xls_generator")
    )
    debugMeta.removedInvalidTasks += before - tasks.length
  }

  // 8. IF EMPTY → CHAT MODE
  if (tasks.length === 0) {
    return {
      mode: "single_step",
      chat: true,
      tasks: [],
      meta: debugMeta
    }
  }

  // 9. REPAIR CYCLES (MUST BE BEFORE DEPENDENCY VALIDATION & PROPAGATION)
  const { tasks: repairedTasks, removedDependencies: cycleRemoved } = this.repairCycles(tasks)
  tasks = repairedTasks
  debugMeta.removedDependencies += cycleRemoved
  if (cycleRemoved > 0) debugMeta.repaired = true

  // 10. NORMALIZE IDs
  const { tasks: normalizedTasks } = this.normalizeTaskIds(tasks)
  tasks = normalizedTasks

  // 11. VALIDATE DEPENDENCIES (after cycle repair & ID normalization)
  const taskIds = new Set(tasks.map((t: any) => t.id))
  tasks.forEach((task: any) => {
    const before = task.depends_on.length
    task.depends_on = task.depends_on.filter((dep: string) => taskIds.has(dep))
    debugMeta.removedDependencies += before - task.depends_on.length
  })

  // 12. PROPAGATE CONFIDENCE (safe now - no cycles, valid IDs)
  const prePropagationConfidence = this.calculateGlobalConfidence(tasks)
  tasks = this.propagateDependencyConfidence(tasks)
  const postPropagationConfidence = this.calculateGlobalConfidence(tasks)

  // 13. DETERMINE MODE
  const isMultiStep = tasks.length > 1 || tasks.some((t: any) => t.depends_on.length > 0)

  // 14. DETECT AMBIGUITY
  const ambiguity = this.detectAmbiguity(parsed, tasks, input)

  // 15. BUILD RESULT
  const result: PlannerOutput = {
    mode: isMultiStep ? "multi_step" : "single_step",
    chat: false,
    tasks,
    meta: {
      ...debugMeta,
      preFilterConfidence: prePropagationConfidence,
      postFilterConfidence: postPropagationConfidence
    }
  }

  // 16. ADD OPTIONAL FIELDS
  if (options?.includeReasoning) {
    result.reasoning = parsed.reasoning || parsed.explanation || ''
  }

  if (options?.includeConfidence) {
    result.confidence = postPropagationConfidence
  }

  if (options?.includeClarification) {
      result.needsClarification = ambiguity.isAmbiguous;
      if (result.meta) {
        (result.meta as any).ambiguityScore = ambiguity.ambiguityScore;
        (result.meta as any).ambiguityReasons = ambiguity.reasons;
      }
  }

  if (result.meta) {
    (result.meta as any).workflowConfidence = postPropagationConfidence
  }

  return result
}

private buildBlockedTaskSet(resourceQuality?: PlannerInput['resourceQuality']): Set<string> {
  const blocked = new Set<string>();
  if (!resourceQuality) return blocked;

  const addCandidate = (candidate: any) => {
    if (!candidate?.resource || !candidate?.key) return;
    if ((candidate.blockedByUnderstanding || []).length > 0) {
      blocked.add(`${candidate.resource}:${candidate.key}`);
      return;
    }
    if ((candidate.whyNot || []).some((reason: unknown) => String(reason || '').includes('blocked_by_understanding'))) {
      blocked.add(`${candidate.resource}:${candidate.key}`);
    }
  };

  for (const candidate of resourceQuality.skills || []) addCandidate(candidate);
  for (const candidate of resourceQuality.tools || []) addCandidate(candidate);
  for (const candidate of resourceQuality.knowledge || []) addCandidate(candidate);

  for (const candidate of resourceQuality.rejected || []) {
    if (candidate?.resource && candidate?.key) blocked.add(`${candidate.resource}:${candidate.key}`);
  }

  return blocked;
}

/**
 * Hapus rantai data yang dikarang planner: skill butuh data (requiresData + missingEvidence
 * previous_result/data) yang "disuapi" oleh tool tanpa relevansi nyata ke query user.
 * Tool dianggap sumber data SAH hanya bila punya evidence referensi langsung
 * (trigger/action_type/example/parameter) � bukan sekadar vector match (understanding_goal).
 * Bila skill data tak punya sumber tool yang sah ? buang skill + tool karangannya. Sisa task
 * lain tetap dipertahankan. Tanpa resourceQuality ? no-op (tak ubah perilaku).
 */
/** Data untuk skill ini sudah tersedia? (payload/data_reference, atau evidence data tak hilang). */
private candidateHasDataAvailable(resourceQuality: PlannerInput['resourceQuality'], key: string): boolean {
  if (!resourceQuality) return false;
  const cand = (resourceQuality.skills || []).find(s => s.key === key);
  if (!cand) return false;
  const hasDataRef = (cand.evidence || []).some(e => e.source === 'data_reference' || e.source === 'active_state');
  const missing = cand.missingEvidence || [];
  const dataMissing = missing.includes('previous_result') || missing.includes('data');
  return hasDataRef || !dataMissing;
}

private stripFabricatedDataChains(tasks: any[], resourceQuality?: PlannerInput['resourceQuality']): any[] {
  if (!resourceQuality || tasks.length === 0) return tasks;

  const skillByKey = new Map((resourceQuality.skills || []).map(s => [s.key, s]));
  const toolByKey = new Map((resourceQuality.tools || []).map(t => [t.key, t]));

  const REAL_REFERENCE_SOURCES = new Set(['trigger', 'action_type', 'example', 'parameter']);
  const toolHasRealReference = (toolKey: string): boolean => {
    const cand = toolByKey.get(toolKey);
    if (!cand) return false;
    return (cand.evidence || []).some(e => REAL_REFERENCE_SOURCES.has(e.source));
  };

  const skillNeedsUnmetData = (skillKey: string): boolean => {
    const cand = skillByKey.get(skillKey);
    if (!cand) return false;
    if (!cand.requiresData) return false;
    return (cand.missingEvidence || []).some(ev => ev === 'previous_result' || ev === 'data');
  };

  const toRemove = new Set<string>();
  for (const task of tasks) {
    if (task.resource !== 'skill' || !skillNeedsUnmetData(task.key)) continue;

    // Tool yang memberi data ke skill ini = dependency-nya, atau (bila tak ada depends_on
    // eksplisit) seluruh tool dalam plan single-step.
    const deps: string[] = Array.isArray(task.depends_on) ? task.depends_on : [];
    const feedingTools = tasks.filter(t =>
      t.resource === 'tool' && (deps.includes(t.id) || deps.length === 0)
    );

    const hasLegitSource = feedingTools.some(t => toolHasRealReference(t.key));
    if (hasLegitSource) continue;

    // Tak ada sumber data sah ? buang skill + tool karangan (yang tak punya referensi nyata
    // DAN tak dipakai task lain yang valid).
    toRemove.add(`${task.resource}:${task.key}`);
    for (const t of feedingTools) {
      if (!toolHasRealReference(t.key)) toRemove.add(`${t.resource}:${t.key}`);
    }
  }

  if (toRemove.size === 0) return tasks;
  return tasks.filter(t => !toRemove.has(`${t.resource}:${t.key}`));
}

  // ===============================
  // HELPER METHODS
  // ===============================

  /**
   * ✅ Calculate global confidence with weighted penalty
   */
  private calculateGlobalConfidence(tasks: any[]): number {
    if (tasks.length === 0) return 0.0;

    const confidences = tasks.map(t => t.confidence ?? TASK_CONFIDENCE_MEDIUM);
    const avg = confidences.reduce((a, b) => a + b, 0) / confidences.length;
    const min = Math.min(...confidences);

    // Weighted penalty: (average * 0.7) + (minimum * 0.3)
    return avg * 0.7 + min * 0.3;
  }

  /**
   * ✅ Propagate dependency confidence (weakest link)
   */
  private propagateDependencyConfidence(tasks: any[]): any[] {
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    
    // Topological sort to process dependencies first
    const sorted = this.topologicalSort(tasks);
    
    // Propagate confidence through dependencies
    return sorted.map(task => {
      if (!task.depends_on || task.depends_on.length === 0) {
        return task;  // No dependencies
      }
      
      // Get all dependency confidences
      const dependencyConfidences = task.depends_on
        .map((depId: string) => taskMap.get(depId)?.confidence ?? TASK_CONFIDENCE_MEDIUM)
        .filter((c: number) => c !== undefined);
      
      if (dependencyConfidences.length === 0) {
        return task;
      }
      
      // Weakest link: minimum of task and all dependencies
      const minDependencyConfidence = Math.min(...dependencyConfidences);
      const effectiveConfidence = Math.min(
        task.confidence ?? TASK_CONFIDENCE_MEDIUM,
        minDependencyConfidence
      );
      
      return {
        ...task,
        confidence: effectiveConfidence,
      };
    });
  }

  /**
   * ✅ Topological sort for dependency processing
   */
  private topologicalSort(tasks: any[]): any[] {
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    const visited = new Set<string>();
    const result: any[] = [];
    
    const visit = (taskId: string) => {
      if (visited.has(taskId)) return;
      visited.add(taskId);
      
      const task = taskMap.get(taskId);
      if (!task) return;
      
      // Visit dependencies first
      for (const depId of task.depends_on || []) {
        visit(depId);
      }
      
      result.push(task);
    };
    
    tasks.forEach(t => visit(t.id));
    return result;
  }

  /**
   * ✅ Detect ambiguity with improved heuristics
   * ✅ ISSUE #5: Better ambiguity detection (not just topDiff)
   * ✅ SIMPLIFIED: Removed async repository lookups for better performance
   */
  private detectAmbiguity(parsed: any, tasks: any[], input?: any): {
    isAmbiguous: boolean;
    ambiguityScore: number;
    reasons: string[];
  } {
    const reasons: string[] = [];
    let ambiguityScore = 0.0;

    // Guard against null/undefined
    if (!tasks || tasks.length === 0) {
      return { isAmbiguous: true, ambiguityScore: 1.0, reasons: ['No tasks generated'] };
    }

    const confidences = tasks.map(t => t.confidence ?? TASK_CONFIDENCE_MEDIUM);
    
    // Heuristic 1: ALL low confidence
    const allLowConfidence = confidences.every(c => c < TASK_CONFIDENCE_MEDIUM);
    if (allLowConfidence) {
      reasons.push('All candidates have low confidence');
      ambiguityScore += 0.4;
    }

    // Heuristic 2: Multiple HIGH confidence INDEPENDENT tasks with similar scores
    if (tasks.length >= 2) {
      const sorted = [...confidences].sort((a, b) => b - a);
      const topDiff = sorted[0] - sorted[1];
      
      if (sorted[0] >= TASK_CONFIDENCE_HIGH && 
          sorted[1] >= TASK_CONFIDENCE_HIGH && 
          topDiff < 0.05) {
        const topTasks = tasks.filter(t => t.confidence >= TASK_CONFIDENCE_HIGH);
        const hasNoDeps = topTasks.every(t => !t.depends_on || t.depends_on.length === 0);
        
        if (hasNoDeps) {
          reasons.push('Multiple high-confidence independent tasks with similar scores');
          ambiguityScore += 0.3;
        }
      }
    }

    // Heuristic 3: All tasks use completely different resource types
    const uniqueResources = new Set(tasks.map(t => t.resource));
    if (uniqueResources.size === tasks.length && tasks.length > 1) {
      reasons.push('All tasks use different resource types with no clear pattern');
      ambiguityScore += 0.2;
    }

    // Heuristic 4: LLM marked as uncertain
    if (parsed.uncertain || parsed.needsClarification) {
      reasons.push('LLM marked as uncertain');
      ambiguityScore += 0.3;
    }

    return {
      isAmbiguous: ambiguityScore >= 0.5,
      ambiguityScore: Math.min(ambiguityScore, 1.0),
      reasons
    };
  }

  /**
   * ✅ Normalize task IDs to sequential numbers
   */
  private normalizeTaskIds(tasks: any[]): { tasks: any[]; idMapping: Map<string, string> } {
    const idMapping = new Map<string, string>();
    
    const normalizedTasks = tasks.map((task, index) => {
      const newId = String(index + 1);
      idMapping.set(task.id, newId);
      
      return {
        ...task,
        id: newId
      };
    });
    
    // Remap dependencies to use new IDs
    return {
      tasks: normalizedTasks.map(task => ({
        ...task,
        depends_on: task.depends_on.map((depId: string) => idMapping.get(depId) || depId)
      })),
      idMapping
    };
  }

  /**
   * ✅ Repair cycles by removing only weakest edge
   */
  private repairCycles(tasks: any[]): { tasks: any[]; removedDependencies: number } {
    const taskMap = new Map(tasks.map(t => [t.id, { ...t }]));  // Clone for immutability
    let removedDependencies = 0;
    
    // Find cycles using DFS
    const cycles = this.findAllCycles(tasks);
    
    // For each cycle, remove only the weakest edge
    for (const cycle of cycles) {
      if (cycle.length < 2) continue;
      
      // Find the weakest edge in the cycle
      let weakestEdge = { from: null as string | null, to: null as string | null, confidence: 1.0 };
      
      for (let i = 0; i < cycle.length; i++) {
        const fromTask = taskMap.get(cycle[i]);
        const toTaskId = cycle[(i + 1) % cycle.length];
        const toTask = taskMap.get(toTaskId);
        
        if (!fromTask || !toTask) continue;
        
        // Edge confidence = minimum of both tasks
        const edgeConfidence = Math.min(
          fromTask.confidence ?? TASK_CONFIDENCE_MEDIUM,
          toTask.confidence ?? TASK_CONFIDENCE_MEDIUM
        );
        
        if (edgeConfidence < weakestEdge.confidence) {
          weakestEdge = { from: fromTask.id, to: toTaskId, confidence: edgeConfidence };
        }
      }
      
      // Remove only the weakest edge
      if (weakestEdge.from) {
        const fromTask = taskMap.get(weakestEdge.from);
        if (fromTask) {
          const before = fromTask.depends_on.length;
          fromTask.depends_on = fromTask.depends_on.filter((dep: string) => dep !== weakestEdge.to);
          removedDependencies += before - fromTask.depends_on.length;
        }
      }
    }
    
    return { 
      tasks: Array.from(taskMap.values()), 
      removedDependencies 
    };
  }

  /**
   * ✅ Find all cycles in task graph
   */
  private findAllCycles(tasks: any[]): string[][] {
    const taskMap = new Map(tasks.map(t => [t.id, t]));
    const cycles: string[][] = [];
    const visited = new Set<string>();
    const recursionStack = new Set<string>();
    const path: string[] = [];
    
    const dfs = (taskId: string) => {
      if (recursionStack.has(taskId)) {
        // Found cycle - extract it
        const cycleStart = path.indexOf(taskId);
        if (cycleStart >= 0) {
          cycles.push(path.slice(cycleStart));
        }
        return;
      }
      
      if (visited.has(taskId)) return;
      
      visited.add(taskId);
      recursionStack.add(taskId);
      path.push(taskId);

      const task = taskMap.get(taskId);
      if (task) {
        for (const depId of task.depends_on || []) {
          dfs(depId);
        }
      }

      path.pop();
      recursionStack.delete(taskId);
    };

    tasks.forEach(t => dfs(t.id));
    return cycles;
  }
}

export const toolPlannerService = new ToolPlannerService()

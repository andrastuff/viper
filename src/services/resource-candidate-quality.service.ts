import { skillsRegistry } from './skills-registry.service';
import { hasWebTarget } from '../utils/web-target.util';
import type { InternalSkillMetadata } from '../types/internal-skill.types';
import type {
  CandidateEvidence,
  ResourceCandidateQuality,
  ResourceCandidateQualityInput,
  ResourceCandidateQualityRejected,
  ResourceCandidateQualityResult,
  ResourceRiskLevel
} from '../types/resource-candidate-quality.types';

type MutableQuality = Omit<ResourceCandidateQuality, 'confidence'> & {
  confidence: number;
};

class ResourceCandidateQualityService {
  evaluate(input: ResourceCandidateQualityInput): ResourceCandidateQualityResult {
    const activeState = input.activeState || {};
    const rejected: ResourceCandidateQualityRejected[] = [];
    const skills = this.evaluateSkills(input, rejected);
    const tools = this.evaluateDirectResources(input, 'tool');
    const knowledge = this.evaluateDirectResources(input, 'knowledge');

    return {
      skills: this.top(skills, 3),
      tools: this.top(tools, 3),
      knowledge: this.top(knowledge, 3),
      rejected: rejected.slice(0, 10)
    };
  }

  private evaluateSkills(
    input: ResourceCandidateQualityInput,
    rejected: ResourceCandidateQualityRejected[]
  ): ResourceCandidateQuality[] {
    const signalBySlug = new Map((input.skillSignal?.candidates || []).map(candidate => [candidate.slug, candidate]));
    const routerBySlug = new Map((input.skillCandidates || []).map(candidate => [candidate.slug, candidate]));
    const understanding = input.understanding;
    const activeState = input.activeState || {};

    const skills = skillsRegistry
      .getAllSkills({ includeHidden: false })
      .filter(skill => !skill.capabilities?.modeOnly);

    const result: ResourceCandidateQuality[] = [];

    for (const skill of skills) {
      const evidence: CandidateEvidence[] = [];
      const whyThis: string[] = [];
      const whyNot: string[] = [];
      const signal = signalBySlug.get(skill.slug);
      const routed = routerBySlug.get(skill.slug);

      if (signal) {
        evidence.push({
          source: 'trigger',
          value: signal.matchedText?.join(', ') || signal.matchedBy?.join(', ') || 'skill signal',
          score: signal.confidence
        });
      }

      if (routed) {
        evidence.push({
          source: 'trigger',
          value: routed.matchedTriggers?.join(', ') || 'skill router',
          score: routed.confidence
        });
      }

      if (
        this.isContextFollowUp(input) &&
        (activeState.activeSkill === skill.slug || activeState.activeIntent === skill.slug)
      ) {
        evidence.push({
          source: 'active_state',
          value: `Active context points to ${skill.slug}`,
          score: 0.72
        });
      }

      this.addMetadataEvidence(input.text, skill, evidence);
      this.addDataReferenceEvidence(input, skill, evidence);

      const preferred = understanding?.preferredResource;
      if (
        preferred?.type === 'skill' &&
        preferred.key === skill.slug &&
        understanding?.primaryGoal === 'run_skill'
      ) {
        evidence.push({
          source: 'understanding_goal',
          value: understanding.reason?.summary || 'understanding selected skill goal',
          score: preferred.confidence
        });
      }

      for (const segment of understanding?.segments || []) {
        const segmentPreferred = segment.preferredResource;
        if (
          segmentPreferred?.type === 'skill' &&
          segmentPreferred.key === skill.slug &&
          (
            segment.goal === 'run_skill' ||
            segment.goal === 'run_tool' ||
            segment.semanticRole === 'execute' ||
            segment.semanticRole === 'modify_existing'
          )
        ) {
          evidence.push({
            source: 'understanding_goal',
            value: segment.reason || `understanding segment selected ${skill.slug}`,
            score: Math.max(segmentPreferred.confidence || 0, segment.confidence || 0)
          });
        }
      }

      // Continuation target: skill dari perception frame (mis. web_crawling dari active context)
      const pf = input.perceptionFrame;
      if (
        pf?.type === 'continuation' &&
        pf?.target?.resource === 'skill' &&
        pf?.target?.key === skill.slug
      ) {
        evidence.push({
          source: 'continuation_target',
          value: `Active context continuation to ${skill.slug}`,
          score: pf.confidence ?? 0.85
        });
      }

      // Payload yang ditempel user (dataReference current_message) memenuhi kebutuhan data skill —
      // setara previous_result untuk gate evidence. Tanpa ini, "analisa data ini" + CSV tetap
      // dianggap "tak ada data" → planner menolak walau datanya ADA di pesan.
      const hasInlineData = input.understanding?.dataReference?.exists === true;
      const effectiveActiveState = hasInlineData
        ? { ...activeState, hasPreviousResult: true }
        : activeState;
      const missingEvidence = this.missingRequiredEvidence(skill, effectiveActiveState, input.text);
      const policy = skill.capabilities?.candidatePolicy;
      const semanticBlockers = this.semanticSkillBlockers(input, skill);
      if (missingEvidence.length > 0) {
        whyNot.push(`Missing required evidence: ${missingEvidence.join(', ')}`);
      }
      if (semanticBlockers.length > 0) {
        whyNot.push(...semanticBlockers);
      }

      for (const item of skill.capabilities?.whenToUse || []) {
        if (this.textOverlaps(input.text, item)) whyThis.push(item);
      }
      for (const item of skill.capabilities?.whenNotToUse || []) {
        if (this.textOverlaps(input.text, item)) whyNot.push(item);
      }

      const negativePenalty = this.negativeExamplePenalty(input.text, skill);
      if (negativePenalty > 0) {
        whyNot.push('Matched negative example');
      }

      const rawScore = evidence.reduce((sum, item) => sum + Math.max(0, item.score), 0);
      const priorityBoost = Math.max(0, (skill.capabilities?.priority || 5) - 5) * 0.01;
      const missingPenalty = missingEvidence.length > 0
        ? (input.understanding?.dataReference?.exists ? 0.15 : 0.35)
        : 0;
      const semanticPenalty = semanticBlockers.length > 0 ? this.semanticPenalty(input, skill) : 0;
      const confidence = this.clamp(rawScore + priorityBoost - missingPenalty - negativePenalty - semanticPenalty);

      const minConfidence = policy?.minConfidence ?? 0.20;
      if (confidence < minConfidence || evidence.length === 0) {
        if (evidence.length > 0 || whyNot.length > 0) {
          rejected.push({
            resource: 'skill',
            key: skill.slug,
            reason: evidence.length === 0 ? 'No candidate evidence' : 'Below min confidence',
            evidence
          });
        }
        continue;
      }

      result.push({
        resource: 'skill',
        key: skill.slug,
        label: skill.name,
        confidence,
        riskLevel: this.skillRisk(skill),
        requiresData: skill.capabilities?.requiresData === true,
        evidence: this.sortEvidence(evidence),
        whyThis: whyThis.length ? whyThis.slice(0, 3) : this.defaultWhyThis(skill, evidence),
        whyNot: whyNot.slice(0, 3),
        missingEvidence,
        semanticRole: understanding?.semanticRole,
        blockedByUnderstanding: semanticBlockers
      });
    }

    return result;
  }

  private evaluateDirectResources(
    input: ResourceCandidateQualityInput,
    type: 'tool' | 'knowledge'
  ): ResourceCandidateQuality[] {
    const matches = (input.directMatches || []).filter(match => match.targetType === type);
    const byKey = new Map<string, MutableQuality>();

    for (const candidate of this.understandingCandidates(input, type)) {
      byKey.set(candidate.key, candidate);
    }

    const preferred = input.understanding?.preferredResource;
    if (
      preferred?.type === type &&
      preferred.key &&
      (
        (type === 'tool' && input.understanding?.primaryGoal === 'run_tool') ||
        (type === 'knowledge' && input.understanding?.primaryGoal === 'read_knowledge')
      )
    ) {
      byKey.set(preferred.key, {
        resource: type,
        key: preferred.key,
        label: preferred.key,
        confidence: this.clamp(preferred.confidence),
        riskLevel: this.resourceRisk(input, type),
        requiresData: false,
        evidence: [{
          source: 'understanding_goal',
          value: input.understanding?.reason?.summary || `Understanding preferred ${type}`,
          score: preferred.confidence
        }],
        whyThis: [`Understanding preferred ${type}:${preferred.key}`],
        whyNot: this.resourceWhyNot(input, type),
        missingEvidence: [],
        semanticRole: input.understanding?.semanticRole,
        blockedByUnderstanding: this.resourceWhyNot(input, type)
      });
    }

    for (const segment of input.understanding?.segments || []) {
      const segmentPreferred = segment.preferredResource;
      if (
        segmentPreferred?.type === type &&
        segmentPreferred.key &&
        (
          (type === 'tool' && (segment.goal === 'run_tool' || segment.semanticRole === 'execute')) ||
          (type === 'knowledge' && (segment.goal === 'read_knowledge' || segment.userWantsExplanation === true))
        )
      ) {
        const existing = byKey.get(segmentPreferred.key);
        const evidence: CandidateEvidence = {
          source: 'understanding_goal',
          value: segment.reason || `understanding segment preferred ${type}`,
          score: Math.max(segmentPreferred.confidence || 0, segment.confidence || 0)
        };
        if (existing) {
          existing.confidence = Math.max(existing.confidence, this.clamp(evidence.score));
          existing.evidence.push(evidence);
          existing.whyThis = this.dedupe([...existing.whyThis, `Understanding segment preferred ${type}:${segmentPreferred.key}`]).slice(0, 3);
        } else {
          byKey.set(segmentPreferred.key, {
            resource: type,
            key: segmentPreferred.key,
            label: segmentPreferred.key,
            confidence: this.clamp(evidence.score),
            riskLevel: this.resourceRisk(input, type),
            requiresData: false,
            evidence: [evidence],
            whyThis: [`Understanding segment preferred ${type}:${segmentPreferred.key}`],
            whyNot: this.resourceWhyNot(input, type),
            missingEvidence: [],
            semanticRole: input.understanding?.semanticRole,
            blockedByUnderstanding: this.resourceWhyNot(input, type)
          });
        }
      }
    }

    const activeState = input.activeState || {};
    if (type === 'tool' && this.isContextFollowUp(input) && activeState.activeTool) {
      byKey.set(activeState.activeTool, {
        resource: 'tool',
        key: activeState.activeTool,
        label: activeState.activeTool,
        confidence: 0.72,
        riskLevel: this.resourceRisk(input, type),
        requiresData: false,
        evidence: [{
          source: 'active_state',
          value: `Follow-up to active tool ${activeState.activeTool}`,
          score: 0.72
        }],
        whyThis: [`Follow-up to active tool ${activeState.activeTool}`],
        whyNot: this.resourceWhyNot(input, type),
        missingEvidence: [],
        semanticRole: input.understanding?.semanticRole,
        blockedByUnderstanding: this.resourceWhyNot(input, type)
      });
    }

    for (const match of matches) {
      const existing = byKey.get(match.targetKey);
      const evidence: CandidateEvidence = {
        source: 'resource_match',
        value: match.source || match.examples?.[0] || 'direct resource match',
        score: match.score
      };

      if (!existing) {
        byKey.set(match.targetKey, {
          resource: type,
          key: match.targetKey,
          label: match.targetKey,
          confidence: this.clamp(match.score),
          riskLevel: this.resourceRisk(input, type),
          requiresData: false,
          evidence: [evidence],
          whyThis: this.directWhyThis(type, match.examples),
          whyNot: this.resourceWhyNot(input, type),
          missingEvidence: [],
          semanticRole: input.understanding?.semanticRole,
          blockedByUnderstanding: this.resourceWhyNot(input, type)
        });
        continue;
      }

      existing.confidence = Math.max(existing.confidence, this.clamp(match.score));
      existing.evidence.push(evidence);
      existing.whyNot = this.dedupe([...existing.whyNot, ...this.resourceWhyNot(input, type)]).slice(0, 3);
      existing.blockedByUnderstanding = this.dedupe([
        ...(existing.blockedByUnderstanding || []),
        ...this.resourceWhyNot(input, type)
      ]).slice(0, 3);
      if (match.examples?.length) {
        existing.whyThis = this.dedupe([...existing.whyThis, ...match.examples]).slice(0, 3);
      }
    }

    return Array.from(byKey.values()).map(candidate => ({
      ...candidate,
      evidence: this.sortEvidence(candidate.evidence)
    }));
  }

  private understandingCandidates(
    input: ResourceCandidateQualityInput,
    type: 'tool' | 'knowledge'
  ): MutableQuality[] {
    const candidates = type === 'tool'
      ? input.understanding?.candidates?.tools || []
      : input.understanding?.candidates?.knowledge || [];

    return candidates
      .filter(candidate => candidate.key && candidate.score > 0)
      .map(candidate => ({
        resource: type,
        key: candidate.key,
        label: candidate.description || candidate.key,
        confidence: this.clamp(candidate.score),
        riskLevel: this.resourceRisk(input, type),
        requiresData: false,
        evidence: [{
          source: 'understanding_goal',
          value: candidate.reason || input.understanding?.reason?.summary || 'understanding candidate',
          score: candidate.score
        }],
        whyThis: this.dedupe([
          candidate.reason,
          candidate.description,
          ...(type === 'knowledge' && input.understanding?.primaryGoal === 'read_knowledge'
            ? ['Understanding goal is read_knowledge']
            : []),
          ...(type === 'tool' && input.understanding?.primaryGoal === 'run_tool'
            ? ['Understanding goal is run_tool']
            : [])
        ].filter(Boolean) as string[]).slice(0, 3),
        whyNot: this.resourceWhyNot(input, type),
        missingEvidence: [],
        semanticRole: input.understanding?.semanticRole,
        blockedByUnderstanding: this.resourceWhyNot(input, type)
      }));
  }

  private directWhyThis(type: 'tool' | 'knowledge', examples?: string[]): string[] {
    return examples?.length
      ? examples.slice(0, 2)
      : [`Matched ${type} routing evidence`];
  }

  private isContextFollowUp(input: ResourceCandidateQualityInput): boolean {
    const understanding = input.understanding;
    if (
      understanding?.isFollowUp === true ||
      understanding?.primaryIntent === 'continue_context' ||
      understanding?.preferredResource?.source === 'continuation'
    ) {
      return true;
    }

    const text = this.normalize(input.text);
    if (!text) return false;
    const tokens = text.split(' ').filter(Boolean);
    if (tokens.length > 5) return false;
    return ['kalau', 'jika', 'besok', 'kemarin', 'tadi', 'lanjut', 'itu'].includes(tokens[0]);
  }

  private resourceWhyNot(
    input: ResourceCandidateQualityInput,
    type: 'tool' | 'knowledge'
  ): string[] {
    const understanding = input.understanding;
    const notes: string[] = [];
    if (!understanding) return notes;

    if (type === 'knowledge' && understanding.needsFreshData) {
      notes.push('User needs fresh data; static knowledge may be stale');
    }
    if (type === 'knowledge' && understanding.primaryGoal === 'run_tool') {
      notes.push('Understanding goal is tool execution, not static knowledge');
    }
    if (
      type === 'knowledge' &&
      understanding.primaryGoal !== 'read_knowledge' &&
      understanding.semanticRole !== 'how_to' &&
      understanding.semanticRole !== 'capability'
    ) {
      notes.push('Understanding does not ask for static knowledge');
    }
    if (type === 'tool' && understanding.primaryGoal === 'read_knowledge') {
      notes.push('Understanding goal is knowledge lookup, not tool execution');
    }

    return notes;
  }

  private resourceRisk(
    input: ResourceCandidateQualityInput,
    type: 'tool' | 'knowledge'
  ): ResourceRiskLevel {
    if (type === 'knowledge') return 'read';
    const level = input.understanding?.safetyLevel;
    if (level === 'write' || level === 'external' || level === 'financial') return level;
    return 'read';
  }

  /**
   * Role EFEKTIF untuk skill ini. Pada MULTI-INTENT, sebuah skill bisa milik segment yang role-nya
   * berbeda dari role utama. Contoh: "cari tahu duluin.com (how_to) DAN ingatkan saya besok (execute)"
   * — automation_manager milik segment execute, tapi role utama how_to. Tanpa ini, semantic blocker
   * memblokir automation_manager memakai role utama (how_to) → task reminder hilang pasca-planner.
   * Jika ada segment yang memilih skill ini, pakai role segment tsb; selain itu pakai role utama.
   */
  private effectiveRoleForSkill(
    input: ResourceCandidateQualityInput,
    skill: InternalSkillMetadata
  ): string | undefined {
    const segment = (input.understanding?.segments || []).find(
      s => s.preferredResource?.type === 'skill' && s.preferredResource?.key === skill.slug
    );
    return segment?.semanticRole || input.understanding?.semanticRole;
  }

  private semanticSkillBlockers(
    input: ResourceCandidateQualityInput,
    skill: InternalSkillMetadata
  ): string[] {
    const role = this.effectiveRoleForSkill(input, skill);
    if (!role) return [];

    const blocked = new Set(input.understanding?.blockedResourceActions || []);
    const actionTypes = new Set(skill.capabilities?.actionTypes || []);
    const risk = this.skillRisk(skill);
    const policy = skill.capabilities?.candidatePolicy;
    const hasConcreteRequiredEvidence =
      (skill.capabilities?.requiredEvidence || []).includes('web_target') &&
      hasWebTarget(input.text);
    const isExecutionSkill =
      risk === 'write' ||
      risk === 'external' ||
      risk === 'financial' ||
      actionTypes.has('create') ||
      actionTypes.has('schedule') ||
      actionTypes.has('monitor') ||
      actionTypes.has('export') ||
      actionTypes.has('generate');

    if (!isExecutionSkill) return [];
    if (hasConcreteRequiredEvidence) return [];

    const notes: string[] = [];
    // Role eksekusi (execute/modify_existing) = user MEMINTA aksi → jangan blokir skill
    // eksekusi walau blockedResourceActions terisi (kontradiktif; lihat sanitizeBlockedActions
    // di reasoner). Guard ganda agar tahan jika blockedResourceActions datang dari jalur lain.
    const isExecutionRole = role === 'execute' || role === 'modify_existing';
    if (!isExecutionRole && (blocked.has('create_action') || blocked.has('schedule_action') || blocked.has('write_action'))) {
      notes.push(`Understanding role ${role} blocks creating or scheduling a new action`);
    }
    if ((role === 'capability' || role === 'how_to') && policy?.capabilityQuestionBehavior !== 'execute') {
      notes.push(`Understanding role ${role} asks for explanation/capability, not execution`);
    }
    if ((role === 'capability' || role === 'how_to') && policy?.disallowOnCapabilityQuestion) {
      notes.push(`Skill ${skill.slug} disallows capability questions — use knowledge instead`);
    }
    if (role === 'why_explanation') {
      notes.push('Understanding role why_explanation asks why something happened, not to create a new action');
    }
    if (role === 'history_recall') {
      notes.push('Understanding role history_recall asks about past activity, not to create a new action');
    }

    return this.dedupe(notes).slice(0, 3);
  }

  private semanticPenalty(
    input: ResourceCandidateQualityInput,
    skill: InternalSkillMetadata
  ): number {
    const role = this.effectiveRoleForSkill(input, skill);
    const policy = skill.capabilities?.candidatePolicy;
    const hasConcreteRequiredEvidence =
      (skill.capabilities?.requiredEvidence || []).includes('web_target') &&
      hasWebTarget(input.text);
    if (hasConcreteRequiredEvidence) return 0;
    if (role === 'capability' && policy?.capabilityQuestionBehavior === 'execute') return 0;
    if ((role === 'capability' || role === 'how_to') && policy?.disallowOnCapabilityQuestion) return 1.0; // full penalty — reject
    if (role === 'history_recall' || role === 'why_explanation') return 0.75;
    if (role === 'capability' || role === 'how_to') return 0.65;
    if (role === 'inspect_existing') return 0.45;
    return 0.35;
  }

  private addMetadataEvidence(
    text: string,
    skill: InternalSkillMetadata,
    evidence: CandidateEvidence[]
  ): void {
    for (const trigger of skill.capabilities?.triggers || []) {
      if (this.containsPhrase(text, trigger)) {
        evidence.push({ source: 'trigger', value: trigger, score: 0.28 });
      }
    }

    for (const actionType of skill.capabilities?.actionTypes || []) {
      if (this.containsPhrase(text, actionType)) {
        evidence.push({ source: 'action_type', value: actionType, score: 0.18 });
      }
    }

    for (const context of skill.capabilities?.context || []) {
      if (this.containsPhrase(text, context)) {
        evidence.push({ source: 'context', value: context, score: 0.14 });
      }
    }

    for (const example of skill.capabilities?.examplesPositive || []) {
      const score = this.lexicalSimilarity(text, example);
      if (score >= 0.35) {
        evidence.push({ source: 'example', value: example, score: score * 0.5 });
      }
    }
  }

  private addDataReferenceEvidence(
    input: ResourceCandidateQualityInput,
    skill: InternalSkillMetadata,
    evidence: CandidateEvidence[]
  ): void {
    const ref = input.understanding?.dataReference;
    if (!ref?.exists) return;
    const needsData = skill.capabilities?.requiresData === true ||
      skill.capabilities?.candidatePolicy?.requiresDataEvidence === true ||
      (skill.capabilities?.requiredEvidence || []).includes('previous_result');
    if (!needsData) return;

    evidence.push({
      source: 'data_reference',
      value: ref.reason,
      score: Math.max(0.35, Math.min(0.75, ref.confidence))
    });
  }

  private missingRequiredEvidence(
    skill: InternalSkillMetadata,
    activeState: NonNullable<ResourceCandidateQualityInput['activeState']>,
    text: string
  ): string[] {
    const required = skill.capabilities?.requiredEvidence || [];
    const missing: string[] = [];

    if (skill.capabilities?.requiresData === true || skill.capabilities?.candidatePolicy?.requiresDataEvidence === true) {
      if (!activeState.hasPreviousResult) missing.push('previous_result');
    }

    for (const item of required) {
      if (item === 'previous_result' && activeState.hasPreviousResult) continue;
      if (item === 'active_offer' && activeState.hasActiveOffer) continue;
      if (item === 'active_mode' && activeState.hasActiveMode) continue;
      if (item === 'web_target' && hasWebTarget(text)) continue;
      if (!missing.includes(item)) missing.push(item);
    }

    return missing;
  }

  private negativeExamplePenalty(text: string, skill: InternalSkillMetadata): number {
    let penalty = 0;
    for (const example of skill.capabilities?.examplesNegative || []) {
      const score = this.lexicalSimilarity(text, example);
      if (score >= 0.45) penalty = Math.max(penalty, score * 0.45);
    }
    return penalty;
  }

  private defaultWhyThis(skill: InternalSkillMetadata, evidence: CandidateEvidence[]): string[] {
    const top = this.sortEvidence(evidence)[0];
    if (!top) return [];
    return [`${skill.name} matched by ${top.source}: ${top.value}`];
  }

  private skillRisk(skill: InternalSkillMetadata): ResourceRiskLevel {
    return skill.capabilities?.riskLevel || (skill.capabilities?.requiresData ? 'read' : 'none');
  }

  private top(candidates: ResourceCandidateQuality[], limit: number): ResourceCandidateQuality[] {
    return [...candidates]
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, limit);
  }

  private sortEvidence(evidence: CandidateEvidence[]): CandidateEvidence[] {
    return [...evidence].sort((a, b) => b.score - a.score).slice(0, 6);
  }

  private containsPhrase(text: string, phrase: string): boolean {
    const normalizedText = this.normalize(text);
    const normalizedPhrase = this.normalize(phrase);
    if (!normalizedText || !normalizedPhrase || normalizedPhrase.length < 2) return false;
    return normalizedText.split(' ').join(' ').includes(normalizedPhrase);
  }

  private textOverlaps(text: string, phrase: string): boolean {
    return this.lexicalSimilarity(text, phrase) >= 0.25;
  }

  private lexicalSimilarity(a: string, b: string): number {
    const left = new Set(this.normalize(a).split(' ').filter(Boolean));
    const right = new Set(this.normalize(b).split(' ').filter(Boolean));
    if (left.size === 0 || right.size === 0) return 0;
    let overlap = 0;
    for (const token of left) {
      if (right.has(token)) overlap++;
    }
    return overlap / Math.max(left.size, right.size);
  }

  private normalize(value: string): string {
    return String(value || '')
      .toLowerCase()
      .replace(/[\/_-]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private dedupe(values: string[]): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const value of values) {
      const cleaned = String(value || '').trim();
      if (!cleaned || seen.has(cleaned)) continue;
      seen.add(cleaned);
      result.push(cleaned);
    }
    return result;
  }

  private clamp(value: number): number {
    return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  }
}

export const resourceCandidateQualityService = new ResourceCandidateQualityService();

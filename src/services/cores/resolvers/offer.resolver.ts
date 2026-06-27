import type { PipelineInput } from '../../../types';
import type { PlannerOutput } from '../../../types/planner.types';
import type { ActiveOffer, OfferResolutionResult } from '../../../types/active-offer.types';
import type { WorkingMemoryData } from '../../../types/working-memory.type';
import { llmOptionResolutionService } from '../../llm-option-resolution.service';
import { openAiService } from '../../llm/openAi.service';
import {
  classifyDeterministicOfferResponse,
  normalizeOfferResponseText
} from '../../../utils/offer-response-classifier.util';
import { isTradingManagerModeActive, isTradingManagerTask } from '../../../utils/trading-manager-mode-guard.util';
import { validateActiveOfferForExecution } from '../../../utils/active-offer-safety.util';
import { skillSignalService } from '../../skill-signal.service';
import { skillsRegistry } from '../../skills-registry.service';
import { isExplicitSkillCommandText } from '../../../utils/automation-param.util';

export class OfferResolver {
  async resolve(input: PipelineInput, workingMemory?: WorkingMemoryData | null): Promise<OfferResolutionResult> {
    const offer = workingMemory?.activeOffer;
    if (!offer) {
      return { isOfferResponse: false };
    }

    if (offer.status !== 'active') {
      return { isOfferResponse: false, offer };
    }

    if (offer.expiresAt <= Date.now()) {
      return {
        isOfferResponse: false,
        accepted: false,
        expired: true,
        offer,
        shouldExecute: false
      };
    }

    const deferredAction = await this.resolveDeferredOfferAction(input, workingMemory);
    if (deferredAction) {
      return {
        isOfferResponse: true,
        accepted: true,
        offer: deferredAction.offer,
        keepOfferActive: true,
        shouldExecute: false,
        message: await this.formatSelectionPromptNatural(deferredAction.offer)
      };
    }

    if (offer.expectedAnswer === 'select') {
      return await this.resolveSelectAnswer(input, offer, workingMemory);
    }

    const decision = await this.detectBooleanAnswer(input.text, offer);
    if (decision === null) {
      return {
        isOfferResponse: false,
        offer,
        shouldClearOffer: await this.shouldClearIgnoredOffer(input, offer)
      };
    }

    if (!decision) {
      return {
        isOfferResponse: true,
        accepted: false,
        offer,
        shouldExecute: false,
        message: 'Oke, saya batalkan tawaran sebelumnya. Tidak ada aksi yang saya jalankan.'
      };
    }

    const safetyError = validateActiveOfferForExecution(input, offer, input.text);
    if (safetyError) return safetyError;

    if (isTradingManagerTask(offer.target.resource, offer.target.key) && !isTradingManagerModeActive(input)) {
      return {
        isOfferResponse: true,
        accepted: true,
        offer,
        shouldExecute: false,
        message: 'Masuk dulu ke /trading manager untuk melanjutkan sesi trading.'
      };
    }

    if (offer.target.promptForParam) {
      return {
        isOfferResponse: true,
        accepted: true,
        offer,
        shouldExecute: false,
        plan: this.buildPlanFromOffer(offer),
        params: {
          ...(workingMemory?.activeEntities || {})
        },
        message: offer.target.promptForParam.question
      };
    }

    // rerun_memory_task: DON'T inherit activeEntities — they contain the previous skill's
    // params (e.g. memory_recall's recall_mode/limit/date) which would contaminate the
    // replayed tool call with wrong query params and cause empty or incorrect results.
    const params = offer.type === 'rerun_memory_task'
      ? {}
      : { ...(workingMemory?.activeEntities || {}) };

    for (const paramName of offer.target.clearParams || []) {
      delete params[paramName];
    }

    Object.assign(params, offer.target.paramsPatch || {});

    return {
      isOfferResponse: true,
      accepted: true,
      offer,
      shouldExecute: true,
      plan: this.buildPlanFromOffer(offer),
      params
    };
  }

  private async resolveDeferredOfferAction(
    input: PipelineInput,
    workingMemory?: WorkingMemoryData | null
  ): Promise<{ offer: ActiveOffer } | null> {
    const actions = this.getDeferredOfferActions(workingMemory);
    if (actions.length === 0) return null;

    const now = Date.now();
    const available = actions.filter(action => action.expiresAt > now && action.offer?.expiresAt > now);
    if (available.length === 0) return null;

    const result = await llmOptionResolutionService.resolve({
      text: input.text,
      mode: 'enum',
      minConfidence: 0.72,
      options: available.map(action => ({
        key: action.id,
        label: action.label,
        aliases: [action.offer?.label, action.offer?.suggestedText, action.offer?.type]
          .filter(Boolean)
          .map(String),
        description: `Pilih action footer ${action.label}`
      })),
      context: {
        purpose: 'pilih action footer aktif yang dimaksud user',
        actions: available.map(action => ({
          id: action.id,
          label: action.label,
          kind: action.kind,
          offerType: action.offer?.type
        }))
      }
    });

    if (!result.matched || typeof result.value !== 'string') return null;
    const selected = available.find(action => action.id === result.value);
    return selected?.offer ? { offer: selected.offer } : null;
  }

  private getDeferredOfferActions(workingMemory?: WorkingMemoryData | null): Array<{
    id: string;
    label: string;
    kind: 'open_selection';
    offer: ActiveOffer;
    expiresAt: number;
  }> {
    const raw = workingMemory?.metadata?.deferredOfferActions;
    return Array.isArray(raw) ? raw.filter((item: any) =>
      item &&
      typeof item.id === 'string' &&
      typeof item.label === 'string' &&
      item.kind === 'open_selection' &&
      item.offer &&
      typeof item.expiresAt === 'number'
    ) as any : [];
  }

  private buildPlanFromOffer(offer: ActiveOffer): PlannerOutput {
    return {
      mode: 'single_step',
      chat: false,
      tasks: [
        {
          id: '1',
          resource: offer.target.resource,
          key: offer.target.key,
          depends_on: [],
          confidence: offer.confidence
        }
      ]
    };
  }

  private async resolveSelectAnswer(
    input: PipelineInput,
    offer: ActiveOffer,
    workingMemory?: WorkingMemoryData | null
  ): Promise<OfferResolutionResult> {
    const text = input.text;

    // LAPIS 1 — deterministik: nomor / label persis / perintah replay tunggal.
    const selected = this.matchSelectionOption(text, offer) || this.matchImplicitSingleReplaySelection(text, offer);
    if (selected) {
      return this.executeSelectedOption(input, offer, selected, workingMemory);
    }

    const normalized = normalizeOfferResponseText(text);
    const optionCount = offer.selectionOptions?.length || 0;

    if (this.isSelectReject(normalized)) {
      return {
        isOfferResponse: true,
        accepted: false,
        offer,
        keepOfferActive: false,
        shouldExecute: false,
        message: 'Oke, saya batalkan tawaran sebelumnya. Tidak ada aksi yang saya jalankan.'
      };
    }

    // Angka di luar jangkauan → offer tetap aktif, minta nomor valid.
    if (/^\d+$/.test(normalized) && optionCount > 0) {
      return {
        isOfferResponse: true,
        accepted: false,
        offer,
        keepOfferActive: true,
        shouldExecute: false,
        message: `Masukkan angka 1 sampai ${optionCount} untuk memilih tugas.`
      };
    }

    // Langkah "lihat dulu": afirmatif ("ya"/"lihat"/"tampilkan") atau perintah replay
    // → TAMPILKAN daftar bernomor, offer tetap aktif menunggu pilihan nomor.
    if ((this.isViewAffirmative(normalized) || this.isReplayCommand(normalized)) && optionCount > 0) {
      return {
        isOfferResponse: true,
        accepted: false,
        offer,
        keepOfferActive: true,
        shouldExecute: false,
        message: await this.formatSelectionPromptNatural(offer)
      };
    }

    // LAPIS 2 — hybrid LLM (low-cost): query natural panjang seperti
    // "saya ingin kamu menjalankan ulang claim" tak punya nomor → biar LLM enum
    // memetakan ke salah satu opsi sebelum dianggap intent baru.
    if (optionCount > 0 && this.shouldAskLlmForSelectOfferAction(normalized)) {
      const action = await this.llmResolveSelectOfferAction(text, offer);
      if (action === 'show_options') {
        return {
          isOfferResponse: true,
          accepted: false,
          offer,
          keepOfferActive: true,
          shouldExecute: false,
          message: await this.formatSelectionPromptNatural(offer)
        };
      }

      if (action === 'cancel') {
        return {
          isOfferResponse: true,
          accepted: false,
          offer,
          keepOfferActive: false,
          shouldExecute: false,
          message: 'Oke, saya batalkan tawaran sebelumnya. Tidak ada aksi yang saya jalankan.'
        };
      }

      if (action === 'new_intent') {
        return {
          isOfferResponse: false,
          offer,
          shouldClearOffer: await this.shouldClearIgnoredOffer(input, offer)
        };
      }
    }

    if (optionCount > 0 && this.shouldAskLlmForSelection(normalized)) {
      const llmSelected = await this.llmResolveSelection(text, offer);
      if (llmSelected) {
        return this.executeSelectedOption(input, offer, llmSelected, workingMemory);
      }
    }

    return {
      isOfferResponse: false,
      offer,
      shouldClearOffer: await this.shouldClearIgnoredOffer(input, offer)
    };
  }

  private async shouldClearIgnoredOffer(input: PipelineInput, offer: ActiveOffer): Promise<boolean> {
    const normalized = normalizeOfferResponseText(input.text);
    if (!normalized) return false;

    // Pure numeric input is a selection attempt for numbered offers. If it did not
    // resolve above, keep/reprompt instead of clearing the offer.
    if (/^\d+$/.test(normalized)) return false;

    const tokenCount = normalized.split(/\s+/).filter(Boolean).length;

    // Short obvious offer responses are ambiguous without the offer context. Keep
    // the offer alive so "oke", "lihat", "batal", etc. do not become new tasks.
    if (tokenCount <= 3 && classifyDeterministicOfferResponse(input.text, offer) !== null) {
      return false;
    }

    if (offer.expectedAnswer === 'select') {
      if (this.isViewAffirmative(normalized) || this.isSelectReject(normalized) || this.isReplayCommand(normalized)) {
        return false;
      }
    }

    if (this.hasStrongNewSkillSignal(input.text, offer)) {
      return true;
    }

    const action = await this.llmResolveIgnoredOfferAction(input.text, offer);
    if (action === 'keep_offer') return false;
    if (action === 'clear_offer') return true;

    // Conservative fallback: long operational text is usually a new intent; short
    // ambiguous text should not destroy the active offer.
    return tokenCount >= 4;
  }

  private hasStrongNewSkillSignal(text: string, offer: ActiveOffer): boolean {
    const signal = skillSignalService.detect(text);
    if (signal.hasStrongSignal && signal.recommendedSkill) {
      const targetKey = offer.target.key;
      const sourceKey = offer.source.key;
      if (signal.recommendedSkill !== targetKey && signal.recommendedSkill !== sourceKey) {
        return true;
      }
    }

    return skillsRegistry
      .getAllSkills({ includeHidden: false })
      .some(skill => {
        if (skill.slug === offer.target.key || skill.slug === offer.source.key) return false;
        return isExplicitSkillCommandText(text, skill);
      });
  }

  private async llmResolveIgnoredOfferAction(
    text: string,
    offer: ActiveOffer
  ): Promise<'keep_offer' | 'clear_offer' | null> {
    const normalized = normalizeOfferResponseText(text);
    const tokenCount = normalized.split(/\s+/).filter(Boolean).length;
    if (tokenCount < 4 || tokenCount > 20) return null;

    const result = await llmOptionResolutionService.resolve({
      text,
      mode: 'action',
      minConfidence: 0.72,
      options: [
        {
          key: 'keep_offer',
          label: 'User masih menjawab offer aktif',
          description: 'Input user adalah respons terhadap tawaran aktif, termasuk minta lihat opsi, memilih secara natural, menolak, atau memberi konfirmasi.'
        },
        {
          key: 'clear_offer',
          label: 'User memulai intent baru',
          description: 'Input user bukan jawaban offer aktif, melainkan perintah atau pertanyaan baru yang harus masuk pipeline biasa.'
        }
      ],
      context: {
        purpose: 'tentukan apakah active offer harus dipertahankan atau dibersihkan',
        offerType: offer.type,
        expectedAnswer: offer.expectedAnswer,
        offerLabel: offer.label,
        offerSuggestedText: offer.suggestedText,
        offerTarget: {
          resource: offer.target.resource,
          key: offer.target.key
        },
        selectionOptions: (offer.selectionOptions || []).map(option => ({
          index: option.index,
          label: option.label,
          target: option.target.key
        }))
      }
    });

    if (!result.matched || typeof result.action !== 'string') return null;
    if (result.action === 'keep_offer' || result.action === 'clear_offer') {
      return result.action;
    }
    return null;
  }

  /** Eksekusi satu opsi terpilih (dipakai jalur deterministik & LLM). */
  private executeSelectedOption(
    input: PipelineInput,
    offer: ActiveOffer,
    selected: NonNullable<ActiveOffer['selectionOptions']>[number],
    workingMemory?: WorkingMemoryData | null
  ): OfferResolutionResult {
    const selectedOffer: ActiveOffer = {
      ...offer,
      target: selected.target,
      confidence: selected.confidence ?? offer.confidence
    };

    // rerun_memory_task: JANGAN warisi activeEntities — itu params memory_recall
    // (recall_mode/limit/date) yang akan mengontaminasi task replay → hasil kosong (BUG seleksi "1").
    // Konsisten dengan jalur boolean. Hanya paramsPatch dari opsi terpilih yang dipakai.
    const params = selectedOffer.type === 'rerun_memory_task'
      ? {}
      : { ...(workingMemory?.activeEntities || {}) };

    const safetyError = validateActiveOfferForExecution(input, selectedOffer, input.text);
    if (safetyError) return safetyError;

    if (isTradingManagerTask(selectedOffer.target.resource, selectedOffer.target.key) && !isTradingManagerModeActive(input)) {
      return {
        isOfferResponse: true,
        accepted: true,
        offer: selectedOffer,
        shouldExecute: false,
        message: 'Masuk dulu ke /trading manager untuk melanjutkan sesi trading.'
      };
    }

    for (const paramName of selected.target.clearParams || []) {
      delete params[paramName];
    }

    Object.assign(params, selected.target.paramsPatch || {});

    return {
      isOfferResponse: true,
      accepted: true,
      offer: selectedOffer,
      shouldExecute: true,
      plan: this.buildPlanForSelectedOption(selectedOffer, selected),
      params
    };
  }

  private buildPlanForSelectedOption(
    selectedOffer: ActiveOffer,
    selected: NonNullable<ActiveOffer['selectionOptions']>[number]
  ): PlannerOutput {
    if (selectedOffer.type === 'rerun_memory_task') {
      return this.buildPlanFromOffer(selectedOffer);
    }

    if (selected.plan && this.planContainsSelectedTarget(selected.plan, selectedOffer)) {
      return selected.plan;
    }

    return this.buildPlanFromOffer(selectedOffer);
  }

  private planContainsSelectedTarget(plan: PlannerOutput, offer: ActiveOffer): boolean {
    return (plan.tasks || []).some(task =>
      task.resource === offer.target.resource &&
      task.key === offer.target.key
    );
  }

  /**
   * Hybrid LAPIS 2: petakan query natural ke salah satu opsi via LLM enum (low-cost).
   * Hanya dipanggil setelah deterministik gagal & teks menunjukkan sinyal seleksi.
   */
  private async llmResolveSelection(
    text: string,
    offer: ActiveOffer
  ): Promise<NonNullable<ActiveOffer['selectionOptions']>[number] | null> {
    const options = offer.selectionOptions || [];
    if (options.length === 0) return null;

    const result = await llmOptionResolutionService.resolve({
      text,
      mode: 'enum',
      minConfidence: 0.6,
      options: options.map((option, i) => ({
        key: String(option.index ?? i + 1),
        label: option.label,
        aliases: [option.target.key].filter(Boolean) as string[]
      })),
      context: {
        purpose: 'pilih satu task lama untuk dijalankan ulang sesuai maksud user'
      }
    });

    if (!result.matched || result.value == null) return null;
    const idx = Number(result.value);
    if (!Number.isFinite(idx)) return null;
    return options.find((option, i) => (option.index ?? i + 1) === idx) || null;
  }

  private async llmResolveSelectOfferAction(
    text: string,
    offer: ActiveOffer
  ): Promise<'show_options' | 'cancel' | 'new_intent' | null> {
    const result = await llmOptionResolutionService.resolve({
      text,
      mode: 'action',
      minConfidence: 0.68,
      options: [
        {
          key: 'show_options',
          label: 'Tampilkan daftar opsi dari offer aktif',
          aliases: [
            'ya lihat',
            'ya tampilkan',
            'lihat dulu',
            'tampilkan pilihan',
            'lihat opsinya',
            'show options'
          ],
          description: 'User menerima tawaran untuk melihat daftar pilihan, belum memilih opsi untuk dieksekusi.'
        },
        {
          key: 'cancel',
          label: 'Batalkan offer aktif',
          aliases: ['batal', 'tidak jadi', 'jangan', 'cancel'],
          description: 'User menolak atau membatalkan offer aktif.'
        },
        {
          key: 'new_intent',
          label: 'Input adalah perintah baru',
          aliases: ['buat reminder', 'cek data', 'tampilkan data', 'hapus', 'buat bot'],
          description: 'User tidak menjawab offer, melainkan memberi perintah baru yang harus masuk pipeline biasa.'
        }
      ],
      context: {
        purpose: 'klasifikasikan respons user terhadap active offer select',
        offerLabel: offer.label,
        offerQuestion: offer.suggestedText,
        availableOptions: (offer.selectionOptions || []).map(option => ({
          index: option.index,
          label: option.label,
          target: option.target.key
        }))
      }
    });

    if (!result.matched || typeof result.action !== 'string') return null;
    if (result.action === 'show_options' || result.action === 'cancel' || result.action === 'new_intent') {
      return result.action;
    }

    return null;
  }

  /** Gerbang murah: hanya tanya LLM bila teks pendek-menengah & mengandung sinyal seleksi/replay. */
  private shouldAskLlmForSelection(normalizedText: string): boolean {
    if (!normalizedText) return false;
    const tokens = normalizedText.split(/\s+/).filter(Boolean);
    if (tokens.length > 14) return false; // sangat panjang → kemungkinan query baru, bukan seleksi
    return /\b(jalankan|jalanin|run|eksekusi|ulang|ulangi|lakukan|pilih|mau|ingin|yang|nomor|opsi|task|data|itu|tersebut|claim|laporan|report)\b/.test(normalizedText);
  }

  private shouldAskLlmForSelectOfferAction(normalizedText: string): boolean {
    if (!normalizedText) return false;
    const tokens = normalizedText.split(/\s+/).filter(Boolean);
    if (tokens.length > 18) return false;

    const hasOfferResponseSignal = /\b(ya|iya|iy|y|yes|ok|oke|boleh|mau|ingin|lihat|liat|tampilkan|tampilin|tunjukkan|tunjukan|pilihan|opsi|option|daftar|batal|cancel|tidak|jangan)\b/.test(normalizedText);
    if (!hasOfferResponseSignal) return false;

    const startsLikeNewIntent = /^(buat|buatkan|bikin|ingatkan|reminder|cek|cari|hapus|delete|analisa|analisis|hitung|kirim|export|download)\b/.test(normalizedText);
    return !startsLikeNewIntent;
  }

  private matchSelectionOption(text: string, offer: ActiveOffer): NonNullable<ActiveOffer['selectionOptions']>[number] | null {
    const options = offer.selectionOptions || [];
    if (options.length === 0) return null;

    const normalized = normalizeOfferResponseText(text);
    const numeric = normalized.match(/^\d+$/);
    if (numeric) {
      const index = Number(numeric[0]);
      // Cocokkan via index opsi; fallback ke posisi (1-based) bila opsi tak punya index.
      return options.find((option, i) => (option.index ?? i + 1) === index) || null;
    }

    return options.find(option => {
      const label = normalizeOfferResponseText(option.label);
      const key = normalizeOfferResponseText(option.target.key);
      return normalized === label || normalized === key;
    }) || null;
  }

  private matchImplicitSingleReplaySelection(
    text: string,
    offer: ActiveOffer
  ): NonNullable<ActiveOffer['selectionOptions']>[number] | null {
    const options = offer.selectionOptions || [];
    if (offer.type !== 'rerun_memory_task' || options.length !== 1) return null;
    return this.isReplayCommand(normalizeOfferResponseText(text)) ? options[0] : null;
  }

  private isReplayCommand(normalizedText: string): boolean {
    return /^(coba\s+)?(jalankan|jalanin|eksekusi|run|ulangi|lakukan)\s+(ulang|lagi|kembali)$/.test(normalizedText) ||
      /^(jalankan|jalanin|eksekusi|run|ulangi|lakukan)\s+(task|data|itu|tersebut)$/.test(normalizedText);
  }

  /** Afirmatif untuk "lihat daftar" (jawaban atas tawaran "mau saya tampilkan?"). */
  private isViewAffirmative(normalizedText: string): boolean {
    return /^(ya|iya|iyo|yup|yups|yes|y|ok|oke|okay|sip|siap|boleh|mau|lihat|liat|tampilkan|tampilin|tunjukkan|tunjukan)$/.test(normalizedText) ||
      /^(ya|iya|iyo|yes|ok|oke|boleh|mau|saya mau|saya ingin)\s+(lihat|liat|tampilkan|tampilin|tunjukkan|tunjukan|lihatkan)\b/.test(normalizedText) ||
      /^(lihat|liat|tampilkan|tampilin|tunjukkan|tunjukan)\s+(dulu|opsi|opsinya|pilihan|pilihannya|daftar|daftarnya)\b/.test(normalizedText);
  }

  /** Blok daftar bernomor — SELALU deterministik (LLM tak pernah menyentuh nomor/label). */
  private isSelectReject(normalizedText: string): boolean {
    return /^(tidak|nggak|gak|ga|batal|jangan|no|n|nope|cancel|lewati|skip|stop|gausah|engga|enggak)$/.test(normalizedText) ||
      /^(tidak|nggak|gak|ga|batal|jangan|cancel|skip)\s+(dulu|saja|aja|ya)?$/.test(normalizedText);
  }

  private formatSelectionList(offer: ActiveOffer): string {
    return (offer.selectionOptions || [])
      // Ordered-list markdown agar UI chat merender pilihan sebagai daftar bernomor.
      .map((option, i) => `${option.index ?? i + 1}. ${option.label}`)
      .join('\n');
  }

  private formatSelectionPrompt(offer: ActiveOffer, intro?: string): string {
    return [
      intro || 'Berikut data/task lama yang bisa dijalankan ulang. Pilih nomor yang ingin dijalankan:',
      '',
      this.formatSelectionList(offer),
      '',
      'Balas dengan nomor pilihan (mis. 1), atau ketik `batal`.'
    ].filter(part => part !== undefined && part !== null).join('\n');
  }

  /**
   * Reveal natural: hanya KALIMAT PEMBUKA yang dinaturalisasi LLM (low-cost).
   * Nomor & label tetap deterministik dari formatSelectionList → mustahil hilang.
   * Gagal/timeout LLM → fallback ke template deterministik.
   */
  private async formatSelectionPromptNatural(offer: ActiveOffer): Promise<string> {
    const count = (offer.selectionOptions || []).length;
    const intro = await this.naturalizeSelectionIntro(count);
    return this.formatSelectionPrompt(offer, intro);
  }

  private async naturalizeSelectionIntro(count: number): Promise<string | undefined> {
    try {
      const prompt = [
        'Anda asisten berbahasa Indonesia. Tugas: tulis SATU kalimat pembuka SINGKAT.',
        `Konteks: ada ${count} task lama yang bisa dijalankan ulang.`,
        'Aturan KETAT:',
        '- Maksimal 12 kata.',
        '- Netral & sopan, JANGAN promosi/heboh ("Ayo!", "Yuk!", tanda seru berlebih).',
        '- JANGAN menjelaskan isi/maksud task; JANGAN menyebut nama task atau nomornya.',
        '- Cukup antar daftar lalu minta user memilih nomor.',
        'Contoh baik: "Berikut task lama yang bisa dijalankan ulang, silakan pilih nomornya:"',
        'Balas JSON: {"intro": "<kalimat>"}'
      ].join('\n');
      const raw = await openAiService.generateJson(prompt, { temperature: 0.2, num_predict: 60 });
      const parsed = JSON.parse(raw);
      const intro = typeof parsed?.intro === 'string' ? parsed.intro.trim() : '';
      // Tolak hasil aneh: kosong, kepanjangan (>110 char ≈ >12 kata), atau menyelipkan
      // penanda nomor "[1]"/"1." (daftar ditampilkan terpisah & deterministik).
      if (!intro || intro.length > 110 || /\[\d+\]|\b\d+\.\s/.test(intro)) return undefined;
      return intro;
    } catch {
      return undefined;
    }
  }

  private async detectBooleanAnswer(text: string, offer: ActiveOffer): Promise<boolean | null> {
    const normalized = normalizeOfferResponseText(text);
    if (this.isLegacyGreetingCapabilityNumberAccept(normalized, offer)) return true;

    const deterministicDecision = classifyDeterministicOfferResponse(text, offer);
    if (deterministicDecision !== null) return deterministicDecision;

    if (!this.shouldAskLlmForBooleanAnswer(normalized)) {
      return null;
    }

    const result = await llmOptionResolutionService.resolve({
      text,
      mode: 'boolean',
      minConfidence: 0.80,
      context: {
        purpose: 'active_offer_acceptance',
        trueMeans: 'accept and execute the active offer',
        falseMeans: 'reject or ignore the active offer'
      }
    });

    if (result.matched && typeof result.value === 'boolean') {
      return result.value;
    }

    return null;
  }

  private isLegacyGreetingCapabilityNumberAccept(normalizedText: string, offer: ActiveOffer): boolean {
    if (!/^[12]$/.test(normalizedText)) return false;
    if (offer.expectedAnswer !== 'boolean') return false;
    if (offer.target.resource !== 'skill' || offer.target.key !== 'greeting') return false;
    const paramsPatch = offer.target.paramsPatch || {};
    return paramsPatch.show_skills === true || paramsPatch.show_capabilities === true;
  }

  private shouldAskLlmForBooleanAnswer(normalizedText: string): boolean {
    if (!normalizedText) return false;

    const tokens = normalizedText.split(/\s+/).filter(Boolean);
    // Frasa pendek (≤3 kata) → kandidat afirmasi langsung.
    // Frasa menengah (4-8 kata) hanya layak bila MERUJUK tawaran sebelumnya
    // ("iya saya mau lihat yang tadi"), bukan perintah berobjek baru
    // ("tampilkan data kendaraan hari ini") yang harus diperlakukan sebagai intent baru.
    if (tokens.length > 8) return false;
    if (tokens.length > 3) {
      const refersToPriorOffer = tokens.some(token =>
        ['tadi', 'itu', 'tersebut', 'sebelumnya', 'barusan', 'tadinya', 'yg'].includes(token)
      );
      if (!refersToPriorOffer) return false;
    }

    const hasOfferActionToken = tokens.some(token =>
      [
        'ya', 'iya', 'iy', 'y',
        'boleh', 'lanjut',
        'ok', 'oke',
        'sip', 'gas', 'deal', 'siap', 'mantap', 'setuju',
        'yes',
        'tampilkan', 'lihat', 'jalankan', 'buka', 'show', 'continue',
        'tidak', 'tdk', 'nggak', 'ngga', 'gak', 'ga',
        'batal', 'jangan', 'no', 'n',
        'cancel', 'skip', 'lewati'
      ].includes(token)
    );

    if (!hasOfferActionToken) return false;

    // If any token signals a new operational intent, skip LLM entirely —
    // new intent always overrides an ambiguous affirmative.
    const hasNewIntentSignal = tokens.some(token =>
      [
        'buat', 'buatkan', 'bikin',
        'ingatkan', 'reminder',
        'automation', 'automasi',
        'cek', 'cari',
        'hapus', 'delete',
        'analisa', 'analisis', 'hitung',
        'kirim', 'email',
        'meeting', 'jadwal', 'schedule',
        'laporan', 'report'
      ].includes(token)
    );

    if (hasNewIntentSignal) return false;

    return true;
  }

}

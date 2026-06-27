// ============================================================
// GREETING SKILL
// ============================================================
// Context-aware greeting and capability listing.
// ============================================================

import type { PipelineInput } from '../types';
import type { ApiHandlerFn, InternalSkillMetadata, InternalSkillModule } from '../types/internal-skill.types';
import { agentRepository } from '../repositories/agent.repository';
import { intentRepository } from '../repositories/intent.repository';
import { skillsRegistry } from '../services/skills-registry.service';
import { getDisplayNameFromInput } from '../utils/user-display-name.util';

// ============================================================
// SKILL METADATA (for auto-discovery)
// ============================================================

export const greetingSkill: InternalSkillMetadata = {
  name: 'Greeting',
  slug: 'greeting',
  description: 'Digunakan untuk sapaan sosial singkat. Pertanyaan identitas/kemampuan Viper dijawab oleh knowledge viper-system.',
  handlerKey: 'handleGreeting',
  version: '1.0.0',
  tags: ['welcome', 'sapaan', 'greeting'],
  category: 'utilities',
  isHidden: false,
  capabilities: {
    actionTypes: ['greeting', 'capability'],
    outputFormats: ['message', 'capability_list'],
    triggers: [
      // Salam
      'halo',
      'hai',
      'hello',
      'hi',
      'selamat pagi',
      'selamat siang',
      'selamat sore',
      'selamat malam',
      // Sapaan sosial (agar SkillRouter mendeteksi greeting sebagai skill, bukan general_chat)
      'apa kabar',
      'pa kabar',
      'gimana kabar',
      'how are you',
      'terima kasih',
      'makasih',
      'thanks',
      'thank you',
      'sampai jumpa',
      'bye',
      'good bye',
      'dadah'
    ],
    context: ['greeting', 'sapaan', 'social'],
    priority: 9,
    requiresData: false,
    // ── Candidate Quality Layer v2 ──
    examplesPositive: [
      'halo apa kabar', 'hai', 'selamat pagi', 'makasih banyak', 'terima kasih ya',
      'sampai jumpa', 'oke makasih', 'pagi', 'sore'
    ],
    examplesNegative: [
      'buatkan laporan penjualan', 'crawl https://contoh.com', 'ajukan cuti besok',
      'siapa kamu', 'apa itu god mode', 'bagaimana cuaca hari ini'
    ],
    whenToUse: [
      'User menyapa, berterima kasih, atau berpamitan (interaksi sosial).'
    ],
    whenNotToUse: [
      'User bertanya tentang identitas/kapabilitas/sistem Viper (itu knowledge viper_system).',
      'User meminta eksekusi tugas (tool/skill lain).'
    ],
    requiredEvidence: [],
    riskLevel: 'none',
    candidatePolicy: {
      minConfidence: 0.4,
      stateful: false,
      directExecutionPolicy: 'allow',
      capabilityQuestionBehavior: 'prefer_knowledge'
    }
  },

  paramSchema: [
    {
      name: 'name',
      type: 'string',
      description: 'Nama user untuk personalisasi',
      isRequired: false,
      label: 'Nama',
      order: 1
    },
    {
      name: 'language',
      type: 'select',
      description: 'Bahasa sapaan',
      isRequired: false,
      defaultValue: 'id',
      label: 'Bahasa',
      order: 2,
      config: {
        options: [
          { label: 'Indonesia', value: 'id' },
          { label: 'English', value: 'en' }
        ]
      }
    },
    {
      name: 'show_skills',
      type: 'boolean',
      description: 'Tampilkan daftar kemampuan',
      isRequired: false,
      defaultValue: false,
      label: 'Tampilkan Kemampuan',
      order: 3,
      config: {
        trueValues: ['ya', 'iya', 'boleh', 'lanjut', 'ok', 'oke', 'yes', 'show', 'tampilkan', 'lihat'],
        falseValues: ['tidak', 'nggak', 'gak', 'ga', 'no', 'jangan']
      }
    }
  ]
};

type GreetingInputType = 'greeting' | 'capability_request' | 'unknown';
type GreetingResponseKind = 'greeting' | 'capability_list' | 'identity' | 'fallback';

interface CapabilityOverview {
  agent: {
    name: string;
    description?: string | null;
  } | null;
  skills: Array<{
    name: string;
    description?: string | null;
    /** Bila skill butuh mode khusus (god mode), mis. trading_manager → "/trading manager". null = umum. */
    mode?: string | null;
  }>;
  mappedResources: Array<{
    intent: string;
    description: string;
    tools: Array<{ name: string; description?: string | null }>;
    knowledge: Array<{ title: string; description?: string | null }>;
  }>;
}

interface GreetingSkillResponse {
  kind: GreetingResponseKind;
  language: string;
  introduce?: {
    agentName?: string;
    agentDescription?: string | null;
    greeting?: string;
    userName?: string;
  };
  skills?: CapabilityOverview['skills'];
  capabilities?: CapabilityOverview['mappedResources'];
  recommendation: {
    messageHints: string[];
  };
  // Pendalaman proaktif (generik) — disuarakan via OfferGenerationStage.buildSkillRefineOffer.
  nextRefine?: {
    label: string;
    suggestedText: string;
    reason?: string;
    paramsPatch?: Record<string, unknown>;
  };
}

// ============================================================
// HANDLER IMPLEMENTATION
// ============================================================

export const handleGreeting: ApiHandlerFn = async (params, context: PipelineInput) => {
  const userName = (params?.name as string) || getDisplayNameFromInput(context);
  const language = (params?.language as string) || (context?.attributes?.language as string) || 'id';
  const showCapabilities = Boolean(params?.show_skills);
  const inputType = detectGreetingInput(context?.text || '');

  const overview = await getCapabilityOverview(context);

  // Capability listing = registry DINAMIS (skill/tool nyata yang tersedia) → tetap di greeting.
  if (showCapabilities || inputType === 'capability_request') {
    return buildCapabilityResponse(overview, language, context?.text);
  }

  const isFirstInteraction = checkFirstInteraction(context);

  // Catatan: identity ("siapa kamu", "apa kamu punya memory") TIDAK lagi ditangani greeting —
  // dijawab dari knowledge system (viper_system_identity) via perception+planner.

  if (inputType === 'unknown') {
    // Offer "tampilkan kemampuan" ditangani OfferGenerationStage (otoritas tunggal) dan
    // disuarakan via Allowed Offer di naturalization — greeting hanya menyampaikan konten.
    return buildSimpleResponse('fallback', language, overview, [
      language === 'id'
        ? 'Sampaikan dengan natural bahwa belum menangkap kebutuhan spesifik.'
        : 'Naturally convey that no specific request was understood.',
      ...(overview.agent?.name ? [language === 'id' ? `Nama agent: ${overview.agent.name}` : `Agent name: ${overview.agent.name}`] : [])
    ]);
  }

  return buildGreetingResponse({
    greetingType: getGreetingType(new Date()),
    userName,
    language,
    isFirstInteraction,
    skillsCount: overview.skills.length,
    agent: overview.agent
  });
};

// ============================================================
// HELPER FUNCTIONS
// ============================================================

function getGreetingType(date: Date): 'morning' | 'afternoon' | 'evening' | 'night' {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 15) return 'afternoon';
  if (hour >= 15 && hour < 19) return 'evening';
  return 'night';
}

function checkFirstInteraction(context: any): boolean {
  if (context?.attributes?.isFirstInteraction === true) {
    return true;
  }

  const chatHistory = context?.chat_history || context?.attributes?.chat_history;
  if (Array.isArray(chatHistory) && chatHistory.length > 0) {
    return false;
  }

  return true;
}

async function getCapabilityOverview(context?: PipelineInput): Promise<CapabilityOverview> {
  // Sertakan skill modeOnly (mis. Trading Manager) — JANGAN dibuang — supaya Viper sadar
  // & bisa MENEGASKAN kemampuannya saat ditanya "apa kamu bisa trading?". Ditandai `mode`.
  const skills = skillsRegistry
    .getAllSkills({ includeHidden: false })
    .filter(skill => skill.slug !== 'greeting')
    .map(skill => ({
      name: skill.name,
      description: skill.description || null,
      mode: skill.capabilities?.modeOnly
        ? (skill.capabilities?.requiredGodMode || 'mode khusus')
        : null
    }));

  const agent = context?.app_name
    ? await agentRepository.findBySlug(context.app_name)
    : null;
  const intents = await intentRepository.findAllActive({ agentId: agent?.id ?? null });

  const mappedResources = intents
    .filter(intent => !['greeting', 'utilities'].includes(intent.slug))
    .map(intent => ({
      intent: intent.name || formatDisplayName(intent.slug),
      description: intent.description || intent.name || intent.slug,
      tools: (intent.tools || [])
        .map((mapping: any) => mapping.tool)
        .filter(Boolean)
        .map((tool: any) => ({
          name: tool.name || formatDisplayName(tool.slug),
          description: tool.description || null
        })),
      knowledge: (intent.knowledge || [])
        .map((mapping: any) => mapping.knowledge)
        .filter(Boolean)
        .map((knowledge: any) => ({
          title: knowledge.title || formatDisplayName(knowledge.slug),
          description: knowledge.description || null
        }))
    }))
    .filter(item => item.tools.length > 0 || item.knowledge.length > 0);

  return {
    agent: agent
      ? {
          name: agent.name,
          description: agent.description
        }
      : null,
    skills,
    mappedResources
  };
}

function buildCapabilityResponse(
  overview: CapabilityOverview,
  language: string,
  query?: string
): GreetingSkillResponse {
  const id = language === 'id';
  const asked = extractAskedCapability(query);
  const modeSkills = overview.skills.filter(s => s.mode);

  const hints: string[] = [];

  // Pertanyaan SPESIFIK ("apa kamu bisa trading?") → jawab tegas & konkret, bukan daftar panjang.
  if (asked) {
    hints.push(
      id
        ? `User bertanya spesifik apakah kamu bisa "${asked}". Cari kemampuan yang COCOK di data (skills[].name/description & capabilities[]). Jika ADA: tegaskan jelas "Ya, saya bisa…" lalu jelaskan singkat & konkret kemampuan itu (jangan mendaftar semua kemampuan lain). Jika kemampuan itu butuh mode khusus (skills[].mode terisi), sebutkan cara mengaktifkannya. Jika TIDAK ada yang cocok, katakan jujur belum bisa dan tawarkan alternatif terdekat. JANGAN menjawab mengambang atau bilang "kebutuhanmu belum jelas".`
        : `The user specifically asks whether you can "${asked}". Find the MATCHING capability in the data (skills[].name/description & capabilities[]). If it exists: clearly affirm "Yes, I can…" and briefly, concretely explain it (do not list every other capability). If it needs a special mode (skills[].mode set), mention how to enable it. If nothing matches, honestly say you cannot yet and offer the closest alternative. Do NOT answer vaguely.`
    );
  } else {
    hints.push(
      id
        ? 'Tampilkan kemampuan dalam 3 bagian jika datanya ada: Skills internal, Tools operasional, dan Knowledge. Ambil tools/knowledge dari field capabilities[].tools dan capabilities[].knowledge. Gunakan nama yang mudah dipahami, jangan tampilkan slug internal.'
        : 'Show capabilities in 3 sections when available: internal skills, operational tools, and knowledge. Read tools/knowledge from capabilities[].tools and capabilities[].knowledge. Use understandable names, do not show internal slugs.'
    );
  }

  if (modeSkills.length) {
    hints.push(
      id
        ? `Catatan: beberapa kemampuan butuh mode khusus (lihat skills[].mode), mis. ${modeSkills.map(s => s.name).join(', ')} — tetap akui kemampuannya ada, dan sebutkan cara masuk modenya.`
        : `Note: some capabilities need a special mode (skills[].mode), e.g. ${modeSkills.map(s => s.name).join(', ')} — still acknowledge them and mention how to enter the mode.`
    );
  }

  hints.push(
    id
      ? 'Di akhir, sampaikan bahwa user bisa langsung menulis kebutuhannya.'
      : 'At the end, mention that the user can write their request directly.'
  );

  return {
    kind: 'capability_list',
    language,
    skills: overview.skills,
    capabilities: overview.mappedResources,
    recommendation: { messageHints: hints }
  };
}

/**
 * Ekstrak topik yang ditanyakan dari "apa kamu bisa <topik>" / "can you <topic>".
 * Return null untuk pertanyaan umum ("kamu bisa apa") agar dijawab sebagai daftar penuh.
 */
function extractAskedCapability(query?: string): string | null {
  if (!query) return null;
  const n = normalizeText(query);
  const m = n.match(/\b(bisa|dapat|mampu|can|could)\s+(?:you|viper\s+)?(.+)$/);
  const topic = m?.[2]?.trim();
  if (!topic || topic.length < 2) return null;
  if (/^(apa|apa saja|apa aja|ngapain|apapun|anything|what)$/.test(topic)) return null;
  return topic;
}

function buildSimpleResponse(
  kind: GreetingResponseKind,
  language: string,
  overview: CapabilityOverview,
  messageHints: string[]
): GreetingSkillResponse {
  return {
    kind,
    language,
    introduce: {
      agentName: overview.agent?.name,
      agentDescription: overview.agent?.description
    },
    recommendation: {
      messageHints
    },
    // Saat kebutuhan belum tertangkap, tawarkan daftar kemampuan (sama seperti greeting).
    ...(kind === 'fallback' ? { nextRefine: buildCapabilityRefine(language) } : {})
  };
}

function buildGreetingResponse(options: {
  greetingType: 'morning' | 'afternoon' | 'evening' | 'night';
  userName: string;
  language: string;
  isFirstInteraction: boolean;
  skillsCount: number;
  agent: CapabilityOverview['agent'];
}): GreetingSkillResponse {
  const { greetingType, userName, language, agent } = options;
  const firstName = userName && !['anonymous', 'guest'].includes(userName) ? userName.split(' ')[0] : undefined;

  const timeLabel = language === 'id'
    ? ({ morning: 'pagi', afternoon: 'siang', evening: 'sore', night: 'malam' })[greetingType]
    : greetingType;

  return {
    kind: 'greeting',
    language,
    introduce: {
      agentName: agent?.name,
      agentDescription: agent?.description,
      userName: firstName
    },
    recommendation: {
      messageHints: [
        language === 'id'
          ? `Waktu saat ini: ${timeLabel}. Buat sapaan natural sesuai waktu, variasikan ekspresi, jangan monoton.`
          : `Current time: ${timeLabel}. Create a natural greeting for this time, vary expressions.`,
        language === 'id'
          ? 'Untuk sapaan murni, jawab 1-2 kalimat saja. Jangan membuat daftar bernomor atau opsi sendiri. Jika sistem memberi Allowed Offer, akhiri dengan satu pertanyaan offer itu.'
          : 'For pure greetings, answer in 1-2 sentences only. Do not create numbered lists or your own options. If the system provides an Allowed Offer, end with that single offer question.',
        ...(firstName ? [language === 'id' ? `Sapa user dengan nama: ${firstName}` : `Address user by name: ${firstName}`] : []),
        ...(agent?.name ? [language === 'id' ? `Perkenalkan diri sebagai: ${agent.name}` : `Introduce yourself as: ${agent.name}`] : [])
      ]
    },
    nextRefine: buildCapabilityRefine(language)
  };
}

/** Pendalaman generik untuk greeting/fallback: tawarkan menampilkan daftar kemampuan. */
function buildCapabilityRefine(language: string) {
  const id = language === 'id';
  return {
    label: id ? 'Tampilkan kemampuan yang tersedia' : 'Show available capabilities',
    suggestedText: id ? 'Mau saya tampilkan hal-hal yang bisa saya bantu?' : 'Want me to show what I can help with?',
    reason: id ? 'User mungkin ingin tahu kemampuan yang tersedia.' : 'User may want to see available capabilities.',
    paramsPatch: { show_skills: true }
  };
}


/**
 * Klasifikasi maksud greeting. Tiga jalur EKSKLUSIF & berurutan:
 *   1) capability_request → user MEMINTA EKSPLISIT melihat kemampuan ("kamu bisa apa", "lihat fitur").
 *   2) greeting          → sapaan sosial murni / terima kasih / pamitan ("halo", "selamat pagi", "makasih").
 *   3) unknown           → tak tertangkap → fallback + tawaran offer kemampuan.
 *
 * PENTING: sapaan TIDAK boleh memicu capability dump. Bug lama: matchesCapabilityTrigger mencocokkan
 * query ke trigger greeting sendiri (yang isinya kata sapaan), sehingga "halo" → capability_request.
 * Capability listing tetap pakai registry DINAMIS; IDENTITY ("siapa kamu") dijawab knowledge viper_system.
 */
export function detectGreetingInput(query: string): GreetingInputType {
  const normalized = normalizeText(query);
  if (!normalized) return 'greeting';

  if (isCapabilityRequest(normalized)) return 'capability_request';
  if (isPureSocialGreeting(normalized)) return 'greeting';
  return 'unknown';
}

/** Permintaan EKSPLISIT melihat kemampuan/fitur (bukan sekadar menyebut kata "skill"). */
function isCapabilityRequest(normalized: string): boolean {
  return (
    /(kamu|anda|you).{0,20}(bisa apa|bisa ngapain|kemampuan|capabilit|skill|fitur)/.test(normalized) ||
    /(lihat|tampilkan|show|daftar).{0,20}(kemampuan|capabilit|skill|fitur)/.test(normalized) ||
    /^(bisa apa|kemampuanmu|capabilities|what can you do)$/.test(normalized) ||
    /(kemampuan lengkap|kemampuanmu|kemampuan kamu|kemampuan anda|fitur lengkap)/.test(normalized) ||
    /(bantu apa saja|apa saja yang bisa|bisa bantu apa|hal apa saja|fitur yang tersedia|layanan yang tersedia)/.test(normalized) ||
    // "apa kamu bisa trading", "apakah anda bisa export", "can you analyze data".
    /^(apa|apakah|bisakah|dapatkah)\s+(kamu|anda|kau|viper|lo|elu)\s+(bisa|dapat|mampu)\b/.test(normalized) ||
    /^(can|could)\s+(you|viper)\s+\w+/.test(normalized)
  );
}

/** Sapaan sosial murni: halo/pagi/apa kabar/terima kasih/pamitan — boleh diikuti kata kecil ("banyak","ya","viper"). */
function isPureSocialGreeting(normalized: string): boolean {
  const phrases = [
    'halo', 'hai', 'hei', 'hello', 'hi',
    'pagi', 'siang', 'sore', 'malam',
    'selamat pagi', 'selamat siang', 'selamat sore', 'selamat malam',
    'apa kabar', 'pa kabar', 'gimana kabar', 'how are you',
    'terima kasih', 'makasih', 'thanks', 'thank you', 'thx',
    'sampai jumpa', 'bye', 'good bye', 'dadah', 'see you',
    'oke makasih', 'ok makasih', 'oke', 'ok', 'sip'
  ];
  return phrases.some(phrase =>
    normalized === phrase || normalized.startsWith(`${phrase} `)
  );
}

function normalizeText(value: string): string {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ');
}

function formatDisplayName(slug: string): string {
  return slug
    .replace(/_/g, ' ')
    .split(' ')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// ============================================================
// DEFAULT EXPORT (for auto-discovery)
// ============================================================

export default {
  metadata: greetingSkill,
  handler: handleGreeting
} as InternalSkillModule;

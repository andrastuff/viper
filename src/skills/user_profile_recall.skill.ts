import type { PipelineInput } from '../types';
import type { ApiHandlerFn, InternalSkillMetadata, InternalSkillModule } from '../types/internal-skill.types';
import { userProfileRecallService } from '../services/user-profile-recall.service';

export const userProfileRecallSkill: InternalSkillMetadata = {
  name: 'User Profile Recall',
  slug: 'user_profile_recall',
  description: 'Membaca fakta dan preferensi yang tersimpan di profil user, seperti nama, email, bahasa, pasangan, atau preferensi laporan.',
  handlerKey: 'handleUserProfileRecall',
  version: '1.0.0',
  tags: ['profile', 'user', 'me', 'personal', 'preference', 'profil', 'saya'],
  category: 'memory',
  isHidden: false,
  capabilities: {
    actionTypes: ['profile_recall', 'user_profile_lookup', 'personal_fact_lookup'],
    outputFormats: ['summary', 'facts'],
    triggers: [
      'siapa saya',
      'siapa aku',
      'siapa diri saya',
      'who am i',
      'nama saya siapa',
      'siapa nama saya',
      'email saya apa',
      'apa email saya',
      'nomor saya apa',
      'company_id saya apa',
      'apakah anda tahu company_id saya',
      'siapa pacar saya',
      'siapa pasangan saya',
      'berapa lama saya pacaran',
      'musik favorit saya',
      'hobi saya apa',
      'hoby saya apa',
      'preferensi saya',
      'profil saya',
      'data saya',
      'what is my email',
      'who is my partner',
      'my profile'
    ],
    context: ['user_profile', 'personal_memory', 'profile_recall'],
    priority: 9,
    requiresData: false,
    examplesPositive: [
      'email saya apa',
      'siapa nama saya',
      'apa yang kamu tahu tentang profil saya',
      'siapa pasangan saya',
      'preferensi laporan saya apa'
    ],
    examplesNegative: [
      'bagaimana cara melihat daftar profile saya',
      'apa itu user profile memory',
      'apakah kamu menyimpan profil',
      'cara menghapus profil saya',
      'fitur profile memory itu apa'
    ],
    whenToUse: [
      'User meminta fakta personal atau preferensi yang tersimpan di profil dirinya.',
      'User menanyakan nama, email, pasangan, preferensi, atau data profil miliknya.',
      'User meminta ringkasan fakta profil yang Viper ketahui tentang dirinya.'
    ],
    whenNotToUse: [
      'User bertanya cara kerja atau cara mengelola profile memory.',
      'User bertanya kebijakan penyimpanan data profil.',
      'User meminta riwayat percakapan, bukan fakta profil.'
    ],
    requiredEvidence: [],
    riskLevel: 'read',
    candidatePolicy: {
      minConfidence: 0.35,
      stateful: true,
      directExecutionPolicy: 'planner_only',
      preferKnowledgeForHowTo: true,
      capabilityQuestionBehavior: 'prefer_knowledge'
    }
  },
  paramSchema: [
    {
      name: 'requested_key',
      type: 'string',
      description: 'Profile key yang ingin diambil jika user menyebutkan spesifik.',
      isRequired: false,
      label: 'Profile Key',
      order: 1
    }
  ]
};

export const handleUserProfileRecall: ApiHandlerFn = async (
  params: Record<string, any>,
  context?: PipelineInput
) => {
  if (!context?.user_id || !context?.app_name) {
    return {
      kind: 'user_profile_recall',
      success: false,
      summary: 'Saya tidak bisa membaca profil karena konteks user atau aplikasi tidak tersedia.',
      facts: []
    };
  }

  const requestedKeys = params.requested_key ? [String(params.requested_key)] : undefined;
  // C4: follow-up ekspansi ("apa lagi yang kamu tahu") → tampilkan SEMUA fakta profil.
  const showAll = params.__expand === true || params.show_all === true;
  const result = await userProfileRecallService.recall(context.user_id, context.app_name, {
    userText: context.text || '',
    requestedKeys,
    showAll
  });

  const facts = result.facts.map(fact => ({
    key: fact.profileKey,
    label: fact.valueLabel,
    value: fact.profileValue,
    confidence: fact.confidence,
    source: fact.source,
    validFrom: fact.validFrom,
    validTo: fact.validTo
  }));
  const answerable = result.answerable && facts.length > 0;

  return {
    kind: 'user_profile_recall',
    success: result.found,
    answerable,
    summary: userProfileRecallService.format(result),
    facts,
    missingReason: result.missingReason,
    // Panduan penyajian generik → dinaturalisasi LLM secara natural & bervariasi,
    // bukan template kaku. Mencegah "Name Anda adalah ..." dan jawaban robotik.
    recommendation: {
      messageHints: answerable
        ? [
            'Jawab natural, hangat, dan ramah berdasarkan facts. JANGAN tampilkan key mentah seperti "name" atau "contact.email" — gunakan bahasa manusia.',
            'Jika user bertanya "kok tahu" / "dari mana tahu", jelaskan singkat bahwa informasi ini pernah user berikan/simpan (lihat field source).',
            'Variasikan kalimat sesuai pertanyaan; jangan memakai kalimat template yang sama berulang.',
            // C4: exhaustion — saat show-all, tegaskan ini SELURUH yang tersimpan (gali sampai puas).
            ...(showAll
              ? ['Ini adalah SELURUH profil yang tersimpan. Sampaikan semua facts secara ringkas, lalu tegaskan dengan jujur bahwa itulah semua yang kamu tahu tentang user sejauh ini.']
              : [])
          ]
        : [
            // C4: show-all tapi kosong → jujur tidak ada (selain mungkin yang sudah disebut).
            showAll
              ? 'Sampaikan dengan jujur bahwa sejauh ini tidak ada (atau hanya sedikit) data profil yang tersimpan. JANGAN mengarang.'
              : 'Sampaikan dengan sopan bahwa data profil tersebut belum tersimpan. JANGAN mengarang nilai apa pun.',
            'Tawarkan user untuk memberitahukan informasinya bila ingin disimpan.'
          ]
    }
  };
};

export default {
  metadata: userProfileRecallSkill,
  handler: handleUserProfileRecall
} as InternalSkillModule;

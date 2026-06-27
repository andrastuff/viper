// ============================================================
// MEMORY RECALL SKILL
// ============================================================
// Retrieves grounded episodic memory when user asks about prior context.
// ============================================================

import type { PipelineInput } from '../types';
import type { ApiHandlerFn, InternalSkillMetadata, InternalSkillModule } from '../types/internal-skill.types';
import { memoryRecallService } from '../services/memories/memory-recall.service';

export const memoryRecallSkill: InternalSkillMetadata = {
  name: 'Memory Recall',
  slug: 'memory_recall',
  description: 'Memory untuk mengingat riwayat percakapan atau pertanyaan apa yang user tanyakan sebelumnya',
  handlerKey: 'handleMemoryRecall',
  version: '1.0.0',
  tags: ['memory', 'recall', 'history', 'conversation', 'context', 'riwayat'],
  category: 'memory',
  isHidden: false,
  capabilities: {
    actionTypes: ['recall', 'history', 'context_lookup'],
    outputFormats: ['summary', 'timeline', 'memory_items'],
    triggers: [
      'apa yang saya tanyakan',
      'apa yang saya perintahkan',
      'yang saya perintahkan',
      'jalankan ulang task lama',
      'jalankan ulang tugas lama',
      'coba jalankan ulang',
      'run ulang task',
      'task lama',
      'tugas lama',
      'perintah saya',
      'yang saya minta',
      'saya tanya apa',
      'apa yang saya bahas',
      'saya bahas apa',
      'kemarin saya',
      'tadi saya',
      'sebelumnya saya',
      'riwayat',
      'history',
      'ingat',
      'pernah dibahas',
      'topik terakhir',
      'tanyakan',
      'bahas',
      'isi memory',
      'isi ingatan',
      'isi memori',
      'apa yang diingat',
      'apa yang disimpan',
      'memory anda',
      'ingatan anda',
      'memori anda'
    ],
    context: ['memory_retrieval', 'conversation_history'],
    priority: 9,
    requiresData: false,
    examplesPositive: [
      'apa yang saya tanyakan hari ini',
      'kemarin saya tanya apa',
      'apa yang saya bahas tadi',
      'lihat riwayat percakapan saya',
      'apakah kemarin saya bertanya tentang cuaca',
      'jalankan ulang task lama',
      'coba jalankan ulang yang saya perintahkan hari ini'
    ],
    examplesNegative: [
      'apa kamu punya memory',
      'bagaimana cara kerja memory viper',
      'saya ingin melihat memory bagaimana caranya',
      'jelaskan episodic memory',
      'apa itu working memory'
    ],
    whenToUse: [
      'User meminta isi riwayat percakapan, pertanyaan, atau perintah sebelumnya.',
      'User menanyakan apakah topik tertentu pernah dibahas pada waktu lalu.',
      'User memakai rujukan waktu seperti tadi, kemarin, hari ini, atau sebelumnya untuk recall percakapan.'
    ],
    whenNotToUse: [
      'User bertanya cara kerja sistem memory Viper.',
      'User bertanya apakah Viper memiliki memory atau kebijakan penyimpanan.',
      'User bertanya cara melihat, mengelola, atau menghapus memory.'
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
      name: 'recall_mode',
      type: 'select',
      description: 'Mode recall: auto, recent, date, range, intent',
      isRequired: false,
      defaultValue: 'auto',
      label: 'Mode Recall',
      order: 1,
      config: {
        options: [
          { label: 'Auto', value: 'auto' },
          { label: 'Recent', value: 'recent' },
          { label: 'Date', value: 'date' },
          { label: 'Range', value: 'range' },
          { label: 'Intent', value: 'intent' }
        ]
      }
    },
    {
      name: 'date',
      type: 'string',
      description: 'Tanggal spesifik untuk recall, format YYYY-MM-DD',
      isRequired: false,
      label: 'Tanggal',
      order: 2
    },
    {
      name: 'start_date',
      type: 'string',
      description: 'Awal rentang tanggal, format YYYY-MM-DD',
      isRequired: false,
      label: 'Tanggal Mulai',
      order: 3
    },
    {
      name: 'end_date',
      type: 'string',
      description: 'Akhir rentang tanggal, format YYYY-MM-DD',
      isRequired: false,
      label: 'Tanggal Akhir',
      order: 4
    },
    {
      name: 'limit',
      type: 'number',
      description: 'Jumlah memory item maksimal',
      isRequired: false,
      defaultValue: 8,
      label: 'Limit',
      config: {
        options: [
          { label: 'Auto', value: '8' },
          { label: '10', value: '10' },
          { label: '12', value: '12' },
        ]
      },
      order: 5
    },
  ]
};

export const handleMemoryRecall: ApiHandlerFn = async (
  params: Record<string, any>,
  context?: PipelineInput
) => {
  if (!context?.user_id || !context?.app_name) {
    return {
      kind: 'memory_recall',
      query: context?.text || params.query || '',
      source: 'episodic_memory',
      items: [],
      summary: 'Saya tidak bisa membaca memory karena konteks user atau aplikasi tidak tersedia.',
      isEmpty: true,
      metadata: {
        itemCount: 0,
        mode: 'recent'
      }
    };
  }

  // C4: follow-up ekspansi ("apa lagi yang saya tanyakan") → perluas cakupan recall.
  const expandParams = params.__expand === true
    ? { ...params, recall_mode: 'recent', limit: Math.max(Number(params.limit) || 0, 12) }
    : params;

  const result: any = await memoryRecallService.recall({
    userId: context.user_id,
    appName: context.app_name,
    query: context.text || params.query || '',
    params: expandParams,
    timezone: context.attributes?.timezone as string | undefined
  });

  // P3: pendalaman proaktif. Kalau hasil tidak kosong dan belum dalam mode 'recent'
  // (lihat semua), tawarkan untuk menampilkan lebih banyak. Menerima offer ini sekaligus
  // memenuhi "tampilkan semua" tanpa parsing teks — Viper yang proaktif menawarkan.
  if (result && typeof result === 'object' && !result.isEmpty && result.metadata?.hasMore === true) {
    result.nextRefine = {
      label: 'Tampilkan riwayat lain',
      suggestedText: 'Mau saya tampilkan riwayat lain yang belum terlihat?',
      reason: 'Masih ada riwayat lain yang bisa ditampilkan.',
      paramsPatch: {
        __expand: true,
        recall_mode: 'recent',
        limit: 12,
        excludeKeys: result.metadata.excludeKeys || []
      }
    };
  }

  return result;
};

export default {
  metadata: memoryRecallSkill,
  handler: handleMemoryRecall
} as InternalSkillModule;

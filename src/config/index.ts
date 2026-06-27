import type { OllamaConfig } from '../types'
import 'dotenv/config'
export type LlmProvider = 'openAi' | 'ollama'

export function normalizeLlmProvider(provider?: string | null): LlmProvider {
  const normalized = String(provider || '').trim().toLowerCase()
  if (['openai', 'open_ai', 'open-ai', 'qwen', 'alibaba', 'dashscope'].includes(normalized)) {
    return 'openAi'
  }
  return 'ollama'
}

export function isOpenAiProvider(provider?: string | null): boolean {
  return normalizeLlmProvider(provider) === 'openAi'
}
// ============================================================
// App Config — baca dari env, fallback ke default
// ============================================================

export const config = {
  // Default provider: 'openAi' atau 'ollama'. Alias lama qwen/alibaba/dashscope/openai dinormalisasi ke openAi.
  default: {
    provider: normalizeLlmProvider(process.env.DEFAULT_PROVIDER),
    numPredict: parseInt(process.env.DEFAULT_NUM_PREDICTIONS ?? '512'),
    temperature: parseFloat(process.env.DEFAULT_TEMPERATURE ?? '0.6'),
    systemPrompt: process.env.DEFAULT_SYSTEM_PROMPT ?? 'Kamu adalah asisten profesional milik pengguna',
  },
  
  server: {
    port: parseInt(process.env.PORT ?? '3000'),
    host: process.env.HOST ?? '0.0.0.0',
    env:  process.env.NODE_ENV ?? 'development',
  },

  db: {
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: parseInt(process.env.DB_PORT ?? '5432'),
    user: process.env.DB_USER ?? 'postgres',
    pass: process.env.DB_PASS ?? 'postgres',
    name: process.env.DB_NAME ?? 'ai_intent',
    ssl:  process.env.DB_SSL === 'true',
  },

  ollama: {
    baseUrl:    process.env.OLLAMA_BASE_URL    ?? 'http://localhost:11434',
    baseUrlRaw:    process.env.OLLAMA_BASE_URL_RAW    ?? 'http://localhost:11434',
    embedModel: process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text',
    llmModel:   process.env.OLLAMA_LLM_MODEL   ?? 'qwen2.5:1.5b',
    toolCallingModel: process.env.OLLAMA_TOOL_CALLING_MODEL ?? 'functiongemma:latest',
    naturalModel: process.env.OLLAMA_NATURAL_MODEL ?? 'qwen2.5:1.5b',
  } satisfies OllamaConfig,

  alibaba: {
    apiKey: process.env.DASHSCOPE_API_KEY ?? "",
    baseUrl: process.env.DASHSCOPE_BASE_URL ?? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    llmModel: process.env.DASHSCOPE_LLM_MODEL ?? "qwen3-8b",  // atau qwen-plus, qwen-max, qwen3-8b
    naturalModel: process.env.DASHSCOPE_NATURAL_MODEL || "qwen3-8b",
    embedModel: process.env.DASHSCOPE_EMBED_MODEL ?? "text-embedding-v3",  // atau text-embedding-v2
  },

  vectorDb: {
    url:        process.env.CHROMA_URL        ?? 'http://localhost:8000',
    collection: process.env.CHROMA_COLLECTION ?? 'intents',
  },

  intent: {
    similarityThreshold: parseFloat(process.env.INTENT_SIMILARITY_THRESHOLD ?? '0.75'),
    topK:                parseInt(process.env.INTENT_TOP_K ?? '3'),
  },
  
  intentDecision: {
    confidentThreshold: parseFloat(process.env.INTENT_CONFIDENT_THRESHOLD ?? '0.75'),
    clarifyThreshold:   parseFloat(process.env.INTENT_CLARIFY_THRESHOLD   ?? '0.55'),
  },

  slotFilling: {
    maxRetry: parseInt(process.env.SLOT_FILLING_MAX_RETRY ?? '2'),
  },

  externalApis: {
    weather: {
      key: process.env.WEATHER_API_KEY ?? '',
      url: process.env.WEATHER_API_URL ?? 'https://api.openweathermap.org/data/2.5',
    },
  },
  
  cache: {
    disableRedis: false,
    enableEmbeddingCache: true,  // Bisa dimatikan untuk development
    embeddingTTL: 3600,          // 1 hour
    maxCacheSize: 1000           // Maximum entries
  },

  redis: {
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT ?? '6379'),
  },

  rabbitmq: {
    url: process.env.RABBITMQ_URL ?? 'amqp://localhost',
  },

  minio: {
    endPoint: process.env.MINIO_ENDPOINT ?? 'localhost',
    port: parseInt(process.env.MINIO_PORT ?? '9000'),
    useSSL: process.env.MINIO_USE_SSL === 'true',
    accessKey: process.env.MINIO_ACCESS_KEY ?? '',
    secretKey: process.env.MINIO_SECRET_KEY ?? '',
    bucket: process.env.MINIO_BUCKET ?? 'uploads',
    enabled: process.env.MINIO_ENABLED !== 'false',
    // C-009 FIX: Public URL for accessing uploaded files (e.g., https://apis3.hrms.duluin.com)
    publicUrl: process.env.MINIO_PUBLIC_URL ?? '',  // Override default MinIO URL
  },

  storage: {
    uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  },

  memory: {
    maxRowMemoryPerUser: parseInt(process.env.MAX_SLOTS_PER_USER ?? '100'),
  },

  understanding: {
    // SATU flag yang jelas: VIPER_UNDERSTANDING_LLM=true → pakai LLM low-reasoner (presisi, ada cost);
    // =false → murni deterministik (baseline tanpa LLM). Default ON. Continuation follow-up ambigu
    // ("kalau kemarin"/"kalau besok") butuh LLM=true; tanpa LLM presisinya turun (~7/10 di kalibrasi).
    llm: process.env.VIPER_UNDERSTANDING_LLM !== 'false',
    // Model khusus low-reasoner (kecil/cepat) agar tak timeout di critical path. Kosong = pakai model utama.
    model: process.env.VIPER_UNDERSTANDING_MODEL || '',
  },

  brain: {
    // Model untuk eksekusi skill yang butuh reasoning lebih dalam. Kosong = pakai model utama.
    model: process.env.VIPER_BRAIN_MODEL || '',
  } 

} as const

export type AppConfig = typeof config

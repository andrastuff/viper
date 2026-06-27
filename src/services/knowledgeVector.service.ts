import { ChromaClient, Collection, IncludeEnum } from 'chromadb'
import { config } from '../config'
import { ollamaService } from './llm/ollamaRaw.service'

class KnowledgeVectorService {
  private client: ChromaClient
  private collection: Collection | null = null

  constructor() {
    this.client = new ChromaClient({ path: config.vectorDb.url })
  }

  // ============================================================
  // TEXT NORMALIZATION
  // ============================================================
  private normalize(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/\s+/g, ' ')
  }

  // ============================================================
  // INIT COLLECTION
  // ============================================================
  async init(): Promise<void> {
    this.collection = await this.client.getOrCreateCollection({
      name: 'ai_knowledge_chunks',
      metadata: { 'hnsw:space': 'cosine' },
    })
  }

  private ensureCollection(): Collection {
    if (!this.collection) {
      throw new Error('Knowledge VectorDB not initialized')
    }
    return this.collection
  }

  // ============================================================
  // CREATE / INDEX CHUNKS
  // dipanggil setelah chunk disimpan ke Postgres
  // ============================================================
  async indexChunks(chunks: {
    id: string
    content: string
    agentId: string
    knowledgeId: string
    sourceId: string
  }[]): Promise<void> {
    const col = this.ensureCollection()

    if (!chunks.length) return

    const texts = chunks.map(c => this.normalize(c.content))

    let embeddings: number[][]
    try {
      embeddings = await ollamaService.embedBatch(texts)
    } catch (err) {
      console.error('[KnowledgeVector] embedBatch failed, trying sequential fallback:', err)
      // Fallback: embed one-by-one
      embeddings = []
      for (const text of texts) {
        try {
          const emb = await ollamaService.embed(text)
          embeddings.push(emb)
        } catch (e) {
          console.error('[KnowledgeVector] single embed failed for chunk, skipping:', e)
          embeddings.push(new Array(1024).fill(0)) // zero vector placeholder
        }
      }
    }

    if (embeddings.length !== chunks.length) {
      throw new Error(`Embedding count mismatch: ${embeddings.length} vs ${chunks.length} chunks`)
    }

    await col.add({
      ids: chunks.map(c => c.id),
      embeddings,
      documents: texts,
      metadatas: chunks.map(c => ({
        agentId: c.agentId,
        knowledgeId: c.knowledgeId,
        sourceId: c.sourceId,
        chunkId: c.id,
      })),
    })
  }

  // ============================================================
  // READ / SEARCH (RAG RETRIEVAL)
  // ============================================================
  async search(
    queryEmbedding: number[],
    agentId: string,
    topK = 5
  ) {
    const col = this.ensureCollection()

    const res = await col.query({
      queryEmbeddings: [queryEmbedding],
      nResults: topK,
      include: [
        IncludeEnum.Documents,
        IncludeEnum.Metadatas,
        IncludeEnum.Distances,
      ],
      where: { agentId },
    })

    if (!res.documents?.[0]) return []

    const results = []

    for (let i = 0; i < res.documents[0].length; i++) {
      const distance = res.distances?.[0]?.[i] ?? 1
      const score = 1 - distance

      results.push({
        content: res.documents[0][i],
        metadata: res.metadatas?.[0]?.[i],
        score,
      })
    }

    return results.sort((a, b) => b.score - a.score)
  }

  // ============================================================
  // SCOPED SEARCH (planner-selected knowledge)
  // ============================================================
  async searchKnowledgeChunks(params: {
    embedding: number[]
    knowledgeIds: string[]
    topK?: number
  }) {
    const { embedding, knowledgeIds, topK = 5 } = params

    const col = this.ensureCollection()

    if (!knowledgeIds.length) return []

    const res = await col.query({
      queryEmbeddings: [embedding],
      nResults: topK,
      include: [
        IncludeEnum.Documents,
        IncludeEnum.Metadatas,
        IncludeEnum.Distances,
      ],
      where: {
        knowledgeId: { "$in": knowledgeIds },
      },
    })

    if (!res.documents?.[0]) return []

    const results = []

    for (let i = 0; i < res.documents[0].length; i++) {
      const distance = res.distances?.[0]?.[i] ?? 1
      const score = 1 - distance

      results.push({
        content: res.documents[0][i],
        metadata: res.metadatas?.[0]?.[i],
        score,
      })
    }

    return results.sort((a, b) => b.score - a.score)
  }

  // ============================================================
  // UPDATE (re-embed single chunk)
  // ============================================================
  async updateChunk(
    chunkId: string,
    newContent: string,
    meta: {
      agentId: string
      knowledgeId: string
      sourceId: string
    }
  ) {
    const col = this.ensureCollection()

    const text = this.normalize(newContent)
    const embedding = await ollamaService.embed(text)

    await col.upsert({
      ids: [chunkId],
      embeddings: [embedding],
      documents: [text],
      metadatas: [{
        ...meta,
        chunkId,
      }],
    })
  }

  // ============================================================
  // DELETE SINGLE CHUNK
  // ============================================================
  async deleteChunk(chunkId: string): Promise<void> {
    const col = this.ensureCollection()
    await col.delete({ ids: [chunkId] })
  }

  // ============================================================
  // DELETE BY KNOWLEDGE (when article removed)
  // ============================================================
  async deleteByKnowledge(knowledgeId: string): Promise<void> {
    const col = this.ensureCollection()
    await col.delete({
      where: { knowledgeId },
    })
  }

  // ============================================================
  // CHECK MISSING EMBEDDINGS
  // Uses query() with dummy embedding — more reliable than get() + where
  // ============================================================
  async getMissingKnowledgeIds(knowledgeIds: string[]): Promise<string[]> {
    if (!knowledgeIds.length) return []
    const col = this.ensureCollection()

    try {
      // Use query() with a zero-vector to trigger metadata filtering properly
      const dummyEmbedding = new Array(1024).fill(0)
      const res = await col.query({
        queryEmbeddings: [dummyEmbedding],
        nResults: Math.min(knowledgeIds.length * 10, 1000),
        include: [IncludeEnum.Metadatas],
        where: {
          knowledgeId: { "$in": knowledgeIds },
        },
      })

      const foundIds = new Set<string>()
      if (res.metadatas?.[0]) {
        for (const meta of res.metadatas[0]) {
          const m = meta as any
          if (m?.knowledgeId) foundIds.add(m.knowledgeId)
        }
      }

      console.log(`[KnowledgeVector] getMissingKnowledgeIds: ${knowledgeIds.length} total, ${foundIds.size} found in Chroma`)
      return knowledgeIds.filter(id => !foundIds.has(id))
    } catch (err) {
      console.error('[KnowledgeVector] getMissingKnowledgeIds failed:', err)
      // Fallback: mark all as missing if Chroma query fails
      return [...knowledgeIds]
    }
  }

  // ============================================================
  // QUESTION-SIGNAL KNOWLEDGE DISCOVERY
  // Searches ALL knowledge chunks for an agent, deduplicates by
  // knowledgeId, and returns the top-scoring unique knowledges.
  // Used by the planner to augment routing-example-based candidates
  // when perception detects a question/information-seeking frame.
  // ============================================================
  async searchUniqueKnowledges(params: {
    query: string
    agentId: string
    topK?: number
    minScore?: number
  }): Promise<{ knowledgeId: string; score: number }[]> {
    const { query, agentId, topK = 5, minScore = 0.40 } = params

    const embedding = await ollamaService.embed(this.normalize(query))
    const chunks = await this.search(embedding, agentId, topK * 4)

    // Deduplicate: keep best score per knowledgeId
    const best = new Map<string, number>()
    for (const chunk of chunks) {
      const kid = (chunk.metadata as any)?.knowledgeId as string | undefined
      if (!kid) continue
      if (chunk.score < minScore) continue
      const prev = best.get(kid) ?? 0
      if (chunk.score > prev) best.set(kid, chunk.score)
    }

    return [...best.entries()]
      .map(([knowledgeId, score]) => ({ knowledgeId, score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
  }

  // ============================================================
  // RESET COLLECTION
  // ============================================================
  async resetCollection(): Promise<void> {
    await this.client.deleteCollection({
      name: 'ai_knowledge_chunks',
    })
    this.collection = null
    await this.init()
  }

  // ============================================================
  // HEALTH CHECK
  // ============================================================
  async isHealthy(): Promise<boolean> {
    try {
      await this.client.heartbeat()
      return true
    } catch {
      return false
    }
  }
}

export const knowledgeVectorService = new KnowledgeVectorService()
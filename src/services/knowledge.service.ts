// services/knowledge.service.ts
import { Op } from 'sequelize'
import { knowledgeRepository } from '../repositories/knowledge.repository'
import { knowledgeSourceRepository } from '../repositories/knowledgeSource.repository'
import { routingExampleRepository } from '../repositories/routing-example.repository'
import { routingExampleService } from './routing-example.service'
import { knowledgeVectorService } from './knowledgeVector.service'
import { knowledgeIngestionService } from './knowledgeIngestion.service'
import { vectorService } from './llm/vector.service'
import { getPaginatedDataOffset } from '../utils/get-paginated-data-offset'
import { KnowledgeModel, IntentKnowledgeMappingModel, KnowledgeSourceModel, IntentModel } from '../database/models'
import { rabbitmqService } from './rabbitmq.service'
import { QUEUE_KNOWLEDGE_INGEST } from '../types/queue'
import type { Knowledge } from '../types'

type CreateKnowledgeDTO = {
  slug: string
  title: string
  description?: string
  type?: 'faq' | 'article' | 'policy'
  intentId?: string
  routingExamples?: Array<{ text: string; language?: string }>
}

type UpdateKnowledgeDTO = {
  title?: string
  description?: string
  type?: 'faq' | 'article' | 'policy'
  isActive?: boolean
  routingExamples?: Array<{ text: string; language?: string }>
}

type ListKnowledgeQuery = {
  page?: number
  limit?: number
  sort?: string
  order?: 'ASC' | 'DESC'
  search?: string
  isActive?: boolean
  type?: 'faq' | 'article' | 'policy'
  intentId?: string
}

class KnowledgeService {

  // =========================================================
  // CREATE KNOWLEDGE (DOCUMENT CONTAINER)
  // =========================================================
  async create(dto: CreateKnowledgeDTO): Promise<Knowledge> {
    const existing = await knowledgeRepository.findBySlug(dto.slug)
    if (existing) {
      throw new Error('Knowledge slug already exists')
    }

    const created = await knowledgeRepository.create({
      slug: dto.slug,
      title: dto.title,
      description: dto.description ?? '',
      type: dto.type ?? 'article'
    })

    if (dto.intentId) {
      await IntentKnowledgeMappingModel.create({
        intentId: dto.intentId,
        knowledgeId: created.id,
      })
    }

    if (dto.routingExamples && dto.routingExamples.length > 0) {
      const validExamples = dto.routingExamples.filter(e => e.text.trim())
      if (validExamples.length > 0) {
        await this.indexRoutingExamples(created.slug, created.id, validExamples, dto.intentId)
      }
    }

    return created
  }

  // =========================================================
  // LIST KNOWLEDGE (PAGINATED)
  // =========================================================
  async list(query: ListKnowledgeQuery = {}) {
    const {
      page = 1,
      limit = 10,
      sort = 'createdAt',
      order = 'DESC',
      search,
      isActive,
      type,
      intentId,
    } = query

    const where: any = {}

    if (isActive !== undefined) {
      where.isActive = isActive
    }

    if (type) {
      where.type = type
    }

    if (search) {
      where[Op.or] = [
        { title: { [Op.iLike]: `%${search}%` } },
        { slug: { [Op.iLike]: `%${search}%` } },
        { description: { [Op.iLike]: `%${search}%` } },
      ]
    }

    const include: any[] = []

    if (intentId) {
      include.push({
        association: 'intentMappings',
        where: { intentId },
        required: true,
        attributes: [],
      })
    }

    return getPaginatedDataOffset(KnowledgeModel, {
      where,
      page,
      limit,
      sort,
      order,
      include,
    })
  }

  // =========================================================
  // GET DETAIL BY ID
  // =========================================================
  async detail(id: string): Promise<Knowledge & { routingExamples?: any[] }> {
    const knowledge = await knowledgeRepository.findById(id)
    if (!knowledge) {
      throw new Error('Knowledge not found')
    }

    // Fetch routing examples linked to this knowledge (by slug as targetKey)
    const routingExamples = await routingExampleRepository.findByKnowledgeSlug(knowledge.slug)

    return {
      ...knowledge,
      routingExamples,
    }
  }

  // =========================================================
  // UPDATE METADATA
  // =========================================================
  async update(id: string, dto: UpdateKnowledgeDTO): Promise<void> {
    const existing = await knowledgeRepository.findById(id)
    if (!existing) {
      throw new Error('Knowledge not found')
    }

    const { routingExamples, ...metadataFields } = dto
    await knowledgeRepository.update(id, metadataFields)

    if (routingExamples !== undefined) {
      await vectorService.deleteByTargetKey('knowledge', existing.slug)
      await routingExampleRepository.deleteByKnowledgeSlug(existing.slug)

      const validExamples = routingExamples.filter(ex => ex.text.trim())
      if (validExamples.length > 0) {
        // Look up intent mapping to get real intent context
        const mapping = await IntentKnowledgeMappingModel.findOne({ where: { knowledgeId: id } })
        await this.indexRoutingExamples(existing.slug, id, validExamples, mapping?.intentId)
      }
    }
  }

  // =========================================================
  // SOFT DELETE / DEACTIVATE
  // =========================================================
  async deactivate(id: string): Promise<void> {
    const existing = await knowledgeRepository.findById(id)
    if (!existing) {
      throw new Error('Knowledge not found')
    }

    await knowledgeRepository.update(id, { isActive: false })
  }

  // =========================================================
  // GET MISSING EMBEDDINGS
  // Returns active knowledge that have no vectors in ChromaDB
  // Optionally scoped to an intent
  // =========================================================
  async getMissingEmbeddings(intentId?: string): Promise<Knowledge[]> {
    const all = await knowledgeRepository.findAllActive()

    let scoped = all
    if (intentId) {
      const ids = await knowledgeRepository.findKnowledgeIdsByIntent(intentId)
      const idSet = new Set(ids)
      scoped = all.filter(k => idSet.has(k.id))
    }

    // Exclude knowledge that is currently ingesting — it will appear in ChromaDB soon
    scoped = scoped.filter(k => k.ingestionStatus !== 'processing')

    if (!scoped.length) return []

    const missingIds = await knowledgeVectorService.getMissingKnowledgeIds(scoped.map(k => k.id))
    const missingSet = new Set(missingIds)
    return scoped.filter(k => missingSet.has(k.id))
  }

  // =========================================================
  // REINGEST — force re-ingest all sources of a knowledge
  // Resets source.status to 'pending' then queues ingestion
  // =========================================================
  async reingest(id: string): Promise<void> {
    const knowledge = await knowledgeRepository.findById(id)
    if (!knowledge) throw new Error('Knowledge not found')

    const sources = await knowledgeSourceRepository.findByKnowledgeId(id)
    if (!sources.length) throw new Error('No sources found for this knowledge')

    // Reset source status so startup guard doesn't skip them
    await KnowledgeSourceModel.update(
      { status: 'pending' },
      { where: { knowledgeId: id } }
    )

    await knowledgeRepository.updateStatus(id, 'processing')

    for (const source of sources) {
      await this.dispatchIngestion(source.id)
    }
  }

  // =========================================================
  // INDEX ROUTING EXAMPLES under the REAL intent slug
  // so planner can match intent → intent.knowledge → candidate
  // =========================================================
  private async indexRoutingExamples(
    knowledgeSlug: string,
    knowledgeId: string,
    examples: Array<{ text: string; language?: string }>,
    intentId?: string | null
  ): Promise<void> {
    let intentContext: { intentId?: string | null; intentSlug?: string; intentName?: string; agentId?: string | null } = {}

    if (intentId) {
      const intent = await IntentModel.findByPk(intentId)
      if (intent) {
        intentContext = {
          intentId: intent.id,
          intentSlug: (intent as any).slug,
          intentName: (intent as any).name,
          agentId: (intent as any).agentId ?? null,
        }
      }
    }

    await routingExampleService.createAndIndex(
      examples.map(e => ({
        text: e.text,
        language: e.language ?? 'id',
        targetType: 'knowledge' as const,
        targetId: knowledgeId,
        targetKey: knowledgeSlug,
        agentId: intentContext.agentId ?? null,
      })),
      intentContext
    )
  }

  private async dispatchIngestion(sourceId: string): Promise<void> {
    try {
      const channel = await rabbitmqService.getChannel()
      await channel.assertQueue(QUEUE_KNOWLEDGE_INGEST, { durable: true })
      channel.sendToQueue(
        QUEUE_KNOWLEDGE_INGEST,
        Buffer.from(JSON.stringify({ sourceId })),
        { persistent: true }
      )
      console.log('[Knowledge] job queued to RabbitMQ:', sourceId)
    } catch (err) {
      console.warn('[Knowledge] RabbitMQ unavailable, running ingestion directly')
      knowledgeIngestionService.ingestSource(sourceId).catch(e => {
        console.error('[Knowledge] direct ingestion failed:', e)
      })
    }
  }
}

export const knowledgeService = new KnowledgeService()
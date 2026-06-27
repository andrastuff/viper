import RoutingExampleModel from '../database/models/routing-example.model'
import type { RoutingExample } from '../types'

const CACHE_TTL_MS = 60 * 1000

class RoutingExampleRepository {
  private cache = new Map<string, { rows: RoutingExample[]; expiresAt: number }>()

  async findEnabledByAgent(agentId: string): Promise<RoutingExample[]> {
    const cacheKey = `enabled:${agentId}`
    const cached = this.cache.get(cacheKey)
    if (cached && Date.now() < cached.expiresAt) {
      return cached.rows
    }

    const rows = await RoutingExampleModel.findAll({
      where: {
        enabled: true,
        agentId,
      },
      order: [['createdAt', 'ASC']],
    })

    const mapped = rows.map(row => this.toRoutingExample(row))
    this.cache.set(cacheKey, { rows: mapped, expiresAt: Date.now() + CACHE_TTL_MS })
    return mapped
  }

  async findPositiveByAgent(agentId: string): Promise<RoutingExample[]> {
    const rows = await this.findEnabledByAgent(agentId)
    return rows.filter(row => row.exampleType === 'positive')
  }

  async findByTarget(
    agentId: string,
    targetType: 'tool' | 'knowledge',
    targetKey: string
  ): Promise<RoutingExample[]> {
    const rows = await this.findEnabledByAgent(agentId)
    return rows.filter(row => row.targetType === targetType && row.targetKey === targetKey)
  }

  async deleteByToolSlug(slug: string): Promise<number> {
    const count = await RoutingExampleModel.destroy({
      where: { targetType: 'tool', targetKey: slug },
    })
    this.clearCache()
    return count
  }

  async deleteByKnowledgeSlug(slug: string): Promise<number> {
    const count = await RoutingExampleModel.destroy({
      where: { targetType: 'knowledge', targetKey: slug },
    })
    this.clearCache()
    return count
  }

  async findByToolSlug(slug: string): Promise<RoutingExample[]> {
    const rows = await RoutingExampleModel.findAll({
      where: { targetType: 'tool', targetKey: slug, enabled: true },
      order: [['createdAt', 'ASC']],
    })
    return rows.map(row => this.toRoutingExample(row))
  }

  async findByKnowledgeSlug(slug: string): Promise<RoutingExample[]> {
    const rows = await RoutingExampleModel.findAll({
      where: { targetType: 'knowledge', targetKey: slug, enabled: true },
      order: [['createdAt', 'ASC']],
    })
    return rows.map(row => this.toRoutingExample(row))
  }

  clearCache(): void {
    this.cache.clear()
  }

  // =========================================================
  // CREATE
  // =========================================================
  async create(data: {
    agentId?: string | null
    intentId?: string | null
    targetType: 'tool' | 'knowledge'
    targetId?: string | null
    targetKey?: string | null
    exampleType?: 'positive' | 'negative' | 'continuation' | 'clarification' | 'slot_value'
    text: string
    language?: string
    weight?: number
    enabled?: boolean
    metadata?: Record<string, any> | null
  }): Promise<RoutingExample> {
    const created = await RoutingExampleModel.create({
      agentId: data.agentId ?? null,
      intentId: data.intentId ?? null,
      targetType: data.targetType,
      targetId: data.targetId ?? null,
      targetKey: data.targetKey ?? null,
      exampleType: data.exampleType ?? 'positive',
      text: data.text,
      language: data.language ?? 'id',
      weight: data.weight ?? 1,
      enabled: data.enabled ?? true,
      metadata: data.metadata ?? null,
    })

    this.clearCache()
    return this.toRoutingExample(created)
  }

  // =========================================================
  // BULK CREATE
  // =========================================================
  async bulkCreate(
    items: Array<{
      agentId?: string | null
      intentId?: string | null
      targetType: 'tool' | 'knowledge'
      targetId?: string | null
      targetKey?: string | null
      exampleType?: 'positive' | 'negative' | 'continuation' | 'clarification' | 'slot_value'
      text: string
      language?: string
      weight?: number
      enabled?: boolean
      metadata?: Record<string, any> | null
    }>
  ): Promise<RoutingExample[]> {
    const created = await RoutingExampleModel.bulkCreate(
      items.map((data) => ({
        agentId: data.agentId ?? null,
        intentId: data.intentId ?? null,
        targetType: data.targetType,
        targetId: data.targetId ?? null,
        targetKey: data.targetKey ?? null,
        exampleType: data.exampleType ?? 'positive',
        text: data.text,
        language: data.language ?? 'id',
        weight: data.weight ?? 1,
        enabled: data.enabled ?? true,
        metadata: data.metadata ?? null,
      }))
    )

    this.clearCache()
    return created.map((row) => this.toRoutingExample(row))
  }

  private toRoutingExample(row: RoutingExampleModel): RoutingExample {
    return {
      id: row.id,
      agentId: row.agentId,
      intentId: row.intentId,
      targetType: row.targetType,
      targetId: row.targetId,
      targetKey: row.targetKey,
      exampleType: row.exampleType,
      text: row.text,
      language: row.language,
      weight: row.weight,
      enabled: row.enabled,
      metadata: row.metadata,
    }
  }
}

export const routingExampleRepository = new RoutingExampleRepository()

// ============================================================
// Routing Example Service — Create + Embed + Vector Ingest
// ============================================================

import { routingExampleRepository } from '../repositories/routing-example.repository'
import { vectorService } from './llm/vector.service'
import type { RoutingExample, Intent } from '../types'

type CreateRoutingExampleDTO = {
  text: string
  language?: string
  targetType: 'tool' | 'knowledge'
  targetId?: string | null
  targetKey?: string | null
  agentId?: string | null
}

class RoutingExampleService {

  // =========================================================
  // CREATE MULTIPLE + EMBED → VECTOR
  // =========================================================
  async createAndIndex(
    items: CreateRoutingExampleDTO[],
    intentContext: {
      intentId?: string | null
      intentSlug?: string
      intentName?: string
      agentId?: string | null
    } = {}
  ): Promise<{ examples: RoutingExample[]; indexedCount: number }> {

    // Filter empty items
    const validItems = items.filter((item) => item.text.trim())
    if (validItems.length === 0) {
      return { examples: [], indexedCount: 0 }
    }

    // Bulk create in DB
    const examples = await routingExampleRepository.bulkCreate(
      validItems.map((item) => ({
        agentId: item.agentId ?? intentContext.agentId ?? null,
        intentId: intentContext.intentId ?? null,
        targetType: item.targetType,
        targetId: item.targetId ?? null,
        targetKey: item.targetKey ?? null,
        exampleType: 'positive',
        text: item.text,
        language: item.language ?? 'id',
        enabled: true,
      }))
    )

    // Build minimal Intent-like object for vector indexing.
    // Use '__none__' sentinel when no real intent is linked so findIntent()
    // can reliably detect these as direct-resource routing examples.
    const pseudoIntent: any = {
      id: intentContext.intentId ?? '__none__',
      name: intentContext.intentName ?? 'Direct Resource',
      slug: intentContext.intentSlug ?? '__none__',
      description: '',
      agentId: intentContext.agentId ?? '',
      routingExamples: examples.map((ex) => ({
        id: ex.id,
        enabled: true,
        exampleType: 'positive',
        targetType: ex.targetType,
        targetKey: ex.targetKey,
        text: ex.text,
        weight: 1,
      })),
    }

    // Index to vector DB
    const result = await vectorService.indexIntent(pseudoIntent as Intent)

    return {
      examples,
      indexedCount: result.success ? result.indexedCount : 0,
    }
  }
}

export const routingExampleService = new RoutingExampleService()
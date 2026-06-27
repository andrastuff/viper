// ============================================================
// Capabilities Repository — CRUD for IntentModel (Admin)
// ============================================================

import {
  IntentModel,
  IntentToolMappingModel,
  ToolModel,
  ToolParameterModel,
  IntentKnowledgeMappingModel,
  KnowledgeModel,
  AgentModel,
  RoutingExampleModel,
} from '../database/models'

class CapabilitiesRepository {

  // =========================================================
  // FULL INCLUDE (REUSABLE)
  // =========================================================
  private getFullInclude() {
    return [
      { model: AgentModel, as: 'agent' },
      {
        model: RoutingExampleModel,
        as: 'routingExamples',
        required: false,
        where: { enabled: true },
      },
      {
        model: IntentToolMappingModel,
        as: 'toolMappings',
        include: [
          {
            model: ToolModel,
            as: 'tool',
            include: [
              {
                model: ToolParameterModel,
                as: 'parameters',
              },
            ],
          },
        ],
      },
      {
        model: IntentKnowledgeMappingModel,
        as: 'knowledgeMappings',
        include: [{ model: KnowledgeModel, as: 'knowledge' }],
      },
    ]
  }

  // =========================================================
  // MAPPER → DB → DOMAIN (sederhana, tanpa full toIntent)
  // =========================================================
  private mapIntent(row: any): any {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      agentId: row.agentId,
      executionType: row.executionType,
      isActive: row.isActive,
      handlerKey: row.handlerKey,
      metadata: row.metadata,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      examples: [],
      tools: (row.toolMappings || []).map((m: any) => ({
        id: m.id,
        priority: m.priority,
        isPrimary: m.isPrimary,
        tool: m.tool
          ? {
              id: m.tool.id,
              name: m.tool.name,
              slug: m.tool.slug,
              description: m.tool.description,
              method: m.tool.method,
              url: m.tool.url,
              authType: m.tool.authType,
              headers: m.tool.headers,
              bodyTemplate: m.tool.bodyTemplate,
              isActive: m.tool.isActive,
              createdAt: m.tool.createdAt,
              updatedAt: m.tool.updatedAt,
            }
          : null,
        parameters: (m.tool?.parameters || []).map((p: any) => ({
          name: p.name,
          type: p.type,
          isRequired: p.isRequired,
          description: p.description,
          defaultValue: p.defaultValue,
          extractPrompt: p.extractPrompt,
          label: p.label,
          config: p.config,
          order: p.order,
          isHidden: p.isHidden,
        })),
      })),
      knowledge: (row.knowledgeMappings || []).map((m: any) => ({
        id: m.id,
        priority: m.priority,
        knowledge: m.knowledge
          ? {
              id: m.knowledge.id,
              title: m.knowledge.title,
              slug: m.knowledge.slug,
              description: m.knowledge.description,
              type: m.knowledge.type,
              isActive: m.knowledge.isActive,
              ingestionStatus: m.knowledge.ingestionStatus,
              lastIngestedAt: m.knowledge.lastIngestedAt,
            }
          : null,
      })),
      agent: row.agent
        ? {
            id: row.agent.id,
            name: row.agent.name,
            slug: row.agent.slug,
            description: row.agent.description,
            systemPrompt: row.agent.systemPrompt ?? null,
            customPrompt: row.agent.customPrompt ?? null,
            modelId: row.agent.modelId ?? null,
            temperature: row.agent.temperature ?? 0.7,
            maxTokens: row.agent.maxTokens ?? null,
            memoryEnabled: row.agent.memoryEnabled ?? true,
            metadata: row.agent.metadata ?? null,
            isActive: row.agent.isActive,
            createdAt: row.agent.createdAt,
            updatedAt: row.agent.updatedAt,
          }
        : null,
    }
  }

  // =========================================================
  // FIND BY ID (WITH FULL INCLUDES)
  // =========================================================
  async findById(id: string): Promise<any> {
    const row = await IntentModel.findByPk(id, {
      include: this.getFullInclude(),
    })

    if (!row) return null
    return this.mapIntent(row)
  }

  // =========================================================
  // FIND BY SLUG (ADMIN — termasuk inactive)
  // =========================================================
  async findBySlug(slug: string): Promise<any> {
    const row = await IntentModel.findOne({
      where: { slug },
      include: this.getFullInclude(),
    })

    if (!row) return null
    return this.mapIntent(row)
  }

  // =========================================================
  // CREATE
  // =========================================================
  async create(data: {
    agentId: string
    slug: string
    name: string
    description?: string | null
    executionType?: 'handler' | 'llm'
    handlerKey?: string | null
    isActive?: boolean
    metadata?: object | null
  }): Promise<any> {

    const created = await IntentModel.create({
      agentId: data.agentId,
      slug: data.slug,
      name: data.name,
      description: data.description ?? '',
      executionType: data.executionType ?? 'llm',
      handlerKey: (data.handlerKey ?? null) as any,
      isActive: data.isActive ?? true,
      metadata: (data.metadata ?? null) as any,
    })

    // Refetch dengan include lengkap
    return (await this.findById(created.id))!
  }

  // =========================================================
  // UPDATE
  // =========================================================
  async update(
    id: string,
    data: any
  ): Promise<void> {
    await IntentModel.update(data, { where: { id } })
  }

  // =========================================================
  // DEACTIVATE (SOFT DELETE)
  // =========================================================
  async deactivate(id: string): Promise<void> {
    await IntentModel.update({ isActive: false }, { where: { id } })
  }

  // =========================================================
  // DEBUG / OBSERVABILITY
  // =========================================================
  async listSlugs(): Promise<string[]> {
    const rows = await IntentModel.findAll({
      attributes: ['slug'],
      where: { isActive: true },
    })

    return rows.map(r => r.slug)
  }
}

export const capabilitiesRepository = new CapabilitiesRepository()
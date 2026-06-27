import { Op } from 'sequelize'
import {
  ToolModel,
  ToolParameterModel,
} from '../database/models'

import type { Tool } from '../types'

class ToolRepository {

  // =========================================================
  // BASE INCLUDE (REUSABLE)
  // =========================================================
  private baseInclude = [
    {
      model: ToolParameterModel,
      as: 'parameters',
      required: false
    }
  ]

  // =========================================================
  // MAPPER → DB MODEL → DOMAIN OBJECT
  // =========================================================
  private mapTool(tool: any): Tool {
    return {
      id: tool.id,
      slug: tool.slug,
      name: tool.name,
      description: tool.description,
      url: tool.url,
      method: tool.method,
      isActive: tool.isActive,
      tags: tool.tags ?? null,
      responseMapping: tool.responseMapping ?? null,
      allowedAgentDelegates: tool.allowedAgentDelegates ?? null,
      parameters: (tool.parameters || []).map((p: any) => ({
        id: p.id,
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
      }))
    }
  }

  // =========================================================
  // FIND ALL ACTIVE TOOLS
  // =========================================================
  async findAllActive(): Promise<Tool[]> {
    const tools = await ToolModel.findAll({
      where: { isActive: true },
      include: this.baseInclude,
      order: [['createdAt', 'ASC']]
    })

    return tools.map(t => this.mapTool(t))
  }

  // =========================================================
  // FIND BY SLUG (SINGLE)
  // =========================================================
  async findBySlug(slug: string): Promise<Tool | null> {
    const tool = await ToolModel.findOne({
      where: { slug, isActive: true },
      include: this.baseInclude
    })

    if (!tool) return null

    return this.mapTool(tool)
  }

  // =========================================================
  // 🔥 FIND BY MULTIPLE SLUGS (CORE FUNCTION)
  // =========================================================
  async findBySlugs(slugs: string[]): Promise<Tool[]> {
    if (!slugs.length) return []

    const tools = await ToolModel.findAll({
      where: {
        slug: { [Op.in]: slugs },
        isActive: true
      },
      include: this.baseInclude
    })

    // 🔥 IMPORTANT: preserve planner order
    const mapped = tools.map(t => this.mapTool(t))
    const mapBySlug = new Map(mapped.map(t => [t.slug, t]))

    return slugs
      .map(slug => mapBySlug.get(slug))
      .filter(Boolean) as Tool[]
  }

  // =========================================================
  // FIND TOOLS BY INTENT ID (OPTIONAL - ADMIN / DEBUG)
  // =========================================================
  async findByIntentId(intentId: string): Promise<Tool[]> {
    const tools = await ToolModel.findAll({
      include: [
        ...this.baseInclude,
        {
          association: 'intents',
          where: { id: intentId },
          through: { attributes: [] }
        }
      ]
    })

    return tools.map(t => this.mapTool(t))
  }

  // =========================================================
  // DEBUG / OBSERVABILITY
  // =========================================================
  async listSlugs(): Promise<string[]> {
    const tools = await ToolModel.findAll({
      attributes: ['slug'],
      where: { isActive: true }
    })

    return tools.map(t => t.slug)
  }

  // =========================================================
  // FIND BY ID (WITH PARAMETERS)
  // =========================================================
  async findById(id: string): Promise<Tool | null> {
    const tool = await ToolModel.findByPk(id, {
      include: this.baseInclude
    })

    if (!tool) return null

    return this.mapTool(tool)
  }

  // =========================================================
  // CREATE TOOL
  // =========================================================
  async create(data: {
    slug: string
    name: string
    description?: string | null
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    url?: string
    authType?: 'none' | 'bearer' | 'api_key'
    headers?: object | null
    bodyTemplate?: object | null
    tags?: string[] | null
    responseMapping?: Record<string, any> | null
    allowedAgentDelegates?: string[] | null
  }): Promise<Tool> {

    const created = await ToolModel.create({
      slug: data.slug,
      name: data.name,
      description: data.description ?? null,
      method: data.method ?? 'GET',
      url: data.url ?? '',
      authType: data.authType ?? 'none',
      headers: data.headers ?? null,
      bodyTemplate: data.bodyTemplate ?? null,
      tags: data.tags ?? null,
      responseMapping: data.responseMapping ?? null,
      allowedAgentDelegates: data.allowedAgentDelegates ?? null,
      isActive: true,
    })

    return this.mapTool(created)
  }

  // =========================================================
  // UPDATE TOOL METADATA
  // =========================================================
  async update(
    id: string,
    data: Partial<{
      name: string
      description: string | null
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
      url: string
      authType: 'none' | 'bearer' | 'api_key'
      headers: object | null
      bodyTemplate: object | null
      tags: string[] | null
      responseMapping: Record<string, any> | null
      allowedAgentDelegates: string[] | null
      isActive: boolean
    }>
  ): Promise<void> {
    await ToolModel.update(data, { where: { id } })
  }

  // =========================================================
  // DEACTIVATE (SOFT DELETE)
  // =========================================================
  async deactivate(id: string): Promise<void> {
    await ToolModel.update({ isActive: false }, { where: { id } })
  }

  // =========================================================
  // DELETE PARAMETERS BY TOOL ID
  // =========================================================
  async deleteParametersByToolId(toolId: string): Promise<void> {
    await ToolParameterModel.destroy({ where: { toolId } })
  }

  // =========================================================
  // BULK CREATE PARAMETERS
  // =========================================================
  async bulkCreateParameters(
    toolId: string,
    params: Array<{
      name: string
      type?: string
      description?: string
      isRequired?: boolean
      defaultValue?: string | null
      extractPrompt?: string | null
      label?: string | null
      config?: any
      order?: number
      isHidden?: boolean
    }>
  ): Promise<void> {
    if (!params.length) return

    await ToolParameterModel.bulkCreate(
      params.map((p) => ({
        toolId,
        name: p.name,
        type: p.type ?? 'string',
        description: p.description ?? '',
        isRequired: p.isRequired ?? false,
        defaultValue: p.defaultValue ?? null,
        extractPrompt: p.extractPrompt ?? null,
        label: p.label ?? null,
        config: p.config ?? null,
        order: p.order ?? 0,
        isHidden: p.isHidden ?? false,
      })) as any
    )
  }
}

export const toolRepository = new ToolRepository()

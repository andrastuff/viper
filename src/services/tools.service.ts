// services/tool-helper.service.ts
import { Op } from 'sequelize'
import { toolRepository } from '../repositories/tool.repository'
import { PipelineValidator } from '../utils/pipeline-validator.util'
import { getPaginatedDataOffset } from '../utils/get-paginated-data-offset'
import { ToolModel, ToolParameterModel } from '../database/models'
import { routingExampleService } from './routing-example.service'
import { routingExampleRepository } from '../repositories/routing-example.repository'
import { vectorService } from './llm/vector.service'
import type { Tool, ToolParam, ToolMissingParams, Intent } from '../types'

type CreateToolDTO = {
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
  parameters?: Array<{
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
  routingExamples?: Array<{
    text: string
    language?: string
    agentId?: string | null
  }>
}

type UpdateToolDTO = {
  name?: string
  description?: string | null
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  url?: string
  authType?: 'none' | 'bearer' | 'api_key'
  headers?: object | null
  bodyTemplate?: object | null
  tags?: string[] | null
  responseMapping?: Record<string, any> | null
  allowedAgentDelegates?: string[] | null
  isActive?: boolean
  parameters?: Array<{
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
  routingExamples?: Array<{
    text: string
    language?: string
  }>
}

type ListToolQuery = {
  page?: number
  limit?: number
  sort?: string
  order?: 'ASC' | 'DESC'
  search?: string
  isActive?: boolean
  intentId?: string
}

class ToolService {
  
  async getToolsBySlugs(slugs: string[]): Promise<Tool[]> {
    if (!slugs.length) return []
    return await toolRepository.findBySlugs(slugs)
  }

  // services/tool-helper.service.ts
  getToolParams(tool: Tool): ToolParam[] {
    if (tool.parameters && Array.isArray(tool.parameters) && tool.parameters.length > 0) {
      const mapped = tool.parameters.map(param => ({
        name: param.name,
        type: param.type || 'string',
        description: param.description || '',
        isRequired: param.isRequired ?? false,
        defaultValue: param.defaultValue,
        extractPrompt: param.extractPrompt || `Ambil nilai ${param.name} dari input user`,
        label: param.label,
        config: param.config,
        order: param.order ?? 0,
        isHidden: param.isHidden ?? false,
      }))
      console.log(`[ToolHelper] Mapped params:`, mapped.map(p => ({ name: p.name, isRequired: p.isRequired, defaultValue: p.defaultValue })))
      return mapped
    }
    console.log(`[ToolHelper] No parameters found for tool: ${tool.slug}`)
    return []
  }

  async getAllParamsForIntent(intent: Intent): Promise<ToolParam[]> {
    if (!intent.tools || intent.tools.length === 0) {
      return []
    }
    
    const toolSlugs = intent.tools.map(t => t.tool.slug)
    const tools = await this.getToolsBySlugs(toolSlugs)
    
    const allParams: ToolParam[] = []
    const seen = new Set<string>()
    
    for (const tool of tools) {
      const toolParams = this.getToolParams(tool)
      for (const param of toolParams) {
        if (!seen.has(param.name)) {
          seen.add(param.name)
          allParams.push(param)
        }
      }
    }
    
    return allParams
  }

  async getMissingParamsForTools(
    tools: Tool[],
    params: Record<string, unknown>
  ): Promise<ToolMissingParams[]> {
    const result: ToolMissingParams[] = []
    for (const tool of tools) {
      const toolParams = this.getToolParams(tool)
      const missing = PipelineValidator.getMissingParamsFromTools(toolParams, params)
      if (missing.length > 0) {
        result.push({ tool, missing })
      }
    }
    return result
  }

  /**
   * Get missing params for a single tool
   */
  getMissingParamsFromTool(
    tool: Tool,
    params: Record<string, unknown>
  ): string[] {
    const toolParams = this.getToolParams(tool);
    return PipelineValidator.getMissingParamsFromTools(toolParams, params);
  }

  async getToolsForIntent(intent: Intent): Promise<Tool[]> {
    if (!intent.tools || intent.tools.length === 0) {
      return []
    }

    const toolSlugs = intent.tools.map(t => t.tool.slug)
    return await this.getToolsBySlugs(toolSlugs)
  }

  // =========================================================
  // CREATE TOOL
  // =========================================================
  async create(dto: CreateToolDTO): Promise<Tool> {
    const existing = await toolRepository.findBySlug(dto.slug)
    if (existing) {
      throw new Error('Tool slug already exists')
    }

    // 1. Create the tool
    const tool = await toolRepository.create({
      slug: dto.slug,
      name: dto.name,
      description: dto.description ?? null,
      method: dto.method ?? 'GET',
      url: dto.url ?? '',
      authType: dto.authType ?? 'none',
      headers: dto.headers ?? null,
      bodyTemplate: dto.bodyTemplate ?? null,
      tags: dto.tags ?? null,
      responseMapping: dto.responseMapping ?? null,
      allowedAgentDelegates: dto.allowedAgentDelegates ?? null,
    })

    // 2. Create parameters if provided
    if (dto.parameters && dto.parameters.length > 0) {
      await toolRepository.bulkCreateParameters(tool.id, dto.parameters)
    }

    // 3. Create routing examples + embed if provided
    if (dto.routingExamples && dto.routingExamples.length > 0) {
      await routingExampleService.createAndIndex(
        dto.routingExamples.map((ex) => ({
          text: ex.text,
          language: ex.language,
          targetType: 'tool' as const,
          targetId: tool.id,
          targetKey: dto.slug,
          agentId: ex.agentId ?? null,
        })),
        {
          intentSlug: dto.slug,
          intentName: dto.name,
          agentId: dto.routingExamples[0]?.agentId ?? null,
        }
      )
    }

    return tool
  }

  // =========================================================
  // LIST TOOLS (PAGINATED)
  // =========================================================
  async list(query: ListToolQuery = {}) {
    const {
      page = 1,
      limit = 10,
      sort = 'createdAt',
      order = 'DESC',
      search,
      isActive,
      intentId,
    } = query

    const where: any = {}

    if (isActive !== undefined) {
      where.isActive = isActive
    }

    if (search) {
      where[Op.or] = [
        { name: { [Op.iLike]: `%${search}%` } },
        { slug: { [Op.iLike]: `%${search}%` } },
        { description: { [Op.iLike]: `%${search}%` } },
      ]
    }

    const include: any[] = [
      {
        model: ToolParameterModel,
        as: 'parameters',
        required: false,
      },
    ]

    if (intentId) {
      include.push({
        association: 'intents',
        where: { id: intentId },
        required: true,
        through: { attributes: [] },
        attributes: [],
      })
    }

    return getPaginatedDataOffset(ToolModel, {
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
  async detail(id: string): Promise<Tool> {
    const tool = await toolRepository.findById(id)
    if (!tool) {
      throw new Error('Tool not found')
    }

    tool.routingExamples = await routingExampleRepository.findByToolSlug(tool.slug)

    return tool
  }

  // =========================================================
  // UPDATE METADATA
  // =========================================================
  async update(id: string, dto: UpdateToolDTO): Promise<void> {
    const existing = await toolRepository.findById(id)
    if (!existing) {
      throw new Error('Tool not found')
    }

    // 1. Update metadata fields
    const { parameters, routingExamples, ...metadataFields } = dto
    await toolRepository.update(id, metadataFields)

    // 2. Replace parameters if provided
    if (parameters !== undefined) {
      await toolRepository.deleteParametersByToolId(id)
      if (parameters.length > 0) {
        await toolRepository.bulkCreateParameters(id, parameters)
      }
    }

    // 3. Replace routing examples if provided — delete old vectors + DB rows, re-index new
    if (routingExamples !== undefined) {
      await vectorService.deleteByTargetKey('tool', existing.slug)
      await routingExampleRepository.deleteByToolSlug(existing.slug)

      const validExamples = routingExamples.filter((ex) => ex.text.trim())
      if (validExamples.length > 0) {
        await routingExampleService.createAndIndex(
          validExamples.map((ex) => ({
            text: ex.text,
            language: ex.language ?? 'id',
            targetType: 'tool' as const,
            targetKey: existing.slug,
            agentId: null,
          })),
          { intentSlug: existing.slug, intentName: existing.name }
        )
      }
    }
  }

  // =========================================================
  // SOFT DELETE / DEACTIVATE
  // =========================================================
  async deactivate(id: string): Promise<void> {
    const existing = await toolRepository.findById(id)
    if (!existing) {
      throw new Error('Tool not found')
    }

    await toolRepository.deactivate(id)
  }
}

export const toolService = new ToolService()

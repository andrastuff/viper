// ============================================================
// Agent Service — CRUD for Agents (Admin)
// ============================================================

import { Op } from 'sequelize'
import { agentRepository } from '../repositories/agent.repository'
import { getPaginatedDataOffset } from '../utils/get-paginated-data-offset'
import { AgentModel, llmModel as LlmModel } from '../database/models'
import type { Agent } from '../types/agent.types'

type CreateAgentDTO = {
  slug: string
  name: string
  description?: string | null
  systemPrompt?: string | null
  customPrompt?: string | null
  modelId?: string | null
  temperature?: number
  maxTokens?: number | null
  memoryEnabled?: boolean
  metadata?: object | null
}

type UpdateAgentDTO = {
  name?: string
  slug?: string
  description?: string | null
  isActive?: boolean
  systemPrompt?: string | null
  customPrompt?: string | null
  modelId?: string | null
  temperature?: number
  maxTokens?: number | null
  memoryEnabled?: boolean
  metadata?: object | null
}

type ListAgentQuery = {
  page?: number
  limit?: number
  sort?: string
  order?: 'ASC' | 'DESC'
  search?: string
  isActive?: boolean
}

class AgentService {

  // =========================================================
  // CREATE
  // =========================================================
  async create(dto: CreateAgentDTO): Promise<Agent> {
    const existing = await agentRepository.findBySlug(dto.slug)
    if (existing) {
      throw new Error('Agent slug already exists')
    }

    return agentRepository.create({
      slug: dto.slug,
      name: dto.name,
      description: dto.description ?? null,
      systemPrompt: dto.systemPrompt ?? null,
      customPrompt: dto.customPrompt ?? null,
      modelId: dto.modelId ?? null,
      temperature: dto.temperature ?? 0.7,
      maxTokens: dto.maxTokens ?? null,
      memoryEnabled: dto.memoryEnabled ?? true,
      metadata: dto.metadata ?? null,
    })
  }

  // =========================================================
  // LIST (PAGINATED)
  // =========================================================
  async list(query: ListAgentQuery = {}) {
    const {
      page = 1,
      limit = 10,
      sort = 'createdAt',
      order = 'DESC',
      search,
      isActive,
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

    return getPaginatedDataOffset(AgentModel, {
      where,
      page,
      limit,
      sort,
      order,
      include: [
        {
          model: LlmModel,
          as: 'llmModel',
          required: false,
        },
      ],
    })
  }

  // =========================================================
  // GET DETAIL BY ID
  // =========================================================
  async detail(id: string): Promise<Agent> {
    const agent = await agentRepository.findById(id)
    if (!agent) {
      throw new Error('Agent not found')
    }

    return agent
  }

  // =========================================================
  // UPDATE
  // =========================================================
  async update(id: string, dto: UpdateAgentDTO): Promise<void> {
    const existing = await agentRepository.findById(id)
    if (!existing) {
      throw new Error('Agent not found')
    }

    if (dto.slug && dto.slug !== existing.slug) {
      const slugCheck = await agentRepository.findBySlug(dto.slug)
      if (slugCheck) {
        throw new Error('Agent slug already exists')
      }
    }

    await agentRepository.update(id, dto)
  }

  // =========================================================
  // SOFT DELETE / DEACTIVATE
  // =========================================================
  async deactivate(id: string): Promise<void> {
    const existing = await agentRepository.findById(id)
    if (!existing) {
      throw new Error('Agent not found')
    }

    await agentRepository.softDelete(id)
  }
}

export const agentService = new AgentService()
// ============================================================
// Capabilities Service — CRUD for Intents (Admin)
// ============================================================

import { Op } from 'sequelize'
import { capabilitiesRepository } from '../repositories/capabilities.repository'
import { getPaginatedDataOffset } from '../utils/get-paginated-data-offset'
import {
  IntentModel,
  IntentToolMappingModel,
  ToolModel,
  ToolParameterModel,
  IntentKnowledgeMappingModel,
  KnowledgeModel,
  AgentModel,
} from '../database/models'
import type { Intent } from '../types'

type CreateCapabilityDTO = {
  agentId: string
  slug: string
  name: string
  description?: string | null
  executionType?: 'handler' | 'llm'
  handlerKey?: string | null
  isActive?: boolean
  metadata?: object | null
}

type UpdateCapabilityDTO = {
  agentId?: string
  slug?: string
  name?: string
  description?: string | null
  executionType?: 'handler' | 'llm'
  handlerKey?: string | null
  isActive?: boolean
  metadata?: object | null
}

type ListCapabilityQuery = {
  page?: number
  limit?: number
  sort?: string
  order?: 'ASC' | 'DESC'
  search?: string
  isActive?: boolean
  agentId?: string
}

class CapabilitiesService {

  // =========================================================
  // CREATE
  // =========================================================
  async create(dto: CreateCapabilityDTO): Promise<Intent> {
    const existing = await capabilitiesRepository.findBySlug(dto.slug)
    if (existing) {
      throw new Error('Capability slug already exists')
    }

    return capabilitiesRepository.create({
      agentId: dto.agentId,
      slug: dto.slug,
      name: dto.name,
      description: dto.description ?? null,
      executionType: dto.executionType ?? 'llm',
      handlerKey: dto.handlerKey ?? null,
      isActive: dto.isActive ?? true,
      metadata: dto.metadata ?? null,
    })
  }

  // =========================================================
  // LIST (PAGINATED)
  // =========================================================
  async list(query: ListCapabilityQuery = {}) {
    const {
      page = 1,
      limit = 10,
      sort = 'createdAt',
      order = 'DESC',
      search,
      isActive,
      agentId,
    } = query

    const where: any = {}

    if (isActive !== undefined) {
      where.isActive = isActive
    }

    if (agentId) {
      where.agentId = agentId
    }

    if (search) {
      where[Op.or] = [
        { name: { [Op.iLike]: `%${search}%` } },
        { slug: { [Op.iLike]: `%${search}%` } },
        { description: { [Op.iLike]: `%${search}%` } },
      ]
    }

    return getPaginatedDataOffset(IntentModel, {
      where,
      page,
      limit,
      sort,
      order,
      include: [
        {
          model: AgentModel,
          as: 'agent',
          required: false,
        },
        {
          model: IntentToolMappingModel,
          as: 'toolMappings',
          required: false,
          include: [
            {
              model: ToolModel,
              as: 'tool',
              required: false,
              include: [
                {
                  model: ToolParameterModel,
                  as: 'parameters',
                  required: false,
                },
              ],
            },
          ],
        },
        {
          model: IntentKnowledgeMappingModel,
          as: 'knowledgeMappings',
          required: false,
          include: [
            {
              model: KnowledgeModel,
              as: 'knowledge',
              required: false,
            },
          ],
        },
      ],
    })
  }

  // =========================================================
  // GET DETAIL BY ID
  // =========================================================
  async detail(id: string): Promise<Intent> {
    const capability = await capabilitiesRepository.findById(id)
    if (!capability) {
      throw new Error('Capability not found')
    }

    return capability
  }

  // =========================================================
  // UPDATE
  // =========================================================
  async update(id: string, dto: UpdateCapabilityDTO): Promise<void> {
    const existing = await capabilitiesRepository.findById(id)
    if (!existing) {
      throw new Error('Capability not found')
    }

    // Cek slug uniqueness jika slug diubah
    if (dto.slug && dto.slug !== existing.slug) {
      const slugCheck = await capabilitiesRepository.findBySlug(dto.slug)
      if (slugCheck) {
        throw new Error('Capability slug already exists')
      }
    }

    await capabilitiesRepository.update(id, dto)
  }

  // =========================================================
  // SOFT DELETE / DEACTIVATE
  // =========================================================
  async deactivate(id: string): Promise<void> {
    const existing = await capabilitiesRepository.findById(id)
    if (!existing) {
      throw new Error('Capability not found')
    }

    await capabilitiesRepository.deactivate(id)
  }
}

export const capabilitiesService = new CapabilitiesService()
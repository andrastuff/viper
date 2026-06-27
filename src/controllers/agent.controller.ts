import { FastifyReply, FastifyRequest } from 'fastify'
import { agentService } from '../services/agent.service'

class AgentController {

  // =========================================================
  // CREATE
  // POST /agent
  // =========================================================
  async create(body: any, reply: FastifyReply) {
    try {
      const data = await agentService.create({
        slug: body.slug,
        name: body.name,
        description: body.description,
        systemPrompt: body.systemPrompt,
        customPrompt: body.customPrompt,
        modelId: body.modelId,
        temperature: body.temperature,
        maxTokens: body.maxTokens,
        memoryEnabled: body.memoryEnabled,
        metadata: body.metadata,
      })

      return reply.send({
        success: true,
        data,
      })
    } catch (err: any) {
      if (err.message === 'Agent slug already exists') {
        return reply.status(409).send({
          success: false,
          message: err.message,
        })
      }

      throw err
    }
  }

  // =========================================================
  // LIST AGENTS
  // GET /agent
  // =========================================================
  async list(req: FastifyRequest, reply: FastifyReply) {
    const query = req.query as any

    const data = await agentService.list({
      page: query.page ? Number(query.page) : undefined,
      limit: query.limit ? Number(query.limit) : undefined,
      sort: query.sort,
      order: query.order,
      search: query.search,
      isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
    })

    return reply.send({
      success: true,
      ...data,
    })
  }

  // =========================================================
  // GET DETAIL
  // GET /agent/:id
  // =========================================================
  async detail(params: any, reply: FastifyReply) {
    try {
      const data = await agentService.detail(params.id)

      return reply.send({
        success: true,
        data,
      })
    } catch (err: any) {
      if (err.message === 'Agent not found') {
        return reply.status(404).send({
          success: false,
          message: err.message,
        })
      }

      throw err
    }
  }

  // =========================================================
  // UPDATE METADATA
  // PUT /agent/:id
  // =========================================================
  async update(params: any, body: any, reply: FastifyReply) {
    try {
      await agentService.update(params.id, {
        name: body.name,
        slug: body.slug,
        description: body.description,
        isActive: body.isActive,
        systemPrompt: body.systemPrompt,
        customPrompt: body.customPrompt,
        modelId: body.modelId,
        temperature: body.temperature,
        maxTokens: body.maxTokens,
        memoryEnabled: body.memoryEnabled,
        metadata: body.metadata,
      })

      return reply.send({
        success: true,
        message: 'agent updated',
      })
    } catch (err: any) {
      if (err.message === 'Agent not found') {
        return reply.status(404).send({
          success: false,
          message: err.message,
        })
      }

      throw err
    }
  }

  // =========================================================
  // DELETE (SOFT DELETE)
  // DELETE /agent/:id
  // =========================================================
  async delete(params: any, reply: FastifyReply) {
    try {
      await agentService.deactivate(params.id)

      return reply.send({
        success: true,
        message: 'agent deleted',
      })
    } catch (err: any) {
      if (err.message === 'Agent not found') {
        return reply.status(404).send({
          success: false,
          message: err.message,
        })
      }

      throw err
    }
  }
}

export const agentController = new AgentController()
import { FastifyReply, FastifyRequest } from 'fastify'
// import { toolService } from '../services/tools.service'
import { capabilitiesService } from '../services/capabilities.service'

class CapabilitiesController {

  // =========================================================
  // CREATE
  // POST /capability
  // =========================================================
  async create(body: any, reply: FastifyReply) {
    try {
      const data = await capabilitiesService.create({
        agentId: body.agentId,
        slug: body.slug,
        name: body.name ?? body.title,
        description: body.description,
        executionType: "llm",
        isActive: body.isActive,
        metadata: body.metadata,
      })

      return reply.send({
        success: true,
        data
      })

    } catch (err: any) {
      if (err.message === 'Capability slug already exists') {
        return reply.status(409).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // LIST CAPABILITIES
  // GET /capability
  // =========================================================
  async list(req: FastifyRequest, reply: FastifyReply) {
    const query = req.query as any

    const data = await capabilitiesService.list({
      page: query.page ? Number(query.page) : undefined,
      limit: query.limit ? Number(query.limit) : undefined,
      sort: query.sort,
      order: query.order,
      search: query.search,
      isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
      agentId: query.agent_id,
    })

    return reply.send({
      success: true,
      ...data
    })
  }

  // =========================================================
  // GET DETAIL
  // GET /capability/:id
  // =========================================================
  async detail(params: any, reply: FastifyReply) {
    try {
      const data = await capabilitiesService.detail(params.id)

      return reply.send({
        success: true,
        data
      })
    } catch (err: any) {
      if (err.message === 'Capability not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // UPDATE METADATA
  // PUT /capability/:id
  // =========================================================
  async update(params: any, body: any, reply: FastifyReply) {
    try {
      await capabilitiesService.update(params.id, {
        agentId: body.agentId,
        slug: body.slug,
        name: body.name ?? body.title,
        description: body.description,
        executionType: "llm",
        isActive: body.isActive,
        metadata: body.metadata,
      })

      return reply.send({
        success: true,
        message: 'capability updated'
      })
    } catch (err: any) {
      if (err.message === 'Capability not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // DELETE (SOFT DELETE)
  // DELETE /capability/:id
  // =========================================================
  async delete(params: any, reply: FastifyReply) {
    try {
      await capabilitiesService.deactivate(params.id)

      return reply.send({
        success: true,
        message: 'capability deleted'
      })
    } catch (err: any) {
      if (err.message === 'Capability not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

}

export const capabilitiesController = new CapabilitiesController()
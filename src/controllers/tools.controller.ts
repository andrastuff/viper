import { FastifyReply, FastifyRequest } from 'fastify'
import { toolService } from '../services/tools.service'
import axios from 'axios'

class ToolsController {

  // =========================================================
  // CREATE
  // POST /tool
  // =========================================================
  async create(body: any, reply: FastifyReply) {
    try {
      const data = await toolService.create({
        slug: body.slug,
        name: body.name ?? body.title,
        description: body.description,
        method: body.method,
        url: body.url,
        authType: body.authType,
        headers: body.headers,
        bodyTemplate: body.bodyTemplate,
        tags: body.tags,
        responseMapping: body.responseMapping,
        allowedAgentDelegates: body.allowedAgentDelegates,
        parameters: body.parameters,
        routingExamples: body.routingExamples,
      })

      return reply.send({
        success: true,
        data
      })

    } catch (err: any) {
      if (err.message === 'Tool slug already exists') {
        return reply.status(409).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // LIST TOOLS
  // GET /tool
  // =========================================================
  async list(req: FastifyRequest, reply: FastifyReply) {
    const query = req.query as any

    const data = await toolService.list({
      page: query.page ? Number(query.page) : undefined,
      limit: query.limit ? Number(query.limit) : undefined,
      sort: query.sort,
      order: query.order,
      search: query.search,
      isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
      intentId: query.intent_id,
    })

    return reply.send({
      success: true,
      ...data
    })
  }

  // =========================================================
  // GET DETAIL
  // GET /tool/:id
  // =========================================================
  async detail(params: any, reply: FastifyReply) {
    try {
      const data = await toolService.detail(params.id)

      return reply.send({
        success: true,
        data
      })
    } catch (err: any) {
      if (err.message === 'Tool not found') {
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
  // PUT /tool/:id
  // =========================================================
  async update(params: any, body: any, reply: FastifyReply) {
    try {
      await toolService.update(params.id, {
        name: body.name ?? body.title,
        description: body.description,
        method: body.method,
        url: body.url,
        authType: body.authType,
        headers: body.headers,
        bodyTemplate: body.bodyTemplate,
        tags: body.tags,
        responseMapping: body.responseMapping,
        allowedAgentDelegates: body.allowedAgentDelegates,
        isActive: body.isActive,
        parameters: body.parameters,
        routingExamples: body.routingExamples,
      })

      return reply.send({
        success: true,
        message: 'tool updated'
      })
    } catch (err: any) {
      if (err.message === 'Tool not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // VALIDATE URL
  // POST /tool/validate-url
  // =========================================================
  async validateUrl(body: any, reply: FastifyReply) {
    const { url, method = 'GET' } = body

    if (!url || typeof url !== 'string') {
      return reply.status(400).send({ success: false, message: 'url is required' })
    }

    // Basic URL format check
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        return reply.send({
          valid: false,
          statusCode: null,
          contentType: null,
          responseTimeMs: null,
          message: 'URL must use http or https protocol',
        })
      }
    } catch {
      return reply.send({
        valid: false,
        statusCode: null,
        contentType: null,
        responseTimeMs: null,
        message: 'Invalid URL format',
      })
    }

    const start = Date.now()

    try {
      const response = await axios({
        method: method.toLowerCase(),
        url,
        timeout: 8000,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        validateStatus: () => true, // don't throw on 4xx/5xx
        maxRedirects: 3,
      })

      const responseTimeMs = Date.now() - start
      const contentType = (response.headers['content-type'] as string) ?? ''
      const isJson = contentType.includes('application/json')
      const isSuccess = response.status >= 200 && response.status < 300

      return reply.send({
        valid: isSuccess && isJson,
        statusCode: response.status,
        contentType,
        responseTimeMs,
        message: !isSuccess
          ? `Server returned ${response.status} ${response.statusText || ''}`
          : !isJson
          ? `Response is not JSON (Content-Type: ${contentType || 'none'})`
          : 'URL is reachable and returns JSON',
      })
    } catch (err: any) {
      const responseTimeMs = Date.now() - start
      const isTimeout = err.code === 'ECONNABORTED' || err.message?.includes('timeout')
      const isUnreachable = err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND'

      return reply.send({
        valid: false,
        statusCode: null,
        contentType: null,
        responseTimeMs,
        message: isTimeout
          ? 'Request timed out (>8s)'
          : isUnreachable
          ? 'Cannot reach the server — check the URL or network'
          : `Request failed: ${err.message}`,
      })
    }
  }

  // =========================================================
  // DELETE (SOFT DELETE)
  // DELETE /tool/:id
  // =========================================================
  async delete(params: any, reply: FastifyReply) {
    try {
      await toolService.deactivate(params.id)

      return reply.send({
        success: true,
        message: 'tool deleted'
      })
    } catch (err: any) {
      if (err.message === 'Tool not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

}

export const toolsController = new ToolsController()
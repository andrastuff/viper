import { FastifyReply, FastifyRequest } from 'fastify'
import { knowledgeService } from '../services/knowledge.service'
import { textExtractorService } from '../services/knowledges/textExtractor.service'

class KnowledgeController {

  // =========================================================
  // CREATE KNOWLEDGE
  // POST /knowledge
  // =========================================================
  async create(body: any, reply: FastifyReply) {
    try {
      const data = await knowledgeService.create({
        slug: body.slug,
        title: body.title,
        description: body.description,
        type: body.type,
        intentId: body.intentId,
        routingExamples: body.routingExamples,
      })

      return reply.send({
        success: true,
        data
      })

    } catch (err: any) {
      if (err.message === 'Knowledge slug already exists') {
        return reply.status(409).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // LIST KNOWLEDGE
  // GET /knowledge
  // =========================================================
  async list(req: FastifyRequest, reply: FastifyReply) {
    const query = req.query as any

    const data = await knowledgeService.list({
      page: query.page ? Number(query.page) : undefined,
      limit: query.limit ? Number(query.limit) : undefined,
      sort: query.sort,
      order: query.order,
      search: query.search,
      isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
      type: query.type,
      intentId: query.intent_id,
    })

    return reply.send({
      success: true,
      ...data
    })
  }

  // =========================================================
  // GET DETAIL
  // GET /knowledge/:id
  // =========================================================
  async detail(params: any, reply: FastifyReply) {
    try {
      const data = await knowledgeService.detail(params.id)

      return reply.send({
        success: true,
        data
      })
    } catch (err: any) {
      if (err.message === 'Knowledge not found') {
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
  // PUT /knowledge/:id
  // =========================================================
  async update(params: any, body: any, reply: FastifyReply) {
    try {
      await knowledgeService.update(params.id, {
        title: body.title,
        description: body.description,
        type: body.type,
        isActive: body.isActive,
        routingExamples: body.routingExamples,
      })

      return reply.send({
        success: true,
        message: 'Knowledge updated'
      })
    } catch (err: any) {
      if (err.message === 'Knowledge not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

  // =========================================================
  // GET MISSING EMBEDDINGS
  // GET /knowledge/missing-embeddings?intent_id=xxx
  // =========================================================
  async missingEmbeddings(req: FastifyRequest, reply: FastifyReply) {
    const query = req.query as any
    const data = await knowledgeService.getMissingEmbeddings(query.intent_id)
    return reply.send({ success: true, data })
  }

  // =========================================================
  // REINGEST BY ID
  // POST /knowledge/:id/reingest
  // =========================================================
  async reingest(params: any, reply: FastifyReply) {
    try {
      await knowledgeService.reingest(params.id)
      return reply.send({ success: true, message: 'Reingest queued' })
    } catch (err: any) {
      const status = err.message === 'Knowledge not found' ? 404
        : err.message === 'No sources found for this knowledge' ? 422
        : 500
      return reply.status(status).send({ success: false, message: err.message })
    }
  }

  // =========================================================
  // PREVIEW SOURCE CONTENT (before ingesting)
  // POST /knowledge/preview-source
  // body: { type: "web"|"pdf"|"docx"|"text", url?, content?, base64? }
  // =========================================================
  async previewSource(body: any, reply: FastifyReply) {
    const { type, url, content, base64, mode, maxPages, maxDepth } = body

    try {
      let extracted = ''

      if (type === 'web') {
        if (!url) return reply.status(400).send({ success: false, message: 'url is required for web type' })

        if (mode === 'crawl') {
          const result = await textExtractorService.fromWebCrawl(url, {
            maxPages: maxPages ? Math.min(Number(maxPages), 100) : 20,
            maxDepth: maxDepth ? Math.min(Number(maxDepth), 5) : 2,
          })
          return reply.send({
            success: true,
            data: {
              content: result.combinedContent,
              wordCount: result.totalWords,
              charCount: result.totalChars,
              meta: {
                totalPages: result.totalPages,
                truncated: result.truncated,
                errorCount: result.errorCount,
                domain: result.domain,
                pages: result.pages.map(p => ({ url: p.url, title: p.title, wordCount: p.wordCount })),
              }
            }
          })
        }

        extracted = await textExtractorService.fromWeb(url)
      } else if (type === 'pdf') {
        if (base64) {
          const buffer = Buffer.from(base64, 'base64')
          extracted = await textExtractorService.fromPDFBuffer(buffer)
        } else if (url) {
          extracted = await textExtractorService.fromPDF(url)
        } else {
          return reply.status(400).send({ success: false, message: 'url or base64 is required for pdf type' })
        }
      } else if (type === 'docx') {
        if (base64) {
          const buffer = Buffer.from(base64, 'base64')
          extracted = await textExtractorService.fromDocxBuffer(buffer)
        } else if (url) {
          extracted = await textExtractorService.fromDocx(url)
        } else {
          return reply.status(400).send({ success: false, message: 'url or base64 is required for docx type' })
        }
      } else if (type === 'text') {
        if (!content) return reply.status(400).send({ success: false, message: 'content is required for text type' })
        extracted = await textExtractorService.fromText(content)
      } else {
        return reply.status(400).send({ success: false, message: 'type must be web, pdf, docx, or text' })
      }

      const words = extracted.split(/\s+/).filter(Boolean).length

      return reply.send({
        success: true,
        data: {
          content: extracted,
          wordCount: words,
          charCount: extracted.length,
        }
      })

    } catch (err: any) {
      return reply.status(422).send({
        success: false,
        message: err.message || 'Failed to extract content'
      })
    }
  }

  // =========================================================
  // DELETE (SOFT DELETE)
  // DELETE /knowledge/:id
  // =========================================================
  async delete(params: any, reply: FastifyReply) {
    try {
      await knowledgeService.deactivate(params.id)

      return reply.send({
        success: true,
        message: 'Knowledge deleted'
      })
    } catch (err: any) {
      if (err.message === 'Knowledge not found') {
        return reply.status(404).send({
          success: false,
          message: err.message
        })
      }

      throw err
    }
  }

}

export const knowledgeController = new KnowledgeController()
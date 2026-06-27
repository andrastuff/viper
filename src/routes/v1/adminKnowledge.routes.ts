import { FastifyInstance } from 'fastify'
import { knowledgeController } from '../../controllers/knowledge.controller'
import { knowledgeSourceController } from '../../controllers/knowledgeSource.controller'
import { bodyKnowledgeSource } from '../../types/index'

export async function adminKnowledgeRoutes(app: FastifyInstance) {

  // Knowledge CRUD
  app.post('/', (req, reply) =>
    knowledgeController.create(req.body, reply))

  app.get('/', (req, reply) =>
    knowledgeController.list(req, reply))

  // Must be registered before /:id to avoid route conflict
  app.post('/preview-source', (req, reply) =>
    knowledgeController.previewSource(req.body, reply))

  app.get('/missing-embeddings', (req, reply) =>
    knowledgeController.missingEmbeddings(req, reply))

  app.get('/:id', (req, reply) =>
    knowledgeController.detail(req.params, reply))

  app.put('/:id', (req, reply) =>
    knowledgeController.update(req.params, req.body, reply))

  app.delete('/:id', (req, reply) =>
    knowledgeController.delete(req.params, reply))

  app.post('/:id/reingest', (req, reply) =>
    knowledgeController.reingest(req.params, reply))

  // Knowledge Sources
  app.post('/knowledge-source', (req, reply) =>
    knowledgeSourceController.create(req.body as bodyKnowledgeSource, reply))

  app.get('/knowledge-source/:knowledgeId', (req, reply) =>
    knowledgeSourceController.list(req.params, reply))
}

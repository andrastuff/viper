import { FastifyInstance } from 'fastify'
import { toolsController } from '../../controllers/tools.controller'

export async function toolsRoutes(app: FastifyInstance) {

  // Validate URL reachability + JSON response
  app.post('/validate-url', (req, reply) =>
    toolsController.validateUrl(req.body, reply))

  // Tools
  app.post('/', (req, reply) =>
    toolsController.create(req.body, reply))

  app.get('/', (req, reply) =>
    toolsController.list(req, reply))

  app.get('/:id', (req, reply) =>
    toolsController.detail(req.params, reply))

  app.put('/:id', (req, reply) =>
    toolsController.update(req.params, req.body, reply))

  app.delete('/:id', (req, reply) =>
    toolsController.delete(req.params, reply))

}
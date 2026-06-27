import { FastifyInstance } from 'fastify'
import { capabilitiesController } from '../../controllers/capabilities.controller'

export async function capabilityRoutes(app: FastifyInstance) {

  // Tools
  app.post('/', (req, reply) =>
    capabilitiesController.create(req.body, reply))

  app.get('/', (req, reply) =>
    capabilitiesController.list(req, reply))

  app.get('/:id', (req, reply) =>
    capabilitiesController.detail(req.params, reply))

  app.put('/:id', (req, reply) =>
    capabilitiesController.update(req.params, req.body, reply))

  app.delete('/:id', (req, reply) =>
    capabilitiesController.delete(req.params, reply))

}
import { FastifyInstance } from 'fastify'
import { agentController } from '../../controllers/agent.controller'

export async function agentRoutes(app: FastifyInstance) {

  app.post('/', (req, reply) =>
    agentController.create(req.body, reply))

  app.get('/', (req, reply) =>
    agentController.list(req, reply))

  app.get('/:id', (req, reply) =>
    agentController.detail(req.params, reply))

  app.put('/:id', (req, reply) =>
    agentController.update(req.params, req.body, reply))

  app.delete('/:id', (req, reply) =>
    agentController.delete(req.params, reply))

}
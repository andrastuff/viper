import { FastifyInstance } from 'fastify'
import { intentRoutes } from './intent.route'
import { adminKnowledgeRoutes } from './v1/adminKnowledge.routes'
import { toolsRoutes } from './v1/tools.routes'
import { capabilityRoutes } from './v1/capabilities.route'
import { agentRoutes } from './v1/agent.route'

export async function registerRoutes(fastify: FastifyInstance) {
  // Health check
  fastify.get('/health', async () => {
    return { status: 'ok' }
  })

  // Chat / Intent pipeline (HTTP)
  await fastify.register(intentRoutes, { prefix: '/intent' })

  // Admin
  await fastify.register(adminKnowledgeRoutes, { prefix: '/knowledge' })
  await fastify.register(toolsRoutes, { prefix: '/tool' })
  await fastify.register(capabilityRoutes, { prefix: '/capability' })
  await fastify.register(agentRoutes, { prefix: '/agent' })

  // future:
  // await fastify.register(intentCrudRoutes, { prefix: '/admin/intents' })
}
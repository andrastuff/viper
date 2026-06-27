'use strict'

module.exports = {
  async up(queryInterface) {
    const now = new Date()

    const agents = await queryInterface.sequelize.query(
      `SELECT id, slug FROM agents WHERE slug = 'default'`,
      { type: queryInterface.sequelize.QueryTypes.SELECT }
    )

    if (!agents || agents.length === 0) {
      throw new Error('No seed agents found. Please run seed-agents first.')
    }

    const rows = agents.map(agent => ({
      agentId: agent.id,
      slug: 'utilities',
      name: 'Utilities',
      description: 'Mendapatkan fitur tools dan utilities',
      executionType: 'llm',
      handlerKey: null,
      isActive: true,
      metadata: JSON.stringify({ icon: 'time', category: 'information' }),
      createdAt: now,
      updatedAt: now,
    }))

    await queryInterface.bulkInsert('intents', rows)
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('intents', {})
  },
}

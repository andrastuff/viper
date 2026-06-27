'use strict'

module.exports = {
  async up(queryInterface) {
    const now = new Date()

    const intents = await queryInterface.sequelize.query(
      `SELECT id, slug FROM intents`,
      { type: queryInterface.sequelize.QueryTypes.SELECT }
    )

    const tools = await queryInterface.sequelize.query(
      `SELECT id, slug FROM tools`,
      { type: queryInterface.sequelize.QueryTypes.SELECT }
    )

    const getId = (arr, slug) => arr.find(i => i.slug === slug)?.id
    const utilitiesIntents = intents.filter(i => i.slug === 'utilities')
    const weatherToolId = getId(tools, 'get_weather')
    const timeToolId = getId(tools, 'get_time')

    const rows = utilitiesIntents.flatMap(intent => [
        {
          intentId: intent.id,
          toolId: weatherToolId,
          isPrimary: true,
          priority: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          intentId: intent.id,
          toolId: timeToolId,
          isPrimary: true,
          priority: 1,
          createdAt: now,
          updatedAt: now,
        },
      ]).filter(row => row.intentId && row.toolId)

    await queryInterface.bulkInsert(
      'intent_tool_mappings',
      rows,
      {
        ignoreDuplicates: true,
      }
    )
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('intent_tool_mappings', null, {})
  },
}

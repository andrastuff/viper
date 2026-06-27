'use strict'

module.exports = {
  async up(queryInterface) {
    const now = new Date()
    const QueryTypes = queryInterface.sequelize.QueryTypes

    const intents = await queryInterface.sequelize.query(
      `SELECT id, slug, "agentId" FROM intents`,
      { type: QueryTypes.SELECT }
    )

    const tools = await queryInterface.sequelize.query(
      `SELECT id, slug FROM tools`,
      { type: QueryTypes.SELECT }
    )

    // const knowledge = await queryInterface.sequelize.query(
    //   `SELECT id, slug FROM knowledge`,
    //   { type: QueryTypes.SELECT }
    // )

    const get = (rows, slug) => rows.find(row => row.slug === slug)
    const getAll = (rows, slug) => rows.filter(row => row.slug === slug)
    const rows = []

    const addTool = (intentSlug, toolSlug, text, language = 'id', weight = 1) => {
      const matchingIntents = getAll(intents, intentSlug)
      const tool = get(tools, toolSlug)
      if (!matchingIntents.length || !tool) return

      matchingIntents.forEach(intent => {
        rows.push({
          agentId: intent.agentId,
          intentId: intent.id,
          targetType: 'tool',
          targetId: tool.id,
          targetKey: tool.slug,
          exampleType: 'positive',
          text,
          language,
          weight,
          enabled: true,
          metadata: JSON.stringify({ seed: 'routing_examples_v1' }),
          createdAt: now,
          updatedAt: now,
        })
      })
    }

    // const addKnowledge = (intentSlug, knowledgeSlug, text, language = 'id', weight = 1) => {
    //   const intent = get(intents, intentSlug)
    //   const item = get(knowledge, knowledgeSlug)
    //   if (!intent || !item) return

    //   rows.push({
    //     agentId: intent.agentId,
    //     intentId: intent.id,
    //     targetType: 'knowledge',
    //     targetId: item.id,
    //     targetKey: item.slug,
    //     exampleType: 'positive',
    //     text,
    //     language,
    //     weight,
    //     enabled: true,
    //     metadata: JSON.stringify({ seed: 'routing_examples_v1' }),
    //     createdAt: now,
    //     updatedAt: now,
    //   })
    // }

    addTool('utilities', 'get_time', 'jam berapa sekarang di jakarta')
    addTool('utilities', 'get_time', 'cek waktu sekarang')
    
    addTool('utilities', 'get_weather', 'cuaca sekarang bagaimana?')
    addTool('utilities', 'get_weather', 'cek bagaimana cuaca sekarang')

    if (rows.length > 0) {
      await queryInterface.bulkInsert('routing_examples', rows)
    }
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      `DELETE FROM routing_examples WHERE metadata->>'seed' = 'routing_examples_v1'`
    )
  },
}

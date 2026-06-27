'use strict'

module.exports = {
  async up(queryInterface) {
    const rows = []
    if (rows.length > 0) {
      await queryInterface.bulkInsert('intent_knowledge_mappings', rows)
    }
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('intent_knowledge_mappings', null, {})
  },
}

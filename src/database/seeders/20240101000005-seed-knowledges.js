'use strict'

module.exports = {
  async up(queryInterface) {
    const rows = []
    if (rows.length > 0) {
      await queryInterface.bulkInsert('knowledge', rows)
    }
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('knowledge', null, {})
  },
}

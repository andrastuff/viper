'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // Drop content column from knowledge table
    // Content is now stored in knowledge_sources + knowledge_chunks
    await queryInterface.removeColumn('knowledge', 'content');
  },

  async down(queryInterface, Sequelize) {
    // Rollback: re-add content column
    await queryInterface.addColumn('knowledge', 'content', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
  },
};
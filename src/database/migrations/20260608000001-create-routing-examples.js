'use strict'

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('routing_examples', {
      id: {
        type: Sequelize.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: Sequelize.literal('gen_random_uuid()'),
      },
      agentId: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'agents', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      intentId: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'intents', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      targetType: {
        type: Sequelize.ENUM('tool', 'knowledge'),
        allowNull: false,
      },
      targetId: {
        type: Sequelize.UUID,
        allowNull: true,
      },
      targetKey: {
        type: Sequelize.STRING(150),
        allowNull: true,
      },
      exampleType: {
        type: Sequelize.ENUM('positive', 'negative', 'continuation', 'clarification', 'slot_value'),
        allowNull: false,
        defaultValue: 'positive',
      },
      text: {
        type: Sequelize.TEXT,
        allowNull: false,
      },
      language: {
        type: Sequelize.STRING(10),
        allowNull: false,
        defaultValue: 'id',
      },
      weight: {
        type: Sequelize.FLOAT,
        allowNull: false,
        defaultValue: 1.0,
      },
      enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      metadata: {
        type: Sequelize.JSONB,
        allowNull: true,
      },
      createdAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW()'),
      },
      updatedAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW()'),
      },
    })

    await queryInterface.addIndex('routing_examples', ['agentId', 'enabled'], { name: 'routing_examples_agent_enabled_idx' })
    await queryInterface.addIndex('routing_examples', ['targetType', 'targetKey'], { name: 'routing_examples_target_idx' })
    await queryInterface.addIndex('routing_examples', ['intentId'], { name: 'routing_examples_intent_id_idx' })
    await queryInterface.addIndex('routing_examples', ['language'], { name: 'routing_examples_language_idx' })
  },

  async down(queryInterface) {
    await queryInterface.dropTable('routing_examples')
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_routing_examples_targetType";')
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_routing_examples_exampleType";')
  },
}

'use strict'

module.exports = {
  async up(queryInterface, Sequelize) {
    const now = new Date()
    
    const [llmModels] = await queryInterface.sequelize.query(
      'SELECT id, "modelCode" FROM llm_models'
    )

    const llmMap = {}
    for (const llm of llmModels) {
      llmMap[llm.modelCode] = llm.id
    }

    await queryInterface.bulkInsert('agents', [
      {
        id: Sequelize.literal('gen_random_uuid()'),
        modelId: llmMap['qwen-flash-2025-07-28'],
        name: 'VIPER System',
        slug: 'default',
        description: 'AI Agent Cognitive bernama Viper untuk menjadi assisten user',

        customPrompt: 'Focus AI Agent Cognitive, Assisten yang mmembantu user',
        systemPrompt: `KAMU ADALAH VIPER, AI ASSISTANT DARI DULUIN BERBASIS KNOWLEDGE INTERNAL.`,

        temperature: 0.7,
        maxTokens: 2048,
        memoryEnabled: true,

        createdAt: now,
        updatedAt: now,
      },

    ])
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('agents', null, {});
  },
}

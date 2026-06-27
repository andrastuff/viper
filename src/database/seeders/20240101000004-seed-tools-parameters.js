'use strict'

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const now = new Date()

    // 🔥 Ambil tools yg sudah di-seed
    const tools = await queryInterface.sequelize.query(
      `SELECT id, slug FROM tools
       WHERE slug IN ('get_weather','get_time', 'checkin_trouble', 'leave_allocation_api', 'get_shift', 'get_payslip', 'claim_expense_status', 'advance_claim', 'advance_claim_total', 'advance_claim_unreported', 'travel_request_status', 'travel_request_total', 'travel_request_unreported', 'get_employee_detail', 'request_wfh', 'request_tukar_shift', 'request_overtime', 'get_leave_approval')`,
      { type: queryInterface.sequelize.QueryTypes.SELECT }
    )

    const toolMap = {}
    for (const tool of tools) {
      toolMap[tool.slug] = tool.id
    }

    // ----------------------------------------------------------
    // Seed: Intent Parameters
    // ----------------------------------------------------------
    await queryInterface.bulkInsert('tools_parameters', [
      // ── Get Weather → butuh "city" ────────────────────────
      {
        toolId: toolMap['get_weather'],
        name: 'city',
        type: 'string',
        label: 'Nama Kota',
        description: 'Nama kota yang ingin dicek cuacanya',
        isRequired: true,
        extractPrompt: 'nama kota atau provinsi (contoh: Jakarta, Surabaya, Bali). Jika tidak disebutkan, jawab "Jakarta"',
        defaultValue: '',
        config: JSON.stringify({
          placeholder: 'Masukkan nama kota',
          minLength: 2,
          maxLength: 50
        }),
        order: 1,
        isHidden: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        toolId: toolMap['get_time'],
        name: 'timezone',
        type: 'select',
        label: 'Zona Waktu',
        description: 'Timezone dalam format Area/Location',
        isRequired: true,
        extractPrompt: 'timezone dalam format Area/Location (contoh: Asia/Jakarta, Europe/London). Jika tidak disebutkan, jawab "Asia/Jakarta"',
        defaultValue: 'Asia/Jakarta',
        config: JSON.stringify({
          options: [
            { label: 'Jakarta (WIB)', value: 'Asia/Jakarta' },
            { label: 'Pontianak (WIB)', value: 'Asia/Pontianak' },
            { label: 'Makassar (WITA)', value: 'Asia/Makassar' },
            { label: 'Jayapura (WIT)', value: 'Asia/Jayapura' },
            { label: 'London', value: 'Europe/London' },
            { label: 'New York', value: 'America/New_York' },
            { label: 'Tokyo', value: 'Asia/Tokyo' }
          ]
        }),
        order: 1,
        isHidden: false,
        createdAt: now,
        updatedAt: now,
      }
    ], {})
  },

  async down(queryInterface) {
    const tools = await queryInterface.sequelize.query(
      `SELECT id FROM tools WHERE slug IN ('get_weather', 'get_time')`,
      { type: queryInterface.sequelize.QueryTypes.SELECT }
    )
    const ids = tools.map((i) => i.id)
    if (ids.length > 0) {
      await queryInterface.bulkDelete('tools_parameters', { toolId: ids }, {})
    }
  },
}

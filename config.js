require('dotenv').config();

const parseJson = (value, fallback) => {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};

module.exports = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  dashboardToken: process.env.DASHBOARD_TOKEN || process.env.ADMIN_PANEL_TOKEN,
  port: Number(process.env.PORT || process.env.SERVER_PORT || 8080),
  databasePath: process.env.DATABASE_PATH || './data/bot.sqlite',
  defaultTrialRoleId: process.env.DEFAULT_TRIAL_ROLE_ID || '',
  defaultRejectedRoleId: process.env.DEFAULT_REJECTED_ROLE_ID || '',
  defaultQuestions: ['Why do you want to join the staff team?', 'What experience do you have?', 'How old are you?'],
  roleShopItems: parseJson(process.env.ROLE_SHOP_ITEMS, [])
};

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const config = require('./config');

const dbPath = path.resolve(config.databasePath);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS guild_config (
 guild_id TEXT PRIMARY KEY, temp_voice_channel_id TEXT, temp_voice_category_id TEXT,
 application_channel_id TEXT, review_channel_id TEXT, special_role_id TEXT, rejected_role_id TEXT,
 questions TEXT, admin_role_ids TEXT, ticket_category_id TEXT, ticket_support_role_id TEXT,
 voice_panel_channel_id TEXT, role_shop_channel_id TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS applications (
 id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
 answers TEXT NOT NULL, status TEXT DEFAULT 'PENDING', reviewer_id TEXT, review_reason TEXT,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
 message_id TEXT, title TEXT NOT NULL, description TEXT, status TEXT DEFAULT 'OPEN',
 participants TEXT DEFAULT '[]', created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS warnings (
 id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
 moderator_id TEXT NOT NULL, level TEXT NOT NULL, reason TEXT NOT NULL, evidence_url TEXT,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS staff (
 guild_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT DEFAULT 'STAFF',
 added_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(guild_id,user_id)
);
CREATE TABLE IF NOT EXISTS user_coins (
 guild_id TEXT NOT NULL, user_id TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(guild_id,user_id)
);
CREATE TABLE IF NOT EXISTS audit_logs (
 id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, actor_id TEXT, action TEXT NOT NULL,
 target_id TEXT, details TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tickets (
 id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
 user_id TEXT NOT NULL, status TEXT DEFAULT 'OPEN', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS temp_voice (
 channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, owner_id TEXT NOT NULL,
 trusted TEXT DEFAULT '[]', blocked TEXT DEFAULT '[]', waiting INTEGER DEFAULT 0
);
`);

const DEFAULT_TRIAL_ROLE_ID = config.defaultTrialRoleId;
const DEFAULT_REJECTED_ROLE_ID = config.defaultRejectedRoleId;
const DEFAULT_QUESTIONS = config.defaultQuestions;

function getConfig(guildId) {
  let row = db.prepare('SELECT * FROM guild_config WHERE guild_id=?').get(guildId);
  if (!row) {
    db.prepare(`INSERT OR IGNORE INTO guild_config(guild_id,special_role_id,rejected_role_id,questions,admin_role_ids)
      VALUES(?,?,?,?,?)`).run(guildId, DEFAULT_TRIAL_ROLE_ID, DEFAULT_REJECTED_ROLE_ID, JSON.stringify(DEFAULT_QUESTIONS), '[]');
    row = db.prepare('SELECT * FROM guild_config WHERE guild_id=?').get(guildId);
  }
  return { ...row, questions: safeJson(row.questions, DEFAULT_QUESTIONS), admin_role_ids: safeJson(row.admin_role_ids, []) };
}
function safeJson(value, fallback) { try { return JSON.parse(value); } catch { return fallback; } }
function setConfig(guildId, values) {
  const allowed = ['temp_voice_channel_id','temp_voice_category_id','application_channel_id','review_channel_id','special_role_id','rejected_role_id','questions','admin_role_ids','ticket_category_id','ticket_support_role_id','voice_panel_channel_id','role_shop_channel_id'];
  const current = getConfig(guildId);
  const merged = { ...current, ...values };
  const fields = allowed.filter(k => Object.hasOwn(values, k));
  if (!fields.length) return current;
  const encoded = fields.map(k => `${k}=@${k}`).join(',');
  const params = { guild_id: guildId };
  for (const key of fields) params[key] = Array.isArray(merged[key]) ? JSON.stringify(merged[key]) : merged[key];
  db.prepare(`UPDATE guild_config SET ${encoded},updated_at=CURRENT_TIMESTAMP WHERE guild_id=@guild_id`).run(params);
  return getConfig(guildId);
}
function audit(guildId, actorId, action, targetId = null, details = {}) {
  db.prepare('INSERT INTO audit_logs(guild_id,actor_id,action,target_id,details) VALUES(?,?,?,?,?)')
    .run(guildId, actorId, action, targetId, JSON.stringify(details));
}
function getCoins(guildId, userId) {
  return db.prepare('SELECT balance FROM user_coins WHERE guild_id=? AND user_id=?').get(guildId, userId)?.balance || 0;
}
function addCoins(guildId, userId, amount) {
  if (!Number.isInteger(amount)) throw new Error('Coin amount must be an integer');
  db.prepare(`INSERT INTO user_coins(guild_id,user_id,balance) VALUES(?,?,?)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET balance=MAX(0,balance+excluded.balance)`).run(guildId, userId, amount);
  return getCoins(guildId, userId);
}
module.exports = { db, getConfig, setConfig, audit, getCoins, addCoins, DEFAULT_TRIAL_ROLE_ID, DEFAULT_REJECTED_ROLE_ID, DEFAULT_QUESTIONS, safeJson };

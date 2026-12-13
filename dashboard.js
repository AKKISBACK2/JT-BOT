const express = require('express');
const cors = require('cors');
const path = require('node:path');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, REST, Routes } = require('discord.js');
const config = require('./src/config');
const { db, getConfig, setConfig, audit, getCoins, addCoins, safeJson } = require('./src/db');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
const runtime = () => globalThis.justBotRuntime;
function requireAuth(req, res, next) {
  if (req.path === '/health') return next();
  const expected = config.dashboardToken;
  if (!expected) return res.status(503).json({ error: 'DASHBOARD_TOKEN is not configured' });
  const supplied = req.get('X-Dashboard-Token') || req.get('X-Access-Code') || (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (supplied !== expected) return res.status(401).json({ error: 'Unauthorized' });
  next();
}
app.use('/api', requireAuth);
const getGuild = id => runtime()?.client?.guilds?.cache?.get(id);
const getTextChannel = (guild, id) => guild?.channels?.cache?.get(id);

app.get('/api/health', (_req,res) => res.json({ ok: true, botReady: Boolean(runtime()?.client?.isReady()), uptime: process.uptime() }));
app.get('/api/auth/verify', (_req,res) => res.json({ ok: true }));
app.get('/api/bot-info', (_req,res) => { const c=runtime()?.client; res.json({ ready: Boolean(c?.isReady()), user: c?.user ? { id:c.user.id, username:c.user.username, avatar:c.user.displayAvatarURL() } : null, guildCount:c?.guilds?.cache?.size || 0 }); });
app.get('/api/guilds', (_req,res) => { const c=runtime()?.client; res.json((c?.guilds?.cache?.map(g=>({id:g.id,name:g.name,icon:g.iconURL()})) || [])); });
app.get('/api/guilds/:guildId/details', (req,res) => {
  const guild=getGuild(req.params.guildId); if(!guild) return res.status(404).json({error:'Guild not found'});
  const cfg=getConfig(guild.id);
  res.json({ guild:{id:guild.id,name:guild.name,memberCount:guild.memberCount}, config:cfg,
    applications:db.prepare('SELECT * FROM applications WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(guild.id).map(x=>({...x,answers:safeJson(x.answers,[])})),
    events:db.prepare('SELECT * FROM events WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(guild.id).map(x=>({...x,participants:safeJson(x.participants,[])})),
    warnings:db.prepare('SELECT * FROM warnings WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(guild.id),
    audit:db.prepare('SELECT * FROM audit_logs WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(guild.id)
  });
});
app.post('/api/guilds/:guildId/config', (req,res) => { if(!getGuild(req.params.guildId)) return res.status(404).json({error:'Guild not found'}); const cfg=setConfig(req.params.guildId,req.body||{}); audit(req.params.guildId,'dashboard','CONFIG_UPDATED',null,req.body||{}); res.json({ok:true,config:cfg}); });
app.post('/api/send-message', async (req,res) => {
  try { const {guildId,channelId,message}=req.body; const guild=getGuild(guildId); const channel=getTextChannel(guild,channelId); if(!channel?.isTextBased()) return res.status(404).json({error:'Text channel not found'}); const sent=await channel.send({content:String(message||'').slice(0,2000)}); audit(guildId,'dashboard','MESSAGE_SENT',channelId,{messageId:sent.id}); res.json({ok:true,messageId:sent.id}); } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/send-application-panel', async (req,res) => {
  try { const {guildId,channelId}=req.body; const channel=getTextChannel(getGuild(guildId),channelId); if(!channel?.isTextBased()) return res.status(404).json({error:'Text channel not found'}); const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('application_open').setLabel('Apply Now').setStyle(ButtonStyle.Success)); const msg=await channel.send({embeds:[new EmbedBuilder().setTitle('Staff Applications').setDescription('Press below to submit your application.')],components:[row]}); audit(guildId,'dashboard','APPLICATION_PANEL_SENT',channelId); res.json({ok:true,messageId:msg.id}); } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/send-voice-panel', async (req,res) => {
  try { const {guildId,channelId,triggerChannelId,categoryId}=req.body; setConfig(guildId,{temp_voice_channel_id:triggerChannelId,temp_voice_category_id:categoryId||null,voice_panel_channel_id:channelId}); const channel=getTextChannel(getGuild(guildId),channelId); if(channel?.isTextBased()) await channel.send({embeds:[new EmbedBuilder().setTitle('Temporary Voice Rooms').setDescription('Join the configured voice channel to create your own temporary room.')]}); audit(guildId,'dashboard','VOICE_PANEL_SENT',channelId); res.json({ok:true}); } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/ticket-panel', async (req,res) => {
  try { const {guildId,channelId,mentionType='none',mentionRoleId,customMessage='',bannerUrl}=req.body; const guild=getGuild(guildId); const channel=getTextChannel(guild,channelId); if(!channel?.isTextBased()) return res.status(404).json({error:'Text channel not found'}); const send=runtime()?.sendTicketPanel; if(send) { const msg=await send(channel,{mentionType,mentionRoleId,customMessage,bannerUrl}); return res.json({ok:true,messageId:msg.id,mode:'runtime'}); } const token=config.token; if(!token) return res.status(503).json({error:'Discord token unavailable'}); const rest=new REST({version:'10'}).setToken(token); const embed={title:'Support Center',description:'Press the button below to open a private support ticket.',color:5793266}; if(bannerUrl && /^https:\/\//i.test(bannerUrl)){try{const u=new URL(bannerUrl);if(['png','jpg','jpeg','gif','webp'].includes(u.pathname.split('.').pop().toLowerCase()))embed.image={url:bannerUrl};}catch{}} const content=[mentionType==='everyone'?'@everyone':mentionType==='here'?'@here':mentionType==='role'&&mentionRoleId?`<@&${mentionRoleId}>`:null,customMessage].filter(Boolean).join('\n'); const payload={embeds:[embed],components:[{type:1,components:[{type:2,style:1,label:'Open Ticket',custom_id:'ticket_open',emoji:{name:'🎫'}}]}],allowed_mentions:{parse:mentionType==='everyone'||mentionType==='here'?[mentionType]:[],roles:mentionType==='role'&&mentionRoleId?[mentionRoleId]:[]}}; if(content)payload.content=content; const sent=await rest.post(Routes.channelMessages(channelId),{body:payload}); return res.json({ok:true,messageId:sent.id,mode:'rest'}); } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/events/create', async (req,res) => {
  try { const {guildId,channelId,title,description=''}=req.body; const channel=getTextChannel(getGuild(guildId),channelId); if(!channel?.isTextBased()) return res.status(404).json({error:'Text channel not found'}); const result=db.prepare('INSERT INTO events(guild_id,channel_id,title,description,created_by) VALUES(?,?,?,?,?)').run(guildId,channelId,title,description,'dashboard'); const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`event_join_${result.lastInsertRowid}`).setLabel('Join Event').setStyle(ButtonStyle.Primary)); const msg=await channel.send({embeds:[new EmbedBuilder().setTitle(title).setDescription(description||'Join this event below.')],components:[row]}); db.prepare('UPDATE events SET message_id=? WHERE id=?').run(msg.id,result.lastInsertRowid); audit(guildId,'dashboard','EVENT_CREATED',String(result.lastInsertRowid),{title}); res.json({ok:true,eventId:result.lastInsertRowid,messageId:msg.id}); } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/events/:eventId/status', (req,res) => { const {status}=req.body; if(!['OPEN','CLOSED'].includes(status)) return res.status(400).json({error:'Status must be OPEN or CLOSED'}); const event=db.prepare('SELECT * FROM events WHERE id=?').get(req.params.eventId); if(!event) return res.status(404).json({error:'Event not found'}); db.prepare('UPDATE events SET status=? WHERE id=?').run(status,event.id); audit(event.guild_id,'dashboard','EVENT_STATUS_CHANGED',String(event.id),{status}); res.json({ok:true}); });
app.post('/api/applications/:appId/review', async (req,res) => {
  try { const {decision,reason=''}=req.body; if(!['ACCEPT','REJECT'].includes(decision)) return res.status(400).json({error:'Decision must be ACCEPT or REJECT'}); const item=db.prepare('SELECT * FROM applications WHERE id=?').get(req.params.appId); if(!item) return res.status(404).json({error:'Application not found'}); if(item.status!=='PENDING') return res.status(409).json({error:'Application already reviewed'}); const guild=getGuild(item.guild_id); const cfg=getConfig(item.guild_id); const member=await guild?.members.fetch(item.user_id).catch(()=>null); if(member) { const roleId=decision==='ACCEPT'?cfg.special_role_id:cfg.rejected_role_id; if(roleId) await member.roles.add(roleId); if(decision==='ACCEPT'&&cfg.rejected_role_id) await member.roles.remove(cfg.rejected_role_id).catch(()=>{}); if(decision==='REJECT'&&cfg.special_role_id) await member.roles.remove(cfg.special_role_id).catch(()=>{}); } db.prepare('UPDATE applications SET status=?,reviewer_id=?,review_reason=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?').run(decision,'dashboard',reason,item.id); if(decision==='ACCEPT') db.prepare('INSERT OR REPLACE INTO staff(guild_id,user_id,role) VALUES(?,?,?)').run(item.guild_id,item.user_id,'STAFF'); else db.prepare('DELETE FROM staff WHERE guild_id=? AND user_id=?').run(item.guild_id,item.user_id); audit(item.guild_id,'dashboard',`APPLICATION_${decision}`,item.user_id,{applicationId:item.id,reason}); res.json({ok:true}); } catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/coins/adjust', (req,res) => { try { const {guildId,userId,amount}=req.body; if(!Number.isInteger(amount)) return res.status(400).json({error:'amount must be an integer'}); const balance=addCoins(guildId,userId,amount); audit(guildId,'dashboard','COINS_ADJUSTED',userId,{amount,balance}); res.json({ok:true,balance}); } catch(e){res.status(400).json({error:e.message});} });
app.post('/api/warnings/add', (req,res) => { try { const {guildId,userId,moderatorId='dashboard',level,reason,evidenceUrl=null}=req.body; if(!['LOW','MEDIUM','HIGH'].includes(level)) return res.status(400).json({error:'Invalid warning level'}); const result=db.prepare('INSERT INTO warnings(guild_id,user_id,moderator_id,level,reason,evidence_url) VALUES(?,?,?,?,?,?)').run(guildId,userId,moderatorId,level,reason,evidenceUrl); audit(guildId,moderatorId,'WARNING_ADDED',userId,{warningId:result.lastInsertRowid,level,reason,evidenceUrl}); res.json({ok:true,warningId:result.lastInsertRowid}); } catch(e){res.status(400).json({error:e.message});} });
app.get('/api/role-shop', (_req,res) => res.json(config.roleShopItems));
app.post('/api/role-shop/buy', async (req,res) => { try { const {guildId,userId,itemId}=req.body; const item=config.roleShopItems.find(x=>String(x.id)===String(itemId)); if(!item) return res.status(404).json({error:'Item not found'}); const balance=getCoins(guildId,userId); if(balance<Number(item.price)) return res.status(400).json({error:'Insufficient coins'}); const guild=getGuild(guildId); const member=await guild?.members.fetch(userId); if(!member) return res.status(404).json({error:'Member not found'}); await member.roles.add(item.roleId); addCoins(guildId,userId,-Number(item.price)); audit(guildId,'dashboard','ROLE_PURCHASED',userId,{itemId,roleId:item.roleId,price:item.price}); res.json({ok:true,balance:getCoins(guildId,userId)}); } catch(e){res.status(400).json({error:e.message});} });
app.post('/api/send-role-shop-panel', async (req,res) => { try { const {guildId,channelId}=req.body; const channel=getTextChannel(getGuild(guildId),channelId); if(!channel?.isTextBased()) return res.status(404).json({error:'Text channel not found'}); const rows=config.roleShopItems.slice(0,5).map(item=>new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop_buy_${item.id}`).setLabel(`${item.name} - ${item.price} coins`).setStyle(ButtonStyle.Primary))); const msg=await channel.send({embeds:[new EmbedBuilder().setTitle('Role Shop').setDescription(config.roleShopItems.map(x=>`${x.name}: ${x.price} coins`).join('\n')||'No items configured.')],components:rows}); audit(guildId,'dashboard','ROLE_SHOP_PANEL_SENT',channelId); res.json({ok:true,messageId:msg.id}); } catch(e){res.status(400).json({error:e.message});} });

// ---- Neon dashboard routes ----
const NEON = 0x9333ea;
const BANNER = 'https://i.imgur.com/QFcF3WQ.gif';
const FOOTER = 'JT-BOT \u2022 PREMIUM SYSTEM';

db.exec('CREATE TABLE IF NOT EXISTS dash_settings(guild_id TEXT, k TEXT, v TEXT, PRIMARY KEY(guild_id,k))');
db.exec('CREATE TABLE IF NOT EXISTS dash_daily(guild_id TEXT, user_id TEXT, last_at INTEGER, PRIMARY KEY(guild_id,user_id))');

const lines = t => String(t || '').split('\n').map(s => s.trim()).filter(Boolean);
const fail = (status, message) => Object.assign(new Error(message), { status });
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => res.status(e.status || 400).json({ ok: false, error: e.message }));

function gidOf(req) {
  const c = runtime()?.client;
  const id = req.query.guildId || req.body?.guildId || config.guildId || c?.guilds?.cache?.first()?.id;
  if (!id) throw fail(400, 'guildId is required');
  return String(id);
}
function guildOf(gid) {
  const g = getGuild(gid);
  if (!g) throw fail(404, 'Guild not found');
  return g;
}
function channelOf(gid, channelId) {
  if (!channelId) throw fail(400, 'channelId is required');
  const ch = getTextChannel(guildOf(gid), channelId);
  if (!ch?.isTextBased()) throw fail(404, 'Text channel not found');
  return ch;
}
function dashGet(gid) {
  const out = {};
  for (const r of db.prepare('SELECT k,v FROM dash_settings WHERE guild_id=?').all(gid)) {
    try { out[r.k] = JSON.parse(r.v); } catch { out[r.k] = r.v; }
  }
  return out;
}
const MIRROR = { trialRoleId: 'special_role_id', rejectedRoleId: 'rejected_role_id', temp_voice_channel_id: 'temp_voice_channel_id', temp_voice_category_id: 'temp_voice_category_id' };
function dashSet(gid, patch) {
  const ins = db.prepare('INSERT OR REPLACE INTO dash_settings(guild_id,k,v) VALUES(?,?,?)');
  const mirror = {};
  for (const k of Object.keys(patch)) {
    ins.run(gid, k, JSON.stringify(patch[k]));
    if (MIRROR[k] && patch[k]) mirror[MIRROR[k]] = patch[k];
  }
  if (Object.keys(mirror).length) {
    try { setConfig(gid, mirror); } catch (e) { console.error('Config mirror failed:', e.message); }
  }
}
function shopItems(gid) {
  const s = dashGet(gid);
  if (Array.isArray(s.shop) && s.shop.length) return s.shop;
  return (config.roleShopItems || []).map(i => ({ key: String(i.id), name: i.name, roleId: i.roleId, price: Number(i.price) }));
}
function count(sql, ...args) {
  try { return Number(db.prepare(sql).get(...args)?.c || 0); } catch { return 0; }
}

function styledEmbed(o, guild, gid) {
  const parts = [];
  if (o.description) parts.push(String(o.description));
  if (o.steps) parts.push('```\n' + lines(o.steps).join('\n') + '\n```');
  if (o.rules) parts.push('```\n' + lines(o.rules).map(l => (l.startsWith('\u2022') ? l : '\u2022 ' + l)).join('\n') + '\n```');
  if (o.notes) parts.push(String(o.notes));
  const e = new EmbedBuilder()
    .setColor(parseInt(String(o.color || '9333ea').replace('#', ''), 16) || NEON)
    .setFooter({ text: FOOTER })
    .setTimestamp();
  if (o.title) e.setTitle(String(o.title).slice(0, 256));
  const d = parts.join('\n\n').slice(0, 4000);
  if (d) e.setDescription(d);
  const th = o.thumbnail || guild.iconURL() || runtime()?.client?.user?.displayAvatarURL();
  if (th) e.setThumbnail(th);
  if (o.image !== 'none') e.setImage(o.image || dashGet(gid).bannerUrl || BANNER);
  if (Array.isArray(o.fields) && o.fields.length) {
    e.addFields(o.fields.slice(0, 25).map(f => ({ name: String(f.name).slice(0, 256), value: String(f.value).slice(0, 1024), inline: !!f.inline })));
  }
  return e;
}
function mentionOf(o) {
  let content = o.content ? String(o.content) : '';
  const parse = [];
  const roles = [];
  if (o.mention === 'everyone') { content = '@everyone\n' + content; parse.push('everyone'); }
  else if (o.mention === 'here') { content = '@here\n' + content; parse.push('everyone'); }
  else if (o.mention === 'role' && o.mentionRoleId) { content = `<@&${o.mentionRoleId}>\n` + content; roles.push(String(o.mentionRoleId)); }
  return { content: content.trim() || undefined, allowedMentions: { parse, roles } };
}
function sendStyled(gid, o, components) {
  const channel = channelOf(gid, o.channelId);
  const payload = { ...mentionOf(o), embeds: [styledEmbed(o, guildOf(gid), gid)] };
  if (components?.length) payload.components = components;
  return channel.send(payload);
}

const TV = [
  ['tv_btn_name', 'Name', '\u270f\ufe0f', 2], ['tv_btn_limit', 'Limit', '\ud83d\udc65', 2], ['tv_btn_privacy', 'Privacy', '\ud83d\udd12', 2],
  ['tv_btn_waiting', 'Waiting', '\u23f3', 2], ['tv_btn_chat', 'Chat', '\ud83d\udcac', 2], ['tv_btn_trust', 'Trust', '\u2705', 3],
  ['tv_btn_untrust', 'Untrust', '\u274c', 2], ['tv_btn_invite', 'Invite', '\ud83d\udce8', 2], ['tv_btn_kick', 'Kick', '\ud83d\udc62', 2],
  ['tv_btn_region', 'Region', '\ud83c\udf10', 2], ['tv_btn_block', 'Block', '\u26d4', 2], ['tv_btn_unblock', 'Unblock', '\ud83d\udd13', 2],
  ['tv_btn_claim', 'Claim', '\ud83d\udc51', 1], ['tv_btn_transfer', 'Transfer', '\ud83d\udd01', 1], ['tv_btn_delete', 'Delete', '\ud83d\uddd1\ufe0f', 4]
];
const HELP = [
  ['/application-panel', 'Staff application panel'], ['/ticket-panel', 'Customer service panel'], ['/tempvoice-setup', 'Temporary voice setup'],
  ['/event', 'Create an event'], ['/balance', 'Show your balance'], ['/daily', 'Daily reward'], ['/leaderboard', 'Top balances'],
  ['/warn', 'Warn a member'], ['/warnings', 'List warnings'], ['/warning-remove', 'Remove a warning'], ['/setup', 'Server setup'], ['/stats', 'System stats']
];

app.get('/api/guild-info', wrap(async (req, res) => {
  const gid = gidOf(req);
  const g = guildOf(gid);
  res.json({
    ok: true, guildId: gid, name: g.name, icon: g.iconURL() || runtime()?.client?.user?.displayAvatarURL() || '',
    channels: g.channels.cache.map(c => ({ id: c.id, name: c.name, type: c.type, parent: c.parentId })),
    roles: g.roles.cache.map(r => ({ id: r.id, name: r.name }))
  });
}));

app.get('/api/settings', wrap(async (req, res) => {
  const gid = gidOf(req);
  const s = dashGet(gid);
  s.shop = shopItems(gid);
  s.guildId = s.guildId || gid;
  res.json({ ok: true, settings: s });
}));

app.put('/api/settings', wrap(async (req, res) => {
  const gid = gidOf(req);
  const patch = req.body && typeof req.body === 'object' ? { ...req.body } : {};
  delete patch.guildId;
  dashSet(gid, patch);
  audit(gid, 'dashboard', 'SETTINGS_UPDATED', null, Object.keys(patch));
  res.json({ ok: true });
}));

app.post('/api/setup', wrap(async (req, res) => {
  const gid = gidOf(req);
  const patch = {};
  for (const k of ['logChannelId', 'staffRoleId', 'bannerUrl', 'dailyReward']) if (req.body?.[k] !== undefined && req.body[k] !== '') patch[k] = req.body[k];
  dashSet(gid, patch);
  audit(gid, 'dashboard', 'SETUP_SAVED', null, patch);
  res.json({ ok: true, saved: Object.keys(patch) });
}));

app.get('/api/stats', wrap(async (req, res) => {
  const gid = gidOf(req);
  const warnActive = count('SELECT COUNT(*) c FROM warnings WHERE guild_id=? AND active=1', gid) || count('SELECT COUNT(*) c FROM warnings WHERE guild_id=?', gid);
  const logs = db.prepare('SELECT * FROM audit_logs WHERE guild_id=? ORDER BY id DESC LIMIT 20').all(gid).map(r => ({
    id: r.id, action: r.action || r.type || '', target: r.target || r.target_id || '',
    details: typeof r.details === 'string' ? r.details : JSON.stringify(r.details || r.metadata || ''), created_at: r.created_at || ''
  }));
  res.json({
    ok: true, guildId: gid, logs,
    stats: {
      guilds: runtime()?.client?.guilds?.cache?.size || 0,
      applications: count('SELECT COUNT(*) c FROM applications WHERE guild_id=?', gid),
      warnings: warnActive,
      staff: count('SELECT COUNT(*) c FROM staff WHERE guild_id=?', gid),
      events: count('SELECT COUNT(*) c FROM events WHERE guild_id=?', gid)
    }
  });
}));

app.post('/api/send/embed', wrap(async (req, res) => {
  const gid = gidOf(req);
  const msg = await sendStyled(gid, req.body || {}, []);
  audit(gid, 'dashboard', 'EMBED_SENT', req.body.channelId, { messageId: msg.id });
  res.json({ ok: true, messageId: msg.id });
}));

app.post('/api/panels/:type', wrap(async (req, res) => {
  const gid = gidOf(req);
  const o = req.body || {};
  const type = req.params.type;
  let components = [];
  if (type === 'application') {
    components = [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('application_open').setLabel(o.buttonLabel || 'Apply Now').setEmoji('\ud83d\udcdd').setStyle(ButtonStyle.Success))];
  } else if (type === 'ticket') {
    const send = runtime()?.sendTicketPanel;
    if (send) {
      const msg = await send(channelOf(gid, o.channelId), { mentionType: o.mention || 'none', mentionRoleId: o.mentionRoleId, customMessage: o.content || '', bannerUrl: o.image });
      audit(gid, 'dashboard', 'TICKET_PANEL_SENT', o.channelId, { messageId: msg.id, mode: 'runtime' });
      return res.json({ ok: true, messageId: msg.id, mode: 'runtime' });
    }
    components = [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_open').setLabel('Open Ticket').setEmoji('\ud83c\udfab').setStyle(ButtonStyle.Primary))];
  } else if (type === 'tempvoice') {
    for (let i = 0; i < TV.length; i += 5) {
      components.push(new ActionRowBuilder().addComponents(TV.slice(i, i + 5).map(b => new ButtonBuilder().setCustomId(b[0]).setLabel(b[1]).setEmoji(b[2]).setStyle(b[3]))));
    }
  } else if (type === 'shop') {
    const items = shopItems(gid).slice(0, 5);
    o.steps = items.map(i => `${i.name} - ${i.price} coins`).join('\n');
    components = [new ActionRowBuilder().addComponents(items.map(i => new ButtonBuilder().setCustomId(`shop_buy_${i.key}`).setLabel(i.name).setEmoji('\ud83d\uded2').setStyle(ButtonStyle.Primary)))];
  } else if (type === 'help') {
    o.steps = HELP.map(h => `${h[0]} -> ${h[1]}`).join('\n');
  } else {
    throw fail(404, 'Unknown panel type');
  }
  const msg = await sendStyled(gid, o, components);
  audit(gid, 'dashboard', `PANEL_SENT_${type.toUpperCase()}`, o.channelId, { messageId: msg.id });
  res.json({ ok: true, messageId: msg.id });
}));

app.get('/api/applications', wrap(async (req, res) => {
  const gid = gidOf(req);
  const want = String(req.query.status || '').toUpperCase();
  const rows = db.prepare('SELECT * FROM applications WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(gid);
  const norm = s => (s === 'ACCEPT' ? 'ACCEPTED' : s === 'REJECT' ? 'REJECTED' : s);
  const g = getGuild(gid);
  const items = rows.map(x => ({ ...x, status: norm(x.status), reason: x.review_reason || '', username: g?.members?.cache?.get(x.user_id)?.user?.username || '', answers: safeJson(x.answers, []) }))
    .filter(x => !want || x.status === want);
  res.json({ ok: true, items });
}));

async function reviewApp(id, decision, reason) {
  const item = db.prepare('SELECT * FROM applications WHERE id=?').get(id);
  if (!item) throw fail(404, 'Application not found');
  if (item.status !== 'PENDING') throw fail(409, 'Application already reviewed');
  const guild = getGuild(item.guild_id);
  const cfg = getConfig(item.guild_id);
  const member = await guild?.members.fetch(item.user_id).catch(() => null);
  if (member) {
    const roleId = decision === 'ACCEPT' ? cfg.special_role_id : cfg.rejected_role_id;
    if (roleId) await member.roles.add(roleId);
    if (decision === 'ACCEPT' && cfg.rejected_role_id) await member.roles.remove(cfg.rejected_role_id).catch(() => {});
    if (decision === 'REJECT' && cfg.special_role_id) await member.roles.remove(cfg.special_role_id).catch(() => {});
    await member.send(decision === 'ACCEPT' ? 'Your staff application was accepted.' : `Your staff application was rejected.${reason ? '\nReason: ' + reason : ''}`).catch(() => {});
  }
  db.prepare('UPDATE applications SET status=?,reviewer_id=?,review_reason=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?').run(decision, 'dashboard', reason, item.id);
  if (decision === 'ACCEPT') db.prepare('INSERT OR REPLACE INTO staff(guild_id,user_id,role) VALUES(?,?,?)').run(item.guild_id, item.user_id, 'STAFF');
  else db.prepare('DELETE FROM staff WHERE guild_id=? AND user_id=?').run(item.guild_id, item.user_id);
  audit(item.guild_id, 'dashboard', `APPLICATION_${decision}`, item.user_id, { applicationId: item.id, reason });
}
app.post('/api/applications/:id/accept', wrap(async (req, res) => { await reviewApp(req.params.id, 'ACCEPT', ''); res.json({ ok: true }); }));
app.post('/api/applications/:id/reject', wrap(async (req, res) => { await reviewApp(req.params.id, 'REJECT', String(req.body?.reason || '')); res.json({ ok: true }); }));

function eventRow(id, disabled) {
  return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`event_join_${id}`).setLabel(disabled ? 'Closed' : 'Join Event').setEmoji('\ud83c\udf89').setStyle(ButtonStyle.Primary).setDisabled(!!disabled));
}
app.get('/api/events', wrap(async (req, res) => {
  const gid = gidOf(req);
  const items = db.prepare('SELECT * FROM events WHERE guild_id=? ORDER BY id DESC LIMIT 50').all(gid).map(e => ({ ...e, participants: safeJson(e.participants, []).length }));
  res.json({ ok: true, items });
}));
app.post('/api/events', wrap(async (req, res) => {
  const gid = gidOf(req);
  const o = req.body || {};
  if (!o.title) throw fail(400, 'title is required');
  channelOf(gid, o.channelId);
  const desc = [o.description, o.prize ? `Prize: ${o.prize}` : ''].filter(Boolean).join('\n');
  const result = db.prepare('INSERT INTO events(guild_id,channel_id,title,description,created_by) VALUES(?,?,?,?,?)').run(gid, o.channelId, o.title, desc, 'dashboard');
  const id = result.lastInsertRowid;
  const fields = o.prize ? [{ name: 'Prize', value: o.prize }] : [];
  const msg = await sendStyled(gid, { ...o, title: o.title, fields }, [eventRow(id, false)]);
  db.prepare('UPDATE events SET message_id=? WHERE id=?').run(msg.id, id);
  audit(gid, 'dashboard', 'EVENT_CREATED', String(id), { title: o.title });
  res.json({ ok: true, id, messageId: msg.id });
}));
app.post('/api/events/:id/toggle', wrap(async (req, res) => {
  const ev = db.prepare('SELECT * FROM events WHERE id=?').get(req.params.id);
  if (!ev) throw fail(404, 'Event not found');
  const next = ev.status === 'OPEN' ? 'CLOSED' : 'OPEN';
  db.prepare('UPDATE events SET status=? WHERE id=?').run(next, ev.id);
  try {
    const ch = getTextChannel(getGuild(ev.guild_id), ev.channel_id);
    const msg = await ch.messages.fetch(ev.message_id);
    await msg.edit({ components: [eventRow(ev.id, next === 'CLOSED')] });
  } catch (e) { console.error('Event message update failed:', e.message); }
  audit(ev.guild_id, 'dashboard', 'EVENT_STATUS_CHANGED', String(ev.id), { status: next });
  res.json({ ok: true, status: next });
}));

app.get('/api/coins/leaderboard', wrap(async (req, res) => {
  const gid = gidOf(req);
  const g = getGuild(gid);
  const rows = db.prepare('SELECT user_id, balance FROM coins WHERE guild_id=? ORDER BY balance DESC LIMIT 25').all(gid);
  const items = await Promise.all(rows.map(async (r, i) => {
    const m = i < 10 ? await g?.members.fetch(r.user_id).catch(() => null) : null;
    return { rank: i + 1, userId: r.user_id, balance: Number(r.balance), name: m?.displayName || r.user_id };
  }));
  res.json({ ok: true, items });
}));
app.get('/api/coins/balance/:userId', wrap(async (req, res) => {
  res.json({ ok: true, balance: Number(getCoins(gidOf(req), req.params.userId)) });
}));
app.post('/api/coins/daily', wrap(async (req, res) => {
  const gid = gidOf(req);
  const userId = req.body?.userId;
  if (!userId) throw fail(400, 'userId is required');
  const last = db.prepare('SELECT last_at FROM dash_daily WHERE guild_id=? AND user_id=?').get(gid, userId)?.last_at || 0;
  if (!req.body.force && Date.now() - last < 86400000) throw fail(429, 'Daily reward already claimed in the last 24 hours');
  const reward = Number(dashGet(gid).dailyReward) || 100;
  const balance = addCoins(gid, userId, reward);
  db.prepare('INSERT OR REPLACE INTO dash_daily(guild_id,user_id,last_at) VALUES(?,?,?)').run(gid, userId, Date.now());
  audit(gid, 'dashboard', 'DAILY_RECORDED', userId, { reward, balance });
  res.json({ ok: true, reward, balance });
}));
app.post('/api/shop/grant', wrap(async (req, res) => {
  const gid = gidOf(req);
  const { userId, key, purchase } = req.body || {};
  const item = shopItems(gid).find(i => String(i.key) === String(key));
  if (!item) throw fail(404, 'Shop item not found');
  if (!item.roleId) throw fail(400, 'This item has no role configured');
  const member = await guildOf(gid).members.fetch(userId).catch(() => null);
  if (!member) throw fail(404, 'Member not found');
  let balance = null;
  if (purchase) {
    if (getCoins(gid, userId) < Number(item.price)) throw fail(402, 'Insufficient coins');
    balance = addCoins(gid, userId, -Number(item.price));
  }
  await member.roles.add(item.roleId);
  audit(gid, 'dashboard', purchase ? 'ROLE_PURCHASED' : 'ROLE_GRANTED', userId, { key, roleId: item.roleId });
  res.json({ ok: true, balance });
}));

app.get('/api/warnings', wrap(async (req, res) => {
  const gid = gidOf(req);
  const rows = req.query.userId
    ? db.prepare('SELECT * FROM warnings WHERE guild_id=? AND user_id=? ORDER BY id DESC LIMIT 100').all(gid, String(req.query.userId))
    : db.prepare('SELECT * FROM warnings WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(gid);
  res.json({ ok: true, items: rows.map(w => ({ ...w, severity: w.level, evidence: w.evidence_url || '', active: w.active === undefined ? 1 : w.active })) });
}));
app.post('/api/warnings', wrap(async (req, res) => {
  const gid = gidOf(req);
  const { userId, severity = 'LOW', reason, evidence = null } = req.body || {};
  if (!userId || !reason) throw fail(400, 'userId and reason are required');
  if (!['LOW', 'MEDIUM', 'HIGH'].includes(severity)) throw fail(400, 'Invalid warning level');
  const result = db.prepare('INSERT INTO warnings(guild_id,user_id,moderator_id,level,reason,evidence_url) VALUES(?,?,?,?,?,?)').run(gid, userId, 'dashboard', severity, reason, evidence || null);
  audit(gid, 'dashboard', 'WARNING_ADDED', userId, { warningId: result.lastInsertRowid, severity, reason });
  res.json({ ok: true, id: result.lastInsertRowid });
}));
app.delete('/api/warnings/:id', wrap(async (req, res) => {
  const row = db.prepare('SELECT * FROM warnings WHERE id=?').get(req.params.id);
  if (!row) throw fail(404, 'Warning not found');
  try { db.prepare('UPDATE warnings SET active=0 WHERE id=?').run(row.id); }
  catch { db.prepare('DELETE FROM warnings WHERE id=?').run(row.id); }
  audit(row.guild_id, 'dashboard', 'WARNING_REMOVED', row.user_id, { warningId: row.id });
  res.json({ ok: true });
}));


const port=Number(process.env.PORT||process.env.SERVER_PORT||8080);
app.listen(port,'0.0.0.0',()=>console.log(`Dashboard listening on ${port}`));
module.exports=app;

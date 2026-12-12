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

const port=Number(process.env.PORT||process.env.SERVER_PORT||8080);
app.listen(port,'0.0.0.0',()=>console.log(`Dashboard listening on ${port}`));
module.exports=app;

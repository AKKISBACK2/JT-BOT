const {
  Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder,
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder,
  TextInputBuilder, TextInputStyle, ChannelType, PermissionFlagsBits
} = require('discord.js');
const config = require('./config');
const { db, getConfig, setConfig, audit, getCoins, addCoins, safeJson } = require('./db');
const { sendTicketPanel, handleTicketInteraction } = require('./ticketSystem');

if (!config.token) throw new Error('DISCORD_TOKEN is required');
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates], partials: [Partials.Channel] });
const commands = [
  new SlashCommandBuilder().setName('setup').setDescription('Configure bot channels and roles').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('ticket-panel').setDescription('Send a ticket panel').addChannelOption(o => o.setName('channel').setDescription('Target text channel').addChannelTypes(ChannelType.GuildText).setRequired(true)),
  new SlashCommandBuilder().setName('apply-panel').setDescription('Send the staff application panel').addChannelOption(o => o.setName('channel').setDescription('Target text channel').addChannelTypes(ChannelType.GuildText).setRequired(true)),
  new SlashCommandBuilder().setName('event').setDescription('Create an event').addStringOption(o => o.setName('title').setDescription('Event title').setRequired(true)).addStringOption(o => o.setName('description').setDescription('Event description').setRequired(false)),
  new SlashCommandBuilder().setName('coins').setDescription('Check your coin balance'),
  new SlashCommandBuilder().setName('shop').setDescription('Show the role shop'),
  new SlashCommandBuilder().setName('warn').setDescription('Warn a member').addUserOption(o => o.setName('member').setDescription('Member').setRequired(true)).addStringOption(o => o.setName('level').setDescription('Warning level').setRequired(true).addChoices({name:'LOW',value:'LOW'},{name:'MEDIUM',value:'MEDIUM'},{name:'HIGH',value:'HIGH'})).addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true))
].map(c => c.toJSON());

client.once('ready', async () => {
  console.log(`Ready as ${client.user.tag}`);
  if (config.clientId) {
    const rest = new REST({ version: '10' }).setToken(config.token);
    await rest.put(Routes.applicationCommands(config.clientId), { body: commands });
    console.log('Slash commands registered');
  }
  globalThis.justBotRuntime = { client, sendTicketPanel, ticketConfig: {} };
  require('../dashboard');
});

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isButton() && ['ticket_open','ticket_close'].includes(interaction.customId)) return await handleTicketInteraction(interaction);
    if (interaction.isButton() && interaction.customId === 'application_open') {
      const questions = getConfig(interaction.guildId).questions || config.defaultQuestions;
      const modal = new ModalBuilder().setCustomId('application_submit').setTitle('Staff Application');
      const rows = questions.slice(0, 5).map((q, i) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(`answer_${i}`).setLabel(String(q).slice(0, 45)).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)));
      modal.addComponents(...rows);
      return await interaction.showModal(modal);
    }
    if (interaction.isModalSubmit() && interaction.customId === 'application_submit') {
      await interaction.deferReply({ ephemeral: true });
      const questions = getConfig(interaction.guildId).questions || config.defaultQuestions;
      const answers = questions.slice(0, 5).map((question, i) => ({ question, answer: interaction.fields.getTextInputValue(`answer_${i}`) }));
      const result = db.prepare('INSERT INTO applications(guild_id,user_id,answers) VALUES(?,?,?)').run(interaction.guildId, interaction.user.id, JSON.stringify(answers));
      const cfg = getConfig(interaction.guildId);
      const reviewChannel = cfg.review_channel_id && interaction.guild.channels.cache.get(cfg.review_channel_id);
      if (reviewChannel) {
        const embed = new EmbedBuilder().setTitle(`Application #${result.lastInsertRowid}`).setDescription(`Applicant: <@${interaction.user.id}>\n${answers.map(a => `**${a.question}**\n${a.answer}`).join('\n\n')}`).setColor(0xf1c40f);
        const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`app_accept_${result.lastInsertRowid}`).setLabel('Accept').setStyle(ButtonStyle.Success), new ButtonBuilder().setCustomId(`app_reject_${result.lastInsertRowid}`).setLabel('Reject').setStyle(ButtonStyle.Danger));
        await reviewChannel.send({ embeds: [embed], components: [row] });
      }
      audit(interaction.guildId, interaction.user.id, 'APPLICATION_SUBMITTED', interaction.user.id, { applicationId: result.lastInsertRowid });
      return interaction.editReply({ content: 'Your application has been submitted.' });
    }
    if (interaction.isButton() && /^app_(accept|reject)_\d+$/.test(interaction.customId)) {
      await interaction.deferReply({ ephemeral: true });
      const [, decision, id] = interaction.customId.match(/^app_(accept|reject)_(\d+)$/);
      const app = db.prepare('SELECT * FROM applications WHERE id=? AND guild_id=?').get(id, interaction.guildId);
      if (!app || app.status !== 'PENDING') return interaction.editReply({ content: 'This application is no longer pending.' });
      const cfg = getConfig(interaction.guildId);
      const member = await interaction.guild.members.fetch(app.user_id).catch(() => null);
      if (member && decision === 'accept' && cfg.special_role_id) await member.roles.add(cfg.special_role_id).catch(() => {});
      if (member && decision === 'reject' && cfg.rejected_role_id) await member.roles.add(cfg.rejected_role_id).catch(() => {});
      db.prepare('UPDATE applications SET status=?,reviewer_id=?,reviewed_at=CURRENT_TIMESTAMP WHERE id=?').run(decision.toUpperCase(), interaction.user.id, id);
      if (decision === 'accept') db.prepare('INSERT OR REPLACE INTO staff(guild_id,user_id,role) VALUES(?,?,?)').run(interaction.guildId, app.user_id, 'STAFF');
      audit(interaction.guildId, interaction.user.id, `APPLICATION_${decision.toUpperCase()}`, app.user_id, { applicationId: Number(id) });
      await interaction.message.edit({ components: [] });
      return interaction.editReply({ content: `Application ${decision}ed.` });
    }
    if (interaction.isButton() && interaction.customId.startsWith('event_join_')) {
      await interaction.deferReply({ ephemeral: true });
      const id = interaction.customId.slice('event_join_'.length);
      const event = db.prepare('SELECT * FROM events WHERE id=? AND guild_id=?').get(id, interaction.guildId);
      if (!event || event.status !== 'OPEN') return interaction.editReply({ content: 'This event is closed.' });
      const participants = safeJson(event.participants, []);
      if (participants.includes(interaction.user.id)) return interaction.editReply({ content: 'You are already registered.' });
      participants.push(interaction.user.id);
      db.prepare('UPDATE events SET participants=? WHERE id=?').run(JSON.stringify(participants), id);
      return interaction.editReply({ content: 'You have joined the event.' });
    }
    if (interaction.isButton() && interaction.customId.startsWith('shop_buy_')) {
      await interaction.deferReply({ ephemeral: true });
      const itemId = interaction.customId.slice('shop_buy_'.length);
      const item = config.roleShopItems.find(x => String(x.id) === itemId);
      if (!item) return interaction.editReply({ content: 'Shop item not found.' });
      const balance = getCoins(interaction.guildId, interaction.user.id);
      if (balance < Number(item.price)) return interaction.editReply({ content: 'Not enough coins.' });
      const member = await interaction.guild.members.fetch(interaction.user.id);
      await member.roles.add(item.roleId);
      addCoins(interaction.guildId, interaction.user.id, -Number(item.price));
      audit(interaction.guildId, interaction.user.id, 'ROLE_PURCHASED', item.roleId, { itemId, price: item.price });
      return interaction.editReply({ content: `Purchased ${item.name}. Remaining balance: ${getCoins(interaction.guildId, interaction.user.id)}` });
    }
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'setup') {
      const cfg = getConfig(interaction.guildId);
      return interaction.reply({ ephemeral: true, content: `Configuration initialized. Application channel: ${cfg.application_channel_id || 'not set'}; review channel: ${cfg.review_channel_id || 'not set'}. Use the web dashboard to configure IDs.` });
    }
    if (interaction.commandName === 'ticket-panel') {
      await interaction.deferReply({ ephemeral: true });
      const channel = interaction.options.getChannel('channel');
      await sendTicketPanel(channel);
      return interaction.editReply({ content: `Ticket panel sent to ${channel}.` });
    }
    if (interaction.commandName === 'apply-panel') {
      await interaction.deferReply({ ephemeral: true });
      const channel = interaction.options.getChannel('channel');
      const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('application_open').setLabel('Apply Now').setStyle(ButtonStyle.Success));
      await channel.send({ embeds: [new EmbedBuilder().setTitle('Staff Applications').setDescription('Press below to submit your application.').setColor(0x2ecc71)], components: [row] });
      return interaction.editReply({ content: `Application panel sent to ${channel}.` });
    }
    if (interaction.commandName === 'event') {
      await interaction.deferReply({ ephemeral: true });
      const title = interaction.options.getString('title');
      const description = interaction.options.getString('description') || 'Join this event using the button below.';
      const channel = interaction.channel;
      const result = db.prepare('INSERT INTO events(guild_id,channel_id,title,description,created_by) VALUES(?,?,?,?,?)').run(interaction.guildId, channel.id, title, description, interaction.user.id);
      const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`event_join_${result.lastInsertRowid}`).setLabel('Join Event').setStyle(ButtonStyle.Primary));
      const message = await channel.send({ embeds: [new EmbedBuilder().setTitle(title).setDescription(description).setColor(0x3498db)], components: [row] });
      db.prepare('UPDATE events SET message_id=? WHERE id=?').run(message.id, result.lastInsertRowid);
      audit(interaction.guildId, interaction.user.id, 'EVENT_CREATED', String(result.lastInsertRowid), { title });
      return interaction.editReply({ content: `Event created: ${message.url}` });
    }
    if (interaction.commandName === 'coins') return interaction.reply({ ephemeral: true, content: `Your balance: ${getCoins(interaction.guildId, interaction.user.id)} coins.` });
    if (interaction.commandName === 'shop') {
      const items = config.roleShopItems;
      const rows = items.slice(0, 5).map(item => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop_buy_${item.id}`).setLabel(`Buy ${item.name} (${item.price})`).setStyle(ButtonStyle.Primary)));
      return interaction.reply({ ephemeral: true, content: items.length ? 'Role shop:' : 'The role shop is not configured.', components: rows });
    }
    if (interaction.commandName === 'warn') {
      const member = interaction.options.getUser('member');
      const level = interaction.options.getString('level');
      const reason = interaction.options.getString('reason');
      const result = db.prepare('INSERT INTO warnings(guild_id,user_id,moderator_id,level,reason) VALUES(?,?,?,?,?)').run(interaction.guildId, member.id, interaction.user.id, level, reason);
      audit(interaction.guildId, interaction.user.id, 'WARNING_ADDED', member.id, { warningId: result.lastInsertRowid, level, reason });
      return interaction.reply({ content: `Warning recorded for ${member.tag}.`, ephemeral: true });
    }
  } catch (error) {
    console.error(error);
    const payload = { content: 'An error occurred while processing this interaction.', ephemeral: true };
    if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

client.on('voiceStateUpdate', async (oldState, newState) => {
  try {
    if (!newState.guild || !newState.member) return;
    const cfg = getConfig(newState.guild.id);
    if (newState.channelId === cfg.temp_voice_channel_id) {
      const channel = await newState.guild.channels.create({ name: `${newState.member.user.username}'s room`.slice(0, 95), type: ChannelType.GuildVoice, parent: cfg.temp_voice_category_id || undefined, permissionOverwrites: [{ id: newState.guild.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] }, { id: newState.member.id, allow: [PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.MuteMembers, PermissionFlagsBits.DeafenMembers] }] });
      db.prepare('INSERT OR REPLACE INTO temp_voice(channel_id,guild_id,owner_id) VALUES(?,?,?)').run(channel.id, newState.guild.id, newState.member.id);
      await newState.member.voice.setChannel(channel);
      const buttons = [
        ['tv_btn_name','Name'],['tv_btn_limit','Limit'],['tv_btn_privacy','Privacy'],['tv_btn_waiting','Waiting'],['tv_btn_chat','Chat'],
        ['tv_btn_trust','Trust'],['tv_btn_untrust','Untrust'],['tv_btn_invite','Invite'],['tv_btn_kick','Kick'],['tv_btn_region','Region'],
        ['tv_btn_block','Block'],['tv_btn_unblock','Unblock'],['tv_btn_claim','Claim'],['tv_btn_transfer','Transfer'],['tv_btn_delete','Delete']
      ];
      const rows = [0,1,2].map(r => new ActionRowBuilder().addComponents(buttons.slice(r*5,r*5+5).map(([id,label]) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(id==='tv_btn_delete'?ButtonStyle.Danger:ButtonStyle.Secondary))));
      await channel.send({ content: `Voice room controls for <@${newState.member.id}>`, components: rows });
    }
    if (oldState.channelId) {
      const owned = db.prepare('SELECT * FROM temp_voice WHERE channel_id=?').get(oldState.channelId);
      if (owned && oldState.channel && oldState.channel.members.size === 0) {
        await oldState.channel.delete().catch(() => {});
        db.prepare('DELETE FROM temp_voice WHERE channel_id=?').run(oldState.channelId);
      }
    }
  } catch (error) { console.error('Voice state error:', error); }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isButton() || !interaction.customId.startsWith('tv_btn_')) return;
  try {
    const room = db.prepare('SELECT * FROM temp_voice WHERE channel_id=?').get(interaction.channelId);
    if (!room) return interaction.reply({ content: 'This is not a managed voice room.', ephemeral: true });
    if (room.owner_id !== interaction.user.id && interaction.customId !== 'tv_btn_claim') return interaction.reply({ content: 'Only the room owner can use these controls.', ephemeral: true });
    const modal = new ModalBuilder().setCustomId(`tv_modal_${interaction.customId}`).setTitle('Voice Room Control');
    const input = new TextInputBuilder().setCustomId('value').setLabel('Enter a value').setStyle(TextInputStyle.Short).setRequired(true);
    if (['tv_btn_name','tv_btn_limit','tv_btn_trust','tv_btn_untrust','tv_btn_kick','tv_btn_region','tv_btn_block','tv_btn_unblock','tv_btn_transfer','tv_btn_invite'].includes(interaction.customId)) {
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    await interaction.deferReply({ ephemeral: true });
    const channel = await interaction.guild.channels.fetch(room.channel_id);
    if (interaction.customId === 'tv_btn_delete') { await channel.delete(); db.prepare('DELETE FROM temp_voice WHERE channel_id=?').run(channel.id); return; }
    if (interaction.customId === 'tv_btn_claim') { db.prepare('UPDATE temp_voice SET owner_id=? WHERE channel_id=?').run(interaction.user.id, channel.id); return interaction.editReply({ content: 'You are now the room owner.' }); }
    if (interaction.customId === 'tv_btn_privacy') { const everyone = interaction.guild.roles.everyone; const current = channel.permissionOverwrites.cache.get(everyone.id)?.allow.has(PermissionFlagsBits.Connect); await channel.permissionOverwrites.edit(everyone, { Connect: current ? false : true }); return interaction.editReply({ content: 'Room privacy updated.' }); }
    if (interaction.customId === 'tv_btn_waiting') { const next = room.waiting ? 0 : 1; db.prepare('UPDATE temp_voice SET waiting=? WHERE channel_id=?').run(next, channel.id); await channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { Connect: next ? false : null }); return interaction.editReply({ content: `Waiting room ${next ? 'enabled' : 'disabled'}.` }); }
    if (interaction.customId === 'tv_btn_chat') { const everyone=interaction.guild.roles.everyone; const current=channel.permissionOverwrites.cache.get(everyone.id)?.allow.has(PermissionFlagsBits.SendMessages); await channel.permissionOverwrites.edit(everyone,{SendMessages:current?false:true}); return interaction.editReply({content:`Room text chat ${current?'disabled':'enabled'}.`}); }
  } catch (error) { console.error(error); if (interaction.deferred) await interaction.editReply({ content: 'Unable to apply this control.' }).catch(() => {}); else if (!interaction.replied) await interaction.reply({ content: 'Unable to apply this control.', ephemeral: true }).catch(() => {}); }
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isModalSubmit() || !interaction.customId.startsWith('tv_modal_')) return;
  await interaction.deferReply({ ephemeral: true });
  try {
    const action = interaction.customId.replace('tv_modal_', '');
    const value = interaction.fields.getTextInputValue('value').trim();
    const room = db.prepare('SELECT * FROM temp_voice WHERE channel_id=?').get(interaction.channelId);
    if (!room || room.owner_id !== interaction.user.id) return interaction.editReply({ content: 'You do not own this room.' });
    const channel = await interaction.guild.channels.fetch(room.channel_id);
    if (action === 'tv_btn_name') await channel.setName(value.slice(0, 95));
    else if (action === 'tv_btn_limit') { const limit = Number(value); if (!Number.isInteger(limit) || limit < 0 || limit > 99) throw new Error('Limit must be between 0 and 99'); await channel.setUserLimit(limit); }
    else if (action === 'tv_btn_trust' || action === 'tv_btn_untrust' || action === 'tv_btn_block' || action === 'tv_btn_unblock' || action === 'tv_btn_kick' || action === 'tv_btn_invite' || action === 'tv_btn_transfer') {
      const userId = value.replace(/[<@!>]/g, '');
      if (!/^\d{17,20}$/.test(userId)) throw new Error('Enter a valid Discord user ID');
      const member = await interaction.guild.members.fetch(userId).catch(() => null);
      if (action === 'tv_btn_kick' && member?.voice.channelId === channel.id) await member.voice.disconnect();
      if (action === 'tv_btn_invite') await member?.send(`You are invited to join ${channel.name} in ${interaction.guild.name}.`).catch(() => {});
      if (action === 'tv_btn_transfer') db.prepare('UPDATE temp_voice SET owner_id=? WHERE channel_id=?').run(userId, channel.id);
      if (action === 'tv_btn_trust' || action === 'tv_btn_untrust' || action === 'tv_btn_block' || action === 'tv_btn_unblock') {
        const trusted = safeJson(room.trusted, []), blocked = safeJson(room.blocked, []);
        const list = action.includes('trust') ? trusted : blocked;
        const add = action === 'tv_btn_trust' || action === 'tv_btn_block';
        const next = add ? [...new Set([...list, userId])] : list.filter(x => x !== userId);
        const field = action.includes('trust') ? 'trusted' : 'blocked';
        db.prepare(`UPDATE temp_voice SET ${field}=? WHERE channel_id=?`).run(JSON.stringify(next), channel.id);
        if (action === 'tv_btn_block') await channel.permissionOverwrites.edit(userId, { Connect: false });
        if (action === 'tv_btn_unblock') await channel.permissionOverwrites.delete(userId).catch(() => {});
        if (action === 'tv_btn_trust') await channel.permissionOverwrites.edit(userId, { Connect: true });
        if (action === 'tv_btn_untrust') await channel.permissionOverwrites.delete(userId).catch(() => {});
      }
    } else if (action === 'tv_btn_region') await channel.setRTCRegion(value === 'auto' ? null : value);
    await interaction.editReply({ content: 'Voice room updated.' });
  } catch (error) { await interaction.editReply({ content: error.message || 'Unable to update the room.' }).catch(() => {}); }
});

client.login(config.token);

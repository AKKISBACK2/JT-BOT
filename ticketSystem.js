const { ChannelType, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, getConfig, audit } = require('./db');

async function sendTicketPanel(channel, options = {}) {
  const { mentionType = 'none', mentionRoleId, customMessage = '', bannerUrl } = options;
  const contentParts = [];
  if (mentionType === 'everyone') contentParts.push('@everyone');
  if (mentionType === 'here') contentParts.push('@here');
  if (mentionType === 'role' && mentionRoleId) contentParts.push(`<@&${mentionRoleId}>`);
  if (customMessage) contentParts.push(customMessage);
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Support Center').setDescription('Press the button below to open a private support ticket.');
  if (bannerUrl && /^https:\/\//i.test(bannerUrl)) {
    try { const parsed = new URL(bannerUrl); if (['png','jpg','jpeg','gif','webp'].includes(parsed.pathname.split('.').pop().toLowerCase())) embed.setImage(bannerUrl); } catch {}
  }
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_open').setLabel('Open Ticket').setStyle(ButtonStyle.Primary).setEmoji('🎫'));
  return channel.send({ content: contentParts.join('\n') || undefined, embeds: [embed], components: [row], allowedMentions: { parse: mentionType === 'everyone' || mentionType === 'here' ? [mentionType] : [], roles: mentionType === 'role' && mentionRoleId ? [mentionRoleId] : [] } });
}

async function handleTicketInteraction(interaction) {
  if (interaction.customId === 'ticket_open') {
    await interaction.deferReply({ ephemeral: true });
    const existing = db.prepare("SELECT channel_id FROM tickets WHERE guild_id=? AND user_id=? AND status='OPEN'").get(interaction.guildId, interaction.user.id);
    if (existing && interaction.guild.channels.cache.has(existing.channel_id)) return interaction.editReply({ content: `You already have an open ticket: <#${existing.channel_id}>` });
    const cfg = getConfig(interaction.guildId);
    const overwrites = [
      { id: interaction.guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] }
    ];
    if (cfg.ticket_support_role_id) overwrites.push({ id: cfg.ticket_support_role_id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] });
    const channel = await interaction.guild.channels.create({ name: `ticket-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 90), type: ChannelType.GuildText, parent: cfg.ticket_category_id || undefined, permissionOverwrites: overwrites });
    const result = db.prepare('INSERT INTO tickets(guild_id,channel_id,user_id) VALUES(?,?,?)').run(interaction.guildId, channel.id, interaction.user.id);
    audit(interaction.guildId, interaction.user.id, 'TICKET_OPENED', channel.id, { ticketId: result.lastInsertRowid });
    const closeRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_close').setLabel('Close Ticket').setStyle(ButtonStyle.Danger));
    await channel.send({ content: `<@${interaction.user.id}> Welcome. Describe your issue and our team will assist you.`, components: [closeRow] });
    return interaction.editReply({ content: `Your ticket has been created: ${channel}` });
  }
  if (interaction.customId === 'ticket_close') {
    await interaction.deferReply({ ephemeral: true });
    db.prepare("UPDATE tickets SET status='CLOSED' WHERE channel_id=? AND status='OPEN'").run(interaction.channelId);
    audit(interaction.guildId, interaction.user.id, 'TICKET_CLOSED', interaction.channelId);
    await interaction.editReply({ content: 'Ticket closed. This channel will be deleted in a few seconds.' });
    setTimeout(() => interaction.channel?.delete().catch(() => {}), 5000);
  }
}
module.exports = { sendTicketPanel, handleTicketInteraction };

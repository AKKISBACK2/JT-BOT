
/**
 * JT-BOT 🚀
 * Discord.js v14 + Express + SQLite
 * Neon Purple Ticket System
 * Ticket Claim System
 * Application Accept / Reject System
 * Application DM Notifications
 */

require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActivityType,
  Events
} = require("discord.js");

const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");

// =====================================
// CONFIGURATION
// =====================================

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID || null;
const DASHBOARD_TOKEN = process.env.DASHBOARD_TOKEN || "";
const APPLICATION_CHANNEL_ID = process.env.APPLICATION_CHANNEL_ID || "";
const PORT = process.env.PORT || 3000;

const TICKET_GIF = "https://i.imgur.com/QFcF3WQ.gif";

// Roles given automatically after an application decision
const STAFF_TEAM_ROLE_ID = process.env.STAFF_TEAM_ROLE_ID || "1580916236450009118";
const HELPER_ROLE_ID = process.env.HELPER_ROLE_ID || "1580842102504427630";
const REJECTED_ROLE_ID = process.env.REJECTED_ROLE_ID || "1581745858297331722";

const NEON = {
  purple: 0x8B5CF6,
  darkPurple: 0x5B21B6,
  black: 0x111018,
  success: 0x22C55E,
  danger: 0xEF4444,
  warning: 0xF59E0B,
  blue: 0x6366F1
};

const TICKET_TYPES = [
  {
    label: "الدعم الفني",
    value: "technical",
    emoji: "🛠️",
    description: "مساعدة تقنية ومشاكل البوت"
  },
  {
    label: "المشتريات",
    value: "purchase",
    emoji: "🛒",
    description: "الشراء والطلبات والاستفسارات"
  },
  {
    label: "مشاكل الطلبات",
    value: "orders",
    emoji: "📦",
    description: "متابعة الطلبات والمشاكل"
  },
  {
    label: "الشكاوى",
    value: "complaints",
    emoji: "⚠️",
    description: "تقديم شكوى للإدارة"
  },
  {
    label: "استفسار عام",
    value: "general",
    emoji: "💬",
    description: "أي استفسار آخر"
  }
];

if (!TOKEN || !CLIENT_ID) {
  console.error("❌ Missing DISCORD_TOKEN or CLIENT_ID!");
  process.exit(1);
}

// =====================================
// DISCORD CLIENT
// =====================================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [
    Partials.Channel,
    Partials.Message,
    Partials.GuildMember
  ]
});

// =====================================
// DATABASE
// =====================================

const db = new Database("./bot.sqlite");

db.pragma("journal_mode = WAL");

console.log("✅ Database connected successfully!");

// =====================================
// DATABASE TABLES
// =====================================

db.exec(`
CREATE TABLE IF NOT EXISTS warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS economy (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  balance INTEGER DEFAULT 0,
  last_daily INTEGER DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  status TEXT DEFAULT 'open',
  created_at INTEGER NOT NULL,
  category TEXT DEFAULT 'general',
  claimed_by TEXT,
  claimed_at INTEGER
);

CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  answers TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  guild_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (guild_id, key)
);
`);

// =====================================
// DATABASE MIGRATIONS
// =====================================

const ticketColumns = db.prepare(
  "PRAGMA table_info(tickets)"
).all();

if (!ticketColumns.some(column => column.name === "category")) {
  db.exec("ALTER TABLE tickets ADD COLUMN category TEXT DEFAULT 'general'");
}

if (!ticketColumns.some(column => column.name === "claimed_by")) {
  db.exec("ALTER TABLE tickets ADD COLUMN claimed_by TEXT");
}

if (!ticketColumns.some(column => column.name === "claimed_at")) {
  db.exec("ALTER TABLE tickets ADD COLUMN claimed_at INTEGER");
}

console.log("✅ Database migrations completed!");

// =====================================
// HELPERS
// =====================================

function getSetting(guildId, key) {
  return db.prepare(`
    SELECT value FROM settings
    WHERE guild_id = ? AND key = ?
  `).get(guildId, key)?.value || null;
}

function setSetting(guildId, key, value) {
  db.prepare(`
    INSERT INTO settings (guild_id, key, value)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id, key)
    DO UPDATE SET value = excluded.value
  `).run(guildId, key, String(value));
}

function getBalance(guildId, userId) {
  return db.prepare(`
    SELECT balance FROM economy
    WHERE guild_id = ? AND user_id = ?
  `).get(guildId, userId)?.balance || 0;
}

function isStaff(member) {
  return member.permissions.has(PermissionFlagsBits.ManageGuild) ||
    member.permissions.has(PermissionFlagsBits.Administrator);
}

// =====================================
// NEON EMBEDS
// =====================================

function neonEmbed(title, description) {
  return new EmbedBuilder()
    .setColor(NEON.purple)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: "JT-BOT • PREMIUM SYSTEM" })
    .setTimestamp();
}

function successEmbed(title, description) {
  return new EmbedBuilder()
    .setColor(NEON.success)
    .setTitle(`✅ ${title}`)
    .setDescription(description)
    .setTimestamp()
    .setFooter({ text: "JT-BOT • System" });
}

function errorEmbed(description) {
  return new EmbedBuilder()
    .setColor(NEON.danger)
    .setTitle("❌ حدث خطأ")
    .setDescription(description)
    .setTimestamp()
    .setFooter({ text: "JT-BOT • System" });
}

// =====================================
// SLASH COMMANDS
// =====================================

const commands = [
  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("⚙️ عرض دليل إعداد البوت"),

  new SlashCommandBuilder()
    .setName("ticket-panel")
    .setDescription("🎫 إنشاء لوحة التذاكر")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName("application-panel")
    .setDescription("📝 إنشاء لوحة التقديم")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName("warn")
    .setDescription("⚠️ تحذير عضو")
    .addUserOption(option =>
      option.setName("member")
        .setDescription("العضو")
        .setRequired(true))
    .addStringOption(option =>
      option.setName("reason")
        .setDescription("سبب التحذير")
        .setRequired(true)),

  new SlashCommandBuilder()
    .setName("warnings")
    .setDescription("📋 عرض تحذيرات عضو")
    .addUserOption(option =>
      option.setName("member")
        .setDescription("العضو")
        .setRequired(true)),

  new SlashCommandBuilder()
    .setName("warning-remove")
    .setDescription("🗑️ حذف تحذير")
    .addIntegerOption(option =>
      option.setName("id")
        .setDescription("رقم التحذير")
        .setRequired(true)),

  new SlashCommandBuilder()
    .setName("balance")
    .setDescription("💰 عرض الرصيد")
    .addUserOption(option =>
      option.setName("member")
        .setDescription("العضو")
        .setRequired(false)),

  new SlashCommandBuilder()
    .setName("daily")
    .setDescription("🎁 المكافأة اليومية"),

  new SlashCommandBuilder()
    .setName("leaderboard")
    .setDescription("🏆 قائمة أغنى الأعضاء"),

  new SlashCommandBuilder()
    .setName("event")
    .setDescription("🎉 إنشاء فعالية")
    .addStringOption(option =>
      option.setName("title")
        .setDescription("اسم الفعالية")
        .setRequired(true))
    .addStringOption(option =>
      option.setName("description")
        .setDescription("وصف الفعالية")
        .setRequired(true)),

  new SlashCommandBuilder()
    .setName("tempvoice-setup")
    .setDescription("🔊 إعداد الرومات الصوتية المؤقتة")
    .addChannelOption(option =>
      option.setName("channel")
        .setDescription("قناة إنشاء الرومات")
        .addChannelTypes(ChannelType.GuildVoice)
        .setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  new SlashCommandBuilder()
    .setName("stats")
    .setDescription("📊 إحصائيات البوت"),

  new SlashCommandBuilder()
    .setName("help")
    .setDescription("📚 قائمة الأوامر")
].map(command => command.toJSON());

// =====================================
// REGISTER COMMANDS
// =====================================

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);

  try {
    console.log("🔄 Registering commands...");

    if (GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
        { body: commands }
      );
    } else {
      await rest.put(
        Routes.applicationCommands(CLIENT_ID),
        { body: commands }
      );
    }

    console.log(`✅ Registered ${commands.length} commands.`);
  } catch (error) {
    console.error("❌ Command registration failed:", error);
  }
}

// =====================================
// BOT READY
// =====================================

client.once(Events.ClientReady, async readyClient => {
  console.log(`🤖 Logged in as ${readyClient.user.tag}`);

  readyClient.user.setPresence({
    activities: [{
      name: "💜 JT-BOT • Neon Support",
      type: ActivityType.Watching
    }],
    status: "online"
  });

  await registerCommands();
});

// =====================================
// TICKET CREATION
// =====================================

async function createTicket(interaction, categoryValue) {
  const guild = interaction.guild;
  const user = interaction.user;

  const selectedType = TICKET_TYPES.find(
    type => type.value === categoryValue
  );

  if (!selectedType) {
    return interaction.reply({
      embeds: [errorEmbed("القسم المحدد غير صالح.")],
      ephemeral: true
    });
  }

  const existing = db.prepare(`
    SELECT channel_id FROM tickets
    WHERE guild_id = ? AND user_id = ? AND status = 'open'
  `).get(guild.id, user.id);

  if (existing) {
    const existingChannel = guild.channels.cache.get(existing.channel_id);

    if (existingChannel) {
      return interaction.reply({
        content: `⚠️ لديك تذكرة مفتوحة بالفعل: ${existingChannel}`,
        ephemeral: true
      });
    }

    db.prepare(`
      UPDATE tickets SET status = 'closed'
      WHERE channel_id = ?
    `).run(existing.channel_id);
  }

  const categoryId = getSetting(guild.id, "ticket_category");

  const staffRoles = guild.roles.cache.filter(role =>
    role.permissions.has(PermissionFlagsBits.ManageGuild) ||
    role.permissions.has(PermissionFlagsBits.Administrator)
  );

  const permissionOverwrites = [
    {
      id: guild.id,
      deny: [PermissionFlagsBits.ViewChannel]
    },
    {
      id: user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks
      ]
    }
  ];

  for (const role of staffRoles.values()) {
    permissionOverwrites.push({
      id: role.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages
      ]
    });
  }

  const safeUsername = user.username
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, 40);

  const channel = await guild.channels.create({
    name: `${selectedType.value}-${safeUsername}`,
    type: ChannelType.GuildText,
    parent: categoryId || undefined,
    permissionOverwrites
  });

  db.prepare(`
    INSERT INTO tickets
    (guild_id, channel_id, user_id, status, created_at, category)
    VALUES (?, ?, ?, 'open', ?, ?)
  `).run(
    guild.id,
    channel.id,
    user.id,
    Date.now(),
    selectedType.value
  );

  const embed = neonEmbed(
    `${selectedType.emoji} ${selectedType.label}`,
    [
      `أهلاً ${user}!`,
      "",
      "تم إنشاء تذكرتك بنجاح.",
      "",
      `**القسم:** ${selectedType.label}`,
      `**صاحب التذكرة:** ${user}`,
      "**المشرف المستلم:** لم يتم الاستلام بعد",
      "",
      "━━━━━━━━━━━━━━━━━━━━",
      "يرجى كتابة تفاصيل طلبك بوضوح.",
      "سيقوم فريق الدعم بمساعدتك في أقرب وقت.",
      "",
      "🔒 حافظ على خصوصية معلوماتك."
    ].join("\n")
  )
    .setImage(TICKET_GIF)
    .setThumbnail(client.user.displayAvatarURL());

  const ticketButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket_claim")
      .setLabel("استلام التذكرة")
      .setEmoji("🙋")
      .setStyle(ButtonStyle.Primary),

    new ButtonBuilder()
      .setCustomId("ticket_close")
      .setLabel("إغلاق التذكرة")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );

  await channel.send({
    content: `${user}`,
    embeds: [embed],
    components: [ticketButtons]
  });

  return interaction.reply({
    embeds: [
      successEmbed(
        "تم إنشاء تذكرتك!",
        `🎫 تذكرتك جاهزة: ${channel}`
      )
    ],
    ephemeral: true
  });
}

// =====================================
// TICKET CLAIM SYSTEM
// =====================================

async function claimTicket(interaction) {
  if (!isStaff(interaction.member)) {
    return interaction.reply({
      embeds: [errorEmbed("ليس لديك صلاحية استلام التذاكر.")],
      ephemeral: true
    });
  }

  const ticket = db.prepare(`
    SELECT * FROM tickets
    WHERE channel_id = ?
    AND guild_id = ?
    AND status = 'open'
  `).get(interaction.channel.id, interaction.guild.id);

  if (!ticket) {
    return interaction.reply({
      embeds: [errorEmbed("هذه التذكرة غير مسجلة أو مغلقة.")],
      ephemeral: true
    });
  }

  const result = db.prepare(`
    UPDATE tickets
    SET claimed_by = ?, claimed_at = ?
    WHERE channel_id = ?
    AND guild_id = ?
    AND status = 'open'
    AND claimed_by IS NULL
  `).run(
    interaction.user.id,
    Date.now(),
    interaction.channel.id,
    interaction.guild.id
  );

  if (result.changes === 0) {
    const currentTicket = db.prepare(`
      SELECT claimed_by FROM tickets
      WHERE channel_id = ? AND guild_id = ?
    `).get(interaction.channel.id, interaction.guild.id);

    return interaction.reply({
      embeds: [
        errorEmbed(
          currentTicket?.claimed_by
            ? `هذه التذكرة مستلمة بالفعل من <@${currentTicket.claimed_by}>.`
            : "تعذر استلام هذه التذكرة."
        )
      ],
      ephemeral: true
    });
  }

  const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0]);

  const oldDescription = updatedEmbed.data.description || "";

  const newDescription = oldDescription.replace(
    "**المشرف المستلم:** لم يتم الاستلام بعد",
    `**المشرف المستلم:** ${interaction.user}`
  );

  updatedEmbed
    .setColor(NEON.success)
    .setDescription(newDescription);

  const updatedButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket_claimed")
      .setLabel(`تم الاستلام بواسطة ${interaction.user.username}`)
      .setEmoji("✅")
      .setStyle(ButtonStyle.Success)
      .setDisabled(true),

    new ButtonBuilder()
      .setCustomId("ticket_close")
      .setLabel("إغلاق التذكرة")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );

  await interaction.message.edit({
    embeds: [updatedEmbed],
    components: [updatedButtons]
  });

  return interaction.reply({
    embeds: [
      successEmbed(
        "تم استلام التذكرة",
        `أصبحت أنت المسؤول عن هذه التذكرة: ${interaction.channel}`
      )
    ],
    ephemeral: true
  });
}

// =====================================
// APPLICATION MODAL
// =====================================

async function showApplicationModal(interaction) {
  const modal = new ModalBuilder()
    .setCustomId("application_submit")
    .setTitle("📝 نموذج التقديم");

  const fields = [
    ["age", "كم عمرك؟", TextInputStyle.Short, 3],
    ["experience", "ما خبرتك؟", TextInputStyle.Paragraph, 1000],
    ["reason", "لماذا تريد الانضمام للفريق؟", TextInputStyle.Paragraph, 1000],
    ["activity", "كم ساعة تستطيع التواجد؟", TextInputStyle.Short, 100]
  ];

  for (const [id, label, style, maxLength] of fields) {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setRequired(true)
      .setMaxLength(maxLength);

    modal.addComponents(
      new ActionRowBuilder().addComponents(input)
    );
  }

  await interaction.showModal(modal);
}

// =====================================
// APPLICATION ACCEPT / REJECT + DM
// =====================================

async function handleApplicationDecision(interaction, decision, applicationId) {
  if (!isStaff(interaction.member)) {
    return interaction.reply({
      embeds: [
        errorEmbed("ليس لديك صلاحية قبول أو رفض التقديمات.")
      ],
      ephemeral: true
    });
  }

  const application = db.prepare(`
    SELECT * FROM applications
    WHERE id = ? AND guild_id = ?
  `).get(applicationId, interaction.guild.id);

  if (!application) {
    return interaction.reply({
      embeds: [errorEmbed("لم يتم العثور على طلب التقديم.")],
      ephemeral: true
    });
  }

  if (application.status !== "pending") {
    return interaction.reply({
      embeds: [
        errorEmbed("تم اتخاذ قرار بشأن هذا الطلب مسبقاً.")
      ],
      ephemeral: true
    });
  }

  const accepted = decision === "accept";
  const newStatus = accepted ? "accepted" : "rejected";

  const result = db.prepare(`
    UPDATE applications
    SET status = ?
    WHERE id = ? AND guild_id = ? AND status = 'pending'
  `).run(newStatus, applicationId, interaction.guild.id);

  if (result.changes === 0) {
    return interaction.reply({
      embeds: [
        errorEmbed("تمت معالجة هذا الطلب بالفعل.")
      ],
      ephemeral: true
    });
  }

  const statusText = accepted
    ? "✅ تم قبول الطلب"
    : "❌ تم رفض الطلب";

  const statusColor = accepted
    ? NEON.success
    : NEON.danger;

  // تحديث رسالة التقديم في قناة الإدارة
  const updatedEmbed = EmbedBuilder.from(interaction.message.embeds[0]);

  updatedEmbed
    .setColor(statusColor)
    .addFields(
      {
        name: "📌 حالة الطلب",
        value: statusText,
        inline: true
      },
      {
        name: "👮 بواسطة",
        value: `${interaction.user}`,
        inline: true
      }
    );

  const disabledButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`application_done_${applicationId}`)
      .setLabel(accepted ? "تم القبول" : "تم الرفض")
      .setEmoji(accepted ? "✅" : "❌")
      .setStyle(
        accepted
          ? ButtonStyle.Success
          : ButtonStyle.Danger
      )
      .setDisabled(true)
  );

  await interaction.message.edit({
    embeds: [updatedEmbed],
    components: [disabledButtons]
  });

  // =====================================
  // SEND DM TO APPLICANT
  // =====================================

  let dmSent = false;

  try {
    const applicant = await client.users.fetch(application.user_id);

    const dmEmbed = accepted
      ? new EmbedBuilder()
          .setColor(NEON.success)
          .setTitle("🎉 مبروك! تم قبول طلبك")
          .setDescription([
            `أهلاً **${application.username}**!`,
            "",
            "يسعدنا إبلاغك بأنه تمت الموافقة على طلب انضمامك إلى فريق الإدارة.",
            "",
            "💜 نرحب بك ضمن فريقنا!",
            "",
            "يرجى متابعة السيرفر لمعرفة الخطوات القادمة."
          ].join("\n"))
          .addFields({
            name: "🆔 رقم الطلب",
            value: `#${applicationId}`,
            inline: true
          })
          .setFooter({ text: "JT-BOT • APPLICATION SYSTEM" })
          .setTimestamp()
      : new EmbedBuilder()
          .setColor(NEON.danger)
          .setTitle("📝 بخصوص طلب التقديم")
          .setDescription([
            `أهلاً **${application.username}**،`,
            "",
            "نشكرك على اهتمامك بالتقديم والانضمام إلى فريق الإدارة.",
            "",
            "نعتذر، لم يتم قبول طلبك هذه المرة.",
            "",
            "لا يعني ذلك عدم تقديرنا لاهتمامك، ونتمنى لك التوفيق في المرات القادمة.",
            "",
            "💜 شكراً لوقتك واهتمامك."
          ].join("\n"))
          .addFields({
            name: "🆔 رقم الطلب",
            value: `#${applicationId}`,
            inline: true
          })
          .setFooter({ text: "JT-BOT • APPLICATION SYSTEM" })
          .setTimestamp();

    await applicant.send({
      embeds: [dmEmbed]
    });

    dmSent = true;

  } catch (error) {
    console.log(
      `⚠️ Could not send application DM to ${application.user_id}:`,
      error.message
    );
  }

  // =====================================
  // ADMIN CONFIRMATION
  // =====================================

  let roleStatus;
  try {
    const roleResult = await applyApplicationRoles(interaction.guild.id, application.user_id, accepted);
    roleStatus = roleResult.applied
      ? (accepted ? "🎖️ تم إعطاء المتقدم رتبتي STAFF-TEAM وHelper." : "🚫 تم إعطاء المتقدم رتبة مرفوض.")
      : `⚠️ ${roleResult.reason}`;
  } catch (error) {
    console.error("❌ Application role error:", error.message);
    roleStatus = "⚠️ تعذر إعطاء الرتبة؛ تأكد أن رتبة البوت أعلى من الرتبة المطلوبة وأن لديه صلاحية Manage Roles.";
  }

  const dmStatus = dmSent
    ? "📩 تم إرسال رسالة خاصة للمتقدم."
    : "⚠️ تعذر إرسال رسالة خاصة؛ قد تكون رسائل العضو الخاصة مغلقة.";

  return interaction.reply({
    embeds: [
      successEmbed(
        accepted ? "تم قبول الطلب" : "تم رفض الطلب",
        [
          `تم تحديث حالة طلب التقديم رقم **#${applicationId}** بنجاح.`,
          "",
          roleStatus,
          dmStatus
        ].join("\n")
      )
    ],
    ephemeral: true
  });
}

// =====================================
// INTERACTIONS
// =====================================

client.on(Events.InteractionCreate, async interaction => {
  try {

    if (await handleDashboardInteraction(interaction)) return;

    // BUTTONS

    if (interaction.isButton()) {

      if (interaction.customId === "application_open") {
        return await showApplicationModal(interaction);
      }

      if (interaction.customId === "ticket_claim") {
        return await claimTicket(interaction);
      }

      if (interaction.customId === "ticket_claimed") {
        return interaction.reply({
          embeds: [errorEmbed("تم استلام هذه التذكرة بالفعل.")],
          ephemeral: true
        });
      }

      if (interaction.customId.startsWith("application_accept_")) {
        const applicationId = Number(
          interaction.customId.replace("application_accept_", "")
        );

        return await handleApplicationDecision(
          interaction,
          "accept",
          applicationId
        );
      }

      if (interaction.customId.startsWith("application_reject_")) {
        const applicationId = Number(
          interaction.customId.replace("application_reject_", "")
        );

        return await handleApplicationDecision(
          interaction,
          "reject",
          applicationId
        );
      }

      if (interaction.customId.startsWith("application_done_")) {
        return interaction.reply({
          embeds: [
            errorEmbed("تم اتخاذ قرار بشأن هذا الطلب مسبقاً.")
          ],
          ephemeral: true
        });
      }

      if (interaction.customId === "ticket_close") {
        const ticket = db.prepare(`
          SELECT * FROM tickets
          WHERE channel_id = ? AND status = 'open'
        `).get(interaction.channel.id);

        if (!ticket) {
          return interaction.reply({
            embeds: [errorEmbed("هذه التذكرة غير مسجلة أو مغلقة.")],
            ephemeral: true
          });
        }

        if (
          interaction.user.id !== ticket.user_id &&
          !isStaff(interaction.member)
        ) {
          return interaction.reply({
            embeds: [errorEmbed("ليس لديك صلاحية إغلاق هذه التذكرة.")],
            ephemeral: true
          });
        }

        db.prepare(`
          UPDATE tickets SET status = 'closed'
          WHERE channel_id = ?
        `).run(interaction.channel.id);

        await interaction.reply({
          embeds: [
            successEmbed(
              "تم إغلاق التذكرة",
              "سيتم حذف القناة بعد 5 ثوانٍ."
            )
          ]
        });

        setTimeout(() => {
          interaction.channel.delete().catch(() => {});
        }, 5000);

        return;
      }
    }

    // TICKET SELECT MENU

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === "ticket_category_select") {
        return await createTicket(
          interaction,
          interaction.values[0]
        );
      }
    }

    // MODALS

    if (interaction.isModalSubmit()) {
      if (interaction.customId === "application_submit") {
        const answers = {
          age: interaction.fields.getTextInputValue("age"),
          experience: interaction.fields.getTextInputValue("experience"),
          reason: interaction.fields.getTextInputValue("reason"),
          activity: interaction.fields.getTextInputValue("activity")
        };

        const result = db.prepare(`
          INSERT INTO applications
          (guild_id, user_id, username, answers, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(
          interaction.guild.id,
          interaction.user.id,
          interaction.user.username,
          JSON.stringify(answers),
          Date.now()
        );

        const channelId =
          getSetting(interaction.guild.id, "application_channel") ||
          APPLICATION_CHANNEL_ID;

        const applicationChannel = channelId
          ? await interaction.guild.channels.fetch(channelId).catch(() => null)
          : null;

        if (
          applicationChannel &&
          applicationChannel.isTextBased() &&
          applicationChannel.send
        ) {
          const embed = neonEmbed(
            `📝 طلب تقديم جديد #${result.lastInsertRowid}`,
            [
              `**المتقدم:** ${interaction.user}`,
              `**اسم المستخدم:** ${interaction.user.username}`,
              `**رقم الطلب:** #${result.lastInsertRowid}`,
              "",
              "يرجى مراجعة الإجابات واختيار القرار المناسب."
            ].join("\n")
          )
            .addFields(
              { name: "🎂 العمر", value: answers.age },
              { name: "💼 الخبرة", value: answers.experience },
              { name: "⭐ سبب التقديم", value: answers.reason },
              { name: "⏰ النشاط", value: answers.activity },
              { name: "📌 الحالة", value: "⏳ قيد المراجعة" }
            )
            .setThumbnail(interaction.user.displayAvatarURL());

          const decisionButtons = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`application_accept_${result.lastInsertRowid}`)
              .setLabel("قبول")
              .setEmoji("✅")
              .setStyle(ButtonStyle.Success),

            new ButtonBuilder()
              .setCustomId(`application_reject_${result.lastInsertRowid}`)
              .setLabel("رفض")
              .setEmoji("❌")
              .setStyle(ButtonStyle.Danger)
          );

          await applicationChannel.send({
            content: "📥 **طلب تقديم جديد — بانتظار مراجعة الإدارة**",
            embeds: [embed],
            components: [decisionButtons]
          });
        } else {
          console.error(
            "❌ Application channel not found. Check APPLICATION_CHANNEL_ID."
          );
        }

        return interaction.reply({
          embeds: [
            successEmbed(
              "تم إرسال طلبك!",
              `تم استلام طلب التقديم رقم **${result.lastInsertRowid}**.`
            )
          ],
          ephemeral: true
        });
      }
    }

    // SLASH COMMANDS

    if (!interaction.isChatInputCommand()) return;

    const { commandName, guild, member } = interaction;

    if (!guild) {
      return interaction.reply({
        content: "⚠️ هذا الأمر يعمل داخل السيرفر فقط.",
        ephemeral: true
      });
    }

    // SETUP

    if (commandName === "setup") {
      const embed = neonEmbed(
        "⚙️ JT-BOT SETUP",
        [
          "مرحباً بك في نظام إعداد JT-BOT.",
          "",
          "**🎫 أنظمة الدعم**",
          "`/ticket-panel` — لوحة التذاكر",
          "",
          "**📝 أنظمة التقديم**",
          "`/application-panel` — لوحة التقديم",
          "",
          "**🔊 أنظمة الصوتيات**",
          "`/tempvoice-setup` — الرومات المؤقتة",
          "",
          "**📊 أنظمة أخرى**",
          "`/stats` — الإحصائيات",
          "`/help` — قائمة الأوامر"
        ].join("\n")
      );

      return interaction.reply({
        embeds: [embed],
        ephemeral: true
      });
    }

    // TICKET PANEL

    if (commandName === "ticket-panel") {
      if (!isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("تحتاج صلاحية إدارة السيرفر.")],
          ephemeral: true
        });
      }

      const embed = neonEmbed(
        "🎫 مركز خدمة العملاء",
        [
          "مرحباً بك في مركز خدمة العملاء!",
          "",
          "نحن هنا لمساعدتك والإجابة عن استفساراتك.",
          "",
          "**كيف تحصل على المساعدة؟**",
          "```",
          "01  اختر القسم المناسب",
          "02  افتح تذكرتك الخاصة",
          "03  اشرح مشكلتك بالتفصيل",
          "04  انتظر فريق الدعم",
          "```",
          "",
          "━━━━━━━━━━━━━━━━━━━━",
          "🔐 جميع التذاكر خاصة.",
          "⚡ اختر القسم الصحيح لتسريع خدمتك.",
          "📩 لا تفتح أكثر من تذكرة لنفس المشكلة."
        ].join("\n")
      )
        .setThumbnail(client.user.displayAvatarURL())
        .setImage(TICKET_GIF);

      const selectMenu = new StringSelectMenuBuilder()
        .setCustomId("ticket_category_select")
        .setPlaceholder("🎫 اختر القسم الذي تحتاج المساعدة فيه")
        .addOptions(
          TICKET_TYPES.map(type => ({
            label: type.label,
            value: type.value,
            emoji: type.emoji,
            description: type.description
          }))
        );

      await interaction.channel.send({
        embeds: [embed],
        components: [
          new ActionRowBuilder().addComponents(selectMenu)
        ]
      });

      return interaction.reply({
        embeds: [
          successEmbed(
            "تم نشر لوحة التذاكر",
            "تم نشر لوحة الدعم بنجاح."
          )
        ],
        ephemeral: true
      });
    }

    // APPLICATION PANEL

    if (commandName === "application-panel") {
      if (!isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("تحتاج صلاحية إدارة السيرفر.")],
          ephemeral: true
        });
      }

      const embed = neonEmbed(
        "📝 التقديم على الإدارة",
        [
          "هل ترغب في الانضمام إلى فريق الإدارة؟",
          "",
          "**قبل التقديم:**",
          "```",
          "• أجب عن جميع الأسئلة بصدق.",
          "• اكتب خبراتك بشكل واضح.",
          "• تأكد من قدرتك على الالتزام.",
          "```",
          "",
          "اضغط على الزر بالأسفل لبدء التقديم.",
          "💜 نتمنى لك التوفيق!"
        ].join("\n")
      )
        .setThumbnail(client.user.displayAvatarURL());

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("application_open")
          .setLabel("تقديم طلب")
          .setEmoji("📝")
          .setStyle(ButtonStyle.Primary)
      );

      await interaction.channel.send({
        embeds: [embed],
        components: [row]
      });

      return interaction.reply({
        embeds: [
          successEmbed(
            "تم إرسال لوحة التقديم",
            "تم نشر لوحة التقديم بنجاح."
          )
        ],
        ephemeral: true
      });
    }

    // WARN

    if (commandName === "warn") {
      if (!isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("ليس لديك صلاحية.")],
          ephemeral: true
        });
      }

      const target = interaction.options.getUser("member");
      const reason = interaction.options.getString("reason");

      if (target.bot) {
        return interaction.reply({
          embeds: [errorEmbed("لا يمكن تحذير البوتات.")],
          ephemeral: true
        });
      }

      const result = db.prepare(`
        INSERT INTO warnings
        (guild_id, user_id, moderator_id, reason, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        guild.id,
        target.id,
        interaction.user.id,
        reason,
        Date.now()
      );

      const embed = neonEmbed(
        "⚠️ تحذير جديد",
        `تم تسجيل تحذير جديد للعضو ${target}.`
      ).addFields(
        { name: "👤 العضو", value: `${target}`, inline: true },
        { name: "🛡️ المشرف", value: `${interaction.user}`, inline: true },
        { name: "🆔 رقم التحذير", value: `${result.lastInsertRowid}` },
        { name: "📄 السبب", value: reason }
      );

      return interaction.reply({ embeds: [embed] });
    }

    // WARNINGS

    if (commandName === "warnings") {
      const target = interaction.options.getUser("member");

      if (target.id !== interaction.user.id && !isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("يمكنك عرض تحذيراتك فقط.")],
          ephemeral: true
        });
      }

      const rows = db.prepare(`
        SELECT * FROM warnings
        WHERE guild_id = ? AND user_id = ?
        ORDER BY created_at DESC
        LIMIT 10
      `).all(guild.id, target.id);

      const description = rows.length
        ? rows.map(w =>
          `**#${w.id}** — ${w.reason}\n👮 <@${w.moderator_id}>`
        ).join("\n\n")
        : "✅ لا توجد تحذيرات لهذا العضو.";

      return interaction.reply({
        embeds: [
          neonEmbed(`⚠️ تحذيرات ${target.username}`, description)
        ],
        ephemeral: true
      });
    }

    // REMOVE WARNING

    if (commandName === "warning-remove") {
      if (!isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("ليس لديك صلاحية.")],
          ephemeral: true
        });
      }

      const id = interaction.options.getInteger("id");

      const result = db.prepare(`
        DELETE FROM warnings
        WHERE id = ? AND guild_id = ?
      `).run(id, guild.id);

      return interaction.reply({
        embeds: [
          result.changes
            ? successEmbed("تم حذف التحذير", `تم حذف التحذير رقم #${id}.`)
            : errorEmbed("لم يتم العثور على هذا التحذير.")
        ],
        ephemeral: true
      });
    }

    // BALANCE

    if (commandName === "balance") {
      const target =
        interaction.options.getUser("member") || interaction.user;

      return interaction.reply({
        embeds: [
          neonEmbed(
            "💰 المحفظة",
            `${target} لديه **${getBalance(guild.id, target.id).toLocaleString()}** 🪙`
          )
        ]
      });
    }

    // DAILY

    if (commandName === "daily") {
      const now = Date.now();
      const userId = interaction.user.id;

      const account = db.prepare(`
        SELECT * FROM economy
        WHERE guild_id = ? AND user_id = ?
      `).get(guild.id, userId);

      const cooldown = 24 * 60 * 60 * 1000;

      if (account && now - account.last_daily < cooldown) {
        const remaining = cooldown - (now - account.last_daily);
        const hours = Math.floor(remaining / 3600000);
        const minutes = Math.floor((remaining % 3600000) / 60000);

        return interaction.reply({
          embeds: [
            errorEmbed(
              `لقد استلمت مكافأتك! ارجع بعد **${hours} ساعة و${minutes} دقيقة**.`
            )
          ],
          ephemeral: true
        });
      }

      const reward = 250;

      db.prepare(`
        INSERT INTO economy (guild_id, user_id, balance, last_daily)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(guild_id, user_id)
        DO UPDATE SET
          balance = balance + excluded.balance,
          last_daily = excluded.last_daily
      `).run(guild.id, userId, reward, now);

      return interaction.reply({
        embeds: [
          successEmbed(
            "مكافأتك اليومية!",
            `🎁 حصلت على **${reward}** 🪙`
          )
        ]
      });
    }

    // LEADERBOARD

    if (commandName === "leaderboard") {
      const top = db.prepare(`
        SELECT user_id, balance FROM economy
        WHERE guild_id = ?
        ORDER BY balance DESC
        LIMIT 10
      `).all(guild.id);

      const description = top.length
        ? top.map((row, index) =>
          `**${index + 1}.** <@${row.user_id}> — **${row.balance.toLocaleString()}** 🪙`
        ).join("\n")
        : "لا توجد أرصدة حتى الآن.";

      return interaction.reply({
        embeds: [neonEmbed("🏆 أغنى أعضاء السيرفر", description)]
      });
    }

    // EVENT

    if (commandName === "event") {
      if (!isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("ليس لديك صلاحية إنشاء فعالية.")],
          ephemeral: true
        });
      }

      const title = interaction.options.getString("title");
      const description = interaction.options.getString("description");

      const result = db.prepare(`
        INSERT INTO events
        (guild_id, title, description, created_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        guild.id,
        title,
        description,
        interaction.user.id,
        Date.now()
      );

      const embed = neonEmbed(`🎉 ${title}`, description)
        .addFields(
          { name: "👑 المنظم", value: `${interaction.user}` },
          { name: "🆔 رقم الفعالية", value: `${result.lastInsertRowid}` }
        );

      return interaction.reply({ embeds: [embed] });
    }

    // TEMP VOICE SETUP

    if (commandName === "tempvoice-setup") {
      if (!isStaff(member)) {
        return interaction.reply({
          embeds: [errorEmbed("ليس لديك صلاحية.")],
          ephemeral: true
        });
      }

      const channel = interaction.options.getChannel("channel");

      setSetting(guild.id, "tempvoice_channel", channel.id);

      return interaction.reply({
        embeds: [
          successEmbed(
            "تم إعداد الرومات المؤقتة",
            `🔊 القناة المحددة: ${channel}\nعند دخول عضو إليها سيتم إنشاء روم خاص به.`
          )
        ],
        ephemeral: true
      });
    }

    // STATS

    if (commandName === "stats") {
      const warnings = db.prepare(`
        SELECT COUNT(*) AS count FROM warnings WHERE guild_id = ?
      `).get(guild.id).count;

      const tickets = db.prepare(`
        SELECT COUNT(*) AS count FROM tickets WHERE guild_id = ?
      `).get(guild.id).count;

      const applications = db.prepare(`
        SELECT COUNT(*) AS count FROM applications WHERE guild_id = ?
      `).get(guild.id).count;

      const embed = neonEmbed(
        "📊 إحصائيات JT-BOT",
        "إليك إحصائيات السيرفر الحالية."
      ).addFields(
        { name: "👥 الأعضاء", value: `${guild.memberCount}`, inline: true },
        { name: "🎫 التذاكر", value: `${tickets}`, inline: true },
        { name: "📝 التقديمات", value: `${applications}`, inline: true },
        { name: "⚠️ التحذيرات", value: `${warnings}`, inline: true },
        { name: "🌐 السيرفرات", value: `${client.guilds.cache.size}`, inline: true },
        { name: "🏓 Ping", value: `${client.ws.ping}ms`, inline: true }
      );

      return interaction.reply({ embeds: [embed] });
    }

    // HELP

    if (commandName === "help") {
      const embed = neonEmbed(
        "📚 قائمة أوامر JT-BOT",
        [
          "**🎫 التذاكر**",
          "`/ticket-panel` — لوحة التذاكر",
          "",
          "**📝 التقديمات**",
          "`/application-panel` — لوحة التقديم",
          "",
          "**🛡️ الإدارة**",
          "`/warn` — تحذير عضو",
          "`/warnings` — عرض التحذيرات",
          "`/warning-remove` — حذف تحذير",
          "",
          "**💰 الاقتصاد**",
          "`/balance` — الرصيد",
          "`/daily` — المكافأة اليومية",
          "`/leaderboard` — قائمة الأغنى",
          "",
          "**🎉 الفعاليات**",
          "`/event` — إنشاء فعالية",
          "",
          "**🔊 الصوتيات**",
          "`/tempvoice-setup` — إعداد الرومات",
          "",
          "**📊 أخرى**",
          "`/stats` — الإحصائيات",
          "`/setup` — دليل الإعداد"
        ].join("\n")
      );

      return interaction.reply({
        embeds: [embed],
        ephemeral: true
      });
    }

  } catch (error) {
    console.error("❌ Interaction error:", error);

    const response = {
      embeds: [
        errorEmbed("حدث خطأ غير متوقع. تحقق من سجلات البوت.")
      ],
      ephemeral: true
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => {});
    } else if (interaction.isRepliable()) {
      await interaction.reply(response).catch(() => {});
    }
  }
});

// =====================================
// TEMPORARY VOICE ROOMS
// =====================================

client.on(Events.VoiceStateUpdate, async (oldState, newState) => {
  try {
    if (!newState.guild || !newState.member) return;

    const guild = newState.guild;
    const triggerId = getSetting(guild.id, "tempvoice_channel");

    if (
      newState.channelId === triggerId &&
      oldState.channelId !== triggerId
    ) {
      const room = await guild.channels.create({
        name: `🔊・${newState.member.user.username}`,
        type: ChannelType.GuildVoice,
        parent: getSetting(guild.id, "tempvoice_category") || newState.channel.parentId || undefined,
        permissionOverwrites: [
          {
            id: newState.member.id,
            allow: [
              PermissionFlagsBits.ManageChannels,
              PermissionFlagsBits.MoveMembers,
              PermissionFlagsBits.Connect,
              PermissionFlagsBits.Speak
            ]
          }
        ]
      });

      await newState.member.voice.setChannel(room).catch(() => {});

      setSetting(
        guild.id,
        `tempvoice_owner_${room.id}`,
        newState.member.id
      );
    }

    const oldChannel = oldState.channel;

    if (
      oldChannel &&
      oldChannel.members.size === 0 &&
      getSetting(guild.id, `tempvoice_owner_${oldChannel.id}`)
    ) {
      await oldChannel.delete().catch(() => {});

      db.prepare(`
        DELETE FROM settings
        WHERE guild_id = ? AND key = ?
      `).run(guild.id, `tempvoice_owner_${oldChannel.id}`);
    }

  } catch (error) {
    console.error("❌ Temp voice error:", error);
  }
});

// =====================================
// EXPRESS DASHBOARD API
// =====================================

const app = express();

app.use(cors());
app.use(express.json());

function dashboardAuth(req, res, next) {
  if (!DASHBOARD_TOKEN) {
    return res.status(503).json({
      success: false,
      error: "Dashboard API token is not configured."
    });
  }

  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");

  if (token !== DASHBOARD_TOKEN) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized"
    });
  }

  next();
}

// HEALTH CHECK

app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: client.isReady() ? "online" : "starting",
    uptime: process.uptime()
  });
});

// DASHBOARD STATISTICS

app.get("/api/stats-legacy", dashboardAuth, (req, res) => {
  const warnings = db.prepare(
    "SELECT COUNT(*) AS count FROM warnings"
  ).get().count;

  const tickets = db.prepare(
    "SELECT COUNT(*) AS count FROM tickets"
  ).get().count;

  const applications = db.prepare(
    "SELECT COUNT(*) AS count FROM applications"
  ).get().count;

  res.json({
    success: true,
    bot: {
      online: client.isReady(),
      ping: client.ws.ping,
      guilds: client.guilds.cache.size,
      users: client.guilds.cache.reduce(
        (total, guild) => total + guild.memberCount,
        0
      )
    },
    database: {
      warnings,
      tickets,
      applications
    },
    uptime: process.uptime()
  });
});

// GUILD LIST

app.get("/api/guilds", dashboardAuth, (req, res) => {
  const guilds = client.guilds.cache.map(guild => ({
    id: guild.id,
    name: guild.name,
    memberCount: guild.memberCount,
    icon: guild.iconURL()
  }));

  res.json({ success: true, guilds });
});

// WARNINGS

app.get("/api/guilds/:guildId/warnings", dashboardAuth, (req, res) => {
  const warnings = db.prepare(`
    SELECT * FROM warnings
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, warnings });
});

// TICKETS

app.get("/api/guilds/:guildId/tickets", dashboardAuth, (req, res) => {
  const tickets = db.prepare(`
    SELECT * FROM tickets
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, tickets });
});

// APPLICATIONS

app.get("/api/guilds/:guildId/applications", dashboardAuth, (req, res) => {
  const applications = db.prepare(`
    SELECT id, guild_id, user_id, username, status, created_at
    FROM applications
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, applications });
});

// EVENTS

app.get("/api/guilds/:guildId/events", dashboardAuth, (req, res) => {
  const events = db.prepare(`
    SELECT * FROM events
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, events });
});

// =====================================
// NEON DASHBOARD API
// =====================================

const { UserSelectMenuBuilder } = require("discord.js");

const DASH_PURPLE = 0x9333ea;
const DASH_FOOTER = "JT-BOT • PREMIUM SYSTEM";

db.exec(`
CREATE TABLE IF NOT EXISTS dash_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT, action TEXT NOT NULL,
  target TEXT, details TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS dash_staff (
  guild_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (guild_id, user_id)
);
`);

function addColumnIfMissing(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
addColumnIfMissing("events", "channel_id", "TEXT");
addColumnIfMissing("events", "message_id", "TEXT");
addColumnIfMissing("events", "status", "TEXT DEFAULT 'OPEN'");
addColumnIfMissing("events", "participants", "TEXT DEFAULT '[]'");
addColumnIfMissing("warnings", "level", "TEXT DEFAULT 'LOW'");
addColumnIfMissing("warnings", "evidence_url", "TEXT");

const DASH_KEYS = {
  reviewChannelId: "application_channel",
  trialRoleId: "trial_role",
  rejectedRoleId: "rejected_role",
  temp_voice_channel_id: "tempvoice_channel",
  temp_voice_category_id: "tempvoice_category",
  logChannelId: "log_channel",
  staffRoleId: "staff_role",
  dailyReward: "daily_reward",
  bannerUrl: "banner_url",
  shop: "shop_items",
  questions: "application_questions"
};

const DEFAULT_SHOP = [
  { key: "vip", name: "VIP", roleId: "", price: 1000 },
  { key: "vip_plus", name: "VIP+", roleId: "", price: 2500 },
  { key: "vip_plus_plus", name: "VIP++", roleId: "", price: 5000 },
  { key: "master_vip", name: "MASTER | VIP", roleId: "", price: 10000 },
  { key: "juster", name: "JUSTER", roleId: "", price: 25000 }
];

const HELP_LINES = [
  "/application-panel  ->  لوحة التقديم",
  "/ticket-panel  ->  لوحة التذاكر",
  "/tempvoice-setup  ->  الرومات المؤقتة",
  "/event  ->  إنشاء فعالية",
  "/balance  ->  الرصيد",
  "/daily  ->  المكافأة اليومية",
  "/leaderboard  ->  أغنى الأعضاء",
  "/warn  ->  تحذير عضو",
  "/warnings  ->  عرض التحذيرات",
  "/warning-remove  ->  حذف تحذير",
  "/setup  ->  دليل الإعداد",
  "/stats  ->  الإحصائيات"
];

const TV_BUTTONS = [
  ["tv_btn_name", "الاسم", "✏️", 2], ["tv_btn_limit", "الحد", "👥", 2], ["tv_btn_privacy", "الخصوصية", "🔒", 2],
  ["tv_btn_waiting", "الانتظار", "⏳", 2], ["tv_btn_chat", "الشات", "💬", 2], ["tv_btn_trust", "وثوق", "✅", 3],
  ["tv_btn_untrust", "إلغاء وثوق", "❌", 2], ["tv_btn_invite", "دعوة", "📨", 2], ["tv_btn_kick", "طرد", "👢", 2],
  ["tv_btn_region", "المنطقة", "🌐", 2], ["tv_btn_block", "حظر", "⛔", 2], ["tv_btn_unblock", "فك حظر", "🔓", 2],
  ["tv_btn_claim", "استلام", "👑", 1], ["tv_btn_transfer", "نقل", "🔁", 1], ["tv_btn_delete", "حذف", "🗑️", 4]
];

const dErr = (status, message) => Object.assign(new Error(message), { status });
const dWrap = fn => (req, res) =>
  Promise.resolve(fn(req, res)).catch(error =>
    res.status(error.status || 400).json({ ok: false, success: false, error: error.message })
  );
const dLines = text => String(text || "").split("\n").map(s => s.trim()).filter(Boolean);

function dGid(req) {
  const id = req.query.guildId || req.body?.guildId || GUILD_ID || client.guilds.cache.first()?.id;
  if (!id) throw dErr(400, "guildId is required");
  return String(id);
}
function dGuild(gid) {
  const guild = client.guilds.cache.get(gid);
  if (!guild) throw dErr(404, "Guild not found");
  return guild;
}
function dChannel(gid, channelId) {
  if (!channelId) throw dErr(400, "channelId is required");
  const channel = dGuild(gid).channels.cache.get(channelId);
  if (!channel || !channel.isTextBased()) throw dErr(404, "Text channel not found");
  return channel;
}
function dAudit(gid, action, target, details) {
  try {
    db.prepare("INSERT INTO dash_audit(guild_id,action,target,details) VALUES(?,?,?,?)")
      .run(gid || "", action, target ? String(target) : "", JSON.stringify(details || {}));
  } catch (error) {
    console.error("Audit failed:", error.message);
  }
}
function dCount(sql, ...args) {
  try { return Number(db.prepare(sql).get(...args).c) || 0; } catch { return 0; }
}
function dSettings(gid) {
  const out = {};
  for (const [pageKey, dbKey] of Object.entries(DASH_KEYS)) {
    const raw = getSetting(gid, dbKey);
    if (raw === null) continue;
    try { out[pageKey] = (pageKey === "shop" || pageKey === "questions") ? JSON.parse(raw) : raw; }
    catch { out[pageKey] = raw; }
  }
  if (!Array.isArray(out.shop) || !out.shop.length) out.shop = DEFAULT_SHOP;
  out.guildId = gid;
  return out;
}

function dEmbed(o, gid) {
  const guild = dGuild(gid);
  const parts = [];
  if (o.description) parts.push(String(o.description));
  if (o.steps) parts.push("```\n" + dLines(o.steps).join("\n") + "\n```");
  if (o.rules) parts.push("```\n" + dLines(o.rules).map(l => (l.startsWith("•") ? l : "• " + l)).join("\n") + "\n```");
  if (o.notes) parts.push(String(o.notes));
  const embed = new EmbedBuilder()
    .setColor(parseInt(String(o.color || "9333ea").replace("#", ""), 16) || DASH_PURPLE)
    .setFooter({ text: DASH_FOOTER })
    .setTimestamp();
  if (o.title) embed.setTitle(String(o.title).slice(0, 256));
  const description = parts.join("\n\n").slice(0, 4000);
  if (description) embed.setDescription(description);
  const thumb = o.thumbnail || guild.iconURL() || client.user.displayAvatarURL();
  if (thumb) embed.setThumbnail(thumb);
  if (o.image !== "none") embed.setImage(o.image || getSetting(gid, "banner_url") || TICKET_GIF);
  if (Array.isArray(o.fields) && o.fields.length) {
    embed.addFields(o.fields.slice(0, 25).map(f => ({ name: String(f.name).slice(0, 256), value: String(f.value).slice(0, 1024), inline: !!f.inline })));
  }
  return embed;
}
function dMention(o) {
  let content = o.content ? String(o.content) : "";
  const parse = [];
  const roles = [];
  if (o.mention === "everyone") { content = "@everyone\n" + content; parse.push("everyone"); }
  else if (o.mention === "here") { content = "@here\n" + content; parse.push("everyone"); }
  else if (o.mention === "role" && o.mentionRoleId) { content = `<@&${o.mentionRoleId}>\n` + content; roles.push(String(o.mentionRoleId)); }
  return { content: content.trim() || undefined, allowedMentions: { parse, roles } };
}
function dSend(gid, o, components) {
  const channel = dChannel(gid, o.channelId);
  const payload = { ...dMention(o), embeds: [dEmbed(o, gid)] };
  if (components && components.length) payload.components = components;
  return channel.send(payload);
}
function dEventRow(id, closed) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`event_join_${id}`).setLabel(closed ? "انتهت الفعالية" : "انضمام").setEmoji("🎉")
      .setStyle(ButtonStyle.Primary).setDisabled(!!closed)
  );
}

app.get("/api/health", (req, res) => {
  res.json({ ok: true, success: true, status: client.isReady() ? "online" : "starting", uptime: process.uptime() });
});

app.get("/api/guild-info", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const guild = dGuild(gid);
  res.json({
    ok: true, guildId: gid, name: guild.name, icon: guild.iconURL() || client.user.displayAvatarURL(),
    channels: guild.channels.cache.map(c => ({ id: c.id, name: c.name, type: c.type, parent: c.parentId })),
    roles: guild.roles.cache.map(r => ({ id: r.id, name: r.name }))
  });
}));

app.get("/api/settings", dashboardAuth, dWrap(async (req, res) => {
  res.json({ ok: true, settings: dSettings(dGid(req)) });
}));

function dSaveSettings(gid, patch) {
  const saved = [];
  for (const [pageKey, value] of Object.entries(patch || {})) {
    const dbKey = DASH_KEYS[pageKey];
    if (!dbKey || value === undefined || value === null || value === "") continue;
    setSetting(gid, dbKey, typeof value === "object" ? JSON.stringify(value) : value);
    saved.push(pageKey);
  }
  return saved;
}
app.put("/api/settings", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const saved = dSaveSettings(gid, req.body);
  dAudit(gid, "SETTINGS_UPDATED", null, saved);
  res.json({ ok: true, saved });
}));
app.post("/api/setup", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const saved = dSaveSettings(gid, req.body);
  dAudit(gid, "SETUP_SAVED", null, saved);
  res.json({ ok: true, saved });
}));

app.get("/api/stats", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const logs = db.prepare("SELECT * FROM dash_audit WHERE guild_id=? ORDER BY id DESC LIMIT 20").all(gid);
  res.json({
    ok: true, success: true, guildId: gid, logs,
    bot: { online: client.isReady(), ping: client.ws.ping },
    stats: {
      guilds: client.guilds.cache.size,
      applications: dCount("SELECT COUNT(*) c FROM applications WHERE guild_id=?", gid),
      warnings: dCount("SELECT COUNT(*) c FROM warnings WHERE guild_id=?", gid),
      staff: dCount("SELECT COUNT(*) c FROM dash_staff WHERE guild_id=?", gid),
      events: dCount("SELECT COUNT(*) c FROM events WHERE guild_id=?", gid)
    }
  });
}));

app.post("/api/send/embed", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const message = await dSend(gid, req.body || {}, []);
  dAudit(gid, "EMBED_SENT", req.body.channelId, { messageId: message.id });
  res.json({ ok: true, messageId: message.id });
}));

app.post("/api/panels/:type", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const type = req.params.type;
  const o = { ...(req.body || {}) };
  let components = [];

  if (type === "application") {
    components = [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("application_open").setLabel(o.buttonLabel || "تقديم طلب").setEmoji("📝").setStyle(ButtonStyle.Primary)
    )];
  } else if (type === "ticket") {
    components = [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId("ticket_category_select")
        .setPlaceholder("🎫 اختر القسم الذي تحتاج المساعدة فيه")
        .addOptions(TICKET_TYPES.map(t => ({ label: t.label, value: t.value, emoji: t.emoji, description: t.description })))
    )];
  } else if (type === "tempvoice") {
    for (let i = 0; i < TV_BUTTONS.length; i += 5) {
      components.push(new ActionRowBuilder().addComponents(
        TV_BUTTONS.slice(i, i + 5).map(b => new ButtonBuilder().setCustomId(b[0]).setLabel(b[1]).setEmoji(b[2]).setStyle(b[3]))
      ));
    }
  } else if (type === "shop") {
    const items = dSettings(gid).shop.slice(0, 5);
    o.steps = items.map(i => `${i.name} — ${i.price} 🪙`).join("\n");
    components = [new ActionRowBuilder().addComponents(
      items.map(i => new ButtonBuilder().setCustomId(`shop_buy_${i.key}`).setLabel(i.name).setEmoji("🛒").setStyle(ButtonStyle.Primary))
    )];
  } else if (type === "help") {
    o.steps = HELP_LINES.join("\n");
  } else {
    throw dErr(404, "Unknown panel type");
  }

  const message = await dSend(gid, o, components);
  dAudit(gid, `PANEL_${type.toUpperCase()}`, o.channelId, { messageId: message.id });
  res.json({ ok: true, messageId: message.id });
}));

app.get("/api/applications", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const want = String(req.query.status || "").toUpperCase();
  const guild = client.guilds.cache.get(gid);
  const labels = { age: "العمر", experience: "الخبرة", reason: "سبب التقديم", activity: "النشاط" };
  const items = db.prepare("SELECT * FROM applications WHERE guild_id=? ORDER BY id DESC LIMIT 100").all(gid)
    .map(a => {
      let parsed = {};
      try { parsed = JSON.parse(a.answers); } catch { parsed = { answers: a.answers }; }
      return {
        id: a.id, user_id: a.user_id, username: a.username || guild?.members.cache.get(a.user_id)?.user.username || "",
        status: String(a.status).toUpperCase(), reason: "",
        answers: Object.entries(parsed).map(([k, v]) => `${labels[k] || k}: ${v}`)
      };
    })
    .filter(a => !want || a.status === want);
  res.json({ ok: true, items });
}));

async function applyApplicationRoles(guildId, userId, accepted) {
  const guild = client.guilds.cache.get(guildId);
  const member = await guild?.members.fetch(userId).catch(() => null);
  if (!member) return { applied: false, reason: "المتقدم غير موجود في السيرفر حالياً." };
  const acceptedRoles = [...new Set([getSetting(guildId, "trial_role") || STAFF_TEAM_ROLE_ID, HELPER_ROLE_ID].filter(Boolean))];
  const rejectedRole = getSetting(guildId, "rejected_role") || REJECTED_ROLE_ID;
  const toAdd = accepted ? acceptedRoles : [rejectedRole];
  const toRemove = accepted ? [rejectedRole] : acceptedRoles;
  await member.roles.add(toAdd);
  const removable = toRemove.filter(id => id && !toAdd.includes(id) && member.roles.cache.has(id));
  if (removable.length) await member.roles.remove(removable).catch(() => {});
  return { applied: true };
}

async function dReview(id, decision, reason) {
  const application = db.prepare("SELECT * FROM applications WHERE id=?").get(id);
  if (!application) throw dErr(404, "Application not found");
  if (application.status !== "pending") throw dErr(409, "Application already reviewed");
  const accepted = decision === "accept";
  const gid = application.guild_id;
  await applyApplicationRoles(gid, application.user_id, accepted);
  db.prepare("UPDATE applications SET status=? WHERE id=? AND status='pending'").run(accepted ? "accepted" : "rejected", id);
  if (accepted) db.prepare("INSERT OR REPLACE INTO dash_staff(guild_id,user_id) VALUES(?,?)").run(gid, application.user_id);
  else db.prepare("DELETE FROM dash_staff WHERE guild_id=? AND user_id=?").run(gid, application.user_id);
  const dm = new EmbedBuilder()
    .setColor(accepted ? NEON.success : NEON.danger)
    .setTitle(accepted ? "🎉 تم قبول طلبك" : "📝 بخصوص طلب التقديم")
    .setDescription(accepted
      ? "يسعدنا إبلاغك بقبول طلب انضمامك لفريق الإدارة 💜"
      : `نعتذر، لم يتم قبول طلبك هذه المرة.${reason ? `\n\n**السبب:** ${reason}` : ""}`)
    .setFooter({ text: "JT-BOT • APPLICATION SYSTEM" })
    .setTimestamp();
  const user = await client.users.fetch(application.user_id).catch(() => null);
  await user?.send({ embeds: [dm] }).catch(() => {});
  dAudit(gid, accepted ? "APPLICATION_ACCEPTED" : "APPLICATION_REJECTED", application.user_id, { id, reason });
}
app.post("/api/applications/:id/accept", dashboardAuth, dWrap(async (req, res) => { await dReview(Number(req.params.id), "accept", ""); res.json({ ok: true }); }));
app.post("/api/applications/:id/reject", dashboardAuth, dWrap(async (req, res) => { await dReview(Number(req.params.id), "reject", String(req.body?.reason || "")); res.json({ ok: true }); }));

app.get("/api/events", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const items = db.prepare("SELECT * FROM events WHERE guild_id=? ORDER BY id DESC LIMIT 50").all(gid).map(e => {
    let list = [];
    try { list = JSON.parse(e.participants || "[]"); } catch { list = []; }
    return { ...e, status: e.status || "OPEN", participants: list.length };
  });
  res.json({ ok: true, items });
}));
app.post("/api/events", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const o = req.body || {};
  if (!o.title) throw dErr(400, "title is required");
  dChannel(gid, o.channelId);
  const description = [o.description, o.prize ? `🎁 الجائزة: ${o.prize}` : ""].filter(Boolean).join("\n") || "انضم للفعالية من الزر بالأسفل.";
  const result = db.prepare("INSERT INTO events(guild_id,channel_id,title,description,created_by,created_at,status,participants) VALUES(?,?,?,?,?,?,'OPEN','[]')")
    .run(gid, o.channelId, o.title, description, "dashboard", Date.now());
  const id = result.lastInsertRowid;
  const fields = o.prize ? [{ name: "🎁 الجائزة", value: String(o.prize) }] : [];
  const message = await dSend(gid, { ...o, title: `🎉 ${o.title}`, fields }, [dEventRow(id, false)]);
  db.prepare("UPDATE events SET message_id=? WHERE id=?").run(message.id, id);
  dAudit(gid, "EVENT_CREATED", id, { title: o.title });
  res.json({ ok: true, id, messageId: message.id });
}));
app.post("/api/events/:id/toggle", dashboardAuth, dWrap(async (req, res) => {
  const event = db.prepare("SELECT * FROM events WHERE id=?").get(req.params.id);
  if (!event) throw dErr(404, "Event not found");
  const next = (event.status || "OPEN") === "OPEN" ? "CLOSED" : "OPEN";
  db.prepare("UPDATE events SET status=? WHERE id=?").run(next, event.id);
  try {
    const channel = client.guilds.cache.get(event.guild_id)?.channels.cache.get(event.channel_id);
    const message = await channel.messages.fetch(event.message_id);
    await message.edit({ components: [dEventRow(event.id, next === "CLOSED")] });
  } catch (error) {
    console.error("Event message update failed:", error.message);
  }
  dAudit(event.guild_id, `EVENT_${next}`, event.id, {});
  res.json({ ok: true, status: next });
}));

function dAdjust(gid, userId, amount) {
  db.prepare(`INSERT INTO economy(guild_id,user_id,balance) VALUES(?,?,MAX(0,?))
    ON CONFLICT(guild_id,user_id) DO UPDATE SET balance=MAX(0,balance+?)`).run(gid, userId, amount, amount);
  return getBalance(gid, userId);
}
app.get("/api/coins/leaderboard", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const guild = client.guilds.cache.get(gid);
  const rows = db.prepare("SELECT user_id, balance FROM economy WHERE guild_id=? ORDER BY balance DESC LIMIT 25").all(gid);
  const items = await Promise.all(rows.map(async (r, i) => {
    const member = i < 10 ? await guild?.members.fetch(r.user_id).catch(() => null) : null;
    return { rank: i + 1, userId: r.user_id, balance: r.balance, name: member?.displayName || r.user_id };
  }));
  res.json({ ok: true, items });
}));
app.get("/api/coins/balance/:userId", dashboardAuth, dWrap(async (req, res) => {
  res.json({ ok: true, balance: getBalance(dGid(req), req.params.userId) });
}));
app.post("/api/coins/adjust", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const { userId } = req.body || {};
  const amount = Number(req.body?.amount);
  if (!userId || !Number.isInteger(amount)) throw dErr(400, "userId and an integer amount are required");
  const balance = dAdjust(gid, userId, amount);
  dAudit(gid, "COINS_ADJUSTED", userId, { amount, balance });
  res.json({ ok: true, balance });
}));
app.post("/api/coins/daily", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const userId = req.body?.userId;
  if (!userId) throw dErr(400, "userId is required");
  const account = db.prepare("SELECT last_daily FROM economy WHERE guild_id=? AND user_id=?").get(gid, userId);
  if (!req.body.force && account && Date.now() - account.last_daily < 86400000) throw dErr(429, "Daily reward already claimed in the last 24 hours");
  const reward = Number(getSetting(gid, "daily_reward")) || 250;
  db.prepare(`INSERT INTO economy(guild_id,user_id,balance,last_daily) VALUES(?,?,?,?)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET balance=balance+excluded.balance, last_daily=excluded.last_daily`).run(gid, userId, reward, Date.now());
  dAudit(gid, "DAILY_RECORDED", userId, { reward });
  res.json({ ok: true, reward, balance: getBalance(gid, userId) });
}));
app.post("/api/shop/grant", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const { userId, key, purchase } = req.body || {};
  const item = dSettings(gid).shop.find(i => String(i.key) === String(key));
  if (!item) throw dErr(404, "Shop item not found");
  if (!item.roleId) throw dErr(400, "This item has no role configured");
  const member = await dGuild(gid).members.fetch(userId).catch(() => null);
  if (!member) throw dErr(404, "Member not found");
  let balance = null;
  if (purchase) {
    if (getBalance(gid, userId) < Number(item.price)) throw dErr(402, "Insufficient coins");
    await member.roles.add(item.roleId);
    balance = dAdjust(gid, userId, -Number(item.price));
  } else {
    await member.roles.add(item.roleId);
  }
  dAudit(gid, purchase ? "ROLE_PURCHASED" : "ROLE_GRANTED", userId, { key });
  res.json({ ok: true, balance });
}));

app.get("/api/warnings", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const rows = req.query.userId
    ? db.prepare("SELECT * FROM warnings WHERE guild_id=? AND user_id=? ORDER BY id DESC LIMIT 100").all(gid, String(req.query.userId))
    : db.prepare("SELECT * FROM warnings WHERE guild_id=? ORDER BY id DESC LIMIT 100").all(gid);
  res.json({ ok: true, items: rows.map(w => ({ ...w, severity: w.level || "LOW", evidence: w.evidence_url || "", active: 1 })) });
}));
app.post("/api/warnings", dashboardAuth, dWrap(async (req, res) => {
  const gid = dGid(req);
  const { userId, reason, evidence } = req.body || {};
  const severity = ["LOW", "MEDIUM", "HIGH"].includes(req.body?.severity) ? req.body.severity : "LOW";
  if (!userId || !reason) throw dErr(400, "userId and reason are required");
  const result = db.prepare("INSERT INTO warnings(guild_id,user_id,moderator_id,reason,created_at,level,evidence_url) VALUES(?,?,?,?,?,?,?)")
    .run(gid, userId, "dashboard", reason, Date.now(), severity, evidence || null);
  dAudit(gid, "WARNING_ADDED", userId, { id: result.lastInsertRowid, severity, reason });
  res.json({ ok: true, id: result.lastInsertRowid });
}));
app.delete("/api/warnings/:id", dashboardAuth, dWrap(async (req, res) => {
  const row = db.prepare("SELECT * FROM warnings WHERE id=?").get(req.params.id);
  if (!row) throw dErr(404, "Warning not found");
  db.prepare("DELETE FROM warnings WHERE id=?").run(row.id);
  dAudit(row.guild_id, "WARNING_REMOVED", row.user_id, { id: row.id });
  res.json({ ok: true });
}));

// =====================================
// DASHBOARD PANEL INTERACTIONS
// (events, role shop, temp voice controls)
// =====================================

async function tvContext(interaction, vcId) {
  const vc = vcId ? interaction.guild.channels.cache.get(vcId) : interaction.member.voice?.channel;
  const owner = vc ? getSetting(interaction.guildId, `tempvoice_owner_${vc.id}`) : null;
  if (!vc || !owner) {
    await interaction.reply({ embeds: [errorEmbed("ادخل رومك الصوتي المؤقت أولاً ثم استخدم الأزرار.")], ephemeral: true });
    return null;
  }
  return { vc, owner };
}

async function handleDashboardInteraction(interaction) {
  if (!interaction.guild) return false;

  if (interaction.isButton() && interaction.customId.startsWith("event_join_")) {
    const id = Number(interaction.customId.replace("event_join_", ""));
    const event = db.prepare("SELECT * FROM events WHERE id=? AND guild_id=?").get(id, interaction.guildId);
    if (!event) { await interaction.reply({ embeds: [errorEmbed("الفعالية غير موجودة.")], ephemeral: true }); return true; }
    if ((event.status || "OPEN") !== "OPEN") { await interaction.reply({ embeds: [errorEmbed("انتهت هذه الفعالية.")], ephemeral: true }); return true; }
    let list = [];
    try { list = JSON.parse(event.participants || "[]"); } catch { list = []; }
    if (list.includes(interaction.user.id)) { await interaction.reply({ embeds: [errorEmbed("أنت مسجل في الفعالية بالفعل.")], ephemeral: true }); return true; }
    list.push(interaction.user.id);
    db.prepare("UPDATE events SET participants=? WHERE id=?").run(JSON.stringify(list), id);
    await interaction.reply({ embeds: [successEmbed("تم تسجيلك", `أنت الآن ضمن المشاركين (${list.length}).`)], ephemeral: true });
    return true;
  }

  if (interaction.isButton() && interaction.customId.startsWith("shop_buy_")) {
    const key = interaction.customId.replace("shop_buy_", "");
    const item = dSettings(interaction.guildId).shop.find(i => String(i.key) === key);
    if (!item || !item.roleId) { await interaction.reply({ embeds: [errorEmbed("هذا العنصر غير متاح حالياً.")], ephemeral: true }); return true; }
    if (interaction.member.roles.cache.has(item.roleId)) { await interaction.reply({ embeds: [errorEmbed("تملك هذه الرتبة بالفعل.")], ephemeral: true }); return true; }
    if (getBalance(interaction.guildId, interaction.user.id) < Number(item.price)) { await interaction.reply({ embeds: [errorEmbed("رصيدك غير كافٍ.")], ephemeral: true }); return true; }
    await interaction.member.roles.add(item.roleId);
    dAdjust(interaction.guildId, interaction.user.id, -Number(item.price));
    await interaction.reply({ embeds: [successEmbed("تم الشراء", `حصلت على رتبة **${item.name}** 🎉`)], ephemeral: true });
    return true;
  }

  if (interaction.isButton() && interaction.customId.startsWith("tv_btn_")) {
    const action = interaction.customId.replace("tv_btn_", "");
    const ctx = await tvContext(interaction);
    if (!ctx) return true;
    const { vc, owner } = ctx;
    if (action === "claim") {
      if (owner === interaction.user.id) { await interaction.reply({ embeds: [errorEmbed("أنت مالك الروم بالفعل.")], ephemeral: true }); return true; }
      if (vc.members.has(owner)) { await interaction.reply({ embeds: [errorEmbed("مالك الروم موجود فيه حالياً.")], ephemeral: true }); return true; }
      setSetting(interaction.guildId, `tempvoice_owner_${vc.id}`, interaction.user.id);
      await vc.permissionOverwrites.edit(interaction.user.id, { ManageChannels: true, MoveMembers: true, Connect: true, Speak: true });
      await interaction.reply({ embeds: [successEmbed("تم الاستلام", "أصبحت مالك الروم.")], ephemeral: true });
      return true;
    }
    if (owner !== interaction.user.id) { await interaction.reply({ embeds: [errorEmbed("هذه الأزرار لمالك الروم فقط.")], ephemeral: true }); return true; }

    if (action === "name" || action === "limit") {
      const modal = new ModalBuilder().setCustomId(`tvmodal_${action}_${vc.id}`).setTitle(action === "name" ? "اسم الروم" : "حد الأعضاء");
      modal.addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId("value").setLabel(action === "name" ? "الاسم الجديد" : "العدد (0 = بلا حد)")
          .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(action === "name" ? 90 : 2)
      ));
      await interaction.showModal(modal);
      return true;
    }
    if (["privacy", "waiting", "chat"].includes(action)) {
      const flag = { privacy: "ViewChannel", waiting: "Connect", chat: "SendMessages" }[action];
      const label = { privacy: "الظهور للجميع", waiting: "الدخول للجميع", chat: "الكتابة في الشات" }[action];
      const current = vc.permissionsFor(interaction.guild.id).has(PermissionFlagsBits[flag]);
      await vc.permissionOverwrites.edit(interaction.guild.id, { [flag]: !current });
      await interaction.reply({ embeds: [successEmbed("تم التحديث", `${label}: ${!current ? "مفعّل" : "مغلق"}`)], ephemeral: true });
      return true;
    }
    if (action === "delete") {
      await interaction.reply({ embeds: [successEmbed("تم الحذف", "سيتم حذف الروم الآن.")], ephemeral: true });
      db.prepare("DELETE FROM settings WHERE guild_id=? AND key=?").run(interaction.guildId, `tempvoice_owner_${vc.id}`);
      await vc.delete().catch(() => {});
      return true;
    }
    if (action === "region") {
      const regions = ["automatic", "brazil", "hongkong", "india", "japan", "rotterdam", "singapore", "sydney", "us-east", "us-west"];
      const menu = new StringSelectMenuBuilder().setCustomId(`tvreg_${vc.id}`).setPlaceholder("اختر المنطقة")
        .addOptions(regions.map(r => ({ label: r, value: r })));
      await interaction.reply({ components: [new ActionRowBuilder().addComponents(menu)], ephemeral: true });
      return true;
    }
    const picker = new UserSelectMenuBuilder().setCustomId(`tvusr_${action}_${vc.id}`).setPlaceholder("اختر العضو").setMinValues(1).setMaxValues(1);
    await interaction.reply({ components: [new ActionRowBuilder().addComponents(picker)], ephemeral: true });
    return true;
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith("tvmodal_")) {
    const [, action, vcId] = interaction.customId.split("_");
    const ctx = await tvContext(interaction, vcId);
    if (!ctx) return true;
    if (ctx.owner !== interaction.user.id) { await interaction.reply({ embeds: [errorEmbed("هذه الأزرار لمالك الروم فقط.")], ephemeral: true }); return true; }
    const value = interaction.fields.getTextInputValue("value").trim();
    if (action === "name") await ctx.vc.setName(value.slice(0, 90));
    else await ctx.vc.setUserLimit(Math.max(0, Math.min(99, parseInt(value, 10) || 0)));
    await interaction.reply({ embeds: [successEmbed("تم التحديث", "تم تطبيق التغيير.")], ephemeral: true });
    return true;
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith("tvreg_")) {
    const ctx = await tvContext(interaction, interaction.customId.replace("tvreg_", ""));
    if (!ctx) return true;
    if (ctx.owner !== interaction.user.id) { await interaction.reply({ embeds: [errorEmbed("هذه الأزرار لمالك الروم فقط.")], ephemeral: true }); return true; }
    const region = interaction.values[0];
    await ctx.vc.setRTCRegion(region === "automatic" ? null : region);
    await interaction.update({ content: `✅ المنطقة: ${region}`, components: [] });
    return true;
  }

  if (interaction.isUserSelectMenu() && interaction.customId.startsWith("tvusr_")) {
    const [, action, vcId] = interaction.customId.split("_");
    const ctx = await tvContext(interaction, vcId);
    if (!ctx) return true;
    const { vc, owner } = ctx;
    if (owner !== interaction.user.id) { await interaction.reply({ embeds: [errorEmbed("هذه الأزرار لمالك الروم فقط.")], ephemeral: true }); return true; }
    const targetId = interaction.values[0];
    if (targetId === interaction.user.id) { await interaction.update({ content: "⚠️ لا يمكنك اختيار نفسك.", components: [] }); return true; }
    const target = await interaction.guild.members.fetch(targetId).catch(() => null);
    if (action === "trust") await vc.permissionOverwrites.edit(targetId, { Connect: true, ViewChannel: true });
    else if (action === "untrust" || action === "unblock") await vc.permissionOverwrites.delete(targetId).catch(() => {});
    else if (action === "block") {
      await vc.permissionOverwrites.edit(targetId, { Connect: false, ViewChannel: false });
      if (target?.voice.channelId === vc.id) await target.voice.disconnect().catch(() => {});
    } else if (action === "kick") {
      if (target?.voice.channelId === vc.id) await target.voice.disconnect().catch(() => {});
    } else if (action === "invite") {
      const invite = await vc.createInvite({ maxAge: 3600, maxUses: 1 });
      await target?.send(`📨 ${interaction.user.username} يدعوك لروم صوتي: ${invite.url}`).catch(() => {});
    } else if (action === "transfer") {
      setSetting(interaction.guildId, `tempvoice_owner_${vc.id}`, targetId);
      await vc.permissionOverwrites.edit(targetId, { ManageChannels: true, MoveMembers: true, Connect: true, Speak: true });
    }
    await interaction.update({ content: "✅ تم التنفيذ.", components: [] });
    return true;
  }

  return false;
}

// 404

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Route not found"
  });
});

// START API

app.listen(PORT, "0.0.0.0", () => {
  console.log(`🌐 Dashboard API running on port ${PORT}`);
});

// =====================================
// ERROR HANDLING
// =====================================

process.on("unhandledRejection", error => {
  console.error("Unhandled promise rejection:", error);
});

process.on("uncaughtException", error => {
  console.error("Uncaught exception:", error);
});

// =====================================
// LOGIN
// =====================================

client.login(TOKEN).catch(error => {
  console.error("❌ Discord login failed:", error);
  process.exit(1);
});

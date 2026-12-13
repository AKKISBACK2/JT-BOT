
/**
 * JT-BOT 🚀
 * Discord.js v14 + Express + SQLite
 * Updated Ticket System with GIF + Select Menu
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
// ⚙️ CONFIGURATION
// =====================================

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID || null;
const DASHBOARD_TOKEN = process.env.DASHBOARD_TOKEN || "";
const PORT = process.env.PORT || 3000;

const TICKET_GIF = "https://i.imgur.com/QFcF3WQ.gif";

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
// 🤖 DISCORD CLIENT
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
// 🗄️ DATABASE
// =====================================

const databasePath = "./bot.sqlite";
const db = new Database(databasePath);

db.pragma("journal_mode = WAL");

console.log("✅ Database connected successfully!");

// =====================================
// 📋 DATABASE TABLES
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
  created_at INTEGER NOT NULL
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

// Upgrade existing tickets table safely.
const ticketColumns = db.prepare("PRAGMA table_info(tickets)").all();

if (!ticketColumns.some(column => column.name === "category")) {
  db.exec(`
    ALTER TABLE tickets
    ADD COLUMN category TEXT DEFAULT 'general'
  `);
}

// =====================================
// 🧰 HELPERS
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

function successEmbed(title, description) {
  return new EmbedBuilder()
    .setColor(0x2ecc71)
    .setTitle(`✅ ${title}`)
    .setDescription(description)
    .setTimestamp()
    .setFooter({ text: "JT-BOT System" });
}

function errorEmbed(description) {
  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setTitle("❌ حدث خطأ")
    .setDescription(description)
    .setTimestamp();
}

// =====================================
// 📜 SLASH COMMANDS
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
// 🚀 REGISTER COMMANDS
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
// 🟢 BOT READY
// =====================================

client.once(Events.ClientReady, async readyClient => {
  console.log(`🤖 Logged in as ${readyClient.user.tag}`);

  readyClient.user.setPresence({
    activities: [{
      name: "🎫 Tickets | 📝 Applications | JT-BOT",
      type: ActivityType.Watching
    }],
    status: "online"
  });

  await registerCommands();
});

// =====================================
// 🎫 TICKET CREATION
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

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${selectedType.emoji} ${selectedType.label}`)
    .setDescription(
      `أهلاً ${user}!\n\n` +
      "تم إنشاء تذكرتك بنجاح.\n" +
      `**القسم:** ${selectedType.label}\n\n` +
      "يرجى كتابة تفاصيل طلبك بوضوح، وسيقوم فريق الدعم بمساعدتك في أقرب وقت.\n\n" +
      "🔒 حافظ على خصوصية معلوماتك ولا ترسل بيانات حساسة."
    )
    .setFooter({ text: "JT-BOT • Support Center" })
    .setTimestamp();

  const closeRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("ticket_close")
      .setLabel("إغلاق التذكرة")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );

  await channel.send({
    content: `${user}`,
    embeds: [embed],
    components: [closeRow]
  });

  return interaction.reply({
    content: `✅ تم إنشاء تذكرتك: ${channel}`,
    ephemeral: true
  });
}

// =====================================
// 📝 APPLICATION MODAL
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
// 🎮 INTERACTIONS
// =====================================

client.on(Events.InteractionCreate, async interaction => {
  try {

    // BUTTONS
    if (interaction.isButton()) {

      if (interaction.customId === "application_open") {
        return await showApplicationModal(interaction);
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
            successEmbed("تم إغلاق التذكرة", "سيتم حذف القناة بعد 5 ثوانٍ.")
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
        const categoryValue = interaction.values[0];

        return await createTicket(interaction, categoryValue);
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
          process.env.APPLICATION_CHANNEL_ID;

        const applicationChannel = channelId
          ? interaction.guild.channels.cache.get(channelId)
          : null;

        if (applicationChannel) {
          const embed = new EmbedBuilder()
            .setColor(0xf1c40f)
            .setTitle(`📝 طلب تقديم جديد #${result.lastInsertRowid}`)
            .setDescription(`المتقدم: ${interaction.user}`)
            .addFields(
              { name: "🎂 العمر", value: answers.age },
              { name: "💼 الخبرة", value: answers.experience },
              { name: "⭐ سبب التقديم", value: answers.reason },
              { name: "⏰ النشاط", value: answers.activity }
            )
            .setTimestamp();

          await applicationChannel.send({ embeds: [embed] });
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
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle("⚙️ JT-BOT Setup")
        .setDescription(
          "🎫 `/ticket-panel` — لوحة التذاكر\n" +
          "📝 `/application-panel` — لوحة التقديم\n" +
          "🔊 `/tempvoice-setup` — الرومات المؤقتة\n" +
          "📊 `/stats` — الإحصائيات\n" +
          "📚 `/help` — قائمة الأوامر"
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

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle("🎫 مركز خدمة العملاء")
        .setDescription(
          "مرحباً بك في مركز خدمة العملاء!\n\n" +
          "نحن هنا لمساعدتك والإجابة عن استفساراتك.\n\n" +
          "**كيف تحصل على المساعدة؟**\n" +
          "1. اختر القسم المناسب من القائمة أدناه.\n" +
          "2. سيتم فتح قناة خاصة بك.\n" +
          "3. اشرح طلبك وانتظر رد فريق الدعم.\n\n" +
          "━━━━━━━━━━━━━━━━━━━━\n" +
          "🔐 جميع التذاكر خاصة.\n" +
          "⚡ اختر القسم الصحيح لتسريع خدمتك.\n" +
          "📩 يرجى عدم فتح أكثر من تذكرة لنفس المشكلة."
        )
        .setThumbnail(client.user.displayAvatarURL())
        .setImage(TICKET_GIF)
        .setFooter({ text: "JT-BOT • Customer Service" })
        .setTimestamp();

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

      const row = new ActionRowBuilder()
        .addComponents(selectMenu);

      await interaction.channel.send({
        embeds: [embed],
        components: [row]
      });

      return interaction.reply({
        content: "✅ تم نشر لوحة التذاكر بنجاح!",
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

      const embed = new EmbedBuilder()
        .setColor(0xf1c40f)
        .setTitle("📝 التقديم على الإدارة")
        .setDescription(
          "هل ترغب في الانضمام لفريق الإدارة؟\n\n" +
          "⭐ أرسل طلبك عبر الزر أدناه.\n" +
          "📌 أجب عن جميع الأسئلة بوضوح."
        );

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("application_open")
          .setLabel("تقديم طلب")
          .setEmoji("📝")
          .setStyle(ButtonStyle.Success)
      );

      await interaction.channel.send({
        embeds: [embed],
        components: [row]
      });

      return interaction.reply({
        content: "✅ تم إرسال لوحة التقديم.",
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

      const embed = new EmbedBuilder()
        .setColor(0xe67e22)
        .setTitle("⚠️ تحذير جديد")
        .addFields(
          { name: "👤 العضو", value: `${target}`, inline: true },
          { name: "🛡️ المشرف", value: `${interaction.user}`, inline: true },
          { name: "🆔 رقم التحذير", value: `${result.lastInsertRowid}` },
          { name: "📄 السبب", value: reason }
        )
        .setTimestamp();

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

      const embed = new EmbedBuilder()
        .setColor(0xe67e22)
        .setTitle(`⚠️ تحذيرات ${target.username}`)
        .setDescription(description);

      return interaction.reply({
        embeds: [embed],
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

      const balance = getBalance(guild.id, target.id);

      const embed = new EmbedBuilder()
        .setColor(0xf1c40f)
        .setTitle("💰 المحفظة")
        .setDescription(
          `${target} لديه **${balance.toLocaleString()}** 🪙`
        );

      return interaction.reply({ embeds: [embed] });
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

      const embed = new EmbedBuilder()
        .setColor(0xf1c40f)
        .setTitle("🏆 أغنى أعضاء السيرفر")
        .setDescription(description);

      return interaction.reply({ embeds: [embed] });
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

      const embed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle(`🎉 ${title}`)
        .setDescription(description)
        .addFields(
          { name: "👑 المنظم", value: `${interaction.user}` },
          { name: "🆔 رقم الفعالية", value: `${result.lastInsertRowid}` }
        )
        .setFooter({ text: "JT-BOT Events" })
        .setTimestamp();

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

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle("📊 إحصائيات JT-BOT")
        .addFields(
          { name: "👥 الأعضاء", value: `${guild.memberCount}`, inline: true },
          { name: "🎫 التذاكر", value: `${tickets}`, inline: true },
          { name: "📝 التقديمات", value: `${applications}`, inline: true },
          { name: "⚠️ التحذيرات", value: `${warnings}`, inline: true },
          { name: "🌐 السيرفرات", value: `${client.guilds.cache.size}`, inline: true },
          { name: "🏓 Ping", value: `${client.ws.ping}ms`, inline: true }
        )
        .setTimestamp();

      return interaction.reply({ embeds: [embed] });
    }

    // HELP
    if (commandName === "help") {
      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle("📚 قائمة أوامر JT-BOT")
        .setDescription(
          "**🎫 التذاكر**\n" +
          "`/ticket-panel` — لوحة التذاكر\n\n" +
          "**📝 التقديمات**\n" +
          "`/application-panel` — لوحة التقديم\n\n" +
          "**🛡️ الإدارة**\n" +
          "`/warn` — تحذير عضو\n" +
          "`/warnings` — عرض التحذيرات\n" +
          "`/warning-remove` — حذف تحذير\n\n" +
          "**💰 الاقتصاد**\n" +
          "`/balance` — الرصيد\n" +
          "`/daily` — المكافأة اليومية\n" +
          "`/leaderboard` — قائمة الأغنى\n\n" +
          "**🎉 الفعاليات**\n" +
          "`/event` — إنشاء فعالية\n\n" +
          "**🔊 الصوتيات**\n" +
          "`/tempvoice-setup` — إعداد الرومات\n\n" +
          "**📊 أخرى**\n" +
          "`/stats` — الإحصائيات\n" +
          "`/setup` — دليل الإعداد"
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
// 🔊 TEMPORARY VOICE ROOMS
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
        parent: newState.channel.parentId || undefined,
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
// 🌐 EXPRESS DASHBOARD API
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

// Health check
app.get("/health", (req, res) => {
  res.json({
    success: true,
    status: client.isReady() ? "online" : "starting",
    uptime: process.uptime()
  });
});

// Dashboard statistics
app.get("/api/stats", dashboardAuth, (req, res) => {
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

// Guild list
app.get("/api/guilds", dashboardAuth, (req, res) => {
  const guilds = client.guilds.cache.map(guild => ({
    id: guild.id,
    name: guild.name,
    memberCount: guild.memberCount,
    icon: guild.iconURL()
  }));

  res.json({ success: true, guilds });
});

// Warnings
app.get("/api/guilds/:guildId/warnings", dashboardAuth, (req, res) => {
  const warnings = db.prepare(`
    SELECT * FROM warnings
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, warnings });
});

// Tickets
app.get("/api/guilds/:guildId/tickets", dashboardAuth, (req, res) => {
  const tickets = db.prepare(`
    SELECT * FROM tickets
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, tickets });
});

// Applications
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

// Events
app.get("/api/guilds/:guildId/events", dashboardAuth, (req, res) => {
  const events = db.prepare(`
    SELECT * FROM events
    WHERE guild_id = ?
    ORDER BY created_at DESC
    LIMIT 100
  `).all(req.params.guildId);

  res.json({ success: true, events });
});

// 404
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Route not found"
  });
});

// Start API
app.listen(PORT, "0.0.0.0", () => {
  console.log(`🌐 Dashboard API running on port ${PORT}`);
});

// =====================================
// 🚨 ERROR HANDLING
// =====================================

process.on("unhandledRejection", error => {
  console.error("Unhandled promise rejection:", error);
});

process.on("uncaughtException", error => {
  console.error("Uncaught exception:", error);
});

// =====================================
// 🔐 LOGIN
// =====================================

client.login(TOKEN).catch(error => {
  console.error("❌ Discord login failed:", error);
  process.exit(1);
});

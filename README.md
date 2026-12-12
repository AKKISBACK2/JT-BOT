# Just Discord Bot Dashboard

Node.js 20+, discord.js v14, Express, and SQLite.

## Local setup

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN`, `CLIENT_ID`, and a long random `DASHBOARD_TOKEN`.
4. Enable the Server Members Intent in the Discord Developer Portal. Invite the bot with `bot` and `applications.commands` scopes and permissions for managing channels, roles, messages, and voice members.
5. Configure `ROLE_SHOP_ITEMS` as JSON, for example:

```json
[{"id":"vip","name":"VIP","price":500,"roleId":"YOUR_ROLE_ID"}]
```

6. Run `npm start` and open `http://localhost:8080`.

## Render

Create a Web Service from this repository. Render uses `render.yaml`. Set `DISCORD_TOKEN`, `CLIENT_ID`, and `DASHBOARD_TOKEN` in the Render environment. The persistent disk stores SQLite at `/var/data/bot.sqlite`.

## Notes

- Do not commit `.env` or share your bot token.
- Configure role IDs and channel IDs in the dashboard configuration JSON.
- The bot role must be above roles it assigns.
- `GET /api/health` is public for Render health checks. All other `/api` endpoints require the dashboard token.
- The dashboard is intentionally a lightweight admin interface. Protect the access token and use HTTPS in production.

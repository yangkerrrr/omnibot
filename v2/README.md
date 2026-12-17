# OmniBot v2

OmniBot v2 is the ticketing and support console for the rebooted We Create SMP Discord. The current moderation dashboard remains available on the repository's default branch; this `v2` branch adds a custom, dark-glass support portal and a separate Discord bot runtime.

## Features

- Private support tickets routed by configurable category and staff role.
- Ticket creation from a Components V2 panel, `/new`, and member DMs.
- Optional intake topic and up to five category questions.
- Staff claim, close, and transcript controls.
- Transcript copies and audit entries, category configuration, settings, a Components V2 message builder, and JSON import/export in the custom portal.
- Groq first response after 30 minutes if staff have not claimed or replied since the member's latest message.
- Community features: routine moderation cases, word filtering, welcome messages, auto roles, giveaways, levels, birthdays, and anonymous confessions.
- Original-inspired SVG emblem, wordmark, combined mark, light-surface emblem, and banner in `public/brand/`.

This uses Discord Tickets as a feature reference. The upstream bot is GPL-3.0, but OmniBot v2 is implemented as an independent runtime and does not copy its source. Feature reference: https://github.com/discord-tickets/bot.

## Setup

1. Use Node.js 22 or later. From this directory, run `npm install` and `npm run build`.
2. Copy `.env.example` to `.env`, then set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`, `PORTAL_ACCESS_CODE`, and `GROQ_API_KEY`.
3. Enable the Message Content intent in the Discord developer portal. Invite the bot with `bot` and `applications.commands` scopes and permissions to manage channels, view/send messages, read history, and attach files.
4. Start with `npm start`. The portal is served from the same process at the configured port.
5. Sign in to the portal using `PORTAL_ACCESS_CODE`. Create support categories with staff role IDs. In Discord, run `/panel` and provide a channel ID.

Do not reuse credentials that were previously posted in chat; revoke those values and set newly rotated credentials in `.env` or your hosting provider's secret manager. `.env` is ignored by Git.

## Deployment notes

Keep the SQLite database file on persistent storage. Use a reverse proxy with HTTPS. `PORTAL_ACCESS_CODE` is a single-operator access gate for this early release; use a private network/VPN until role-aware Discord OAuth is added. The initial implementation supports a single configured guild. Category role IDs are Discord IDs.

## Research references

- We Create SMP modpack overview: https://www.curseforge.com/minecraft/modpacks/we-create-smp
- Ticket concepts and creation flow: https://discordtickets.app/features/
- Bloob reference: https://bloob.lol/; researched feature families include a Components V2 builder, moderation, filters, logs, tickets, autoroles, birthdays/confessions, giveaways, and levels. Music and more complex systems are deferred per the requested scope.


# OmniBot v2

OmniBot v2 is the ticketing and support console for the rebooted We Create SMP Discord. The current moderation dashboard remains available on the repository's default branch; this `v2` branch adds a custom, dark-glass support portal and a separate Discord bot runtime.

## Features

- Private support tickets routed by configurable category and staff role.
- Ticket creation from a Components V2 panel, `/new`, and member DMs.
- Optional intake topic and up to five category questions.
- Staff claim, close, and transcript controls.
- Transcript copies and audit entries, category configuration, settings, a Components V2 message builder, and JSON import/export in the custom portal.
- Groq first response after 30 minutes if staff have not claimed or replied since the member's latest message.
- Handbook-grounded diagnose-first troubleshooting, with immediate staff-triggered AI takeover and turn-ordered replies until staff claims the ticket.
- AI responses read the full chronological ticket-channel history; oversized older sections are summarized while recent turns remain intact. Staff messages alone do not end takeover.
- Ticket creators can pair one WCSMP Launcher using `/ticket link-launcher`. OmniBot launcher tools request player approval in the launcher before sharing instances, mod lists, or scrubbed logs, or changing per-instance memory settings.
- Assigned ticket staff can use `/ticket launcher` to request the same linked-launcher diagnostics and memory changes available to the AI. The ticket creator must approve every request in Launcher Settings → Support; results return in the ticket.
- Community features: routine moderation cases, word filtering, welcome messages, auto roles, giveaways, levels, birthdays, and anonymous confessions.
- Dashboard controls for every slash command, channel and role dropdowns, tagged phrase/regex filters, level settings and edits, and giveaway creation/ending.
- Original-inspired SVG emblem, wordmark, combined mark, light-surface emblem, and banner in `public/brand/`.

This uses Discord Tickets as a feature reference. The upstream bot is GPL-3.0, but OmniBot v2 is implemented as an independent runtime and does not copy its source. Feature reference: https://github.com/discord-tickets/bot.

## Setup

1. Use Node.js 22 or later. From this directory, run `npm install` and `npm run build`.
2. Copy `.env.example` to `.env`, then set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`, `PORTAL_ACCESS_CODE`, and `GROQ_API_KEY`.
3. Enable the Message Content intent in the Discord developer portal. Invite the bot with `bot` and `applications.commands` scopes and permissions to manage channels, view/send messages, read history, and attach files.
4. Start with `npm start`. The portal is served from the same process at the configured port.
5. Sign in to the portal using `PORTAL_ACCESS_CODE`. Select Discord channels and staff roles from the dashboard menus. Publish the ticket panel in Settings or use `/panel` and choose a channel from Discord's picker.

Use the **Commands** page to enable or disable slash commands; changes refresh the guild command list immediately. The **Community** page manages giveaways, level records, and moderation history. The **Automation** page applies the WE Create SMP diagnose-first support handbook to all AI replies. Staff can start `/ticket takeover` or use the dashboard action; a staff claim stops AI replies and records the hand-back in the ticket.

For launcher support, deploy this API behind HTTPS and enter its base URL in **WCSMP Launcher → Settings → Support**. In an open ticket, its creator runs `/ticket link-launcher` and enters the one-time code in that launcher panel. The launcher credential is separate from Discord and YingID sessions. Every launcher read, mclo.gs upload, and memory change requires approval on that paired device. A closed ticket invalidates the pairing.

Do not reuse credentials that were previously posted in chat; revoke those values and set newly rotated credentials in `.env` or your hosting provider's secret manager. `.env` is ignored by Git.

## Deployment notes

Keep the SQLite database file on persistent storage. Use a reverse proxy with HTTPS. `PORTAL_ACCESS_CODE` is a single-operator access gate for this early release; use a private network/VPN until role-aware Discord OAuth is added. The initial implementation supports a single configured guild. Category role IDs are Discord IDs.

### Docker Compose

This branch includes a Docker image and Compose service. Copy `.env.example` to `.env` and set the Discord and Groq credentials plus a strong `PORTAL_ACCESS_CODE`, then run `docker compose up -d --build`. SQLite persists in `./data`. By default the portal binds to `127.0.0.1:3001` on the host, so put it behind an authenticated HTTPS reverse proxy or access it through SSH forwarding; do not expose it directly to the internet. Use `docker compose logs -f omnibot` to inspect startup and `curl http://127.0.0.1:3001/health` to check health.

## Research references

- We Create SMP modpack overview: https://www.curseforge.com/minecraft/modpacks/we-create-smp
- Ticket concepts and creation flow: https://discordtickets.app/features/
- Bloob reference: https://bloob.lol/; researched feature families include a Components V2 builder, moderation, filters, logs, tickets, autoroles, birthdays/confessions, giveaways, and levels. Music and more complex systems are deferred per the requested scope.


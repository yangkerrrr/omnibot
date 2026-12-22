# OmniBot project log

## Total objectives
- Connect the WE Create SMP dedicated NeoForge 1.21.1 server to OmniBot for automatic YingID association, chat, player count and MOTD rotation, and a private Discord log and command channel.
- Research the rebooted We Create SMP context and shape OmniBot's support flows.
- Add a Discord support bot with Components V2 interactions and ticket features guided by Discord Tickets.
- Build a custom Bloob-inspired web console for ticket and bot operations.
- Target Bloob’s community suite while omitting music and features the user considers complex; prioritize ticketing, message building, moderation, safety, and community operations.
- Add Groq follow-up after 30 minutes without staff attention.
- Ground AI support replies in the WE Create SMP Staff Handbook, with staff-controlled turn-ordered AI takeover and hand-back.
- Give ticket AI access to the full earlier conversation, with older context summarized when it exceeds the model window.
- Make bot commands, tag/regex filters, level progression, and giveaway management configurable through the dashboard.
- Use Discord channel pickers in the dashboard and expand the portal into a live ticket and community operations console.
- Make OmniBot a controlled gateway for assistant-mediated interaction with the We Create SMP Discord server, subject to explicit permissions and action boundaries.
- Redesign the brand in SVG, including a banner, wordmark, combined mark, and icon.
- Keep this log current with goals, decisions, completed work, and remaining work.

## Progress
- Found the intended existing GitHub project, `yangkerrrr/omnibot`; inspected its current dashboard and moderation bot. Work is being prepared on branch `v2`, preserving the main branch app.
- Created a self-contained v2 implementation in `v2/`, leaving the current app and default branch untouched.
- Reviewed supplied SVG files at `E:\omniban.svg` and `E:\omnibot banner.svg`; created new gradient/glow vector marks from their palette/motif references.
- Research: CurseForge describes We Create SMP as the official Create-focused modpack with Vanilla+, exploration, tech, and multiplayer content for Minecraft 1.21.1 / NeoForge: https://www.curseforge.com/minecraft/modpacks/we-create-smp.
- Research: Discord Tickets supports ticket categories and creation by `/new`, message context, staff user context, panel buttons/select menus, and DM; category-based questions/topics, transcripts, claims, and portal import/export are documented: https://discordtickets.app/features/ and https://discordtickets.app/getting-started/.
- Research: upstream `discord-tickets/bot` is GPL-3.0. This implementation uses its feature set as a reference; it does not copy its source. https://github.com/discord-tickets/bot.
- Direct inspection of https://bloob.lol/ confirms Bloob is a Discord community suite. The home page describes 116 commands and a dashboard, activity and security; showcased features include rich presence profiles/templates, Components V2 message builder, antinuke, content filter, antiraid, moderation cases/jail, server logs, tickets, voice channels, autoroles, backups, birthdays/confessions, giveaways, levels, economy, family, bump reminders, and music. Search/API endpoint: https://bloob.lol/.well-known/search?q=status%20presence.
- User clarified scope: target the full Bloob feature suite while leaving out music and more complicated systems. Proposed lower-complexity scope: ticketing, Components V2 message building, routine moderation, basic filtering/logging, welcome/auto roles, giveaways, levels, birthdays/confessions. Treat personal status/profile automation, family/economy, backups, advanced voice tooling, and advanced anti-nuke/anti-raid as deferred.
- Bloob dark styling uses near-black surfaces (#0a0a0c), charcoal fills (#16161a), restrained fine white rings, large rounded panels, Satoshi and Geist Mono typography, and a mint accent (#2ed3a0). The portal stylesheet was revised toward these details.
- Security: credentials were posted in chat; they were not written to files. Rotate/revoke them before deployment and use fresh environment secrets.

## Decisions
- Keep v2 isolated in its own directory and branch because the existing repo has a separate moderation app.
- Use a custom console and Components V2 ticket messages, not the original default dashboard or default embed-based ticket panel.
- User asked for Bloob-wide functionality with music and complicated systems deferred. The current target includes ticketing, a Components V2 message builder, routine moderation, basic filtering/logging, welcome/auto roles, giveaways, levels, birthdays, and confessions. Defer personal status automation, family/economy, backup/restore, complex voice, and advanced server security.
- Keep tokens/keys outside the repository.

## Completed
- Initial scope/research and workspace logging.
- Confirmed Bloob feature categories and design tokens from its official homepage/search endpoint.
- Reworked OmniBot SVG icon, transparent emblem, light-surface emblem, wordmark, combined lockup, and banner. The new mark keeps the original dotted diamond, globe grid, and crossed orbits in Bloob's charcoal/white/mint palette.
- Bot runtime with configurable categories, private tickets, modal intake, DM intake, staff claim/close/transcript, Groq first response, routine moderation cases, filtering, welcome/auto roles, giveaways, levels, birthdays, and confessions.
- Custom portal with ticket inbox, category and automation settings, community configuration, Components V2 message builder, and import/export.
- Pushed the branding and community-suite update to the existing repository's `v2` branch. Updated draft PR #1 and attached it in Codex review.
- Added the new Discord gateway objective at the user's request; design and implementation remain outstanding.
- Restarted locally from the supplied environment file without printing its values. The first Discord login was rejected because the application's privileged `Message Content` and `Server Members` intents were disabled. After the user enabled both intents, the bot restarted successfully and is online; portal health and access-code login checks pass.
- Expanded the Groq system context with the applicant handbook's diagnose-first flow, verification/connection examples, and clear escalation boundaries.
- Added serialized AI takeover turns with transcript persistence, dashboard and staff-command takeover/hand-back controls, and staff claim priority.
- Expanded the dashboard with live command toggles, channel and role selectors, phrase tags and regex filters, level configuration/edits, giveaway creation/ending, recent cases/activity, and live server status.
- Implemented the dashboard controls for the full registered slash-command set, including previously missing ban/unban handling; added current-account Groq model selection after the configured default was rejected by the account.
- TypeScript and Vite production build pass after these changes. Restarted the connected bot; portal API reports bot ready, 49 available text channels, 23 roles, command controls, and community metrics.
- Switched Groq to the smaller `openai/gpt-oss-20b` model after the user asked for a lower-cost option. Confirmed the configured Groq account can list and generate a response with this model. The portal displays it as the default; account free-tier limits remain subject to Groq quota.
- Fixed the dashboard render crash reported by the user: the empty-ticket state referenced an unimported `Inbox` icon. Rebuilt and restarted; the portal health check, Discord connection, and authenticated dashboard data endpoint pass.
- On request, restarted OmniBot and corrected startup ordering so slash-command sync waits for Discord READY. Verified 14 guild commands and `/ticket takeover`, `/ticket claim`, `/ticket close`, and `/ticket transcript` are registered; portal health passes.
- Diagnosed the reported `/ticket takeover` failure: the command refused tickets that had a staff claimant, and the AI turn guard also stopped when staff was the last author. Forced takeover now transfers assignment to OmniBot, records the previous claimant, announces the handoff in the ticket, and permits an immediate AI response after a staff turn. Rebuilt and restarted; portal and registered command checks pass.
- AI replies now load all paginated Discord ticket messages, preserve chronological order, and summarize older sections only when needed for context limits. Ordinary staff messages no longer release AI takeover; only an explicit claim action does. Build passes and the restarted bot is online.
- Diagnosed why the latest user message in the live test ticket was missed: the ticket creator also has a configured staff role, so their message was classified as staff. Ticket creators are now always classified as the requester for AI routing and history. Restarted; OmniBot processed the previously missed turn and recorded a new AI response.
- At the user's request, searched the complete paginated `📢│announcements` history for A&A mentions and deleted 32 matching messages using the bot account. Verified both pages contain no remaining A&A matches; the similarly named `announcements📢` channel had no matches.
- TypeScript and portal production builds pass after the branding/community update. Earlier local runtime checks confirmed the portal starts with the Discord bot disabled when no token is configured and the health, portal, and access-code login routes return successfully.

## Remaining
- Expand ticket feature parity with context-menu creation, transfers/moves, and inactivity automation.
- Run an end-to-end live Discord review of AI takeover, command toggles, channel selectors, regex moderation, levels, and giveaway management.
- Ticket context menus, transfer/move, and inactivity automation remain missing. The assistant-to-Discord gateway goal still needs separate design and implementation. Full production deployment still requires persistent hosting and stronger multi-user portal auth.

## Latest update
- Connected the Ubuntu dev Minecraft container to live OmniBot over the private Docker network. Confirmed fresh heartbeats, player count, MOTD and the private console. Hetzner is unchanged.
- Deployed a dedicated OmniBot webhook in the configured survival chat. Each in-game line keeps the player's username, with a head rendered from their equipped YingID skin. The bridge tests passed in the deployment image, and Discord returned the sample head as a PNG. No live player chat was generated during rollout.
- Deployed v2 build a08d887 to the live Ubuntu bot after backing up the previous image, application and SQLite data. The host's TypeScript build exited with code 139, so the deployed image uses the locally compiled output and matching existing runtime dependencies. In-container bridge tests passed. Verified bot login, health, Discord registration of /minecraft link, status and unlink, the private administrator console, and rejection of invalid bridge credentials. The bot is waiting for the production server's first heartbeat. No Hetzner deployment occurred.
- The [GitHub mod build](https://github.com/yangkerrrr/OmniBot-Hook/actions/runs/50939838194) passed and published its JAR and checksum. Repeated the Docker test over a public HTTPS tunnel with the shared network removed. The hook reconnected after restarting the isolated bot and repeated the read-only command, log and status checks. Removed the temporary tunnel and test deployment. Production requires a stable HTTPS bot endpoint and a shared bridge key.
- Created the [dedicated NeoForge mod repository](https://github.com/yangkerrrr/OmniBot-Hook) and GitHub workflow for a Java 21 JAR and checksum. Added the bot and portal build workflow on v2.
- Added single-use Discord pairing, linked chat, 15-second player count/MOTD rotation and a dedicated private console. Discord restricts command requests to administrators or the selected role. Minecraft decides which command names may run.
- Created a private Minecraft console channel under the Discord staff category. The Minecraft dashboard page configures the chat, console, operator role, command access and presence.
- Verified pairing, permissions, chat forwarding, command parsing and duplicate suppression with simulated inputs in Docker. A separate isolated bot connected to the Ubuntu dev Minecraft container and received real command output for `!list`, the matching log line and both status values.
- Matched the server hook to WCSMP's NeoForge 21.1.227 and Java 21 setup. Use the server's authenticated player UUID, and keep the game connection separate from launcher and Discord credentials.
- Added a staff-only `/ticket launcher` action for linked tickets. Assigned staff can request the same launcher functions the support AI can: list instances, retrieve an installed mod list, share the latest scrubbed log, and request a per-instance memory change.
- Requests are announced in the ticket, require player approval in WCSMP Launcher → Settings → Support, and post the returned result back into the ticket. Staff action and outcome are added to the audit log.
- Added `/ticket launcher` and `/ticket link-launcher` enablement toggles to the custom dashboard command controls.

## Automatic YingID association
- Verified Discord federation IDs against all three current YingID Minecraft profiles. Replace manual pairing with a short-lived read-only mapping and test on the dev server.
- Deployed Hook 1.1.0 to the empty Docker dev server and updated live OmniBot. Confirmed scheduled sync, private status for all four current accounts, Discord registration, heartbeat, chat and console readiness. Local and isolated Docker bridge tests passed. Production Minecraft unchanged.

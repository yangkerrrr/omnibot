# OmniBot v2 feature scope

The user wants Bloob’s community suite and Discord Tickets-style support. They clarified that music and the more complicated systems can be left out. This file keeps the target visible during incremental implementation.

## In scope

- Ticket categories, panels, staff queues, private tickets, intake questions, claim/close/transcript, and Groq follow-up.
- Linked WCSMP Launcher diagnostics available to assigned staff through `/ticket launcher`, matching AI capabilities with player approval per request.
- Components V2 message builder.
- Dashboard controls for slash-command enablement, phrase tags and regex filters, level configuration and member-level edits, giveaway creation/end, and live server status.
- Routine moderation and case/log history.
- Basic message filtering and join safeguards.
- Welcome messages and auto roles.
- Giveaways, leveling, birthdays, and confessions.

## Defer

- Music.
- Personal account status/profile automation. Discord bot accounts cannot safely implement user-account status changes; do not use self-bot behavior.
- Family/economy systems, full server backup/restore, complex voice management, advanced anti-nuke/anti-raid automation.

## Implemented

- NeoForge server hook integration with private code pairing, chat relay, status rotation, live console logs, server-side command controls and dashboard configuration.

- SQLite-backed categories and ticket state; `/new`, channel-picker `/panel`, DM intake, topic/questions, private channel creation, staff claim/close/transcript actions, transcript logs, custom portal, and Groq first response after 30 minutes without a staff reply/claim.
- Handbook-grounded diagnose-first AI responses using the full paginated ticket conversation (with summaries for oversized older context), staff-triggered immediate AI takeover, ordered per-ticket response queue, transcript persistence, and explicit staff claim/hand-back control. Staff replies alone do not release takeover.
- Components V2 ticket panel and ticket opening message.
- Staff `/ticket launcher` requests for instance lists, installed mods, scrubbed latest logs, and memory changes; each action is approved in the linked launcher, results are posted back to the ticket, and command enablement is exposed in the portal.
- Portal category, ticket queue, automation, settings, and JSON export/import views.
- Components V2 message builder with optional link button.
- Routine `/warn`, `/kick`, `/timeout`, `/ban`, `/unban`, and `/case` commands with moderation case history.
- Configurable word filter with logging, join welcome messages and auto roles, giveaways, levels, birthdays, and anonymous confessions.
- Dashboard channel/role dropdowns, phrase tags and regex moderation rules, command toggles with live slash-command refresh, level XP settings and member adjustment, and giveaway management.

Ticket administration still lacks some Discord Tickets parity (context-menu entry points, ticket transfer/move controls, and inactivity automation). Personal status automation and the complex modules listed above remain deferred.


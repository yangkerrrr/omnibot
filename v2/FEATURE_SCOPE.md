# OmniBot v2 feature scope

The user wants Bloob’s community suite and Discord Tickets-style support. They clarified that music and the more complicated systems can be left out. This file keeps the target visible during incremental implementation.

## In scope

- Ticket categories, panels, staff queues, private tickets, intake questions, claim/close/transcript, and Groq follow-up.
- Components V2 message builder.
- Routine moderation and case/log history.
- Basic message filtering and join safeguards.
- Welcome messages and auto roles.
- Giveaways, leveling, birthdays, and confessions.

## Defer

- Music.
- Personal account status/profile automation. Discord bot accounts cannot safely implement user-account status changes; do not use self-bot behavior.
- Family/economy systems, full server backup/restore, complex voice management, advanced anti-nuke/anti-raid automation.

## Implemented

- SQLite-backed categories and ticket state; `/new`, `/panel`, DM intake, topic/questions, private channel creation, staff claim/close/transcript actions, transcript logs, custom portal, and Groq first response after 30 minutes without a staff reply/claim.
- Components V2 ticket panel and ticket opening message.
- Portal category, ticket queue, automation, settings, and JSON export/import views.
- Components V2 message builder with optional link button.
- Routine `/warn`, `/kick`, `/timeout`, `/ban`, `/unban`, and `/case` commands with moderation case history.
- Configurable word filter with logging, join welcome messages and auto roles, giveaways, levels, birthdays, and anonymous confessions.

Ticket administration still lacks some Discord Tickets parity (context-menu entry points, ticket transfer/move controls, and inactivity automation). Personal status automation and the complex modules listed above remain deferred.


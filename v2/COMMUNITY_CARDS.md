# Community cards (Components V2)

Original, reusable OmniBot channel cards: Rules, Verify, How to Join, Status and Welcome. No server IDs, credentials, skins, channel policies or unverified statistics are bundled.

## Review before publishing

1. Prepare a private JSON manifest with `cards`, each containing `key`, `title`, `body`, optional `sections: [{heading, body}]`, `image: {filename, alt}`, and `buttons: [{label, url}]`. Keys are `rules`, `verify`, `how-to-join`, `status`, `welcome`. Images must be PNG files in the configured asset directory. Keep policy text in accessible Text Displays, not baked into artwork.
2. Inspect the intended channel with `inspectCardTarget(client, {guildId, channelId, appId, type})`. Only guild text (0) and announcement (5) channels are supported. Review the audience and channel before accepting the returned `aclHash`. The hash includes channel/parent identity, permission overwrites and guild-role permission masks. Permission changes require review again.
3. Set private environment configuration:
   - `COMMUNITY_CARDS_MANIFEST`: manifest path
   - `COMMUNITY_CARDS_ASSETS_DIR`: original PNG directory
   - `COMMUNITY_CARDS_STATE_DIR`: pre-created persistent private state directory, backed up with bot data; provision and sync its parent directory before first publication
   - `COMMUNITY_CARDS_TARGETS_JSON`: object mapping each approved key to its exact `{guildId, channelId, appId, type, aclHash}`
   - `COMMUNITY_CARDS_APPROVALS_JSON`: object mapping each key to the reviewed content/audience/image hash
   - `DISCORD_GUILD_ID`, `DISCORD_CLIENT_ID`: must match every pin
4. Run `npm run build`, then `node scripts/community-card.mjs preview rules`. Preview is offline, creates no Discord message and returns the V2 JSON plus approval hash. Show the artwork/copy/CTA and audience to the owner before putting its hash in private configuration. Do not approve placeholder rules or speculative claims.
5. Run `node scripts/community-card.mjs validate rules` to recheck exact app/guild/channel, bot permissions and approved audience read-only. The CLI uses REST only: no second Gateway connection, command registration, database or background sweeps.
6. Only after approval set `COMMUNITY_CARDS_PUBLISH_ENABLED=true`, and run `node scripts/community-card.mjs create rules` for the explicitly approved initial card. Use `publish rules` only for later refreshes. No arbitrary destination argument is supported. Bot authentication stays in `DISCORD_TOKEN`; the CLI never prints it.

V2 messages use flag 32768, Media Gallery `attachment://` PNGs, Text Displays, separators, link buttons and `allowed_mentions: {parse: []}`. There are no embeds, legacy content fields, mass mentions or DMs.

## Updating safely

Each guild/card has a durable state file bound to the exact channel and bot, with a stable visible marker. A synced pending intent is written before the first send. Creation also uses Discord nonce enforcement. A complete bounded history scan can recover an ambiguous send; if it cannot determine the outcome, it refuses to send a replacement. Missing saved messages, corrupt state, duplicate markers, incomplete history scans and stale locks require manual reconciliation, never blind state deletion. Cross-process directory locks prevent competing publishers. Updates forcibly reapply the approved content to the saved message and replace its image attachments; saved content hashes never substitute for a fresh live ownership/marker fetch. Missing state cannot cause a new send without the separate explicit `create` action.

Set `COMMUNITY_CARDS_STATUS_ENABLED=true` only after the initial approved Status card exists. The running bot refreshes that same message each minute. It reports Discord readiness and the existing authenticated Minecraft bridge heartbeat. Missing/stale heartbeat means **unknown**, not an invented offline result. Player counts appear only when fresh and valid. The status sweep cannot create its first message or republish a deleted one.

The standalone REST CLI does not know the running bot's Gateway readiness or in-memory Minecraft heartbeat. Its initial Status says unknown, not online/offline. The subsequent in-process status sweep adds verified observations.

## Welcome boundary

The initial Welcome card is static and owner-approved. Dynamic per-member welcome artwork is a separate integration: it must use an actual join event, an explicitly verified Discord-to-Minecraft mapping, an authorized renderer, and a current verified member count (otherwise omit it). Never infer Minecraft identity from a Discord display name, reuse a user's OAuth token, replay historic joins, mass-DM members, or present placeholder skins as real. This module does not enable dynamic welcome announcements.

All publishing and status refresh are disabled unless explicitly configured. The module does not change channel access, assign roles, create invites, or enforce a verification gate.

API reference: https://docs.discord.com/developers/components/reference

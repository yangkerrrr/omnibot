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

## Default Status: approved static header + native text

Status uses the existing approved static image and manifest unchanged. Dynamic fields in the native Discord Text Display come only from normalized verified observations. Standalone CLI shows UNKNOWN. No background or extra template pin is required for this default, and runtime does not invoke Resvg. Existing 60-second cooldown, exact content verification, pending edit and same-message recovery remain in force.

## Optional approved info-image renderer (disabled by default)

Use the existing approved Status manifest entry and its separately approved static base image as before. Do not enable this optional path for the standard static-header design. For a separately approved dynamic information image, set COMMUNITY_CARDS_STATUS_RENDER_IMAGE=true and these **additional private** pins:

- COMMUNITY_CARDS_STATUS_BACKGROUND: path to the reviewed 1600×900 PNG background, mounted in persistent data (the renderer never downloads artwork).
- COMMUNITY_CARDS_STATUS_TEMPLATE_APPROVAL: the exact statusTemplateApproval returned by the compiled CLI preview command. It binds the approved base content, destination, static artwork, renderer version/source and background bytes. Re-review and regenerate after changing any of them.

Run npm run build and node scripts/community-card.mjs preview status with the configured background to obtain the template approval hash **without writing to Discord**. Use the compiled CLI from the build to be deployed, not a tsx source import, when computing the pin. Review the rendered samples with the owner. CLI initial create/publish uses UNKNOWN runtime observations; it does not treat REST availability or a public health URL as a heartbeat. Running OmniBot uses only the in-process authenticated bridge observation and Gateway readiness; missing or stale observations remain unknown. Image and accessible copy use the same normalized snapshot, including last known heartbeat and observation time (SAST), and explicitly distinguish bridge health from game uptime.

A separate persistent 60-second mutation cap applies to Status creates/edits across operator and runtime processes. Each attempted edit first saves its intended hash and timestamp; the previous confirmed hash and message ID remain intact until fresh Discord ownership, components and exact CDN attachment contents are verified. A verified identical payload is a no-op, even after an ambiguous response or restart. Failed edits retain a durable pending intent and cooldown; a crash with uncertain edit timing waits a conservative additional minute on recovery. Never delete or recreate the card to repair a failed edit. The current approved payload can be reapplied to the same message after cooldown; stale locks still require manual reconciliation. If Discord CDN verification is unavailable, the operation fails closed rather than trusting saved hashes or filenames.

All other community card keys retain their existing static approval and explicit-create rules. Optional dynamic image rendering stays disabled unless its explicit enable, background/template approval configuration and the existing publication enable are present. Native Text Display status needs no optional template approval.

The native Resvg rasterizer runs in a short-lived subprocess per render with bounded input/output and a 20-second timeout. A native allocation failure cannot abort the main bot process, and terminating the child releases its native memory. Linux production loads the Docker-installed DejaVu fonts explicitly, not the full system font database. Standalone development may use local system fonts only inside that isolated child. A renderer failure leaves the existing message untouched. The renderer version and actual worker source are part of the template approval pin; regenerate/reapprove it after this change. Tests run sequentially to avoid simultaneous large native allocations on memory-constrained developers' computers.

### Optional direct Minecraft Java status

Default disabled. To independently observe the actual Java server-list status endpoint, an operator may configure protected environment values COMMUNITY_CARDS_GAME_STATUS_ENABLED=true, COMMUNITY_CARDS_GAME_STATUS_HOST and COMMUNITY_CARDS_GAME_STATUS_PORT. Use only the verified intended hostname/IP and port. No web request, Discord command or member-supplied value can choose a destination. Configuration is captured when the reader starts; changing it requires a controlled bot restart.

The reader uses only Java status handshake and status-request packets, never login, authentication, gameplay or commands. One attempt per minute, including failed attempts; total deadline three seconds and max packet/JSON 64 KiB. Only validated online/max count, sanitized version and observation time are returned. Player samples/names, MOTD, icons, raw packet/JSON and other metadata are neither output nor persisted. A valid status response indicates the server's status endpoint answered; it does not prove playability. Unreachable, malformed, stale or disabled status displays UNKNOWN, not an invented outage. Direct game status is separate from OmniBot readiness and authenticated bridge heartbeat/counters. The REST-only CLI never pings the game; its status remains unknown until runtime has a fresh observation.

Protocol reference: https://github.com/PrismarineJS/minecraft-data/blob/master/doc/protocol.md

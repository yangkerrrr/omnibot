# Verified welcome events (disabled by default)

This is separate from the static Welcome channel header. No Gateway member intent,
historical member scan, scheduled replay, external skin fetch, DMs or mentions.
One fresh confirmed Member **grant** in the existing OAuth join gate can notify the
welcome publisher. An already-present Member role is not a new grant. The grant
must have succeeded and been re-fetched with pending === false. Do not derive
events from an HTTP request body or replay historic membership.

## Integration (wired, disabled by default)

1. The gate exposes optional server-local onVerifiedMemberGrant (type VerifiedGrant).
2. DiscordJoin.grant now accepts the callback argument. Inside the existing
   !member.roles.includes(config.role) branch ONLY, after PUT returns 204 and re-fetch
   confirms non-pending membership + configured role, dispatch a fresh event:
   kind verified-member-grant, appId=config.app, guildId=config.guild,
   roleId=config.role, memberId=user, confirmedAt=Date.now(), newGrant=true.
   Use a detached Promise.resolve().then(() => callback(event)).catch(() => generic
   warning), so a welcome failure never changes OAuth/role-grant success.
   Pass callback from registerJoinGate's Options via discord.grant.
   Never attach access/refresh tokens, OAuth code, or request details.
3. At index.ts create a REST v10 client using existing DISCORD_TOKEN only when
   enabled, use verifiedWelcomeNotifier(rest, boundedRenderer, rendererSha256).
   The rendererSha256 is computed from the exact built renderer code/worker
   fingerprint at deployment. No public endpoint exposes the notifier.
4. Add test/welcome-events.mjs to the existing npm test command.
   Renderer and gate wiring should receive separate tests before deployment.

## Protected configuration

- COMMUNITY_WELCOME_ENABLED=true only after owner approval.
- COMMUNITY_WELCOME_POLICY_JSON: target {guildId, channelId, appId, type,
  aclHash}, roleId, templateVersion, rendererSha256, communityName, background
  {file,sha256}, wordmark {file,sha256}, pool [{id,pose,file,sha256}].
- COMMUNITY_WELCOME_APPROVAL: welcomeApproval(policy) digest of normalized
  policy, approved audience, exact art digests and renderer fingerprint.
- COMMUNITY_WELCOME_ASSETS_DIR: operator-curated local PNGs, distinct 2–32
  variants and at least two distinct poses. No arbitrary remote URLs or
  API credentials in source; character art is decorative, not user identity.
- COMMUNITY_WELCOME_STATE_DIR: pre-provisioned private persistent backed-up
  state directory; never clear this to retry.
- Existing DISCORD_GUILD_ID / CLIENT_ID and gate pins must match.

The REST notifier re-fetches actual member nickname/global-name/username and
confirms configured Member role and completed screening. It omits count because
REST approximate_member_count is not exact. A trusted exact-count provider may
supply memberCountVerified=true with an actual positive current count, not an
incremented estimate or claimed join ordinal. All names are sanitized, and
images include selectable, accessible name/source text. Render work must be
bounded (prefer a short-lived isolated process with timeout).
A serial queue of at most eight notifications fails closed when saturated and
events expire after 60 seconds, so delayed events are never replayed.

Per-member durable intent is synced before POST. The stable marker/nonce plus
fresh ownership and pinned ACL checks prevent duplicate posts. A confirmed
receipt remains permanent even if a user leaves/rejoins or message is deleted.
If a send is ambiguous, at most recover an exact canonical existing marker on
a fresh event; otherwise refuse replacement. Never automatically send an old
pending event; investigate manually. State/lock files contain no OAuth tokens.

The runtime template is wcsmp-photo-welcome-v2. Obtain the renderer fingerprint
from the exact deployed compiled build (not tsx source):

  node --input-type=module -e "import {welcomeRendererFingerprint} from './dist/bot/welcome-runtime.js'; console.log(welcomeRendererFingerprint())"

Use that digest in the reviewed private policy; calculate welcomeApproval(policy)
from the same build. Only a valid matching complete policy constructs a REST
client or enables the callback. The native raster worker runs without bot/OAuth
credentials, with bounded input/output and timeout. Nothing in this module
fetches a Minecraft username/skin from a network endpoint.

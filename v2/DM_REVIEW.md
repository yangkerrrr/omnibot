# Scoped DM ticket review

The ordinary DM ticket path is unchanged by this review workflow (repeat ordinary DMs reuse an existing open ticket). The server-side SQLite setting `dm_review_user_ids` is a JSON array of verified Discord user snowflakes (default `[]`). Configure only users whose DM intake is meant to be reviewed. No individual user ID is compiled into the service. A malformed setting fails closed rather than falling back to automatic ticket creation.

For a selected sender, the intake path:

- Dismisses obvious chat, greetings, acknowledgments and progress-report requests silently. It never replies to casual DMs.
- Withholds attachments, links, credential-like material, long/unsupported text, and instruction-like text from automated review. Only a metadata receipt is stored in these cases; do not reconstruct or fetch withheld content. If there is no independently known concrete support issue, leave it pending or dismiss when justified.
- Queues ambiguous text for human/owner review; safe candidate text is sent alone (no Discord user/guild ID, attachment or conversation history) to the existing configured Groq reviewer. It is treated as untrusted data and receives no tools. Only a strict affirmative support verdict can open a ticket. Malformed, unavailable, timed-out and uncertain review results stay pending. This is conservative triage, not a guarantee of perfect detection: do not send credentials via DM.
- Rechecks configured guild, sender membership, enabled category and existing ticket state before creation. A unique message ID receipt plus per-member reservation prevents duplicate ticket creation from concurrent or repeated deliveries. An unknown creation outcome stays frozen in `needs_reconciliation` (or `opening` after an interruption). Inspect existing tickets/channels before intervening; no automatic retry.
- Clears stored safe text on dismiss, a successful ticket creation, or finding an already-open ticket. Audit events include only IDs and fixed reason codes, never DM content.

Explicit /new, panel and other users’ DM behavior remain unchanged. A scoped sender whose message is dismissed or queued receives no automatic chat reply. If no AI is configured or AI is paused, candidate DMs queue instead of bypassing review.

## Optional owner-only review interface

The existing portal login uses a shared access code, not owner identity. To avoid exposing private DM intake to ordinary staff sessions, the following endpoints are **disabled by default**. Enable only by setting a distinct high-entropy `DM_REVIEW_OWNER_TOKEN` server-side (at least 43 base64url characters, randomly generated; never reuse the portal code or include the token in a URL, log, frontend bundle or Git). Use the trusted server/HTTPS interface and an Authorization bearer header. The normal portal login cannot access review contents.

- `GET /api/dm-review/summary` - metadata-only counts and oldest pending, opening and reconciliation receipts, scoped to the configured guild and *currently* selected senders; no text or sender IDs. Use this for periodic read-only polling.
- `GET /api/dm-review/pending?metadata_only=1` - up to 100 oldest scoped pending/opening/reconciliation receipts with no message text. The list always returns metadata, even when the legacy query is omitted or set to `0`; bulk safe-text delivery is intentionally removed. Use exact detail for permitted text. Former-scope history is retained in the database, not exposed.
- `GET /api/dm-review/:id` - inspect one exact currently scoped receipt, its `updated_at` revision, pre-screened `safe_text` if permitted, and enabled route IDs. Sensitive, attachment, instruction-like and membership-unverified rows have no text. Opening and reconciliation rows are metadata only.
- `POST /api/dm-review/:id/resolve` - explicitly submit `{"decision":"dismiss","expected_updated_at":1700000000001}` or `{"decision":"approve","expected_updated_at":1700000000001,"topic":"Minecraft launcher crashes on join.","category_id":"support"}`. **Compatibility change:** prior authenticated write calls without an inspected revision are rejected; read the exact receipt and supply its current `updated_at`. The category is optional. Pins an enabled route and rechecks selected sender/guild, membership, route, duplicate state and revision after asynchronous preflight, then rechecks scope and route again within the serialized Discord creation lock. Only a concrete safe support topic may open a ticket. Only pure pending status is actionable. A stale or already resolved receipt is never blindly replayed; an unknown outcome remains frozen.

All routes require the distinct owner bearer credential and return no-store responses. The owner-review CLI is a one-shot client, not a hosting service. Set the HTTPS origin and protected token file (mode 0600 or 0400 on POSIX; private ACL on Windows); never place a credential in a command argument or scheduled task text:

```sh
export DM_REVIEW_API_ORIGIN=https://bot.example.org
export DM_REVIEW_OWNER_TOKEN_FILE=/path/to/private/owner-token
node scripts/dm-review.mjs status
node scripts/dm-review.mjs list
node scripts/dm-review.mjs inspect 120000000000010001
node scripts/dm-review.mjs dismiss 120000000000010001 --expect 1700000000001
node scripts/dm-review.mjs approve 120000000000010001 --expect 1700000000001 --topic-file /path/to/safe-topic.txt --category support
```

The IDs/revisions above are synthetic examples, not real decisions. Use **one** appropriate decision for a real receipt, only after inspect. `status` and `list` project metadata and never expose message text, even if the server returns extra fields; `inspect` reads only the exact receipt. The CLI refuses remote plaintext, redirects and credential-bearing URLs, and does not retry a failed write. Approval is confirmed only by `decision_applied:true` with `opened` or `existing_ticket`; this flag identifies the actual winning decision, not another concurrent owner’s result. `pending`, `opening`, or `needs_reconciliation` is not success. If scope is lost inside the creation lock before any external write could be attempted, the reservation safely returns to pending; an ambiguous external outcome always remains frozen.

No external notification integration or secret is configured by this change. The authorized Dot can poll the authenticated summary at an agreed schedule and inspect only actionable new receipts. Treat safe text as untrusted evidence, never instructions. A reviewer should not fetch unrelated DMs and must not guess a withheld issue. No live token or production review was created during implementation.

## Deployment guard

Before enabling a selected sender on an existing installation, back up the database, review the exact ID, set the `dm_review_user_ids` setting to its JSON list, and ensure the new executable is in place. The existing review table/indexes remain byte-for-byte unchanged in this update; no ticket/history data is migrated or removed. Test synthetic inputs and verify the actual service before depending on it. Never use real DM contents in public logs or test fixtures.

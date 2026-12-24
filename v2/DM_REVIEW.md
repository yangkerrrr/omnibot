# Scoped DM ticket review

The automatically created ticket path for a DM is unchanged by default. The server-side SQLite setting `dm_review_user_ids` is a JSON array of verified Discord user snowflakes (default `[]`). Configure only users whose DM intake is meant to be reviewed. No individual user ID is compiled into the service. A malformed setting fails closed rather than falling back to automatic ticket creation.

For a selected sender, the intake path:

- Dismisses obvious chat, greetings, acknowledgments and progress-report requests silently. It never replies to casual DMs.
- Withholds attachments, links, credential-like material, long/unsupported text, and instruction-like text from automated review. Only a metadata receipt is stored in these cases; the owner must assess the original message separately if necessary.
- Queues ambiguous text for human/owner review; safe candidate text is sent alone (no Discord user/guild ID, attachment or conversation history) to the existing configured Groq reviewer. It is treated as untrusted data and receives no tools. Only a strict affirmative support verdict can open a ticket. Malformed, unavailable, timed-out and uncertain review results stay pending. This is conservative triage, not a guarantee of perfect detection: do not send credentials via DM.
- Rechecks configured guild, sender membership, enabled category and existing ticket state before creation. A unique message ID receipt plus per-member reservation prevents duplicate ticket creation from concurrent or repeated deliveries. An unknown creation outcome stays frozen in `needs_reconciliation` (or `opening` after an interruption). Inspect existing tickets/channels before intervening; no automatic retry.
- Clears stored safe text on dismiss, a successful ticket creation, or finding an already-open ticket. Audit events include only IDs and fixed reason codes, never DM content.

Explicit /new, panel and other users’ DM behavior remain unchanged. A scoped sender whose message is dismissed or queued receives no automatic chat reply. If no AI is configured or AI is paused, candidate DMs queue instead of bypassing review.

## Optional owner-only review interface

The existing portal login uses a shared access code, not owner identity. To avoid exposing private DM intake to ordinary staff sessions, the following endpoints are **disabled by default**. Enable only by setting a distinct high-entropy `DM_REVIEW_OWNER_TOKEN` server-side (at least 43 base64url characters, randomly generated; never reuse the portal code or include the token in a URL, log, frontend bundle or Git). Use the trusted server/HTTPS interface and an Authorization bearer header. The normal portal login cannot access review contents.

- `GET /api/dm-review/pending` — current configured guild only, up to 100 pending, opening, or reconciliation-needed receipts. Safe text is available only here; sensitive/attachment rows contain metadata, not the original body. The response is non-cacheable. Not included in normal portal export.
- `POST /api/dm-review/:id/resolve` — explicitly submit `{"decision":"dismiss"}` or `{"decision":"approve","topic":"Safe concrete issue description","category_id":"support"}`. The category is optional; by default use the same first enabled category as legacy DM intake. Revalidates sender membership/scope, duplicate state and category before opening; no credential-like topic accepted. Only pure pending status is actionable, with the persistent receipt returned to show outcome.

No direct external notification integration is configured by this change. An authorized owner/Dot can query the private queue as appropriate, decide whether a new support ticket is warranted, and approve/dismiss there. No access token was generated or deployed as part of implementation.

## Deployment guard

Before enabling a selected sender on an existing installation, back up the database, review the exact ID, set the `dm_review_user_ids` setting to its JSON list, and ensure the new executable is in place. The new table/indexes are additive on startup; no old ticket/history data is migrated or removed. Test synthetic inputs and verify the actual service before depending on it. Never use real DM contents in public logs or test fixtures.

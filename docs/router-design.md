# Router design (WHATSAPP-17)

Code: `src/feature-modules/routing/`. `InboundRouter` is bound as the messaging module's `INBOUND_HANDLER`.

## Link flow over WhatsApp (unknown senders)
- The webhook still drops every unknown-sender message (AT-01) except text that exactly matches
  `LINK_COMMAND` (`link <10 alphanumerics>`, trimmed, case-insensitive). Only that goes to
  `InboundHandler.handleLinkAttempt`, which re-checks the pattern before calling `IdentityService.linkSender`.
- Failure (wrong/expired/used code, conflict) is silent: no reply, nothing stored except an audit row
  (`identity.link`, outcome `invalid_code` / `rate_limited`) without the code, text or sender id.
- Failed attempts are counted per sender (5 per hour) and globally (50 per 15 min). At a limit, attempts are
  refused before the code is checked, even a correct one. Counters live behind `AttemptLimiter`
  (Redis `INCR`+`EXPIRE` when `REDIS_HOST` is set, in-memory otherwise). Check-then-hit is not atomic; a burst
  can overshoot slightly, acceptable given 31^10 single-use codes.
- Success: audit `linked`, one reply through `OutboundMessageService`.

## Routing (known users)
1. Deterministic commands first, no AI tokens: `help`, `status`, `reset` / `reset context`, `link`
   (already linked), `integrations` / `list integrations`, `use <name>` (select an integration).
2. Free text: if the user has more than one active integration and no valid selection, reply with a
   clarification listing friendly names; never guess. Otherwise ask Zenith (`transformText`) to classify.
3. Zenith gets a strict instruction and minimal context: the sanitized message, the last 4 stored turns and the
   target integration's type (no names, ids, credentials). Its output must be exactly `{"intent": <name>}` with a
   name from `REGISTERED_INTENTS`; anything else is refused with "I did not understand". A valid intent is only
   suggested back as a command for the user to send: model output never executes anything. Zenith failure
   gives a fixed "cannot interpret" reply.
4. Integrations come from `INTEGRATION_LOOKUP` (`listActiveForUser(userId)`), a no-op returning `[]` until the
   integration registry binds it in `RoutingModule`.

## Conversation context (`conversation_contexts`)
- Unique per `(userId, conversationId = chatId)`; every query includes `userId`. FK to `users` with cascade delete.
- `selectedIntegrationId` is only a hint, re-validated against the active list on each use.
- `recentTurns`: last 10 turns, each sanitized (control chars removed, whitespace collapsed, 200 chars max).
  `link` and `reset` messages are not stored.
- `expiresAt` = last write + 7 days; reads ignore expired rows; `purgeExpired()` deletes them
  (not scheduled yet: call it from a periodic job).
- `reset` deletes the row.

## Replies, idempotency, audit
- Every reply goes through `OutboundMessageService.enqueue` with key `reply:<provider>:<providerMessageId>`,
  so a replayed inbound message cannot produce a second reply.
- Every routed message is audited as `routing.message` with the command kind as target and an outcome
  (`replied`, `clarification`, `suggested`, `refused`, `zenith_error`, ...), correlated by provider message id.
  Message text is never audited or logged.

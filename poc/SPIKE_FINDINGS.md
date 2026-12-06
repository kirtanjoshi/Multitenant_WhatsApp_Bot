# n8n-first feasibility spike: findings

Branch `feat/n8n-first`. Scope: feasibility only. Nothing was removed; the custom backend is preserved on `archive/custom-backend-v0.3`. M2 stays frozen until this is reviewed (WHATSAPP-43).
All results were re-run by the orchestrator, not only reported by the agents. n8n version tested: 3.4.4 (SQLite, single process).

## Verdict

**The n8n-first architecture is feasible.** n8n handled ingress, routing, Zenith, MCP calls, per-user credential use and approval flow. Every security decision that must not depend on workflow correctness stayed in a small control plane. The tests also show why that control plane cannot be dropped.

## Results

| Question | Result | Evidence |
|---|---|---|
| WhatsApp (WAHA webhook) -> n8n -> Zenith -> WAHA sendText round trip | Works | `poc/n8n-flow`: 11/11 checks, run 3 times (mock Zenith twice, real Zenith once). Real Zenith warm median 1.3 s end to end (min 0.96 s, max 7.9 s); webhook ack about 60 ms |
| Duplicate, unknown sender, bad signature, group, stale events | No reply, no Zenith call | same suite |
| n8n retries a failed send | Works | same suite |
| Dynamic per-user MCP | Works (shape A) and works via gateway (shape B) | `poc/n8n-mcp-creds`: 36/36 |
| Per-user credential isolation | Works; no refresh token anywhere in n8n | same suite plus sqlite scan |
| Approval enforcement outside the workflow | Works; bypass workflows cannot write | same suite |
| Execution data (AT-11) | Works only with specific settings (below) | `poc/n8n-flow` |

## Deviations from PRD v0.4 assumptions (n8n 3.4.4)

1. **AT-11 needs pruning disabled, not just "do not save".** With `EXECUTIONS_DATA_PRUNE` on, a run saved as "none" is only soft-deleted and its trigger payload (message text) stays in the database for the hard-delete buffer (default 1 hour). Setting `EXECUTIONS_DATA_PRUNE=false` hard-deletes immediately. A "short maximum age" policy alone would fail AT-11. Freed SQLite pages are not zeroed, so a raw file scan still finds the text; use Postgres (or confirm secure-delete behaviour) for the real deployment.
2. **Raw body for HMAC:** the Webhook node with `rawBody: true` delivers the exact bytes as binary data, but an expression could not read them; a Code node reading the buffer was needed. The gate verifies the HMAC over those bytes, so n8n never parses untrusted raw data for trust decisions.
3. **MCP header per execution is not a node parameter.** The endpoint accepts an expression, but the auth header only works through a credential containing an expression template (`Bearer {{ $json.body.lease }}`). One MCP server per node run (item 0). The lease lands in execution data, so execution saving must be off.
4. **Activation:** `import:workflow --activeState=fromJson` is rejected outside queue mode; use import, then publish, then start.
5. **`$env` access is blocked by default in n8n 3.x.** The PoC relaxed it; production should use n8n credentials for service secrets.
6. **Real Zenith latency** is about 1.3 s median, so the 5 s acknowledgement target in the PRD is met by the 60 ms webhook ack plus the later reply.

## The minimal control plane (every function justified)

Each item exists because n8n cannot do it securely. If it is not here, it belongs in n8n.

| Function | Why n8n cannot do it | Evidence |
|---|---|---|
| Verify HMAC-SHA512 over the signed raw bytes, constant-time | n8n's parsed body is not the signed bytes; the signing key would have to live in n8n | spike A |
| Stale-event rejection | Trust decision that must not depend on workflow edits | spike A |
| Dedup by message id | No atomic cross-execution state in n8n (needs Redis `SET NX` or a database constraint) | spike A |
| Group, self and non-DM filtering | Part of the trust boundary | spike A |
| Sender -> user resolution (`@lid` and `@c.us`), link flow, rate limit | n8n has no end-user identity; link codes and lockout are security logic | spike A, existing identity code |
| Silent drop of unknown senders | Allow/deny must not depend on workflow correctness | spike A |
| Service authentication of n8n to the control plane | The control plane must know the caller is n8n | both |
| Context token issue and verify (user, correlation id) | n8n cannot assert or hold a trustworthy user identity | spike B |
| Credential vault and short-lived lease | n8n credentials are not per-user, short-lived or ownership-checked; refresh tokens must stay out of n8n | spike B |
| MCP gateway (user->server map, tool allowlist, namespaced ids, argument validation, endpoint blocking) | The MCP node enforces none of these; keeps MCP-03 outside editable workflows | spike B |
| Policy validation | Must be enforced outside editable workflows | spike B |
| Approvals: create, atomic single-use consume, execution token | A workflow cannot enforce consent against its own edits | spike B |
| Audit log | Tamper-resistant, outside the engine being audited | design |
| Claude bridge hub (milestone M3) | n8n cannot hold persistent outbound connections from laptops | design |

**Not needed in the control plane (replaced by n8n, to be retired only after adoption):** outbound queue and pacer, command router and intent interpreter, ZenithClient, WAHA send adapter, BullMQ queue module.
**Candidates to evaluate later (untested):** per-user conversation context (could live in n8n data storage instead of the existing control-plane store) and the schedules table.

## Not verified

- Real WhatsApp and a live WAHA session (the WAHA side is a faithful mock based on `poc/waha/webhook-echo.js`; a real round trip needs a test SIM scanned into WAHA).
- Real Gmail API, real NextForge MCP server.
- n8n queue mode and multi-worker behaviour; Postgres-backed n8n; upgrade stability of the credential-expression behaviour.
- Stub state is in memory (production needs an atomic SQL update for single-use approvals; the stub's finalize endpoint needs service auth).
- Licence: reading of the licence text only; written confirmation from n8n not obtained (WHATSAPP-39).
- The shared org n8n (`n8n.nxin.tech`): its edition and settings were not inspected; the bot should use a dedicated n8n instance (WHATSAPP-38).

## Decisions for review (WHATSAPP-43)

1. Approve this minimal control-plane list.
2. MCP: gateway (shape B) as the default.
3. Dedicated n8n instance for the bot, Postgres-backed, execution pruning off.
4. Email license@n8n.io for written confirmation before any external-user pilot.
5. Then unfreeze and re-scope M2 (Gmail, MCP, schedules become n8n workflows).

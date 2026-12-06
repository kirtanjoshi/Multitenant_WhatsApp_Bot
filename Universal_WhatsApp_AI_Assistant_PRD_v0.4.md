# Product Requirements Document — WhatsApp AI Assistant

A multi-user, universal AI assistant for productivity, software development and project operations, controlled through WhatsApp. **n8n is the core workflow engine.** A slim control-plane backend handles only what n8n cannot do securely.

## Document control

| Details | |
|---|---|
| Version / status | 0.4 / Revised draft for approval. **No implementation changes until approved.** |
| Date | 6 December 2026 |
| Supersedes | v0.3, which replaced n8n with a custom NestJS orchestration backend without a technical justification |
| Core stack | WAHA · **n8n (orchestration)** · Control-plane backend (NestJS, slim) · Zenith AI service · PostgreSQL · Redis · local Claude bridge |
| First integrations | Generic MCP, Gmail, Claude Code; NextForge as an example |

### Change log from v0.3

1. **n8n is mandatory and is the workflow engine** for routing, command handling, MCP and email integration, scheduling, notifications and automation (Section 02).
2. **The NestJS backend is reduced to a control plane** ("Gatekeeper and Vault"): identity, credentials, policy and approvals, audit, data isolation and the Claude bridge hub (Section 02, Section 06).
3. **Duplicate components are retired** (Section 12): custom outbound queue and pacer, command router, intent interpreter, ZenithClient, WAHA send adapter, queue module.
4. **New n8n-specific security requirements** (Section 07) and acceptance tests AT-11 to AT-14 (Section 09).
5. **Migration plan and re-scoped delivery plan** (Sections 11, 09).
6. Unchanged from v0.3 unless stated: product goals, scope (MVP/P1/P2), functional requirements FR-01 to FR-12, Gmail and Claude Code behaviour, retention proposals, risk and open-decision list (updated in Section 10).

### Document map

1. Vision, scope and success criteria
2. Architecture and responsibilities
3. Functional requirements and ownership
4. Gmail and example project workflows (n8n)
5. Claude Code and local execution
6. Control-plane API and data contracts
7. Security, permissions and privacy
8. Reliability, deployment and operations
9. Delivery roadmap and acceptance tests
10. Risks, assumptions and open decisions
11. Migration plan from the current implementation
12. Disposition of existing components
13. Evidence and sources

---

## 01 Vision, scope and success criteria

### Problem statement

Users switch between email, project dashboards and development tools. The assistant provides one conversational entry point for independently connected services while preserving each user's identity and service permissions.

### Product goals

- Ask questions and issue natural-language commands through WhatsApp; receive useful, accurate responses in the same conversation.
- Read and reply to emails, retrieve project information and request coding assistance without opening the underlying application.
- Support independent projects and generic MCP/API integrations without redesigning the bot or creating a separate bot per project. **A new integration is a new n8n workflow plus a registry entry, not new backend code.**
- Automate recurring reminders, reports and event notifications without unnecessary AI calls.
- Keep sensitive actions under the requesting user's explicit control and isolate all users' data and credentials.

### Scope and release boundaries

| MVP (P0) | Later (P1/P2) |
|---|---|
| Multi-user onboarding, verified WhatsApp identity, isolated accounts | Organizations, advanced roles and delegated access |
| Text prompts, short-term context, approvals | Voice notes, attachments, long-term preferences |
| Generic MCP integration; Gmail read/search/reply; example project reads | Calendar, GitHub, Drive, Slack and additional write tools |
| Registered local Claude Code bridges and approved task requests | Advanced session control, multi-device workers |
| Basic scheduled reports, audit trail, retries | Complex automations, analytics and workflow marketplace |

### Proposed measurable outcomes

| Metric | Pilot target |
|---|---|
| Authorized text request acknowledgment | 95% within 5 seconds, excluding upstream delivery delay |
| Deterministic read-only request completion | 95% within 15 seconds when dependencies are healthy |
| Approval enforcement | 100% of approval-required actions blocked until valid consent |
| Duplicate side effects | Zero duplicate sends in replay/retry tests |
| Routine workflow success | At least 95% in controlled pilot tests; report external outages separately |

---

## 02 Architecture and responsibilities

### Principle

**n8n owns the workflow. The control plane owns the trust boundary.** Anything that decides who a person is, what they may do, which secret they hold, or whether an action was approved is decided by the control plane, never inside an n8n workflow and never by a model. Everything that is "do these steps in order against these services" is an n8n workflow.

### Logical flow

```
WhatsApp DM -> WAHA -> n8n [ingress workflow]
   -> control plane /gate   (HMAC verify, dedup, rate limit, identity, link flow)  -> allow + userId + signed context token | silent drop
   -> n8n [router]          (Switch on deterministic commands; Zenith interpretation only if needed)
   -> control plane /policy (validate the proposed action against the registered tool schema, risk tier, user permissions)
   -> approval needed?      -> control plane /approvals (preview + digest) -> n8n Wait -> user "confirm A17" -> /approvals/consume (single use)
   -> n8n [integration workflow] Gmail | MCP | NextForge | Claude bridge, using short-lived credential leases from the control plane
   -> n8n [send workflow]   -> WAHA -> WhatsApp        (every step audited via /audit)
Schedules: n8n Schedule Trigger -> control plane /schedules/due -> per-user sub-workflow, same gate and policy path
```

### Components

| Component | Responsibility | Why it is separate |
|---|---|---|
| WhatsApp + WAHA | Message transport. Unofficial gateway, replaceable (Section 10). | Transport boundary |
| **n8n (core)** | Ingress, routing, command handling, AI calls, Gmail/MCP/project workflows, scheduling, notifications, retries, outbound send. | The workflow engine; this is what n8n is for |
| **Control plane (NestJS, slim)** | Identity and linking, gate, integration registry, credential vault and leases, policy and approvals, audit, per-user context store, schedule records, Claude bridge hub. | Needs per-user isolation and secrets handling that n8n cannot provide (below) |
| Zenith | Shared AI model for interpretation, drafting and summarisation. Called from n8n over HTTP. | Shared service |
| PostgreSQL / Redis | Control-plane data; Redis for dedup, rate limits, short-lived leases. n8n has its own Postgres database and Redis for queue mode. | Separate databases: n8n never reads control-plane tables |
| Local bridge | Per-user worker on the user's laptop, outbound WSS to the control plane. | n8n cannot hold persistent outbound sessions from user laptops |

### What n8n cannot do securely (why the control plane exists)

These are the only reasons for custom backend code. If a requirement is not on this list, it belongs in n8n.

1. **Per-end-user identity.** n8n users are operators of the n8n instance, not WhatsApp end users. Mapping a WhatsApp sender to a platform user, one-time link codes and disabling a user is not an n8n feature. Community edition has no projects or RBAC; team projects require a paid edition (Section 13).
2. **Per-end-user credentials.** n8n credentials are selected at design time per node and are shared within a project. Community reports say the Gmail node cannot take per-execution tokens because credential fields resolve before the execution context exists. End-user credentials exist only as an Enterprise preview, require each person to be an n8n user, and cover OAuth credential types only. The control plane therefore holds every user's tokens (AES-256-GCM, rotation) and hands n8n a **short-lived lease** per call. Refresh tokens never enter n8n.
3. **Policy and approvals enforced outside the model and outside the workflow.** Single-use, payload-digest-bound, expiring consent, atomically consumed. A workflow bug must not be able to skip it.
4. **Tamper-resistant audit** and cross-user isolation tests that do not depend on workflow correctness.
5. **Claude bridge hub:** persistent authenticated outbound connections from laptops, heartbeat and job state.

### n8n design rules (mandatory)

1. **No AI Agent node with side-effecting tools.** A model may produce JSON only; the control plane validates it against a registered schema before any workflow acts on it (PRD routing principle preserved).
2. **User context is passed, never inferred.** Every workflow after the gate receives `{userId, correlationId, contextToken}` from the gate. Workflows never accept a userId from a message body or from model output.
3. **Execution data is not retained for workflows that touch message or email content** (Section 07). Workflow JSON is versioned in git without secrets.
4. **One reusable sub-workflow per concern:** gate, route, send, gmail.search, gmail.read, gmail.reply, mcp.call, claude.job, schedule.fanout.
5. **n8n authenticates to the control plane** with a service credential plus the per-request context token. The control plane's `/internal/*` routes are reachable only from n8n.

### Routing principles (unchanged)

Deterministic commands first, in an n8n Switch node. Zenith only when interpretation, drafting or summarisation is needed. Every model-proposed action is validated by `/policy`. Never let model output execute shell commands, raw SQL or arbitrary network requests.

### Hosting

Docker Compose initially: WAHA, n8n (queue mode with a worker), control plane, PostgreSQL (two databases), Redis, Zenith on a private network. Only the n8n ingress webhook and the onboarding endpoints are exposed. The n8n editor UI is never publicly reachable.

---

## 03 Functional requirements and ownership

Priorities unchanged from v0.3. The new column shows which plane implements each.

| ID / priority | Requirement | Owner |
|---|---|---|
| FR-01 · P0 | Receive text DMs from registered users; reject unauthorized senders; ignore groups and self events. | Control plane `/gate`; n8n ingress calls it |
| FR-02 · P0 | Identify the user's authorized integration, tool and arguments; clarify ambiguity. | n8n router + `/policy` |
| FR-03 · P0 | Per-user context, isolated by user and integration, resettable. | Control-plane context store; n8n reads and writes through `/context` |
| FR-04 · P0 | Approval: exact preview and single-use confirmation. | Control plane `/approvals`; n8n Wait node resumes |
| FR-05 · P0 | Gmail list/search/read/summarise/draft/reply after approval. | n8n Gmail workflows; token lease from control plane |
| FR-06 · P0 | Generic MCP: register, discover, invoke authorized tools. | Registry in control plane; call path in n8n (Section 04) |
| FR-07 · P0 | Claude Code: registered projects, status, approved jobs. | Bridge hub in control plane; n8n job workflow |
| FR-08 · P0 | Recurring sprint summary, opt-in alerts. | n8n Schedule Trigger; schedule records in control plane |
| FR-09 · P0 | Job status, provider failure handling, dedup, outcome records. | n8n retries and execution logs; control plane audit and dedup |
| FR-10 · P1 | NextForge writes with confirmation. | n8n workflow + `/approvals` |
| FR-11 · P1 | Calendar/GitHub/Drive/Slack adapters. | New n8n workflows + registry entries; no backend code |
| FR-12 · P0 | Multi-user linking, per-user credentials, isolated data. | Control plane |

---

## 04 Gmail and example project workflows (n8n)

### Gmail

- Each user connects their own Gmail through an OAuth flow served by the control plane (minimum scopes, per the Gmail PoC: `gmail.readonly` + `gmail.compose`; both are restricted scopes and need Google verification for a multi-user production app).
- The refresh token is stored encrypted in the control plane. n8n requests `POST /credentials/lease` with its context token and receives an access token valid for at most one hour.
- Workflows call the Gmail REST API with n8n **HTTP Request** nodes using the leased token. The native Gmail node is not used for end-user mailboxes because it cannot take per-execution credentials.
- Reply flow: search, then selection list on multiple matches, then draft preview, then `/approvals` (digest of recipient + thread + body), then Wait node, then consume, then send once. A Code node builds the RFC 2822 reply (reuse the tested MIME builder from the PoC). On an uncertain send, the workflow reconciles via the sent folder before any retry.
- Email content is untrusted. It is never passed to a node that can choose tools.

### MCP (decision gate in Phase 0)

Two supported shapes; Phase 0 decides:

- **A. n8n MCP Client node** against the user's server, with the endpoint and headers supplied per call. Acceptable only if n8n can take these per execution without storing shared credentials.
- **B. Control-plane MCP gateway** (default if A fails): n8n always calls one gateway URL with a lease; the gateway resolves the user's server, enforces the approved tool set and namespacing (`<integrationId>.<tool>`), validates arguments against the schema and blocks unsafe endpoints. This keeps MCP-03 outside the workflow engine.

The MCP PoC already verified namespacing, schema validation, injection-safe descriptions and unsupported-transport errors against mock servers; those controls move into whichever shape is chosen.

### NextForge (example)

An n8n workflow using the same MCP path as any other server; no NextForge-specific code in the control plane.

---

## 05 Claude Code and local execution

Behaviour and requirements are unchanged from v0.3 Section 05 and the PoC findings. Changes:

- The **bridge hub stays in the control plane** (outbound authenticated WSS from laptops, heartbeat, project registry, job state, cancellation).
- The n8n `claude.job` workflow only requests an approved job through `/jobs`, waits on the result callback and sends the WhatsApp reply.
- Headless child processes must run with a scrubbed environment and without inherited hooks/plugins/MCP (PoC risk 1) before M3 exit.

---

## 06 Control-plane API and data contracts

### Internal API (reachable only from n8n; service auth + per-request context token)

| Endpoint | Purpose |
|---|---|
| `POST /internal/gate` | Input: raw body and headers from the WAHA webhook. Does HMAC verification, stale and duplicate rejection, group/self filtering, rate limiting, sender-to-user resolution and the `link <CODE>` flow. Output: `allow` with `userId`, `correlationId`, `contextToken` and a reply idempotency key, or silent drop. Unknown senders receive nothing (AT-01). |
| `POST /internal/policy/validate` | Validate a proposed tool call against the user's registered integrations, allowed tools, schema and risk tier. |
| `POST /internal/approvals`, `/approvals/consume` | Create a digest-bound approval (10-minute expiry); atomic single-use consume; invalidated on revocation. |
| `POST /internal/credentials/lease` | Short-lived access token or endpoint for one integration, scoped to the caller's user and one call. Server-side refresh. |
| `GET/PUT /internal/context` | Per-user short-term context (7-day expiry, reset). |
| `GET /internal/schedules/due` | Due per-user schedules (timezone aware) for the n8n fan-out workflow. |
| `POST /internal/jobs`, callbacks | Claude bridge jobs. |
| `POST /internal/audit` | Append audit events (no message bodies, redacted). |
| `POST /internal/usage` | Per-user Zenith call counts for quotas and cost. |

### Public control-plane routes

Admin onboarding (create user, link code), integration management (connect/rename/disable/revoke; secrets never returned), Gmail OAuth callback, health. All JWT-protected except health and OAuth callback.

### Data records (unchanged from v0.3 Section 06)

User, WhatsApp identity (accepts `@lid` and `@c.us` sender IDs), integration and credential, conversation context, project registry, job, approval, audit event, schedule. n8n holds **no** user data at rest beyond transient execution data (Section 07).

---

## 07 Security, permissions and privacy

All v0.3 Section 07 requirements remain. Additions for n8n:

1. **Execution data:** workflows that handle message text, email bodies or tokens run with "do not save successful execution data" and "do not save failed execution data" payloads where supported, plus pruning with a short maximum age. Verified by AT-11.
2. **n8n compromise containment:** n8n never holds refresh tokens, only leases of at most one hour scoped to one user and one integration. The n8n service credential can call only `/internal/*`. Rotation procedure documented.
3. **Network:** the n8n editor and API are not publicly reachable; only the ingress webhook path is. `/internal/*` accepts traffic only from n8n. Control-plane and n8n databases are separate with separate credentials.
4. **Workflow integrity:** workflows are exported to git, reviewed, and deployed from source; edits in the n8n UI in production are disabled or detected.
5. **No AI Agent node with write tools; no model output executes** without `/policy` and, for external writes, `/approvals`.
6. **License:** confirm that the intended use is permitted by n8n's licence before deployment (Section 10, decision D1).

---

## 08 Reliability, deployment and operations

| Concern | Requirement |
|---|---|
| Retries | n8n node retry-on-fail with bounded backoff for safe reads; no blind retry of ambiguous writes (reconcile first). |
| Idempotency | `/gate` returns a reply idempotency key derived from the inbound message ID; the send workflow claims it through a small control-plane ledger so a replayed event cannot double-reply. |
| Pacing | The send sub-workflow is the single outbound path, with global pacing and jitter (WAHA ban-risk mitigation); concurrency capped in n8n. |
| n8n unavailable | WAHA webhook retries deliver later; users receive no reply until recovery. Documented behaviour, tested in AT-13. |
| Control plane unavailable | The gate fails closed: no request is processed without identity. |
| Backups | Daily encrypted backups of both databases and the git-exported workflows; restore tested before launch. RPO 24 h, RTO 4 h. |
| Observability | n8n execution metrics and queue depth, control-plane audit and health, bridge heartbeat, WAHA session status. |

Cost and capacity as v0.3, plus n8n hosting and any licence cost.

---

## 09 Delivery roadmap and acceptance tests

| Milestone | Deliverables and exit criteria |
|---|---|
| M0 — feasibility (extended) | Existing PoCs plus **n8n feasibility spike** (Section 11, Phase 0) with go/no-go on the six risks. Licence decision. |
| M1 — control plane and ingress | Identity, credential vault, audit, gate and internal API; n8n ingress, router, send workflows; an end-to-end message round trip through n8n. |
| M2 — productivity MVP | Gmail and MCP workflows with leases, policy and approvals; schedules via n8n; example project reads. |
| M3 — coding integration | Bridge hub and n8n job workflow; evidence-based status. |
| M4 — hardening and pilot | Isolation, replay, injection, failure and n8n-compromise tests; restore; multi-user pilot. |
| M5 — expansion | Additional adapters as n8n workflows. |

### Acceptance tests

AT-01 to AT-10 and MCP-01 to MCP-05 are unchanged from v0.3. New:

| Test | Pass condition |
|---|---|
| AT-11 n8n execution data | After processing an email and a message, n8n execution records and logs contain no message body, email text, token or secret. |
| AT-12 Lease scope | A leased token works for exactly one user and one integration, expires within one hour, and cannot be used by another user's context. |
| AT-13 n8n outage | While n8n is down no request is processed and nothing is lost; after recovery each inbound message is processed once. |
| AT-14 Workflow bypass | A workflow that tries to call an integration without `/policy` and a valid approval is rejected at the control plane. |

**Launch gate:** all P0 tests, MCP tests and AT-11 to AT-14 pass; critical security findings resolved; restore tested; WhatsApp gateway, Claude and n8n licence limitations accepted.

---

## 10 Risks, assumptions and open decisions

| Risk | Mitigation |
|---|---|
| R1 per-user MCP endpoint and headers per execution may not be supported by the n8n MCP Client node | Phase 0 spike; fall back to control-plane MCP gateway (Section 04, shape B) |
| R2 n8n webhook may not expose the raw body needed for HMAC-SHA512 verification | Phase 0 spike; forward raw body and headers to `/gate`, which verifies |
| R3 n8n stores execution data containing user content | Per-workflow no-save settings, short pruning, AT-11 |
| R4 Gmail through HTTP nodes replaces the native node (more workflow code) | Reuse tested MIME builder; one reusable sub-workflow |
| R5 Approval resume depends on the n8n Wait node and resume URLs | Phase 0 spike; the control plane remains the authority, the Wait node only resumes |
| R6 n8n licence may restrict multi-tenant or commercial service use | Decision D1 before Phase 1 |
| R7 WAHA account and session risk | Adapter boundary; official WhatsApp Cloud API before the M4 pilot (WAHA PoC finding) |
| R8 Active VS Code session cannot be controlled | Tracked jobs fallback (Claude bridge PoC finding) |
| R9 Two systems to run and secure | Compose, documented runbook, shared monitoring |

### Open decisions

- **D1** n8n licence and edition for the intended use (internal team tool versus a service for customers). Verify against n8n's current licence terms.
- **D2** Reuse the existing `next-n8n` and `next-waha` deployments (NextForge project NEXTINHO) or stand up new instances. Not yet inspected.
- **D3** Front door: n8n webhook then `/gate` (recommended) or control plane first then n8n.
- **D4** MCP shape A or B (resolved by the Phase 0 spike).
- **D5** WAHA for dogfood only, official WhatsApp Cloud API for the pilot.
- **D6** Dedicated Zenith `/whatsapp/assist/` endpoint (PoC recommendation) or the generic one.
- Carried over: product name, hosting machine and budget, retention periods, approval tiers, schedule cadence, release dates.

---

## 11 Migration plan from the current implementation

No code is changed until this PRD is approved.

| Phase | Work | Exit |
|---|---|---|
| 0 — Decide and spike (about 1 week) | Resolve D1, D2. Stand up n8n (queue mode, own Postgres). Spike R1 to R6 with throwaway workflows. Freeze M2 tasks 19, 22, 24. | Written go/no-go; D1 to D4 decided |
| 1 — Control-plane internal API | Add `/internal/*` (gate, policy, approvals, lease, context, schedules, usage, audit), service authentication, per-request context token. Reuse identity, integration registry, cipher, audit, context service, link flow. | Internal API tests green; unknown sender and rate limit tests moved to the gate |
| 2 — Ingress, router, send in n8n | Build ingress, router (Switch + Zenith HTTP node) and send workflows; connect WAHA to n8n. Retire commands router, intent interpreter, outbound queue and pacer, WAHA send adapter, ZenithClient. | Round trip through n8n; AT-01, AT-02, AT-11 pass |
| 3 — Integrations | Gmail workflows with leases and approvals; MCP workflow or gateway; NextForge workflow; schedule fan-out. | AT-03 to AT-05, MCP-01 to MCP-05, AT-12, AT-14 pass |
| 4 — Coding bridge | Bridge hub in control plane; `claude.job` workflow. | AT-07, AT-08 pass |
| 5 — Hardening | Execution-data policy, workflow export to git, n8n outage and compromise tests, backup and restore, pilot. | Launch gate |

### Board changes after approval

Re-scope existing issues instead of deleting history: WHATSAPP-14 (gate), 17 (router to n8n + context API), 18 (audit kept; outbound queue retired), 19 (registry in control plane; call path n8n or gateway), 20/21 (policy and approvals as internal API), 22 (Gmail as n8n workflow), 24 (schedules in n8n), 25 to 28 (bridge hub; n8n job workflow). Add: n8n feasibility spike, internal API, n8n ingress/router/send, execution-data policy, workflow versioning. Sprint dates move accordingly.

---

## 12 Disposition of existing components

Sizes are approximate lines of non-test TypeScript at the time of writing.

| Component (location) | Lines | Disposition | Reason |
|---|---|---|---|
| Identity: users, sender links, link codes, admin onboarding (`feature-modules/identity`) | 339 | **Keep** | n8n has no end-user identity |
| Integration registry, credential entities, AES-GCM cipher (`feature-modules/integration`) | 559 | **Keep**; add lease endpoint | Per-user secrets cannot live in n8n |
| Audit events and redaction (`automation/audit`) | part of 520 | **Keep** | Tamper-resistant audit outside the workflow engine |
| Job records (`automation/jobs`) | part of 520 | **Keep** for bridge jobs only | Job state for the Claude bridge |
| User context, middleware chain, user-scoped base service (`core`, `base`) | about 330 | **Keep** | Isolation for the control plane's own API |
| Link flow and attempt limiter (`routing/link-flow`, `attempt-limiter`) | part of 482 | **Keep**, move behind `/gate` | Pre-authentication and security critical |
| Conversation context entity and service (`routing`) | part of 482 | **Keep**, expose as `/context` | Per-user isolated store |
| Webhook controller: HMAC, stale check, dedup, filtering, sender resolution (`messaging`) | part of 386 | **Convert** into `/internal/gate` | Same logic, now called by n8n |
| Command router, intent interpreter, inbound router (`routing`) | about 250 | **Retire** | n8n Switch and AI nodes; policy validation stays as `/policy` |
| Outbound queue, idempotent send service, pacer (`automation/outbound`) | about 200 | **Retire**; keep a small idempotency ledger | n8n send workflow with retries and pacing |
| WAHA adapter send and read-mark (`messaging`) | part of 386 | **Retire** send; keep parse and verify inside the gate | n8n HTTP nodes call WAHA |
| ZenithClient (`integrations/zenith`) | 117 | **Retire** | n8n HTTP Request node; usage via `/usage` |
| Queue module, BullMQ (`common/queue`) | 187 | **Retire** unless the bridge hub needs it | n8n queue mode replaces it |
| Health, config, exception filter, response interceptor, global auth guard | small | **Keep** | Control-plane plumbing |
| PoC `poc/waha` webhook echo | 119 | **Retire** after n8n ingress | Superseded by the n8n workflow |
| PoC `poc/gmail` | 239 | **Reuse** MIME builder and scope findings in n8n and the OAuth callback | |
| PoC `poc/mcp` | 94 | **Reuse** controls in the chosen MCP shape | |
| PoC `poc/claude-bridge` | 266 | **Keep** and extend into the bridge worker | n8n cannot run it |

Estimated effect: roughly 30 percent of the current backend is retired or converted; the control-plane core (identity, vault, audit, isolation) is kept. Planned M2 backend work (Gmail adapter, MCP client, scheduler) is not built, so it is not duplicated.

---

## 13 Evidence and sources

n8n capability statements come from n8n documentation and community reports found on 6 December 2026. Items marked as community reports must be confirmed in the Phase 0 spike against the n8n version actually deployed.

- Projects and RBAC availability by edition: [n8n docs, projects](https://docs.n8n.io/user-management/rbac/projects) and [RBAC](https://docs.n8n.io/user-management/rbac). The editions sources conflict in places; confirm on the current pricing page.
- MCP Client Tool and MCP Server Trigger: [MCP Client Tool node](https://docs.n8n.io/integrations/builtin/cluster-nodes/sub-nodes/n8n-nodes-langchain.toolmcp/), [MCP Server Trigger](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-langchain.mcpTrigger/). Credentials are shared by default; a per-user OAuth option is Enterprise and in preview (third-party report, [Scalekit](https://www.scalekit.com/blog/n8n-zapier-mcp-limits)). A community report notes the trigger does not expose request headers to tool sub-workflows ([thread](https://community.n8n.io/t/inject-per-session-context-userid-sessionid-into-mcp-server-trigger-tool-sub-workflows-without-the-llm-filling-them/301528)).
- Per-user Gmail credentials: community reports that the Gmail node cannot take per-execution credentials and that HTTP Request with a supplied token is the workaround ([multi-tenant thread](https://community.n8n.io/t/multi-tenant-saas-google-nodes-how-to-use-per-user-oauth-tokens-dynamic-credentials/247612), [dynamic credentials thread](https://community.n8n.io/t/how-to-dynamically-set-gmail-oauth-credentials-per-user-in-n8n-client-id-secret-access-refresh-tokens-stored-in-db/222762)). Whether n8n 2.1.0 changes this is unconfirmed.
- Not researched: n8n queue mode and webhook worker limits by edition, and n8n's licence terms for multi-tenant use.
- Project PoC findings: `poc/waha`, `poc/mcp`, `poc/gmail`, `poc/claude-bridge`, `backend/docs/zenith-integration.md`.

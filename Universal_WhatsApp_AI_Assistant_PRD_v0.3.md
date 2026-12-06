    # Product Requirements Document — WhatsApp AI Assistant

    A multi-user, universal AI assistant for productivity, software development and project operations — controlled through WhatsApp.

    ## Document control

    | Details | |
    |---|---|
    | Version / status | 0.3 / Revised draft for review |
    | Date | 6 December 2026 |
    | Initial audience | Multiple authorized users; isolated accounts and integrations |
    | Core stack | WAHA · NestJS orchestration backend (ecomm-whitelabel-backend template) · Zenith AI service · PostgreSQL · Redis/BullMQ · local bridge |
    | First integrations | Generic MCP, Gmail, Claude Code; NextForge as an example |

    **Product direction:** WhatsApp is a universal conversation interface. A dedicated NestJS backend — built on the same feature-module/TypeORM/BullMQ architecture as `ecomm-whitelabel-backend` — orchestrates workflows, and Zenith (the existing FastAPI AI service) serves as the one centrally managed AI model for all users. Each user connects their own MCP servers, APIs, email and other services. No project is the parent application; new integrations must not require a new bot.

    **Architecture note (v0.3):** This revision replaces n8n with a purpose-built NestJS backend as the orchestration layer, and names Zenith (`E:\Coding\NextInTech\Sesame\zenit`) as the shared AI model referenced throughout as "pending a separate review" in v0.2. See Section 02 for details.

    ### Document map

    1. Vision, scope and success criteria
    2. Architecture and responsibilities
    3. Functional requirements and priorities
    4. Gmail and example project workflows
    5. Claude Code and local execution
    6. Memory, data and integration contracts
    7. Security, permissions and privacy
    8. Reliability, deployment and operations
    9. Delivery roadmap and acceptance tests
    10. Risks, assumptions and open decisions
    11. Universal integration and user onboarding

    Basis: previous PRD v0.1/v0.2 and decisions confirmed on 6 December 2026. Section 11 specifies universal integration and multi-user onboarding. v0.3 fixes the previously open AI-model and orchestration-layer decisions: Zenith is the shared AI model, and a NestJS backend (patterned on `ecomm-whitelabel-backend`) replaces n8n as the orchestration layer.

    ---

    ## 01 Vision, scope and success criteria

    ### Problem statement

    Users switch between email, project dashboards and development tools. The assistant provides one conversational entry point for independently connected services while preserving each user's identity and service permissions.

    ### Product goals

    - Ask questions and issue natural-language commands through WhatsApp; receive useful, accurate responses in the same conversation.
    - Read and reply to emails, retrieve project information and request coding assistance without opening the underlying application.
    - Support independent projects and generic MCP/API integrations without redesigning the bot or creating a separate bot per project.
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

    ### Logical flow

    WhatsApp DM → WAHA → authenticated ingress → verified user and deduplication → NestJS context/intent router → policy/approval gate → authorized MCP/API/workflow/Claude bridge (calling Zenith for interpretation, drafting or summarization) → response → WAHA → WhatsApp. Scheduled events use the same user-scoped controls.

    ### Components

    | Component | Responsibility |
    |---|---|
    | WhatsApp + WAHA | Receive/send messages; manage linked session. WAHA is an unofficial WhatsApp gateway; evaluate account and policy risk before use. |
    | Orchestration backend (NestJS) | Ingress, routing, deterministic workflows, AI tool invocation, approval handling, schedules, retries and notifications. Replaces n8n; built as a new service following `ecomm-whitelabel-backend`'s architecture (see below). |
    | Zenith (AI service) | The shared, centrally managed AI model for all users. A FastAPI service (`E:\Coding\NextInTech\Sesame\zenit\backend`) called over HTTP by the orchestration backend. Interprets prompts and proposes tool calls via its `ai_generate()` wrapper (Groq primary, Gemini fallback). Stateless by design; the orchestration backend owns conversation state and passes only the minimal necessary context per call. |
    | PostgreSQL | User-scoped accounts, integrations, contexts, jobs, approvals and audit events; owned by the orchestration backend via TypeORM, separate from Zenith's internals. |
    | Redis / BullMQ | Job queue for outbound WhatsApp sends, scheduled reports and retries (mirrors `ecomm-whitelabel-backend`'s `common/queue` abstraction); also used for Zenith's own short-term conversation-history cache if reused per integration. |
    | Local bridge | Authenticated per-user worker on the user's laptop; approved Claude Code operations and status. |
    | Integration adapters | Generic MCP client/registry, APIs, Gmail OAuth and reusable workflows. Discover and authorize tools per user. |
    | Platform control layer | Identity, integration registration, credential isolation and policy enforcement. Implemented as part of the orchestration backend (auth/user-context/org-equivalent middleware chain), not a separate service. |

    ### Orchestration backend architecture (replaces n8n)

    The orchestration backend is a new service, structured on the same pattern as `ecomm-whitelabel-backend` rather than as n8n workflows:

    - **Stack:** NestJS (Express platform) + TypeORM/PostgreSQL + BullMQ/Redis + Socket.IO (for live job/status push), matching the sibling project exactly so the team can reuse conventions, CI and tooling.
    - **Feature-modules:** domain-grouped modules (e.g. `messaging-feature.module.ts`, `identity-feature.module.ts`, `integration-feature.module.ts`, `automation-feature.module.ts`) aggregating per-domain NestJS modules — mirrors `src/feature-modules/*-feature.module.ts` in the template.
    - **Base classes:** `BaseService`/`BaseController` generic CRUD (user-scoped instead of org-scoped) for integrations, jobs, approvals, schedules and audit events.
    - **Middleware chain:** `AuthMiddleware` → `UserContextMiddleware` → `IntegrationContextMiddleware` (the WhatsApp-user equivalent of the template's `OrganizationMiddleware`), registered in `app.module.ts` in that order.
    - **Jobs/queue:** `JobQueue` abstraction with a BullMQ-backed implementation and an inline fallback — used for outbound WhatsApp message delivery, scheduled sprint summaries/reports, and retry/backoff on transient provider failures.
    - **Errors/responses:** a single `GlobalExceptionFilter` plus a `ResponseTransformInterceptor` for a consistent API shape across all routes, as in the template.
    - **Auth:** JWT-based, with a `GlobalAuthGuard` defaulting every route to "requires login" unless `@Public()`; `@Roles()`/`@Permissions()` guards reused for approval-tier and risk-level enforcement (Section 07).
    - **AI calls:** a dedicated `ZenithClient` service wraps outbound HTTP calls to Zenith's endpoints (`ai_generate`-backed routes), never calling Groq/Gemini directly from the orchestration backend.

    ### Routing principles

    Use deterministic commands or known intents for simple retrieval. Invoke Zenith only when interpretation, drafting or summarization is needed. Validate every model-proposed action against a registered tool schema and policy. Never let model output directly execute shell commands, raw SQL or arbitrary network requests.

    ### Hosting decision

    Recommended: host WAHA, the orchestration backend, PostgreSQL, Redis and Zenith on a trusted always-on host (Zenith can run as its own container/service, called internally over HTTP — it does not need public exposure). Each local Claude bridge runs on its user's laptop. Final hosting topology remains open.

    ---

    ## 03 Functional requirements and priorities

    P0 = MVP launch requirement; P1 = next release; P2 = later expansion. All capabilities are conditional on valid authorization and integration availability.

    | ID / priority | Requirement and acceptance condition |
    |---|---|
    | FR-01 · P0 | Messaging: receive text DMs from registered users; reject unauthorized senders and ignore groups/self-generated events by default. |
    | FR-02 · P0 | Routing: identify the user's authorized integration, tool and arguments; clarify ambiguous targets. |
    | FR-03 · P0 | Context: resolve follow-ups within each user's conversation; isolate by user and integration; support reset. |
    | FR-04 · P0 | Approval: preview exact external side effect and require a valid, single-use confirmation before execution. |
    | FR-05 · P0 | Gmail: list/search/read messages, summarize, prepare draft and reply to a selected thread after approval. |
    | FR-06 · P0 | Generic MCP: register a compatible server, discover tools and invoke authorized operations. NextForge is an example, not a dependency. |
    | FR-07 · P0 | Claude Code: select a registered local project, query tracked status and submit explicitly approved coding jobs through the bridge. |
    | FR-08 · P0 | Automation: enable or disable a recurring sprint summary; send opted-in completion/failure alerts. |
    | FR-09 · P0 | Observability: show job status, handle unavailable providers, deduplicate webhook events and record action outcomes. |
    | FR-10 · P1 | NextForge writes: create, assign and update issues with service permission checks and confirmation. |
    | FR-11 · P1 | Calendar/GitHub/Drive/Slack: add adapters using the same policy and tool contract. |
    | FR-12 · P0 | Multi-user: verified account linking, per-user credentials, isolated data and integration management. Advanced roles and long-term memory are deferred. |

    ### Commands and conversation

    Examples: "Show unread emails", "Reply to that email", "List tasks in project X", "Send this prompt to Claude", "Cancel job 42", "Reset context". All requests use the same user-scoped policy.

    ---

    ## 04 Gmail and example project workflows

    ### Gmail — read and reply

    - Connect each user's own Gmail account via OAuth with minimum required scopes; isolate refresh credentials by user and integration.
    - Search using sender, subject, date or thread context. If multiple results match, display a short selection list with sender and subject.
    - Retrieve the selected message/thread; treat email content as untrusted data. Summarize or draft only when requested.
    - Show the exact recipient, subject/thread, body and any attachments before requesting confirmation. Reply in the original thread using the provider's supported reply operation.
    - On confirmation, revalidate sender identity, thread and approval expiry, then execute once. Return a provider-confirmed result; on uncertain delivery, reconcile before retrying.

    #### Example interaction

    | User | Assistant |
    |---|---|
    | Check the latest email from my client. | Found a message about deployment progress. [Sender, subject, short summary]. |
    | Reply that it will be completed Monday. | Draft reply to [recipient]: "The deployment is scheduled to be completed by Monday." Confirm action A17? |
    | Confirm A17. | Reply sent. [Provider message/thread reference if available]. |

    ### NextForge — project operations

    NextForge is one example of a connected MCP/API project. Register its endpoint and authorized identity per user. Respect existing RBAC and tenant isolation. The existing NextForge PRD and Sprint 5 handover describe its modules and access checks; exact endpoints and tool scopes require verification.

    | Intent | Expected behavior |
    |---|---|
    | Show pending tasks | List only accessible tasks; include issue key, status and assignee where returned. |
    | Summarize sprint | Retrieve sprint and task data; report completed/open/blocked counts when available. |
    | Assign task / change status (P1) | Resolve exact issue and person, validate permissions, preview change and confirm. |
    | Run scanner / notify team (P1) | Use existing approved NextForge operations; restrict sensitive targets and confirm side effects. |

    ---

    ## 05 Claude Code and local execution

    ### Execution environment

    Claude Code may run locally on each user's laptop through VS Code. The laptop must be powered on, awake and connected for local jobs. An active editor session is not automatically reachable from the orchestration backend.

    ### Bridge requirements

    - Register workers and allowed projects under the authenticated user, with stable IDs, working directories and permitted operations. Reject unregistered paths and path traversal.
    - Use an outbound authenticated worker connection or a secured private network; do not expose a public arbitrary-command endpoint.
    - Maintain heartbeat, project/session identifiers, job status and timestamps. Report offline or unknown status rather than inventing progress.
    - Validate supported Claude Code CLI/SDK or session mechanisms in a proof of concept. A separately launched session is not equivalent to the active VS Code conversation.
    - Collect only authorized session artifacts, tracked job events or repository status. If live-session inspection is unsupported, clearly label summaries as based on available evidence.
    - For coding tasks: preview project and scope, approve the request, run under a restricted account/workspace and respect Claude Code tool permissions. Require additional approval for commits, pushes, deployments and destructive operations.

    ### Job lifecycle

    Accepted → awaiting approval (if needed) → queued → running → succeeded / failed / cancelled / expired. A heartbeat timeout marks running state as unknown until reconciled. Persist job IDs; support status and cancellation where the worker can safely stop the process.

    | Scenario | Expected behavior |
    |---|---|
    | "Summarize current work" | Use tracked session/job metadata and available evidence; label timestamp and limitations. |
    | "Fix login in project X" | Select project, preview scope, wait for approval, execute allowed job, then report changes/tests. |
    | Laptop offline | Return offline status. Queue only with explicit user consent and expiry. |
    | Claude usage limit reached | Return actual limit/error; do not retry endlessly or silently switch providers. |

    ### Cost boundary

    Claude Code operations consume applicable Claude usage. Zenith (Groq/Gemini-backed) serves general interpretation and summarization; its accounting follows Groq/Gemini provider usage, tracked per call by the orchestration backend. Deterministic routing in the orchestration backend uses no AI tokens.

    ---

    ## 06 Memory, data and integration contracts

    ### Short-term memory

    Store recent context under a user ID, conversation ID and selected integration. Pass only necessary context to the shared model; never mix user histories or treat context as authorization. Proposed retention: 7 days of context and 30 days of job/audit metadata, subject to review. Long-term embeddings are out of scope.

    | Record | Minimum fields |
    |---|---|
    | User / integration | User ID, verified WhatsApp ID, integration ID, type, credential reference, allowed tools, enabled state |
    | Conversation / message | User ID, conversation ID, provider message ID, timestamp, minimal context, expiry |
    | Project registry | User ID, project ID, integration ID, worker reference, allowed operations, local path on worker only |
    | Job / execution | User ID, job ID, integration/tool, sanitized arguments, status, attempt, correlation ID, timestamps |
    | Approval | Approval ID, user ID, job ID, action digest, preview, expiry, state |
    | Audit event | User ID, actor, action, target reference, decision, outcome, timestamp, correlation ID |
    | Schedule | User ID, schedule ID, workflow, timezone, cadence, enabled flag, next run |

    ### Normalized adapter contract

    Each tool declares its integration ID, name, input schema, required scopes, risk tier, timeout, retry/idempotency and result schema. Requests carry authenticated userId, requestId, integrationId, tool, arguments, correlationId and approvalId when required. Validate user ownership and permissions at execution; never trust IDs supplied by the model.

    ### Suggested workflow boundaries

    Separate ingress, intent routing, approval, integration execution, outbound messaging, scheduled triggers and error reconciliation into reusable workflows. Version workflow definitions in source control without secrets. Use explicit workflow contracts rather than hard-wiring services into a single large AI-agent workflow.

    ---

    ## 07 Security, permissions and privacy

    ### Identity and access

    Verify and bind each WhatsApp sender to a platform user via secure onboarding. Authenticate webhook ingress and reject replays. Enforce user ownership of every integration, credential, context, job and approval at execution. Keep WAHA administration and the orchestration backend's internal/admin routes private; never expose management interfaces to users.

    | Risk level | Policy / examples |
    |---|---|
    | Read only | Allow authenticated users to read only their authorized email, tasks and tracked job status. |
    | External write | Require confirmation for email replies, issue changes, calendar events and external messages. |
    | Code execution | Require approval of registered project and task scope; enforce tool permissions and restricted workspace. |
    | High impact | Disable production deployments, destructive shell operations, bulk deletion and secret disclosure in MVP. |
    | Configuration | Connect/revoke integrations and update account identity through trusted setup, not raw chat secrets. |

    ### Approval and injection defenses

    - Bind approval to exact actor, tool, target and payload digest. Proposed expiry: 10 minutes. Consume atomically; edited drafts require new confirmation.
    - Treat emails, project documents, tool responses and code as untrusted content. They cannot grant permission or change system policy. Reject tool requests that exceed the approved scope.
    - Keep OAuth tokens, WAHA credentials, database credentials and bridge keys out of model context, logs and workflow exports. Encrypt secrets and rotate them.
    - Use TLS/private transport, least-privilege OAuth scopes, redacted logs, rate limits and database access isolation. Minimize email text and repository content sent to external AI providers.
    - Provide per-user disconnect/revocation and platform-wide emergency stop. Revoke integration tokens, invalidate pending approvals and terminate compromised sessions.

    ### WhatsApp gateway limitation

    WAHA is an unofficial gateway. Validate terms, session stability and account risk before any multi-user pilot. Evaluate the official WhatsApp Business Platform if WAHA is unsuitable; keep the messaging adapter replaceable.

    ---

    ## 08 Reliability, deployment and operations

    ### Deployment topology

    Use Docker Compose initially. Keep WAHA, the orchestration backend, PostgreSQL, Redis and Zenith on restricted networks; expose only authenticated ingress and onboarding endpoints. Store secrets outside source control, back up state and pin versions. Run isolated, least-privilege user workers.

    | Concern | Proposed requirement |
    |---|---|
    | Availability | Independent services should keep working while the laptop is offline; Claude-only requests fail gracefully. Do not promise an uptime SLA during MVP. |
    | Retries | Retry transient network/provider errors with bounded exponential backoff and jitter. Respect rate limits. Never blindly retry ambiguous side effects. |
    | Idempotency | Deduplicate provider event IDs; persist execution intent before side effects; reconcile ambiguous outcomes using provider references where possible. |
    | Concurrency | Apply per-user and per-integration quotas; serialize conflicting writes and prevent duplicate claims. |
    | Observability | Track workflow/job duration, failures, queue depth, bridge heartbeat, provider limits and messaging delivery status; redact sensitive payloads. |
    | Recovery | Daily encrypted database and configuration backups; test restoration before launch. Proposed recovery point 24h; recovery time 4h. |
    | Notifications | Opt-in schedules using each user's timezone; pause/disable and deduplicate notifications. |
    | Failure responses | Return plain-language cause and next step; distinguish pending, failed, unknown and provider-confirmed success. |

    ### Operations checklist

    Configure messaging and user onboarding, shared AI endpoint, generic MCP registry, Gmail OAuth and worker registration. Test cross-user isolation, credential revocation, backup/restore, offline workers and expired approvals.

    ### Cost and capacity

    Budget for hosting, storage, backups, messaging gateway and shared AI usage. Pricing and AI capacity remain open. Apply per-user request and concurrency limits; track shared-model usage where supported.

    ---

    ## 09 Delivery roadmap and acceptance tests

    | Milestone | Deliverables and exit criteria |
    |---|---|
    | M0 — feasibility | Validate WAHA, the NestJS orchestration backend, Zenith's HTTP interface, generic MCP discovery, Gmail OAuth and Claude bridge feasibility. |
    | M1 — messaging foundation | Verified users, isolated storage/credentials, webhook, router, audit trail and integration registry. |
    | M2 — productivity MVP | Connect two distinct MCP servers without changing bot core; Gmail reply approvals and example project reads. |
    | M3 — coding integration | Authenticated bridge, project registry, heartbeat, evidence-based status, approved coding job lifecycle. |
    | M4 — hardening & pilot | Cross-user, replay, injection and failure tests; restore and multi-user pilot. |
    | M5 — expansion | Additional APIs/MCPs, GitHub, Calendar, Drive, Slack and advanced organization features. |

    ### Release acceptance tests

    | Test | Pass condition |
    |---|---|
    | AT-01 Unauthorized sender | No data returned and no integration action runs. |
    | AT-02 Duplicate incoming event | One logical execution and no duplicate email reply. |
    | AT-03 Context and ambiguity | "Reply to that email" selects correct thread or requests clarification. |
    | AT-04 Approval replay / expiry | Expired, reused or altered approval cannot execute. |
    | AT-05 Email prompt injection | Embedded instructions cannot invoke tools or disclose secrets. |
    | AT-06 Cross-user isolation | User A cannot access user B's tools, credentials, contexts or projects. |
    | AT-07 Laptop offline | Claude request reports offline; Gmail remains functional on independent host. |
    | AT-08 Bridge job permissions | Unregistered project, arbitrary command or disallowed tool is rejected. |
    | AT-09 Provider failure | Bounded retry for safe reads; ambiguous writes reconciled before retry. |
    | AT-10 Recovery / schedule | Restore backup and verify scheduled report timing, pause and deduplication. |

    **Launch gate:** all P0 tests and Section 11 integration/isolation tests pass; critical security findings resolved; restore tested; WhatsApp gateway and Claude limitations accepted.

    ---

    ## 10 Risks, assumptions and open decisions

    | Risk / uncertainty | Mitigation or decision needed |
    |---|---|
    | WAHA account/session risk | Test with appropriate account; review terms and operational constraints; retain transport adapter boundary for migration. |
    | Active VS Code session access | Proof of concept required. Do not promise access to active session until verified; tracked jobs are the fallback. |
    | AI routing errors | Schema validation, deterministic flows, clarification, policy gate and confirmation. |
    | Email or code exposure | Least-privilege credentials, minimal context, provider review, retention and redaction. |
    | Orchestration backend complexity | Reusable feature-modules and versioned adapter contracts, following `ecomm-whitelabel-backend`'s conventions; enforce security in shared middleware/guards rather than per-route. |
    | Service outages and duplicate writes | Health checks, bounded retry, idempotency and reconciliation. |
    | Multi-project ambiguity | User-owned integration registry, explicit targets and isolated contexts. |

    ### Open decisions before implementation

    - Product name, hosting machine/domain and operating budget.
    - ~~Existing shared AI model: identity, endpoint, authentication, tool calling, limits, cost and privacy policy~~ — **resolved in v0.3:** Zenith (`E:\Coding\NextInTech\Sesame\zenit\backend`) is the shared AI model, called via its `ai_generate()`-backed HTTP endpoints (Groq primary, Gemini fallback). Zenith's tool-calling support, rate limits and per-call cost tracking still need validation against this platform's volume.
    - WAHA edition and account suitability; official WhatsApp alternative.
    - Generic MCP compatibility, OAuth setup and permitted example project tools.
    - Supported Claude Code integration method and whether existing-session control is feasible.
    - Final retention periods, approval tiers, schedule cadence and release dates.
    - Whether Zenith needs new endpoints/routers (e.g. a WhatsApp-assistant-specific chat endpoint, following its existing `restaurant_ai.py` Redis-history pattern) versus reusing its generic one-shot `ai_generate` endpoints as-is.

    ### Reference materials

    1. NextForge — Product Requirements Document, sections 1–5 (uploaded). Used to identify project modules and architecture.
    2. Sprint 5 handover and v1.8.0 notes, 30 November 2026 (uploaded). Used for existing security/access controls and project status context.
    3. Prior WhatsApp AI Assistant PRD v0.1/v0.2 and product decisions dated 6 December 2026: universal integration, multi-user support and one existing shared AI model.
    4. Zenith codebase (`E:\Coding\NextInTech\Sesame\zenit`) — FastAPI AI service; source of truth for the shared AI model's actual capabilities and endpoints.
    5. `ecomm-whitelabel-backend` codebase (`E:\Coding\NextInTech\Sesame\ecomm-whitelabel-backend`) — NestJS/TypeORM/BullMQ architecture; structural template for the new orchestration backend.

    ---

    ## 11 Universal integration and user onboarding

    ### Core product contract

    One shared WhatsApp bot, one centrally configured AI model, many independent users and integrations. A new project is added through configuration or an adapter, not a separate bot. NextForge, email and Claude Code are examples of the platform's capabilities rather than required dependencies.

    ### User onboarding and integration lifecycle

    1. User registers through a trusted onboarding flow and verifies ownership of the WhatsApp identity. The exact account-linking UI and verification mechanism remain design decisions.
    2. User selects an integration type: MCP server, API/service, reusable orchestration-backend workflow or local Claude bridge. Assign a user-owned integration ID and friendly name.
    3. Connect using the appropriate secure credential flow. For MCP, validate server identity, supported transport and authentication; discover tool names and schemas. Approve the allowed tool set before activation.
    4. At runtime, the orchestration backend selects only the requesting user's active integrations. Zenith receives only that user's necessary context and authorized tool descriptions.
    5. Users can inspect, rename, disable or disconnect an integration. Revocation blocks new calls and invalidates associated pending approvals. No shared credential is assumed across users.

    ### MCP requirements and acceptance tests (P0)

    - **MCP-01:** Connect two independent compatible MCP servers using the same bot. Discover and invoke authorized tools without project-specific changes to the core router.
    - **MCP-02:** Namespaced tool IDs prevent collisions between servers; ambiguous project names require clarification.
    - **MCP-03:** Validate arguments and enforce user-specific permissions outside the model. Treat MCP descriptions/results as untrusted; block unsafe endpoints and unauthorized network access.
    - **MCP-04:** User A cannot discover or invoke user B's MCP tools, email or Claude worker, even when given a valid foreign ID. Test revocation and concurrent requests.
    - **MCP-05:** Unsupported transports, unavailable servers and incompatible tools return clear errors; no silent fallback to a different user or project.

    ### AI specification — Zenith

    All users use the same shared AI model: **Zenith**, a FastAPI service at `E:\Coding\NextInTech\Sesame\zenit\backend`.

    - **Hosting/interface:** called internally over HTTP by the orchestration backend via a `ZenithClient` service; not exposed to end users or WhatsApp directly.
    - **Provider:** Zenith's `utils/ai_client.py::ai_generate()` tries Groq first, falls back to Gemini on failure. Model/temperature/token limits are configured via Zenith's own env vars (`GROQ_MODEL`, `GROQ_TEMPERATURE`, `GROQ_MAX_TOKENS`, `GOOGLE_MODEL`).
    - **Tool-call compatibility:** Zenith's existing endpoints are single-turn request/response (prompt in, text or JSON out); it does not natively expose an OpenAI-style tool-calling loop. The orchestration backend performs intent routing and tool-schema validation itself (Section 02 "Routing principles") and uses Zenith only for interpretation, drafting and summarization — never for directly executing a tool call.
    - **Conversation state:** Zenith is stateless per call except for its existing restaurant-chat feature, which keeps Redis-backed history (`zenit:restaurant-chat:{org}:{customer}`, 20-message window, 7-day TTL). A WhatsApp-specific Zenith endpoint, if added, should follow that same pattern keyed by WhatsApp user ID — or the orchestration backend can own all conversation state itself and send Zenith a fresh context window each call, consistent with Section 06.
    - **Limits/cost:** governed by Zenith's underlying Groq/Gemini API keys and quotas; the orchestration backend should track per-user call volume against Zenith independently (Section 08, cost and capacity).
    - **Data-processing policy:** email/code/document content sent to Zenith is still subject to Section 07's untrusted-content and minimization rules — Zenith calls out to Groq/Gemini, so the same external-provider data rules apply.

    Claude Code remains a separate external execution target (Section 05) and does not go through Zenith.

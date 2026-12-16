# WhatsApp AI Assistant
## Product Requirements Document

| Field | Details |
|---|---|
| Version | 0.2 — Proposed |
| Updated | 17 December 2026 |
| Audience | Single authorized owner |
| Core stack | WAHA, NestJS, PostgreSQL, local IDE bridge |
| Integrations | Antigravity, Claude Code, Gmail, NextForge |

## 1. Product overview

A personal WhatsApp assistant for remote development and everyday productivity. WhatsApp is the interaction interface, not the AI engine. The assistant routes messages to the appropriate local application or service and returns results to WhatsApp.

The immediate priority is **remote control of the Antigravity IDE already open on the owner's laptop**. A prompt sent from WhatsApp must appear in the actual Antigravity conversation and execute as if the owner entered it locally. The owner should also be able to continue a selected conversation, start a new chat, receive the response and handle approval requests.

The application must support independent coding projects without being tied to NextForge or a single project.

## 2. Scope

### Initial release

- Receive and reply to authorized WhatsApp messages using WAHA.
- Select a registered project and Antigravity window.
- Send prompts to a visible Antigravity chat, create new chats and continue selected existing chats.
- Receive task status, final responses and actionable approval requests in WhatsApp.
- Stop an active task and report offline or failed integrations clearly.
- Keep Claude Code, Gmail and NextForge adapters within the product scope; implement after the Antigravity proof of concept.

### Existing productivity integrations

- **Claude Code:** send coding requests to an authorized local project, obtain status and return results. Controlling an already-open VS Code conversation is a separate feasibility test.
- **Gmail:** read, search, summarize and reply to existing email threads. Confirm the recipient and reply before sending.
- **NextForge:** retrieve project tasks, sprint status and blockers through its supported API or MCP interface. Respect existing access controls.
- **Scheduled reports:** add simple scheduled project summaries when the core integrations work.

Multi-user access, administration dashboards, long-term AI memory, vector search, complex automation builders and additional integrations are deferred.

## 3. Architecture

```mermaid
flowchart TD
    W[WhatsApp] <-->|WhatsApp Web| WA[WAHA - NOWEB]
    WA -->|Webhook| B[NestJS application]
    B -->|REST API: replies| WA
    B <--> DB[(PostgreSQL)]
    B <-->|Authenticated local connection| L[Local bridge]
    L -->|CDP: chat control| AG[Opened Antigravity IDE]
    AG -->|Lifecycle hooks / events| L
    L <-->|Supported session interface| CC[Claude Code - later]
    B <--> G[Gmail adapter - later]
    B <--> N[NextForge adapter - later]
```

| Component | Responsibility |
|---|---|
| WAHA | Link WhatsApp, deliver incoming message webhooks and send outgoing responses via REST API. Use NOWEB initially. |
| NestJS | One application for message routing, authorization, project selection, job state, approvals and replies. |
| PostgreSQL | Store project mappings, message/job records, pending approvals and minimal context. Reuse the existing database if available. |
| Local bridge | Control the opened IDE on the laptop and forward status/results back to NestJS. |
| Service adapters | Keep integration-specific logic separate inside the application. |

Start with a local deployment on the owner's Windows laptop. WAHA may run in Docker; NestJS and the local bridge can run in one process when colocated. Split the bridge into a separate worker only when the backend moves to an always-on server. Keep any remote connection authenticated and private.

Do not require n8n, OpenClaw, a separate AI router, Redis, a message broker or microservices for the MVP. If an existing n8n workflow is already useful for another integration, it can remain optional; do not duplicate routing between NestJS and n8n.

## 4. Antigravity integration

### Decision

Use **Chrome DevTools Protocol (CDP)** to interact with the actual open Antigravity IDE, and use **Antigravity lifecycle hooks** for task events where supported.

CDP is selected because the requirement is visible IDE control, not a standalone coding agent. ACP and headless CLI calls may create independent agent sessions; they are not the main interface for this workflow.

The newer Antigravity App provides an official Sidecar + Agent API mechanism for sending prompts to existing conversations. If the installed App supports this and the visibility test passes, prefer that official mechanism over CDP. Do not build and maintain both implementations for the initial release.

### Input and output

1. The owner opens Antigravity and chooses a project/chat.
2. WAHA receives the WhatsApp prompt and sends a webhook to NestJS.
3. NestJS validates the sender, deduplicates the event and resolves the target project/chat.
4. The local bridge locates the selected Antigravity window using its local debugging connection.
5. Through CDP, the bridge enters and submits the prompt in that chat. A new chat is opened only when requested or when no conversation has been selected.
6. Antigravity runs the task in the local workspace under its normal tool permissions.
7. Supported lifecycle hooks notify the bridge when a turn completes (or another relevant event occurs). The bridge uses the conversation ID and transcript or a verified UI snapshot to capture the correct response.
8. NestJS returns the result through WAHA, without involving another language model by default.

### Local bridge responsibilities

- Detect and connect to the registered IDE window. For CDP, Antigravity must be started with a local debugging port.
- Resolve the project and conversation rather than blindly typing into whichever window is visible.
- Support submit prompt, new chat, continue chat, status and stop actions.
- Observe relevant UI state changes or lifecycle hooks to detect completion and pending approvals where feasible. Use bounded polling only for states without reliable events.
- Correlate events with the initiating WhatsApp message. Do not send replies for unrelated manually entered prompts or duplicate a completed reply.
- Respect the IDE's permission prompts. For actions initiated through WhatsApp, present the actual requested action and wait for owner confirmation when required. Never auto-approve tools globally.
- Report missing IDE instances, busy sessions, disconnected bridges, or unsupported UI actions.

### Simple interaction examples

| WhatsApp message | Expected behavior |
|---|---|
| `/project nextforge` | Select the registered project and its window. |
| `/new Fix the login bug` | Create a new Antigravity conversation and submit the prompt. |
| `Continue and run the tests` | Submit to the selected existing conversation. |
| `/status` | Return the observed IDE or current job status. |
| `/stop` | Request a stop for the selected run; report the actual outcome. |
| `/allow <approval-id>` | Approve the displayed pending operation once, if supported. |

### Feasibility and limitations

Validate on the owner's installed Antigravity version before adding advanced functionality:

- CDP can reliably identify the target window and submit text in the visible chat.
- Existing and new chat selection works, including follow-up prompts.
- Hooks provide usable completion events and transcript data; avoid continuous polling when events work.
- Pending permission prompts can be identified and safely answered. If unsupported, leave approval in the IDE and notify the owner.
- The local debugging interface stays private. UI updates may require bridge changes.
- The official Sidecar alternative is documented for Antigravity App; behavior in the legacy IDE must not be assumed.

Do not promise reliable live-session control until these tests pass. Review applicable Antigravity terms before adopting third-party UI automation.

## 5. Shared behavior and security

- Allowlist the owner's WhatsApp identity. Validate WAHA webhook authentication, ignore unrelated groups and prevent self-reply loops.
- Restrict commands to registered projects. Ask for clarification if multiple windows or conversations match.
- Deduplicate incoming message IDs and avoid resubmitting prompts after ambiguous failures.
- Maintain one active remote job per selected conversation; queue or reject conflicting requests.
- Record only the data needed to track jobs, status, approvals and delivery. Keep secrets out of prompts and logs.
- Confirm sensitive actions such as sending email, pushing commits or destructive commands. Bind confirmation to a specific pending action and expire it after a short period.
- Keep WAHA, the backend and the IDE debugging port private. Do not expose an unrestricted shell or the debugging port to the internet.
- The laptop must be powered on and connected for Antigravity/Claude Code work. If unavailable, report offline rather than claim the task is running.
- Return helpful errors and retry only safe, transient operations. Never blindly repeat a prompt or external write.

## 6. Data model

Keep persistence minimal, using four logical records (in the existing PostgreSQL database):

| Record | Necessary fields |
|---|---|
| Project | ID, name, allowed local workspace and agent type |
| Message | WhatsApp message ID, sender, timestamp and routing reference |
| Job | Project/chat ID, input reference, state, result reference and timestamps |
| Pending approval | Job ID, action preview, expiry and consumed state |

Track simple job states: queued, running, awaiting approval, completed, failed, cancelled or unknown. A timeout or disconnect is not proof of completion.

Store the selected project and conversation as lightweight context. No vector database, full transcript replication, or dedicated memory service is necessary. Retain data only as long as needed.

## 7. Delivery plan

| Phase | Deliverable |
|---|---|
| 1 — Proof of concept | Authenticate WAHA; deliver a WhatsApp prompt to the real Antigravity chat; return its response. Test Sidecar only if the installed App supports it. |
| 2 — Reliable IDE control | Project and chat selection, completion events, status, stop, safe approvals, deduplication and offline handling. |
| 3 — Claude Code | Add a separate adapter after validating the supported VS Code/session interface. |
| 4 — Productivity | Add Gmail, NextForge and simple scheduled summaries. |
| 5 — Hardening | Verify permission boundaries and failure/recovery cases; document installation and deployment. |

### Acceptance criteria for Antigravity MVP

- An authorized WhatsApp prompt is visibly entered and executed in the registered Antigravity IDE window.
- A follow-up prompt reaches the correct existing conversation. A new chat is created only when intended.
- A completed task returns a response to WhatsApp once; unrelated local work does not trigger a reply.
- Normal completion does not depend on continuous polling when hooks or reliable UI events are available.
- Status and stop commands accurately reflect the agent state.
- Duplicate WAHA deliveries do not create duplicate agent requests.
- Unauthorized senders cannot control the IDE; required approvals are not bypassed.
- Disconnected, offline or changed IDE state produces an explicit error.
- The IDE port is not publicly reachable.

## 8. Reference implementations

These repositories are technical references, not required dependencies. Use the relevant techniques and respect their licenses.

| Reference | What to study |
|---|---|
| [Antigravity Link](https://github.com/cafeTechne/antigravity-link-extension) | CDP-based control of the visible chat and window selection |
| [OpenGravity](https://github.com/St3ph-fr/OpenGravity) | Sidecar + Agent API, conversation mapping and approval workflow |
| [Pocket Antigravity](https://github.com/ADITYA-user18/pocket-antigravity) | Project routing patterns; do not copy blanket permission bypasses |
| [WhatsApp Antigravity Agent](https://github.com/BintangGod/whatsapp-antigravity-agent) | Command routing and approval patterns; direct IDE control unverified |
| [OpenClaw](https://github.com/openclaw/openclaw) | Agent routing concepts; ACP is not the primary Antigravity IDE adapter |
| [Claude Code WhatsApp Bridge](https://github.com/dashiz91/claude-code-whatsapp) | Claude Code session routing; existing GUI integration requires validation |
| [n8n-claw](https://github.com/freddy-schuetz/n8n-claw) | Optional productivity orchestration ideas |

Official references: [WAHA events](https://waha.devlike.pro/docs/how-to/events/), [WAHA NOWEB](https://waha.devlike.pro/docs/engines/noweb/), [Antigravity hooks](https://antigravity.google/docs/hooks/?tab=ide), [Antigravity Sidecars](https://antigravity.google/docs/sidecars/).

## Revision summary

Replaces the former n8n-first design with one modular NestJS application and an Antigravity-specific local bridge. Removes mandatory workflow infrastructure, extra AI routing, elaborate operational targets, extensive audit/scheduling schemas and premature multi-user features. Retains the original single-owner safety boundaries, multi-project design, Gmail, NextForge and Claude Code roadmap. Current integration behavior remains proposed until validated on the laptop.

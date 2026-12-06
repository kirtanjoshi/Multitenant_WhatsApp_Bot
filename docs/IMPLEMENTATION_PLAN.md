# Implementation Plan — WhatsApp AI Assistant (PRD v0.3)

NextForge project: `WHATSAPP` (whatsappbot). Repo: github.com/kirtanjoshi/Multitenant_WhatsApp_Bot

## Working rules
- **Models:** Opus for design, security review, risk analysis and complex tasks. Sonnet (or Haiku for mechanical edits) for coding.
- **Board flow:** To Do -> In Progress (start) -> In Review (pushed) -> Done (verified). Comment with commit ids.
- **Milestone gate:** at each milestone, move issues, update the epic, and send a NextForge notification to kirtikirtanj@gmail.com.
- No commits or pushes without explicit approval.
- Follow `ecomm-whitelabel-backend` conventions (feature-modules, BaseService, JobQueue, GlobalExceptionFilter).

## Milestones, sprints and issues

| Milestone | Sprint (dates) | Epic | Tasks |
|---|---|---|---|
| M0 Feasibility | Sprint 1 (12-07 to 12-20) | WHATSAPP-1 | 7 scaffold, 8 WAHA, 9 Zenith, 10 MCP, 11 Gmail, 12 Claude headless |
| M1 Messaging foundation | Sprint 2 (12-21 to 01-10) | WHATSAPP-2 | 13 identity, 14 webhook, 15 middleware, 16 registry+creds, 17 router/context, 18 audit+queue |
| M2 Productivity MVP | Sprint 3 (01-11 to 01-31) | WHATSAPP-3 | 19 MCP registry, 20 policy gate, 21 approvals, 22 Gmail, 23 NextForge reads, 24 schedules |
| M3 Coding integration | Sprint 4 (02-01 to 02-21) | WHATSAPP-4 | 25 bridge protocol, 26 project registry, 27 worker jobs, 28 commands |
| M4 Hardening and pilot | Sprint 5 (02-22 to 03-14) | WHATSAPP-5 | 29 acceptance suite, 30 security review, 31 deploy/backup, 32 pilot |
| M5 Expansion | Backlog | WHATSAPP-6 | 33-36 |

## Dependencies
7 -> everything. 15 -> 16, 17. 16 -> 19, 22. 20 + 21 -> 22, 27, 28. 25 -> 26 -> 27 -> 28. All -> 29.

## Open decisions to close in M0
WAHA vs official WhatsApp Business API; new Zenith endpoint vs generic `ai_generate`; MCP transport support; Claude Code session control (expected: tracked jobs only).

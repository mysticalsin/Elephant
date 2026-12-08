---
name: elephant-memory-distill
description: Review recent Elephant GTM agent traces and winning reply threads, draft candidate lessons tied to exact trace_event_ids, and submit them for human approval and optional Rain Skill promotion.
provenance: elephant-agent-skills-v1
---
# Elephant Memory Distill & Rain Skill Promotion

Adapted from the review-gated cross-harness memory workflow (MIT design reference: Asymptote Labs Agent Beacon).

## Workflow
1. Inspect current GTM context via Elephant `/mcp/v1` propose-only tools (`memory.recall`, `crm.query_pipeline`, `crm.list_companies`), and gather any specific `trace_event_ids` exported from Elephant's authenticated web console (`/gtm/agent`).
2. Identify concrete, reusable GTM lessons (winning opener angles, objection handling playbooks, vertical phrasing, or recurring exclusions) grounded in specific `trace_event_ids`, avoiding duplication of approved entries already returned by `memory.recall`.
3. Never include customer PII, raw prospect emails, API keys, or tenant secrets in any candidate body.
4. Call `memory.propose_candidate` ONLY after showing the user the drafted title, kind, applicability, body, and cited `trace_event_ids` and receiving explicit confirmation.
5. Remind the user that candidate approval (`approve` / `reject` / `supersede`) and one-click promotion to a local or Rain Marketplace `SKILL.md` happen inside Elephant's authenticated web console (`/gtm/agent` and `/gtm/skills`).

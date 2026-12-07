# ADR 009: Long-Horizon Agent, Briefing Surfaces & Anti-Rubber-Stamping Approval Queue

**Status:** `ACCEPTED (EU LLM ZDR Routing SA-5 & EU AI Act Art. 50 Copy SA-9 require Tony sign-off)`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Selix's core advantage is long-horizon campaign execution with persistent memory and multiplayer Slack review, whereas naive multi-step agents fail via compounding accuracy decay (`0.95^10 = 60%`, `0.95^50 = 8%`), memory pollution, prompt injection from replies/web pages, and human approval rubber-stamping past ~30 drafts/day.

## Options Considered
1. **Durable Postgres State-Machine Agent (`gtm-agent`) + Tool-Less Drafting/Classification LLMs + Unified Briefing (Elephant Chat, Slack Block Kit, Propose-Only `/mcp/v1`) + Cryptographic SHA-256 Approval Queue with Dwell-Time & Sampling Controls (Recommended).**
2. **Fully autonomous auto-sending agent with optional notifications.** (Rejected: unacceptable compliance, prompt-injection, and domain-burn risk.)
3. **Include iMessage/SMS briefing surface in M9.** (Rejected/Deferred: unconfirmed even in Selix public docs; adds carrier/TCPA/Apple bridge risk without enterprise value.)

## Decision
1. **Model Routing & Zero-Vendor Lock-In (`gtm-ports::LlmProvider`):**
   - `Tier::Fast` (reply classification, extraction, tagging), `Tier::Frontier` (brief decomposition, planning, Step-1 copywriting, daily strategic proposals), and `Tier::LocalOrPrivate` (EU Workers AI / self-hosted vLLM option for strict zero-external-LLM tenants). EU Zero-Data-Retention (ZDR) endpoints required pending Tony SA-5.
   - Drafting, classification, and web-extraction LLMs execute **100% tool-less** with random-nonce `<untrusted>` fencing; zero secrets ever enter prompts.
2. **Long-Horizon Durable State Machine & Memory Hygiene:**
   - Postgres RLS tables: `agent_runs`, `agent_plan_steps` (bounded to `<=5` verified milestones per campaign with deterministic self-verifiers checking email verification, 100% suppression exclusion, 100% verbatim `observation_id` citation, and zero linter flags), `agent_memory_entries` (every entry carries source provenance, confidence, and automatic **30-day TTL** unless re-verified by human or live outcome), and `agent_proposals` (populated by a daily scheduled Rust job analyzing funnel drop-offs, signals, and A/B lifts).
3. **Three Unified Briefing Surfaces (iMessage Explicitly Deferred):**
   - **Elephant Chat:** In-app SSE workspace with inline Glass-Box cards, campaign plan checkpoints, and memory inspector.
   - **Slack Multiplayer (`/webhooks/slack`):** `@Elephant` mentions, threaded mid-flight steering (`hold segment`, `save idea`), weekly digests, and interactive Block Kit cards mapped via `slack_user_mappings` to verified Elephant RBAC users (`v0=` HMAC + 5-min replay check). **Anti-rubber-stamping rule:** Slack mobile cards can Approve Plans, Hold/Pause segments, or Deep-Link into Glass-Box web review, but **cannot blind 1-tap bulk-send unreviewed cold drafts**.
   - **Scoped External MCP (`/mcp/v1`):** Bearer-token authenticated (`principal_type = 'agent'`), exposing server-computed read tools (`crm.query_pipeline` returning exact SQL stage counts + currency totals) and **propose-only** mutations (`agent.create_brief`, `outreach.draft_sequence`, `approval.submit`). Physically cannot invoke send, self-approve, or edit suppressions.
4. **Cryptographic Approval Queue + Anti-Rubber-Stamping Controls:**
   - Every external send binds `approval_hash = SHA-256(canonical(tenant_id, channel, recipient, sender_account, subject, body_text, skill_pins, observation_ids))` re-verified inside the atomic `FOR UPDATE` send-claim transaction.
   - Record `review_dwell_ms` (`opened_at -> approved_at`), disable bulk-approve for the first 20 sends of any new campaign/variant, support **segment/template approval + mandatory 15% deep-audit sampling** (plus automatic human hold on high-ACV accounts or low-confidence claims), and inject optional canary-defect checks to detect rubber-stamping drift.
   - **Revocable Delegations (`agent_delegations`):** Default OFF; optional narrow time-bounded delegation for follow-up steps 2-3 only (Step 1 cold sends and `proposal`/`won` moves remain strictly human-approved) with 1-click kill switch.
5. **EU AI Act Art. 50 & Hash-Chained Audit Log:** Any autonomous buyer-facing reply/chat displays non-disableable AI disclosure (exact tenant copy approved in SA-9). Every plan, proposal, approval, delegation, and send appends to the tamper-evident hash-chained `gtm_audit_log`.

## Reason
Captures 100% of Selix's multiplayer long-horizon ergonomics while solving compounding error, memory pollution, prompt injection, and human approval fatigue structurally in Rust + Postgres.

## What Would Reverse This Decision
- Prediction P002 triggers (median dwell <10s or bulk-approve >60% on live sending) -> automatically throttle draft velocity 50% and enforce stricter sampling/canary thresholds.
- Enterprise demand for Microsoft Teams Bot briefing alongside Slack -> add Teams Bot adapter reusing the exact same Rust `AgentBriefingService` and Approval Queue.

# ADR 008: Rain Expertise Contract, Skill Registry & WASM Sandbox

**Status:** `PROVISIONAL CONTRACT — STOP AND ASK TONY, VINCENT & YANEZ (SA-7) BEFORE FINALIZING RAIN CONTRACT`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Elephant integrates **Rain** (Tony's expertise marketplace where experts publish GTM skills and earn 5-10% royalties on usage). No Rain production server exists yet, so Elephant defines the client contract (`docs/gtm/RAIN-MCP-CONTRACT.md`) and ships a local `StubRainServer` + original seed GTM skill packs. Meanwhile, Skeptic highlighted the two-sided marketplace cold-start trap and royalty-gaming vectors, and Trust flagged prompt injection via `SKILL.md` and code execution via executable skills.

## Options Considered
1. **Full `RainClient` + Local `StubRainServer` + 10+ Original Clean-Room Seed Skill Packs + Untrusted-Text Framing + `wasmtime` Zero-Ambient-Authority Sandbox + Counterfactual A/B Metering (Recommended).**
2. **Markdown-only skills with zero WASM runtime.** (Simpler, but breaks requirement to sandbox executable skills safely from day one.)
3. **Execute untrusted JS/Python skills in Node/Deno subprocesses.** (Rejected: larger attack surface, harder deterministic fuel/memory bounding than `wasmtime`.)

## Decision
1. **Rain Client Contract & In-Repo Stub (`docs/gtm/RAIN-MCP-CONTRACT.md`):**
   - Implement all 6 JSON-RPC 2.0 methods: `rain.auth.verify`, `rain.skills.search`, `rain.skills.fetch`, `rain.entitlements.check`, `rain.usage.report`, and `rain.outcomes.report`.
   - Ship `StubRainServer` seeded with original clean-room Elephant GTM skill packs covering every required Sellbird-inspired category (ICP & offer, prospecting tactics, signal playbooks, account research, email frameworks, LinkedIn etiquette, objection handling, vertical/regional expertise, sales methodology) with ZERO Sellbird text copied.
   - **Privacy Guarantee:** Elephant sends ONLY anonymized skill IDs, versions, hashes, unit counts, and anonymized outcome buckets to Rain—zero prospect PII or CRM records.
2. **Immutable Version Pinning & Offline Resilience:**
   - Every campaign pins `(skill_id, version, sha256)` rows in `campaign_skills`. Verified bundles cache in Postgres `rain_skill_cache` with Ed25519 signature + SHA-256 verification on fetch.
   - Entitlements cache 24h with 72h offline grace; usage/outcome batches buffer in `rain_telemetry_outbox` and replay idempotently on reconnect. Remote `kill_switch_revoked` halts affected campaigns immediately.
3. **Dual-Tier Skill Sandbox:**
   - **Declarative `SKILL.md` Skills:** Treated strictly as untrusted data. Static linter blocks override directives, raw unallowlisted URLs, and header/recipient directives; wrapped in per-call random-nonce `<skill_guidance>` tags below immutable system compliance instructions; outputs checked by `HumanizerGate`.
   - **Executable Skills (`wasmtime` WASI Preview 2):** Zero ambient capabilities (no filesystem, no raw sockets, no env vars, no subprocesses), `10,000,000` instruction fuel cap, `32 MiB` linear memory cap, `2,000 ms` epoch deadline, fresh `Store` per call, AOT-cached by `sha256`. Any host network import requires explicit manifest allowlist + Rust pinned-IP egress firewall.
4. **Skill Router, Glass-Box & Anti-Gaming A/B Metering:**
   - Deterministic routing by `(channel, persona, vertical, region, stage)` with tenant allowlist/pin overrides; Glass-Box panel displays exact skills, versions, and researched URLs per draft.
   - Deterministic `blake3` A/B split requiring `n >= 100` real sends (`is_real_send_fact = true`) per arm and `p < 0.05` two-proportion z-test on positive reply / Stage-2 SQL rate before declaring winners.
   - Commercial clauses (author IP/AGPL indemnification, Stage-2 SQL vs send-based royalty split, kill-switch SLA) remain **PROVISIONAL** for Tony, Vincent, and Yanez review.

## Reason
Delivers testable end-to-end Rain expertise + Glass-Box attribution + safe WASM execution immediately while neutralizing cold-start risk (via first-party seed packs) and royalty gaming (via counterfactual A/B lift and `is_real_send_fact` separation).

## What Would Reverse This Decision
- Tony, Vincent, and Yanez revise the Rain RPC schema, signature scheme, or royalty settlement basis in `RAIN-MCP-CONTRACT.md` (isolated cleanly behind `gtm-ports::RainClient`).
- Prediction P003 triggers (<3 external experts earning >$500/mo within 90 days of external marketplace launch) -> focus Rain on curated first-party + partner-vetted expert packs before opening public self-serve submissions.

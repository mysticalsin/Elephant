# ADR-010: Adopting MIT-Licensed Patterns from `Asymptote-Labs/agent-beacon`

- **Status:** Accepted
- **Date:** 2026-12-08
- **Decision Makers:** Architect, Security/Trust Lead, Tony (product owner)
- **Related ADRs:** ADR-001 (Rust core, no Go), ADR-008 (Rain skills & sandbox), ADR-009 (Agent architecture & approval queue)

## Context
`Asymptote-Labs/agent-beacon` (`v1.3.69`, MIT License, 90% Go / 4.5% TypeScript) provides cross-harness AI agent trace normalization, 88 YAML/CEL threat detection rules, 8 single-file sandboxed HTML trace lenses, bounded 48 KiB redacted session handoffs, and a review-gated self-improving memory loop (`trace -> candidate -> approve/reject/supersede -> MCP recall / promote to SKILL.md`).

We evaluated where Beacon adds genuine value to Elephant's GTM platform and Rain expertise marketplace without violating our single-systems-language rule (Rust only in `services/gtm/`) or expanding scope into developer laptop MDM.

## Decision
1. **Do NOT embed Beacon's Go binary or desktop endpoint collectors into Elephant.** Keeping Go out of Elephant preserves one systems toolchain, one security audit pipeline (`cargo-audit`/`cargo-deny`), and sharp focus on GTM outbound.
2. **Do NOT allow arbitrary user-uploaded HTML lenses inside `apps/web`.** Beacon's own threat model notes that iframe sandboxes cannot block all browser exfiltration paths (WebRTC/preload hints). Elephant renders all 6 GTM Trace Lenses (*Skills Loaded*, *Approvals & Policy*, *Security Review*, *MCP Calls*, *Token & Enrichment Bill*, *Failures & Retries*) as first-party React components under Elephant's strict CSP.
3. **Adopt 4 high-leverage capabilities natively in Rust + PostgreSQL + React (retaining MIT attribution for adapted threat-rule patterns):**
   - **Review-gated Memory-to-Skill Promotion (`gtm.agent_memory_candidates` + `gtm-skills::memory_promoter`):** Campaign traces, human draft edits, and winning objection replies enter as `candidate` lessons citing exact `trace_event_ids`. Humans explicitly `approve`, `reject`, or `supersede` them. Approved memory recalls at lower precedence than tenant policy (top-5 with ID citation) and can be promoted with one click into a PII-scrubbed, Ed25519-signed `SKILL.md` for local reuse or anonymized Rain Marketplace submission. Zero silent self-modification.
   - **Pure-Rust Threat Rules & Lethal-Trifecta Gate (`gtm-skills::threat_rules` + `gtm.agent_security_findings`):** Port the GTM-applicable subset of Beacon's MIT rules (all 12 prompt-injection rules including Unicode Tag/bidi smuggling and poisoned MCP tool descriptions, 3 approval-abuse rules, IMDS/obfuscated-IP external-access rules, and two-event secret-read-then-egress correlation). Any single agent run triggering all three risk classes (*untrusted input* + *sensitive access* + *consequential action*) automatically triggers `lethal_trifecta_triggered = true` and **hard-blocks outbound sends** until human review.
   - **Unified OTel-Normalized Trace Store & SIEM Export (`gtm.agent_trace_events` + OTLP/JSONL endpoint):** Record every agent step with `event_fidelity` (`observed | inferred`), turn `prompt_id`, token/micro-cent cost, skill hash/version, and 4 KB bounded/redacted payload with SHA-256 hash. Expose tenant-scoped JSONL/OTLP export for Splunk, Datadog, Sentinel, Wazuh, and S3.
   - **Bounded 48 KiB Redacted Handoff Briefs (`gtm-domain::handoff`):** Summarize long-horizon multi-week GTM runs across Slack, MCP, and Web surfaces in at most 48 KiB (last 30 steps, 1,200 chars/step cap, O(n) secret scrubbed, citing trace event IDs).

## Consequences
- Positive: Turns every human edit and booked meeting inside Elephant into compounding tenant memory and a direct supply funnel for Rain Skills.
- Positive: Enforces a deterministic structural send block against indirect prompt-injection data exfiltration.
- Constraint: All adapted regex/correlation rules from `Asymptote-Labs/agent-beacon` MUST retain MIT copyright attribution (`Copyright (c) 2026 Asymptote Labs`) in `services/gtm/crates/gtm-skills/src/threat_rules.rs` and `docs/gtm/SOURCE-MAP.md`.
- Tripwire: Any future integration with optional local Beacon CLI (`beacon endpoint install`) in developer documentation MUST enforce Local mode (`BEACON_MANAGED_INGEST=0`) so no session telemetry defaults to Beacon Cloud.

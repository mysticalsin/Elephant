# Elephant GTM Platform: Phase 2 Architecture Debate & Systems-Thinking Analysis

**Date:** 2026-12-07  
**Participants:** Architect (Proposer), Skeptic (Cost, Complexity & Systems Thinking), Trust (Security, Privacy, Licensing & AI Safety)  
**Inputs:** `docs/gtm/SOURCE-MAP.md`, `docs/gtm/SELIX-TEARDOWN.md`, `apps/api/src/middleware/csrf.ts`, `.semgrep.yml`

---

## Executive Recommendation (Answer First)

Build Elephant's Selix-class GTM + Rain Expertise platform as a **single deployable Rust service binary (`gtm-core`, running `serve-api`, `serve-worker`, or `serve-all`) backed by one EU PostgreSQL 16+ database with mandatory `FORCE ROW LEVEL SECURITY` and `SKIP LOCKED` queues**, fronted by Elephant's existing Cloudflare Worker as a thin auth/CSRF-preserving edge proxy (`/api/v2/gtm/*`), keeping Vision and its D1 database 100% untouched.

**Four load-bearing compromises settled by this debate:**
1. **Before writing M1 (new M0 gate):** Immediately quarantine or fix the 3 live security regressions Trust discovered on `main` from Waves 1-7 (`public-gtm.ts:107` unauthenticated `admin: true` read, `public-gtm.ts:79` unauthenticated ABM oracle, and `platform.ts:123,259,327` webhook secret prefix leak / un-RBAC'd `/api/mcp` / plaintext token fallback) and wire Rust + Semgrep + attack-test gates into `.github/workflows/ci.yml` (`certain`).
2. **Cal.diy behind a strict `SchedulingProvider` trait + isolated private subnet (ADR-004):** Keep `calcom/cal.diy` out of Elephant's monorepo, run it as an isolated container behind pre-built images with internal TLS Redis, block Cal.diy browser OAuth callbacks, and push tokens via Credential Sync only if encrypted at rest or fall back to direct Google/MS Graph Free-Busy APIs. Trigger immediate migration to Cal.com Platform or native Rust if Cal.diy maintenance exceeds 4 hrs/month or >25% of PRs (`likely`).
3. **Zero paid vendor lock-in & dry-run default (ADRs 005, 006, 007, 008):** Every external provider (LinkedIn, Enrichment, Email Verification, LLM, Cal.diy, Rain) sits behind a Rust trait with a deterministic dry-run or local stub adapter. Assisted-Manual LinkedIn + Internal-Org OAuth/SMTP + Tier-0 free signals + first-party seed skills ship on Day 1 while Tony signs off on paid vendors (Unipile/HeyReach, Apollo/MillionVerifier/BounceBan, KMS, Cal.com Platform) and Vincent/Yanez review `RAIN-MCP-CONTRACT.md` (`certain`).
4. **Beat both rubber-stamping and compounding error (ADR-009):** Keep cryptographic SHA-256 content+scope approval binding on every external send, add review dwell-time telemetry + canary-defect checks + segment/template approval with 15% deep-audit sampling (stopping bulk blind taps), require verbatim source verification on every `observation`, and enforce deterministic milestone verifiers + 30-day TTL on durable agent memory (`likely`).

---

## Part 1: The Three-Way Written Debate

### 1.1 Architect Position (Summary of Proposal)
- **Hexagonal Rust Workspace (`services/gtm/`):** Strict one-way crate DAG (`gtm-domain` + `gtm-ports` <- application crates `gtm-{crm,outreach,scheduling,skills,agent,analytics}` <- adapter crates `gtm-{db,crypto,net,providers,http}` <- binaries). Domain crates never import `sqlx`, `axum`, or `reqwest`.
- **Single-Source OpenAPI Contract (ADR-001):** Derive OpenAPI 3.1 directly from Rust `utoipa` DTOs (`gtm-openapi` -> `packages/gtm-contract/openapi.json` -> `openapi-typescript` + typed client), failing CI on any drift. Propagate verified Vision session/Access identity from the Cloudflare Worker to Rust via HMAC-SHA256 signed `X-Elephant-*` headers (30s replay window, constant-time compare, body SHA-256). Mount external machine endpoints (`/webhooks/cal`, `/webhooks/slack`, `/webhooks/email-delivery`, `/u/:token`, `/mcp/v1`) outside `/api/*` so Vision's `csrf.ts` stays untouched.
- **Postgres 16+ RLS + `SKIP LOCKED` Queue (ADR-003):** Separate Postgres DB isolated from Vision D1. Compile-time `TenantTx<'_>` wrapper setting `SET LOCAL app.tenant_id`, `app.user_id`, `app.role`, `app.sections` inside every transaction, PgBouncer transaction mode (`statement_cache_capacity(0)`), transaction-scoped `pg_advisory_xact_lock`, read-only `gtm_global.domain_directory`, and `SKIP LOCKED` jobs + transactional outbox + DLQ (graduating to NATS JetStream only above 500 jobs/sec).
- **Cal.diy Integration (ADR-004):** Separate self-hosted containers on private mesh, TLS-fronted Redis fixing `BullModule`'s unconditional `?tls=true`, 60s worker tick driving `webhookTriggers`, Rust round-robin coordinator compensating for stripped Cal.diy Teams, and `X-Cal-Signature-256` verification.
- **Rain Expertise & `wasmtime` Sandbox (ADR-008):** Full JSON-RPC 2.0 `RainClient` + in-repo `StubRainServer`, campaign-pinned `(skill_id, version, sha256)` offline cache, untrusted-text framing for markdown skills, and `wasmtime` zero-ambient-authority sandbox (5M-10M fuel, 16-32 MiB memory, epoch timeout) for executable skills.
- **Long-Horizon Agent (ADR-009):** Durable Postgres state machine (`Briefing -> Clarifying -> Planning -> ExecutingStep -> SelfVerifying -> AwaitingApproval -> Monitoring -> Optimizing`), unified across Elephant Chat, Slack Block Kit, and propose-only `/mcp/v1`, with SHA-256 content+scope approval binding and server-computed SQL pipeline aggregates.

### 1.2 Skeptic Counter-Arguments (Cost, Complexity & Delays)
1. **Operational Footprint Collapse Risk:** Jumping from a single Worker + D1 + Python container to 13 components (adding Rust API + Rust Worker + Postgres + PgBouncer + Redis + Cal.diy Web 6GB build + Cal.diy API v2 8GB build + external cron + Rain stub) risks burning >50% of sprint capacity on infrastructure glue (`likely`). *Resolution:* Compile `gtm-core` as ONE Rust binary (`serve-all` for dev/small self-host, `serve-api`/`serve-worker` for scale), drop standalone external cron (run ticks inside `gtm-worker`), use pre-built pinned Cal.diy images (never build 6GB/8GB Cal.diy images in Elephant CI), and use EU Postgres `pgvector` instead of non-EU Cloudflare Vectorize (`docs/deployment-record.md:11`).
2. **Cal.diy Plaintext Credential & Support Trap:** Skeptic verified in `cal.diy/apps/web/app/api/webhook/app-credential/route.ts:64-96` that Credential Sync stores decrypted OAuth keys as plaintext JSON in Cal.diy's Prisma DB with a non-constant-time secret header check, while `cal.diy/README.md:2` warns non-production use (`certain`). *Resolution:* Keep `SchedulingProvider` trait strictly abstract. For M3 staging, isolate Cal.diy on a private non-routable subnet with encrypted-at-rest Postgres disk and strict HMAC proxy in front of `/api/webhook/app-credential`, AND implement a direct Google/MS Graph free-busy fallback behind the same trait; stop and ask Tony (SA-3) before production launch on Cal.diy vs commercial Cal.com Platform.
3. **Google CASA Tier 2/3 Verification Wall (4-12 Weeks):** External multi-tenant Gmail OAuth (`gmail.send`, `gmail.readonly`) hits Google's 100-user cap and "Unverified App" block without annual CASA assessment ($500-$5,000/yr) (`certain`). *Resolution:* Launch M2/M6 with Internal-Org Workspace OAuth + SMTP/IMAP (0-day delay, $0 CASA) while running CASA certification asynchronously if external multi-tenant Gmail OAuth is approved.
4. **Approval Rubber-Stamping & Postmaster Blindness:** Per-email SHA-256 click walls degrade to 3-second blind taps past ~30 drafts/rep/day, while Google Postmaster hides domain health below ~200 emails/day (`likely`). *Resolution:* Add `review_dwell_ms` logging, block bulk-approve on first 20 sends of any new variant, inject periodic canary defects, support segment+template approval with 15% deep-audit sampling, and add low-volume seed-inbox placement probes alongside DNS/RDAP/RBL checks.
5. **Rain Cold-Start & Enrichment Cost Explosions:** External Rain marketplace has 4 stacked delays before royalty payouts attract top practitioners, and naive enrichment waterfalls burn $250-$600/1,000 prospects (`likely`). *Resolution:* Ship all 18+ original Elephant seed skill packs + Rain stub contract in M4 so Day-1 utility is immediate without waiting on external supply; enforce Free-First Tier-0 discovery/qualification + human segment approval BEFORE any paid enrichment call, with hard `BIGINT` micro-cent spend caps.

### 1.3 Trust Lead Counter-Arguments (Security, Privacy, Licensing & AI Safety)
1. **Live Regressions Already on `main` (Must Fix in M0):** Trust found three real security flaws in Elephant's Wave 1-7 D1 prototypes (`public-gtm.ts:107` `admin: true` bypass, `public-gtm.ts:79` unauthenticated ABM oracle, `platform.ts:123,259,327` webhook secret prefix leak, un-RBAC'd `/api/mcp`, plaintext `rawToken` fallback) plus missing CI security gates (`certain`). *Resolution:* Add **M0** before M1 to fix all 3 regressions and wire `cargo-audit`, `cargo-deny`, `clippy::pedantic`, Semgrep, and RLS attack tests into CI.
2. **AGPL-3.0 Clean-Room Contamination:** Both `sellbird` (`AGPL-3.0-only`) and `macro` (`AGPL-3.0`) carry AGPL Section 13 network-copyleft triggers (`certain`). *Resolution:* Zero code, SQL DDL, regex catalogs, prompts, or skill prose copied. Enforce `SPDX-License-Identifier` headers, `cargo-deny` copyleft bans, and PR provenance attestations.
3. **Postgres RLS Bypass Vectors:** Superuser/owner bypasses, `SET` pool bleed, `SECURITY DEFINER` views/functions, single-column FK UUID existence oracles, `domain_directory` timing side channels, and queue worker tenant impersonation (`certain`). *Resolution:* `NOSUPERUSER NOBYPASSRLS` `elephant_app` role (boot-asserted), `ENABLE + FORCE ROW LEVEL SECURITY`, `NULLIF(current_setting('app.tenant_id', true), '')`, composite `(tenant_id, id)` FKs, `security_invoker = true` views, separate `elephant_queue_broker` role re-fetching entities inside `TenantTx`, and 7 mandatory CI cross-tenant attack tests against real Postgres 16.
4. **Four-Surface Prompt Injection & Secrets Hygiene:** Untrusted data arrives via replies, scraped sites/ATS, enrichment/Cal.diy notes, and Rain skills (`certain`). *Resolution:* Tool-less drafting/classification LLMs, per-call random-nonce `<untrusted>` fences, verbatim quote substring verification on scraped `observations`, `wasmtime` zero-ambient-authority sandbox (10M fuel, 32 MiB RAM, 2s epoch timeout, fresh `Store` per call), SHA-256 MCP tool-schema pinning, `XChaCha20-Poly1305` KMS envelope encryption with AAD binding + `SecretString` `ZeroizeOnDrop`, and Rust pinned-IP SSRF client (`hickory-resolver` + `resolve_to_addrs`).
5. **GDPR Art. 14/17, Opt-In B2B Jurisdictions, EU AI Act Art. 50 & LinkedIn § 8.2:** Cold email to DE/AT/IT/etc. requires opt-in; EEA/UK cold email requires Art. 14 transparency; erasure requires keyed HMAC tombstones; autonomous replies require EU AI Act Art. 50 disclosure; LinkedIn automation violates User Agreement § 8.2 (`certain`). *Resolution:* Enforce Jurisdiction Compliance Gate (opt-in countries blocked by default), Art. 14 template check, keyed-hash erasure tombstones, non-disableable AI disclosure on autonomous replies, Assisted-Manual LinkedIn as zero-risk default + seat-owner signed ToS consent gate before any automated LinkedIn adapter activates, and WORM-checkpointed hash-chained `gtm_audit_log`.

---

## Part 2: Systems-Thinking Deep Protocol (Mode 3)

### 0. Target
Decide the target architecture, runtime topology, clean-room boundaries, vendor/compliance posture, and milestone sequence for transforming Elephant into a self-hosted, Selix-class AI outbound platform with Rain-powered expertise without breaking Vision or burning sender reputation.

### 1. Bound
- **Real purpose (what gets rewarded):** Generate verified Stage-2 qualified B2B pipeline at lower cost-per-SQL and higher security/compliance transparency than stitched SaaS tools (`certain`).
- **Boundary:** One level down = per-prospect COGS (enrichment, LLM tokens, mailbox pods, review seconds) and CI/container reliability. One level up = enterprise GDPR/EU AI Act procurement, Google/Microsoft spam filters, LinkedIn Trust & Safety, and Rain expert supply economics.
- **Actors:** Prospects, Mailbox Providers (Google/Microsoft), LinkedIn Trust & Safety, Rain Skill Experts, Data Vendors, Elephant Sales Operators, Internal Eng/Ops, Competitors (Selix/Clay/Apollo), and the System itself.
- **Horizon:** 12 months execution, tested across 3-month, 1-year, and 3-year sign horizons.

### 2. Behavior Over Time
Four structural dynamics govern the 12-month trajectory unless countered by rules and balancing loops:
- **Overshoot and collapse (Infra complexity):** Launching 13 unphased runtimes causes CI/upgrade toil to overtake feature work (`likely`).
- **Drift to low performance (Approval queue):** High draft velocity compresses review time per draft into 3-second bulk clicks (`likely`).
- **Oscillation with overshoot (Deliverability):** 2-to-4-week sender-reputation lag hides early spam damage until inbox placement crashes (`likely`).
- **Delayed S-curve stuck near zero (Rain marketplace):** Four sequential delays between skill authoring and royalty payouts stall external expert supply until tenant volume matures (`likely`).

### 3. Map (Computed via `scripts/loopmap.py`)

Stocks: Domain Reputation, Clean Durable Memory, Operator Review Attention, Verified Active Tenants, Rain Expert Skill Supply, Engineering Bandwidth.

Computed feedback loops (`scripts/loopmap.py` on 32 causal links -> **10 closed loops: 5 Reinforcing, 5 Balancing**):
- **R1 (reinforcing, 4 delays):** `Rain skill quality -> booked meeting rate -> active paid tenants -> skill royalty pool -> external expert submissions -> Rain skill quality` (Cold-start trap early; compounding moat once tenant volume crosses threshold).
- **B1 (balancing, 6 delays):** `Rain skill quality -> skill adoption density -> template saturation -> booked meeting rate -> active paid tenants -> skill royalty pool -> external expert submissions -> Rain skill quality` (Popular skills saturate buyer inboxes unless diversified).
- **R2 (reinforcing):** `agent draft velocity -> approval queue backlog -> review time per draft -> rubber-stamping rate -> off-target sends -> reply rate -> outbound volume -> agent draft velocity` (Rubber-stamping quality spiral).
- **B2 (balancing):** `approval queue backlog -> review time per draft -> rubber-stamping rate -> approval queue backlog` (Short-term queue relief via careless clicks).
- **R3 (reinforcing):** `attribution visibility -> operator workflow value -> unified stack adoption -> attribution visibility` (Consolidation flywheel).
- **B3 (balancing, 1 delay):** `auto-pause triggers -> outbound volume -> inbox fatigue -> spam complaints -> auto-pause triggers` (Deliverability circuit breaker).
- **R4 (reinforcing, 2 delays):** `domain reputation -> reply rate -> outbound volume -> inbox fatigue -> spam complaints -> domain reputation` (Domain burn spiral).
- **R5 (reinforcing, 1 delay):** `downstream targeting errors -> unverified assumption drift -> durable memory pollution -> downstream targeting errors` (Long-horizon memory corruption).
- **B4 (balancing):** `downstream targeting errors -> verification gate rejections -> durable memory pollution -> downstream targeting errors` (Deterministic verifier defense).
- **B5 (balancing, 1 delay):** `integrated surface complexity -> reliability incidents -> operator workflow value -> unified stack adoption -> integrated surface complexity` (Complexity-incident drag).

### 4. Trap (Meadows & Senge Archetypes)
- **Tragedy of the Commons:** Shared buyer inbox goodwill and top Rain templates degrade as volume scales (R4, B1).
- **Drift to Low Performance:** Cryptographic approval degenerates into blind bulk clicking under queue pressure (B2, R2).
- **Growth and Underinvestment:** Polyglot infrastructure outpaces small-team SRE capacity (B5 overpowering R3).
- **Fixes that Fail:** Raising send volume to offset low replies burns domains 3 weeks later; skipping warmups/CASA creates downstream outages.
- **Seeking the Wrong Goal / Rule Beating:** Measuring raw `BOOKING_CREATED` counts or regex linter passes invites junk meetings and stilted copy.

### 5. War-Game (Actor-Response Model)

| Actor | Goal | What this change costs them | Cheapest move to protect themselves | Our counter-move | Signal they made it |
|---|---|---|---|---|---|
| **Prospects (B2B Buyers)** | Protect inbox & calendar | Attention tax from AI sequences | 1-click mark spam or gateway domain block | Zero `risky`/`guess` sends, verbatim cited evidence, RFC 8058 1-click opt-out | Spam complaints >0.1% or Step-1 unsub spike |
| **Mailbox Providers (Google/MS)** | Stop unsolicited spam & unverified OAuth apps | Abuse triage from cold domains | Silent Spam routing, Postmaster blindness <200/day, CASA Tier 2/3 OAuth wall | Dedicated secondary domains, 14-21d warmup, <=40/day + <=10/hr caps, seed-inbox probes, Internal-Org OAuth + SMTP | Seed-inbox spam >10%, Google "Unverified App" screen, `421`/`550` deferrals |
| **LinkedIn Trust & Safety** | Protect network graph & InMail revenue | Automated invites/DMs | Rotate GraphQL `queryId`s, issue 2FA checkpoints or 7-30d account restrictions | Assisted-Manual zero-risk default; opt-in adapter with seat-owner ToS consent, <=20/day + <=80/wk caps, 72h auto-quarantine | `429`/`999`/checkpoint spikes or account warning banner |
| **Rain Skill Experts** | Maximize royalty income without leaking edge | Publishing playbooks on small early volume | Stay out until scale, or stuff generic prompts with broad triggers to skim attribution | Ship 18+ first-party seed packs first; require counterfactual A/B lift (`p < 0.05`) on Stage-2 SQLs for royalties | <3 external experts earning >$500/mo at day 90, or <15% lift vs baseline |
| **Data Vendors (Apollo/Verifiers)** | Maximize credit burn & contract lock-in | Free-first Tier-0 scraping & global domain cache cut spend | Restrict cross-tenant caching of paid rows in ToS, raise API prices | Keep global `domain_directory` strictly public-web/DNS only; enforce Tier-0 pre-qualification + micro-cent spend caps | API `403` / ToS notice, or blended cost >$120/1,000 qualified contacts |
| **Elephant Operators (Reps)** | Hit pipeline quota with minimal clicks | Reviewing 50+ drafts/day + switching CRM | Bulk-approve in 3 seconds, export CSVs back to HubSpot/Calendly (shadow stack) | Track `review_dwell_ms`, block early bulk-approve, add canary defects, segment approval + 15% deep-audit sampling | Median dwell <10s, bulk-approve >60%, shadow Calendly links in replies |
| **Internal Eng / Ops (Our Side)** | Ship reliable features without 2am outages | Maintaining CF Workers + Rust + Postgres + Cal.diy + CI gates | Skip Semgrep/fuzz/RLS checks or pile up Cal.diy workarounds | Single `gtm-core` Rust binary, strict `SchedulingProvider` trait, pre-built Cal.diy images, mandatory M0 CI gates | Infra/glue >25% of weekly PRs or CI failure rate >30% |
| **Competitors (Selix/Clay/Apollo)** | Protect outbound ARR | Self-hosted compliant CRM + Agent erodes SaaS seat tax | Selix ships public MCP + Trust Center; Apollo/Clay bundle cheaper AI sequencing | Win on self-hosted EU residency, unified CRM + Deal Rooms + Rain skill attribution, zero seat tax | Selix publishes SOC2 Trust Center + MCP; >50% of lost deals cite incumbent bundle |
| **The System (Delays & Capacity)** | Obey queueing & compounding math | Stacked 14d warmup + 4-12w CASA + 12.5w LinkedIn caps + `0.95^50` drift | Starve early volume while corrupting long-horizon memory silently | Warm secondary domains on Day 1, bound agent plans to <=5 verified milestones, 30d TTL on unverified memory | Time-to-first-send >21d, >15% mid-run plan failures, memory contradiction >10% |

### 6. Consequence Cascade (Computed via `scripts/chain.py`)

- **Branch A (Unphased 13-Component Rollout):**
  - Order 1 (`certain`, link 0.90, cum 0.90 -> forecast): Small team splits across 4 languages, 3 datastores, and clean-room AGPL rebuilds simultaneously.
  - Order 2 (`likely`, link 0.80, cum 0.72 -> forecast): Cal.diy Redis TLS/6GB builds, D1-Postgres sync, and CI security gaps consume >50% of engineering time.
  - Order 3 (`likely`, link 0.75, cum 0.54 -> forecast): Reliability drag (B5) overpowers Consolidation Flywheel (R3); pilot reps revert to HubSpot/Calendly.
  - Order 4 (**scenario**, link 0.60, cum 0.32): GTM stalls in pilot purgatory. **Signpost:** By 2027-04-30, <2 live campaigns run 14 straight days without manual infra fixes.
- **Branch B (Domain Burn + Approval Rubber-Stamping):**
  - Order 1 (`likely`, link 0.85, cum 0.85 -> forecast): Agent emits >=30-50 drafts/rep/day onto newly warmed domains.
  - Order 2 (`likely`, link 0.75, cum 0.64 -> forecast): Backlog triggers 3-second bulk clicks (B2) while silent spam complaints exceed 0.1% below Google Postmaster visibility.
  - Order 3 (**scenario**, link 0.70, cum 0.45): Spam placement tanks reply rates; quota pressure accelerates Domain Burn (R4) and Rubber-Stamping (R2).
  - Order 4 (**scenario**, link 0.65, cum 0.29): Secondary domains hit blacklists, freezing outbound 4-8 weeks. **Signpost:** Seed-inbox spam placement >10% OR median review dwell <8s within 30 days of first live sends.
- **Branch C (Rain External Marketplace Premature Launch):**
  - Order 1 (`likely`, link 0.85, cum 0.85 -> forecast): Engineering spends 4-8 weeks on billing/marketplace before external tenant liquidity exists.
  - Order 2 (`likely`, link 0.80, cum 0.68 -> forecast): Top practitioners withhold proprietary playbooks; generic submissions dominate.
  - Order 3 (`likely`, link 0.75, cum 0.51 -> forecast): Rain catalog fails to beat baseline prompts (R1 trapped at zero).
  - Order 4 (**scenario**, link 0.65, cum 0.33): Marketplace becomes maintenance liability. **Signpost:** 90 days post-launch, <3 unaffiliated experts earn >$500/mo or clear `p < 0.05` lift.
- **Long-Horizon Reliability Math (`chain.py --uniform 0.95`):** 10 unverified steps = `0.60` cumulative accuracy; 50 unverified steps = `0.08`. Deterministic verification gates at every milestone are mathematically mandatory.

### 7. Leverage (Meadows Levels 12 Weak to 1 Strong)

| Rank | Meadows Level | Intervention | Cost | Time to Effect | Reversibility |
|---|---|---|---|---|---|
| 1 | **Level 3 (Goals)** | Optimize agent, dashboards, and Rain royalties strictly on **Cost per Stage-2 SQL** and **Zero Domain Burn**, not raw sends or `BOOKING_CREATED`. | Low | 2-4 weeks | Two-way door |
| 2 | **Level 5 (Rules)** | Enforce **M0 Security Gate + Dry-Run Default + Free-First Tier-0 Funnel + Hard Spend Caps + Jurisdiction Opt-In Block + Dwell-Time/Canary Approval Rules**. | Low (saves weeks) | Immediate | Two-way door |
| 3 | **Level 6 (Information Flows)** | Put Glass-Box citations, live per-campaign COGS, seed-inbox placement, and review dwell-time warnings directly on approval and campaign screens. | Low-Med | 1-2 weeks | Two-way door |
| 4 | **Level 8 (Balancing Loops)** | Enforce deterministic pre-send firewall, milestone self-verifiers (B4), 30d memory TTL, 3% bounce / 0.1% complaint auto-pause (B3), and 72h LinkedIn quarantine. | Medium | 2-4 weeks | Two-way door |
| 5 | **Level 10 (Structure)** | Single `gtm-core` Rust binary + one EU Postgres RLS DB (zero external cron, `pgvector` instead of non-EU Vectorize) + strict `SchedulingProvider` trait isolating Cal.diy. | Negative (cuts ops) | Immediate | Two-way door |

**Why higher levels (1-2) lost:** Level 2 (abandoning outbound completely) and Level 1 (dropping the Elephant GTM thesis) forfeit the strategic opportunity before testing whether a glass-box, self-hosted, compliance-first stack outperforms Selix. Levels 3-10 eliminate >80% of failure modes while staying two-way doors.

### 8. Red Team (Premortem, Fixes-that-Fail, Gaming)
- **Internal Premortem (Dec 2027):** Team spent 6 months wrestling Cal.diy Prisma/Redis upgrades and premature Macro custom-query features while Wave 1-7 security gaps lingered; pilot failed to launch. *Mitigation:* M0 gate first, single Rust binary, pre-built isolated Cal.diy images, strict vertical slices.
- **External Premortem (Dec 2027):** First external Gmail tenant hit Google's 12-week CASA verification wall; hurried SMTP sends on un-warmed domains hit blacklists while Selix closed its trust audit gap. *Mitigation:* Internal-Org OAuth + SMTP on Day 1, warm secondary domains immediately, run seed-inbox probes before scaling.
- **Systemic Premortem (Dec 2027):** Approval queue crossed 70 drafts/day; reps bulk-tapped on Slack mobile in 4 seconds; poisoned ICP memory burned $3,800 in credits on non-buyers. *Mitigation:* Block blind mobile bulk-send, track `review_dwell_ms`, inject canary defects, expire unverified memory at 30 days.
- **Fixes-that-Fail:** Adding more mailboxes when reply rates fall worsens domain burn (R4); requiring blind per-email clicks without sampling causes rubber-stamping (B2/R2); bolting on un-isolated Cal.diy trades $99/mo SaaS fees for 10+ hrs/week ops toil.
- **Gaming:** Reps beat SHA-256 approvals via 3-second clicks (counter: dwell time + canaries + sampling); reps/agents game booking counts via unqualified chats (counter: Stage-2 SQL attribution); Rain experts stuff broad triggers or wash-book meetings (counter: counterfactual A/B holdout lift `p < 0.05` on verified paid-tenant Stage-2 SQLs).

### 9. Decision Tree, Signposts, Tripwires & Kill Criterion
- **Next move this week:** Merge Phase 0-3 docs + ADRs -> get Tony's sign-off on Stop-and-Ask gates (SA-1..SA-9) -> execute M0 (fix 3 live regressions + wire CI gates) -> start M1 Rust CRM vertical slice.
- **Time-horizon check:** Phased lean architecture scores positive at 3 months, 1 year, and 3 years (zero sign flip); big-bang scores negative at 3 months and 1 year.
- **Tripwires:**
  - *If* infra/Cal.diy/sync PRs exceed 25% of weekly PRs for 2 weeks before 2027-02-15 -> *then* swap `SchedulingProvider` to Cal.com Platform or direct Google/MS Graph immediately.
  - *If* variable COGS exceeds $120 per 1,000 qualified contacts OR Cost per Stage-2 SQL exceeds $600 by 2027-03-31 -> *then* tighten Tier-0 free pre-filtering and downgrade non-drafting LLM steps.
  - *If* median review dwell drops below 10s OR canary catch rate drops below 70% over 7 days -> *then* throttle draft velocity 50% and enforce deep-audit sampling.
  - *If* seed-inbox spam >10%, bounce >3%, or complaints >0.1% -> *then* auto-pause domain and require root-cause audit before resume.
- **Kill Criterion:** If by **2027-05-31** (after >=60 days of live warmed sending), Elephant GTM has <2 active pilot teams running weekly live campaigns OR Cost per Stage-2 SQL remains >2x the incumbent stack OR any primary brand domain suffers blacklisting, halt standalone GTM expansion and revert to Vision + Deal Rooms + lightweight CRM webhooks.

### 10. Falsifier
This diagnosis is proven wrong if an un-phased big-bang rollout of all 13 services ships by 2027-04-30 with <15% infra PR share, all CI/security/RLS/fuzz gates green, COGS <$80 per 1,000 qualified contacts, >80% approval canary catch rate, zero domain blacklists, and >=10 verified Stage-2 SQL meetings.

### 11. Prediction Ledger (Persisted to `docs/gtm/prediction-ledger.jsonl`)

```text
Ledger
P001  75%  by 2027-02-15  Self-hosted Cal.diy build/TLS/sync/routing issues consume >25% of GTM PRs in first 8 weeks if not strictly isolated behind SchedulingProvider with pre-built images | check: git log PR tags vs total GTM PRs
P002  75%  by 2027-04-30  Under blanket per-email approval at >=30 drafts/rep/day for 30 live days, median review dwell drops <10s OR bulk approvals >60% unless segment+sampling controls are enabled | check: Postgres approval audit log
P003  80%  by 2027-06-30  Within 90 days of external Rain marketplace launch at 5-10% royalty, <3 unaffiliated experts earn >$500/mo or beat baseline prompts at p<0.05 before >=20 active tenants exist | check: M10 A/B skill stats + royalty ledger
P004  70%  by 2027-05-31  Phased Rust GTM core passes all security/RLS/fuzz/load gates and delivers >=10 verified Stage-2 SQL meetings across >=2 pilot teams with zero domain blacklistings | check: CI security suite + M10 funnel + CRM SQL audit
```

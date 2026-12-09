# AGENTS.md: Elephant & Rain Engineering Contract

This repository houses **Elephant** (the sovereign GTM operating system) and **Rain** (the enterprise AI delivery studio). This contract is **Layer 7** of the 7-Layer Verification Pyramid. It stays intentionally minimal so every line carries direct operational weight.

## Core Rule: Push Invariants Downward

Never rely on prose rules in `AGENTS.md` for anything enforced by Layers 1-6.

- When a defect, copy regression, or security failure appears, push the invariant down into the lowest layer that can reject it mechanically: branded refinement types (Layer 1), custom ESLint rules or bundle scans (Layer 2), property/fuzz/mutation tests (Layer 3), Z3/TLA+ formal proofs (Layer 4), runtime invariant assertions and DST simulation (Layer 5), or deterministic agent evals and live stress gates (Layer 6).
- Reserve `AGENTS.md` strictly for judgment calls that mechanical verifiers cannot decide.

## 7-Layer Verification Map

| Layer                        | Purpose                                                                                                                            | Exact Elephant Surfaces & Commands                                                                                                                                                        | Cadence                             |
| :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| **Layer 1: Codebase Shape**  | Make illegal states unrepresentable with branded refinement types, module boundaries, and AST codemods.                            | `packages/core/src/refinements.ts`, `npm run factory:shape`, `scripts/factory/ast-codemod.ts`                                                                                             | Every edit                          |
| **Layer 2: Static Analysis** | Enforce strict typing, custom repository invariants, structural rules, and zero frontend secret leaks.                             | `npm run typecheck`, `npm run lint` (`eslint-plugin-elephant`), `npm run factory:shape`, `npm run factory:bundle-scan`                                                                    | Every commit                        |
| **Layer 3: Testing**         | Verify unit behavior, algebraic properties, fuzz inputs, differential equivalence, golden snapshots, and mutation kill rate.       | `npm test`, `npm run factory:properties` (property/fuzz/differential/golden), `npm run factory:mutate` (AST mutation testing)                                                             | Every PR                            |
| **Layer 4: Formal Methods**  | Exhaustively prove quota, concurrency, distributed lock, tenant isolation, and GDPR erasure properties.                            | `npm run factory:formal` (Z3 SMT-LIB2 proofs in `formal/smt/*.smt2` + TLA+ TLC model checking in `formal/tla/*.tla`)                                                                      | Protocol/policy change & CI         |
| **Layer 5: Runtime**         | Fail loud in production with continuous invariant telemetry, trace IDs, and deterministic simulation testing.                      | `apps/api/src/gtm-embedded/invariants.ts`, `Server-Timing` + `X-Elephant-Trace-Id`, `GET /api/v2/gtm/ops/invariants`, `npm run factory:sim` (FoundationDB-style DST with record & replay) | Always-on + CI                      |
| **Layer 6: Feedback Loop**   | Close inner-loop, pre-merge, AI/agent quality, and live production verification loops.                                             | `npm run factory:fast`, `npm run factory:all`, `npm run factory:evals`, `npm run factory:stress` (live 8-gate production harness)                                                         | Inner loop, pre-merge & post-deploy |
| **Layer 7: Agent Judgment**  | Own only what Layers 1-6 cannot decide: Rain editorial craft, scope boundaries, threat modeling, spec co-evolution, and foresight. | This file (`AGENTS.md`) + `systems-thinking` prediction ledger                                                                                                                            | Before design & before ship         |

## Standard Verification Loops

Run the narrowest loop that proves your change, then graduate to the full pyramid before merging or deploying:

1. **Fast inner loop:** `npm run factory:fast`
   Shape checks, strict typecheck, `eslint-plugin-elephant`, core tests, and deterministic agent evals.
2. **Deterministic AI & agent evals:** `npm run factory:evals` (`node --import tsx scripts/factory/agent-evals.ts [--json]`)
   Tests production `safety-engine.ts`, `voice-and-firewall.ts`, `council-engine.ts`, and `landing-cro.ts` offline with hard quantitative gates:
   - Safety Engine v2: attack detection recall `>= 93%`, benign false-positive block rate `=== 0%`.
   - V3 Outbound Firewall: violation catch recall `>= 91%`, authentic founder pass rate `>= 87%`.
   - Rain Advisory Council: 100% pass across all 5 triads (restatements `<= 50` words, `dissent_count >= 1`, non-empty `minority_report.core_objection` and `verdict_headline`, zero em dashes).
   - Landing CRO 7-Dimension: strong Rain pages `>= 75/100`, weak cliche pages `<= 60/100`, separation gap `>= 20` points.
3. **Full pre-merge pyramid:** `npm run factory:all`
   Runs Layers 1-6 end to end: shape, typecheck, lint, bundle scan, unit/property/mutation tests, Z3 + TLA+ formal checks, DST simulation, and deterministic agent evals.
4. **Live production verification (8-gate harness):** `npm run factory:stress`
   Verifies live frontend bundle hygiene, two-account tenant isolation, quota alerts/429 blocks, Chrome extension ZIP and Voyager chaos drills, kill-switch toggles, tamper-evident backup/restore, audit-chain integrity, and concurrency stress.

## Layer 7: Agent Judgment Contract

Only five responsibilities stay in Layer 7. Do not duplicate Layer 1-6 checks here.

### 1. Rain Soul Editorial Taste, Visual Hierarchy, and Buyer Clarity

- Inspect live Playwright screenshots across desktop and mobile viewports before shipping UI or landing page changes.
- Hold the Rain register: calm typography, clear hierarchy, concrete proof beside CTAs, grounded numbers, and zero generic SaaS cliches or em dashes.
- Confirm that a senior EMEA buyer (VP Engineering, VP RevOps, CFO, or InfoSec) grasps the offer, proof, and next step inside five seconds.

### 2. Scope and Deployment Invariants

- **Never touch `/home/antigravity/mysticalsin/vision`.** All code changes remain strictly inside Elephant.
- **Never touch `apps/api/wrangler.jsonc`** unless explicitly requested by the repository owner for an infrastructure migration.
- **Keep legacy PreSales/Bid removed.** Never reintroduce deprecated Bid or PreSales tabs, routes, schemas, or copy.
- **Preserve pure Elephant and Rain identity.** Every UI surface, outbound draft, council verdict, and landing microsite must carry pure Elephant & Rain branding.

### 3. Threat Modeling Before New External Integrations or Public Routes

- Before writing code for any brand-new external integration, webhook, browser bridge, or public route, complete a brief threat model covering:
  - Trust boundaries between untrusted external content and privileged outbound or mutating actions (prevent the Lethal Trifecta).
  - Tenant ownership enforcement, per-user quotas, SSRF/exfiltration controls, and secret redaction.
  - Human-in-the-loop approval provenance (SHA-256 audit hash) and kill-switch wiring.
- Map each identified threat to a concrete Layer 1-5 check before implementation starts.

### 4. Formal Spec Co-Evolution

- Whenever code modifies a distributed lock, per-user AI/outbound quota, tenant isolation boundary, kill switch, or GDPR erasure flow, update the matching formal spec in the same change:
  - Concurrency and state-machine models: `formal/tla/*.tla`
  - Policy, arithmetic, and isolation proofs: `formal/smt/*.smt2`
- Re-run `npm run factory:formal` and verify zero counterexamples before merging.

### 5. Falsifiable Architecture Predictions (`systems-thinking` Ledger)

- Before major architectural bets, GTM engine changes, or rollout shifts, log falsifiable second-order predictions with explicit confidence scores, timelines, and observable tripwires in the `systems-thinking` ledger.
- Review resolved predictions on subsequent cycles to calibrate judgment and convert recurring surprises into Layer 1-6 guardrails.

## Ratcheting and Hygiene Rules

- **No silent bypasses:** Never suppress lint errors, lower eval thresholds, skip formal proofs, or add `@ts-ignore` / `eslint-disable` to force a green build without fixing the root invariant.
- **Runtime observability by default:** Every new handler in `apps/api/src/gtm-embedded/` must emit `Server-Timing`, propagate `X-Elephant-Trace-Id`, and register critical checks in `apps/api/src/gtm-embedded/invariants.ts` so `GET /api/v2/gtm/ops/invariants` remains authoritative.
- **Seed-preserving bug fixes:** When `npm run factory:sim` or `npm run factory:properties` exposes a failure, save the failing seed or trace as a permanent regression case in Layer 3 or Layer 5.

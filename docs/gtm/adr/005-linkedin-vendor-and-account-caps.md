# ADR 005: LinkedIn Outreach Adapter, Compliance Posture & Per-Account Caps

**Status:** `PROVISIONAL — STOP AND ASK TONY (SA-2) BEFORE ACTIVATING ANY PAID VENDOR`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Users want seamless LinkedIn connection requests and follow-up messages carrying their Cal.diy booking link, plus unified inbox reply capture. However, LinkedIn offers no official public API for automated cold connection requests or 1:1 SDR sequencing, and automated LinkedIn interaction violates LinkedIn User Agreement § 8.2 (carrying real account-restriction and permanent-ban risk). Phase 0 recon also confirmed Tony's `aria-sourcing` (`mbe-branch`) implements both a vendor-agnostic webhook adapter AND a local Chrome MV3 browser bridge (zero server-stored `li_at` cookies).

## Options Considered
1. **Rust `LinkedInProvider` Trait with `DryRunLinkedInProvider` + `AssistedManualLinkedInProvider` as zero-risk default, `VendorApiLinkedInProvider` (Unipile primary / HeyReach alternative, PROVISIONAL) for automated M7 sends once Tony signs SA-2, and optional feature-flagged Aria MV3 browser bridge.**
2. **Official LinkedIn APIs only.** (Cannot send automated connection requests or 1:1 cold DMs.)
3. **Cloud cookie automation enabled by default without consent gate.** (Rejected: unacceptable executive account-ban and third-party cookie-custody liability.)

## Decision
1. **Trait-First Clean Abstraction (`gtm-ports::LinkedInProvider`):**
   - **Default Safe Modes (Zero Cost, Zero ToS Risk):** `DryRunLinkedInProvider` (all non-prod) and `AssistedManualLinkedInProvider` (Elephant drafts personalized note/DM + booking link + Glass-Box citations -> human clicks open-in-LinkedIn & sends -> confirms sent).
   - **Automated Vendor API Mode (PROVISIONAL pending Tony SA-2 + vendor DPA):** Unified REST adapter targeting **Unipile** (`~$5/connected account/mo`, webhook support for accepted invites & inbound DMs, zero `li_at` stored in Elephant Postgres) or **HeyReach** as alternative.
   - **Optional Local MV3 Browser Bridge (Feature-Flagged OFF by default):** Ported cleanly from Tony's owned `aria-sourcing` (`extensions/linkedin-bridge/*`, kept separate from `extensions/elephant-companion`, 5-endpoint Voyager allowlist, zero cookies leaving user device, signed action envelopes).
2. **Mandatory Seat-Owner Consent Gate:** Before any automated LinkedIn adapter activates for a seat, the **seat owner themselves** (never an admin acting silently) must sign an audit-logged acknowledgment of LinkedIn § 8.2 ToS and account-ban risk.
3. **Non-Overridable Warmup & Conservative Caps (Enforced in Postgres via `pg_advisory_xact_lock`):**
   - Days 1-7: `5` invites/day, `10` DMs/day, `20` profile views/day.
   - Days 8-14: `10` invites/day, `20` DMs/day, `40` profile views/day.
   - Days 15-21: `15` invites/day, `30` DMs/day, `60` profile views/day.
   - Day 22+ hard ceiling: `20` invites/day, **`80` invites / rolling 7 days**, `35` DMs/day, `100` profile views/day.
   - Randomized `90s-240s` spacing strictly inside seat owner's business hours. Auto-pause new invites if pending unanswered invites > `500` or rolling acceptance rate < `15%`.
4. **Automatic Restriction Quarantine Circuit Breaker:** Any HTTP `429`, `999`, `403`, `checkpoint`, `challenge`, `account_restricted`, or session invalidation immediately sets `status = 'quarantined'`, cancels active job leases, enforces a **72-hour mandatory cooldown**, logs to `gtm_audit_log`, pages the operator in Slack + UI, and requires explicit human clearance with 50% cap step-back on resume.
5. **Unified Suppression Parity:** Normalize LinkedIn slugs (`linkedin.com/in/<slug>`) in Postgres `suppressions` + keyed-hash erasure tombstones (closing Aria's UI suppression gap).

## Reason
Preserves full M7 LinkedIn functionality (connection requests, DMs with booking links, warmup, caps, restriction auto-pause, unified inbox sync) while preventing unauthorized paid vendor spend and giving Tony full legal control over LinkedIn ToS risk posture.

## What Would Reverse This Decision
- LinkedIn introduces an official licensed outreach/messaging partner API accessible to Elephant (swap directly behind `LinkedInProvider`).
- A chosen third-party vendor suffers widespread LinkedIn enforcement waves or fails InfoSec/DPA review (fall back to Assisted-Manual or local MV3 bridge without touching CRM, sequences, or UI).

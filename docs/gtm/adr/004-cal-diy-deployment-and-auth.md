# ADR 004: Centralized Scheduling — Cal.diy Deployment, Auth & Production Path

**Status:** `PROVISIONAL — STOP AND ASK TONY (SA-3) BEFORE PRODUCTION LAUNCH`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Elephant needs centralized scheduling across Google Calendar/Meet, Microsoft 365/Teams, Zoom, Apple Calendar, CalDAV, and Exchange so every outbound Email and LinkedIn draft carries a real booking link and every booking updates the CRM company, contact, deal, and timeline. `calcom/cal.diy` is 100% MIT-licensed, but Phase 0 & Phase 2 recon uncovered four critical caveats:
1. `cal.diy/README.md:1-5` explicitly warns *"strictly recommended for personal, non-production use"* and strips Teams, Organizations, Workflows, Insights, and SSO/SAML.
2. `cal.diy/apps/api/v2/src/app.module.ts:38` unconditionally appends `?tls=true` to `REDIS_URL` in production, `STRIPE_API_KEY` is hard-required at boot, and building Cal.diy from source requires 6GB + 8GB RAM.
3. `cal.diy/apps/web/app/api/webhook/app-credential/route.ts:64-96` stores decrypted OAuth credentials in plaintext JSON in Cal.diy's Prisma DB and uses a non-constant-time secret comparison, while API v2 OAuth callbacks reject `cal_` API keys and put tokens in `state` query strings.
4. `caldavcalendar` and `exchange*` are Web-only (not exposed in API v2).

## Options Considered
1. **Isolated Self-Hosted Cal.diy Container Stack behind Elephant's `SchedulingProvider` trait + Rust Round-Robin Coordinator (for staging/self-hosted dev), with explicit migration gate to Cal.com Platform before production.**
2. **Commercial Cal.com Platform SaaS behind `SchedulingProvider` trait.** (Eliminates ops/CVE debt and gives native Managed Users + Teams; requires paid vendor approval from Tony.)
3. **Native Rust `SchedulingProvider` over Google Calendar + MS Graph Free/Busy APIs.** (Eliminates Cal.diy + Redis completely; sacrifices Cal.diy's Apple/CalDAV/Exchange/Zoom app store and hosted booking UI.)

## Decision
1. **Never Merge Cal.diy into Elephant's Monorepo:** Abstract ALL scheduling behind `gtm-ports::SchedulingProvider` (`CalDiyAdapter` + `DryRunSchedulingAdapter`, with clean swap path to `CalComPlatformAdapter` or `NativeCalendarAdapter`).
2. **Isolated Staging Deployment (`docker-compose.cal.yml`):**
   - Run pinned pre-built `cal-web` and `cal-api-v2` containers (never build 6GB/8GB Cal.diy images inside Elephant CI) on a **private non-routable subnet** with dedicated `cal_diy` encrypted-at-rest Postgres and native TLS Redis (`--tls-port 6379 --port 0` with internal CA via `NODE_EXTRA_CA_CERTS`, resolving `BullModule`'s `?tls=true` bug without forking Cal.diy). Pass a non-live dummy `STRIPE_API_KEY` and block Cal.diy billing routes.
   - **OAuth Ownership & Credential Isolation:** Block Cal.diy's external OAuth callback routes at ingress. Elephant's Connections Hub (M2) owns all Google/M365/Zoom OAuth flows (PKCE S256 + 256-bit opaque server-side `state`). Elephant pushes minimal calendar/conferencing tokens server-to-server via Cal.diy Credential Sync wrapped behind an internal constant-time HMAC reverse proxy over internal TLS (mitigating `app-credential/route.ts` weaknesses).
   - **External Cron inside `gtm-worker`:** A 60s Rust tick calls Cal.diy's authenticated `POST /api/cron/webhookTriggers` (`CRON_API_KEY`) so `MEETING_STARTED`/`MEETING_ENDED` fire reliably.
3. **Rust Round-Robin & Multi-Calendar Coordinator (`gtm-scheduling`):** Compensates for Cal.diy's stripped Teams by querying `/v2/calendars/busy-times` across pool reps, computing deterministic 3-slot suggestions in prospect IANA timezone, and assigning reps atomically via `pg_advisory_xact_lock(pool_id)`.
4. **Signed Webhook Ingest (`/webhooks/cal`):** Verifies raw-body lowercase hex `X-Cal-Signature-256` in constant time, deduplicates delivery IDs, updates CRM company/contact/deal/activity (`<=500 ms` p95), and pauses active sequences on `BOOKING_CREATED`.
5. **Mandatory Pre-Launch Production ADR Review (SA-3):** Before production launch, Tony decides between (a) staying on isolated Cal.diy with an assigned CVE/patching owner, or (b) moving `SchedulingProvider` to **Cal.com Platform** (recommended for commercial multi-tenant production).

## Reason
Provides immediate Cal.diy scheduling + Google/Teams/Zoom conferencing in staging using pre-built isolated containers while protecting Elephant's monorepo, OAuth security, and team round-robin requirements—and keeping a zero-rewrite migration door open to Cal.com Platform.

## What Would Reverse This Decision
Immediately migrate `SchedulingProvider` to **Cal.com Platform** (or native Rust Google/MS Graph) if ANY trigger fires:
- Cal.diy maintenance/debugging exceeds **4 engineering hours/month** or **>25% of GTM PRs** in the first 8 weeks (Prediction P001).
- Active scheduling seats exceed **50 reps** or **5,000 bookings/month**.
- An enterprise tenant requires API-managed Teams/CalDAV/Exchange or SOC2-backed scheduling SLA.
- Upstream `cal.diy` leaves a High/Critical CVE unpatched for **>90 days**.

# ADR 006: Email Sending, Deliverability, Warmup & Outreach Compliance

**Status:** `ACCEPTED (Jurisdiction Policy SA-6 & Production Live-Send Flip SA-9 require Tony sign-off)`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Vision's production `wrangler.jsonc` sets `MAILER: "disabled"`, transactional email providers ban cold outbound, and cold email suffers severe delayed failure modes (2-week warmup lag, Google Postmaster low-volume blindness <200 sends/day, Google CASA Tier 2/3 OAuth verification wall of 4-12 weeks for external multi-tenant Gmail, and strict EU/CA cold-email opt-in statutes).

## Options Considered
1. **Native Rust multi-mailbox engine (`GmailApiTransport`, `MsGraphTransport`, `SmtpImapTransport`, `DryRunTransport` default) with thread pinning, reply-first polling, DNS/RDAP/RBL + seed-inbox monitoring, dual hourly+daily caps, RFC 8058 unsubscribe, and jurisdiction compliance gate.**
2. **Delegate sending to Smartlead / Instantly external SaaS.** (Rejected: duplicates mailbox ownership, breaks unified reply-first CRM & Glass-Box integrity, adds seat tax.)
3. **Send cold outreach through Cloudflare Email / transactional ESPs.** (Rejected: violates ESP acceptable-use policies and poisons Vision's primary OTP/Deal Room domain.)

## Decision
1. **Multi-Mailbox Pool & Domain Isolation:** Never send cold sequences from the primary Vision brand domain. Require dedicated secondary outbound domains (`>=30 days` RDAP age) with per-thread immutable mailbox pinning (`Message-ID`, `In-Reply-To`, `References`) so follow-ups always originate from the Step-1 mailbox.
2. **Google CASA Phasing Mitigation:** Support Internal-Org Workspace OAuth + SMTP/IMAP (`lettre` + `async-imap`) on Day 1 (0-day delay, $0 CASA cost) while running Google CASA Tier 2/3 certification asynchronously before opening external multi-tenant Gmail OAuth.
3. **Reply-First Two-Phase Heartbeat & `ambiguous` State:** `gtm-worker` polls Gmail `history.list`, MS Graph `delta`, and IMAP `UIDVALIDITY` across all active inboxes BEFORE dispatching outbound sends, enforcing company-wide stop-on-reply (excluding OOO). Unknown post-write network errors record `status = 'ambiguous'` and never auto-retry without Sent-folder reconciliation.
4. **Dual Caps, Warmup & Server-Side Timezone Windows:**
   - 14-day warmup ramp (`5 -> 12 -> 25 -> 35 -> max 45` cold sends/day/mailbox) PLUS hard **hourly cap** (`<=6/hr` warmup, `<=10/hr` steady) serialized via `pg_advisory_xact_lock`.
   - Server-side `chrono-tz` prospect timezone windows (default Mon-Fri 08:30-16:30 local, automatic DST) + `120s-420s` randomized jitter.
5. **Deliverability & Reputation Kill Switches:**
   - `hickory-resolver` pre-flight & 6h DNS checks: MX, SPF (`<=10` DNS lookups), DMARC, DKIM key check, RDAP domain age (`>=30d`), Spamhaus/SURBL/URIBL with explicit public-resolver refusal sentinel handling (`127.255.255.x`).
   - Optional low-volume **seed-inbox placement probes** catching silent spam routing below Google Postmaster's 200/day threshold.
   - Automatic mailbox + campaign pause if rolling 7-day **hard bounce > 3.0%** OR **spam complaint > 0.1%** OR **seed-inbox spam > 10%**.
6. **RFC 8058 One-Click Unsubscribe, GDPR Art. 14/17 & Opt-In Jurisdiction Gate:**
   - Pre-send 256-bit token (SHA-256 stored in `unsubscribe_tokens`) injecting `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` pointing to `/u/:token` (enumeration-safe `200 OK`, instant suppression across Email + LinkedIn).
   - Jurisdiction Compliance Gate blocks opt-in-only B2B countries by default (`DE`, `AT`, `IT`, `GR`, `DK`, `CA` without implied-consent record, UK sole traders) unless explicit opt-in consent or logged legal-basis override exists (pending Tony SA-6).
   - EEA/UK Step-1 emails include GDPR Art. 14 transparency disclosures; CAN-SPAM sends require configured physical postal address; erasure writes keyed HMAC-SHA256 tombstones.
7. **Deterministic Anti-AI-Tell Humanizer & Sourced Personalization Gate:** Runs pre-approval AND inside the send transaction; blocks em dashes, stock AI clichés, unresolved merge tags, foreign URLs/phones, payment asks, prompt leaks, CC/BCC injections, uncited claims (every claim must cite a stored verbatim-verified `observation_id`), and Step-1 copy >140 words. Voice profiles built only from opted-in rep sent mail.

## Reason
Owning the Rust transport, reply-first polling, deliverability checks, and compliance gates eliminates third-party sequencer sprawl and directly beats Selix's DD compliance audit grade.

## What Would Reverse This Decision
- Sustained mailbox-provider API changes or high-volume IP reputation needs making dedicated SMTP relay infrastructure superior (swappable cleanly behind `EmailTransport` trait).

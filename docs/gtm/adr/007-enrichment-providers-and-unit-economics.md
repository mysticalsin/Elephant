# ADR 007: Enrichment Providers, Email Verification & Unit Economics

**Status:** `PROVISIONAL — STOP AND ASK TONY (SA-4) BEFORE SIGNING ANY PAID DATA VENDOR`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Outbound personalization and bounce prevention depend on accurate company firmographics, buying signals, decision-maker contact info, and email deliverability verification. Naive multi-vendor enrichment waterfalls burn `$250-$600` per 1,000 prospects and leak GDPR Art. 14 provenance gaps if third-party brokers hide sources.

## Options Considered
1. **Free-First Tier-0 Pipeline + Pluggable Tier 1-3 Rust Traits (`CompanyEnricher`, `ContactFinder`, `EmailVerifier`) with Dry-Run Stubs and Hard Micro-Cent Spend Caps (Recommended, PROVISIONAL for Tier 1-3 vendor selection).**
2. **All-in-one single data broker (ZoomInfo / Cognism annual contract).** (Rejected: rigid annual lock-in, high cost per contact, single-vendor coverage gaps.)
3. **Clay external enrichment table synced via webhook.** (Rejected: reintroduces fragmented external SaaS stack and $250+/1k credit burn.)

## Decision
1. **Strict Free-First Funnel (Tier 0 — `$0.00` vendor spend, always runs BEFORE paid lookups):**
   - Check `gtm_global.domain_directory` (strictly public-web/DNS/ATS facts only — NEVER store vendor-paid proprietary records in the cross-tenant global cache, respecting data vendor ToS and eliminating cross-tenant side channels).
   - Run Rust `PinnedHttpClient` (`open_web_research` credential-free profile) over company homepage, `robots.txt`, `sitemap.xml`, public ATS feeds (Greenhouse, Lever, Ashby, Workable), RDAP, and MX classification.
   - Compute explainable ICP Fit Score (`0-100`) and wait for **human segment approval** BEFORE spending any paid enrichment credits on disqualified leads.
2. **Pluggable Paid Waterfall Behind Rust Traits (PROVISIONAL pending Tony SA-4 + EU GDPR DPA/Art. 14 provenance check):**
   - **Tier 1 (Primary contact/company discovery):** Apollo.io API (or Prospeo / LeadMagic) — est. `$0.015-$0.025` / contact.
   - **Tier 2 (Miss-only fallback ~30%):** Findymail or FullEnrich — est. `$0.03-$0.05` / matched contact.
   - **Tier 3 (Mandatory pre-send email verification):** MillionVerifier (`~$0.003`/check) on standard MX + BounceBan (`~$0.01`/check) on catch-all gateways (~25%) -> honest 4-state output (`verified | risky | guess | invalid`). Only `verified` auto-queues for email; `risky` routes to LinkedIn or human review; `guess`/`invalid` blocked.
3. **Blended Unit Economics Estimate (1,000 Net-New Qualified Contacts, 35% Tier-0 Cache Hit):**
   - Tier 0 (public/ATS/RDAP): `$0.00` (~`$0.20` compute)
   - Tier 1 (650 uncached): `$13.00 - $16.25`
   - Tier 2 (~200 misses): `$6.00 - $10.00`
   - Tier 3 (1,000 std + 250 catch-all): `$5.50`
   - **Blended Total:** **`$24.50 - $31.75` per 1,000 net-new contacts** (`$5.50 - $8.00` for user-uploaded CSVs needing verification only).
4. **Hard Spend Caps & Provenance:**
   - Postgres `enrichment_budgets` + `tenant_spend_ledger` in `BIGINT` micro-cents (`reserve -> execute -> reconcile/refund`). 80% alerts operator; 100% hard-blocks paid calls and degrades gracefully to Tier 0.
   - Every stored `observation` records `(source_provider, evidence_url, verbatim_quote, confidence, observed_at)` satisfying both Glass-Box citations and GDPR Art. 14 provenance.

## Reason
Free-first pre-qualification cuts wasted enrichment spend by 60-70%, keeping variable COGS well below the `$120`/1,000 tripwire while keeping every paid vendor swappable behind clean Rust traits until Tony signs SA-4.

## What Would Reverse This Decision
- Blended enrichment + verification cost exceeds `$120` per 1,000 qualified contacts or hard bounce rate on `verified` emails exceeds `2%` -> immediately swap the failing provider adapter behind `ContactFinder` / `EmailVerifier`.
- A vendor DPA fails EU GDPR Art. 14 / SCC review -> exclude that vendor permanently.

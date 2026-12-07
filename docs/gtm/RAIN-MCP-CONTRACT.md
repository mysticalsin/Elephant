# Rain Expertise Marketplace — Client & MCP Contract Specification

**Status:** `DRAFT v0.1 — PROVISIONAL FOR REVIEW (Tony, Vincent, Yanez)`  
**Do NOT finalize production billing or legal terms until Tony, Vincent, and Yanez sign off.**  
**Purpose:** Defines the exact protocol between **Elephant** (the GTM execution platform) and **Rain** (*"Your AI is brilliant. Rain makes it an expert."*), so Elephant can implement a complete `RainClient` and local `StubRainServer` testable end-to-end before the Rain platform repository exists.

---

## 1. Transport, Versioning & Authentication

- **Protocol:** JSON-RPC 2.0 over Streamable HTTPS (`POST /mcp/v1` on Rain's endpoint), strictly HTTPS TLS 1.3 on port 443 via Elephant's pinned-IP egress client (`strict_allowlist` profile).
- **Protocol Version Header:** `X-Rain-Contract-Version: 2026-12-01`
- **Authentication:**
  - Tenant-scoped OAuth 2.0 Bearer JWT or mTLS client certificate + signed API key (`Authorization: Bearer rain_live_...` / `rain_stub_...`), stored exclusively in Elephant's KMS-backed envelope-encrypted Connections Vault (`XChaCha20-Poly1305` with tenant AAD).
  - Every request includes `X-Rain-Tenant-Hash: <HMAC-SHA256(tenant_salt, tenant_id)>` so Rain tracks tenant entitlements without requiring raw tenant internal IDs or customer PII.
- **Privacy Guarantee (Mandatory Legal Clause SA-7):**
  - Rain NEVER receives prospect names, emails, LinkedIn URLs, message bodies, company lists, or CRM records.
  - Rain receives ONLY anonymized skill IDs, pinned versions, SHA-256 hashes, channel tags, unit counts, and anonymized outcome buckets (`open | reply | positive_reply | meeting_booked | sql_accepted | deal_won`) plus optional anonymized deal-value buckets for ranking and 5-10% expert royalty calculation.

---

## 2. Skill Artifact Format & Integrity Rules

Every skill returned by Rain is an **immutable, content-addressed package**:

```json
{
  "skill_id": "rain.gtm.saas.ciso-cold-email",
  "version": "1.4.2",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "ed25519_signature": "<base64-signature-over-canonical-manifest-plus-sha256>",
  "signing_key_id": "rain-root-2026-q4",
  "kind": "declarative_markdown | wasm_executable",
  "category": "icp_offer | prospecting | signal_playbook | account_research | email_framework | linkedin_etiquette | objection_handling | vertical_regional | sales_methodology | operator_playbook",
  "author": {
    "expert_id": "exp_01J...",
    "display_name": "Verified GTM Practitioner",
    "verified": true
  },
  "license": {
    "spdx": "LicenseRef-Rain-Commercial-Usage",
    "ip_warranty_attested": true,
    "royalty_bps": 750,
    "pricing_model": "per_1000_drafts | per_meeting | subscription_included",
    "unit_price_microcents": 250000
  },
  "routing_metadata": {
    "channels": ["email", "linkedin"],
    "personas": ["ciso", "vp_security", "head_of_appsec"],
    "industries": ["cybersecurity", "fintech", "saas"],
    "regions": ["US", "UK", "EU"],
    "languages": ["en", "fr"]
  },
  "permissions": {
    "allowed_tools": [],
    "egress_hosts": [],
    "max_wasm_fuel": 5000000,
    "max_wasm_memory_bytes": 16777216
  },
  "payload": {
    "markdown_body": "...",
    "wasm_module_base64": null
  }
}
```

**Fail-Closed Verification Rules in Elephant (`gtm-skills`):**
1. Recompute `SHA-256` over the downloaded payload; reject immediately if it differs from `manifest.sha256` or campaign pin.
2. Verify `ed25519_signature` against Rain's pinned public key set (`signing_key_id`).
3. Run Elephant's static security linter on `markdown_body` (blocks override directives, raw URLs outside allowlist, CC/BCC/recipient directives, and credential prompts).
4. Executable `wasm_executable` packages run strictly inside `wasmtime` with zero ambient capabilities (no FS, no raw sockets, no env vars, fuel cap, 16-32 MiB memory cap, epoch timeout).

---

## 3. JSON-RPC 2.0 / MCP Method Reference

### 3.1 `rain.auth.verify`
Validates tenant credentials and returns active subscription tier, allowed skill categories, and pinned Ed25519 public signing keys.
- **Request:** `{ "jsonrpc": "2.0", "id": 1, "method": "rain.auth.verify", "params": {} }`
- **Response:** `{ "tenant_active": true, "plan": "growth", "royalty_currency": "USD", "public_keys": [{ "kid": "rain-root-2026-q4", "ed25519_pub": "..." }], "revoked_skills": ["rain.compromised.example@1.0.0"] }`

### 3.2 `rain.skills.search`
Searches Rain's marketplace catalog by query, category, channel, vertical, persona, region, and language.
- **Params:**
  ```json
  {
    "query": "enterprise security CISO cold email",
    "categories": ["email_framework", "signal_playbook", "objection_handling"],
    "channels": ["email"],
    "verticals": ["cybersecurity"],
    "personas": ["ciso"],
    "regions": ["EU", "US"],
    "languages": ["en"],
    "limit": 20,
    "cursor": null
  }
  ```
- **Result:** `{ "items": [ /* skill summaries with verified benchmark lift, royalty_bps, sha256, latest_version */ ], "next_cursor": null }`

### 3.3 `rain.skills.fetch`
Fetches a specific immutable `(skill_id, version)` artifact for caching and campaign pinning.
- **Params:** `{ "skill_id": "rain.gtm.saas.ciso-cold-email", "version": "1.4.2", "expected_sha256": "..." }`
- **Result:** Full Skill Artifact object (Section 2). Returns JSON-RPC error `-32004` (`SKILL_REVOKED`) if Rain quarantined the skill for security/IP violation.

### 3.4 `rain.entitlements.check`
Batch-checks whether the tenant is entitled to run a list of pinned skills.
- **Params:** `{ "items": [{ "skill_id": "...", "version": "1.4.2" }] }`
- **Result:**
  ```json
  {
    "results": [
      {
        "skill_id": "...",
        "version": "1.4.2",
        "entitled": true,
        "reason": "subscription_active",
        "kill_switch_revoked": false,
        "valid_until": "2026-12-08T23:00:00Z"
      }
    ]
  }
  ```

### 3.5 `rain.usage.report`
Idempotent batch reporting of metered skill invocations (draft generation and real sent messages) for 5-10% expert royalty settlement.
- **Params:**
  ```json
  {
    "batch_id": "01J...",
    "events": [
      {
        "event_id": "01J...",
        "skill_id": "rain.gtm.saas.ciso-cold-email",
        "version": "1.4.2",
        "sha256": "...",
        "campaign_hash": "<sha256-of-campaign-id>",
        "message_hash": "<sha256-of-message-id>",
        "channel": "email",
        "event_kind": "draft_generated | message_sent",
        "is_real_send": true,
        "attribution_weight": 0.5,
        "occurred_at": "2026-12-07T23:00:00Z"
      }
    ]
  }
  ```
- **Rule:** Dry-run/test events (`is_real_send: false`) are explicitly tagged and NEVER accrue paid expert royalties.
- **Result:** `{ "accepted": 1, "duplicates_ignored": 0, "estimated_royalty_microcents": 125000 }`

### 3.6 `rain.outcomes.report`
Idempotent batch reporting of anonymized downstream GTM outcomes so Rain can rank skills by measured pipeline results and verify counterfactual lift.
- **Params:**
  ```json
  {
    "batch_id": "01J...",
    "outcomes": [
      {
        "outcome_id": "01J...",
        "skill_id": "rain.gtm.saas.ciso-cold-email",
        "version": "1.4.2",
        "experiment_id_hash": "<optional-ab-experiment-hash>",
        "arm": "treatment | control",
        "channel": "email",
        "outcome_type": "reply | positive_reply | meeting_booked | sql_accepted | deal_won | bounce | unsubscribe",
        "attribution_weight": 0.5,
        "deal_value_bucket": "none | under_10k | 10k_50k | 50k_250k | over_250k",
        "occurred_at": "2026-12-14T15:00:00Z"
      }
    ]
  }
  ```
- **Result:** `{ "accepted": 1, "duplicates_ignored": 0 }`

---

## 4. Offline Behavior, Caching & Emergency Revocation

1. **Campaign Version Pinning:** Every campaign pins exact `(skill_id, version, sha256)` rows in Postgres `campaign_skills`. Skills never silently auto-update mid-campaign.
2. **Offline Resilience:** Verified bundles live in Postgres `rain_skill_cache`. Entitlement grants cache for **24 hours** with a **72-hour offline grace window** if Rain is unreachable. Unsent usage and outcome batches buffer in Elephant's transactional outbox (`rain_telemetry_outbox`) and replay idempotently when Rain reconnects.
3. **Emergency Kill Switch:** Whenever `rain.auth.verify` or `rain.entitlements.check` flags `kill_switch_revoked: true` (compromised or IP-infringing skill), Elephant immediately halts any campaign referencing that `(skill_id, version)` and alerts the tenant admin.

---

## 5. Required Commercial & Legal Clauses (Review Items for Tony, Vincent & Yanez)

Before moving this contract from `DRAFT v0.1` to `FINAL v1.0`:
1. **Author IP & Clean-Room Warranty:** Rain must require every contributing expert to warrant original authorship (zero AGPL/GPL/copyrighted text) with takedown SLA.
2. **Royalty Attribution Basis:** Decide whether 5-10% expert royalties settle on (a) metered real sends + platform margin, (b) verified Stage-2 SQL meetings (recommended by Systems-Thinking gaming defense), or (c) hybrid base + outcome bonus, and define multi-skill split weights when 2-3 skills co-author a message.
3. **Counterfactual Lift Bar:** Confirm minimum A/B sample size (`n >= 100` real sends per arm, `p < 0.05` on positive reply or SQL rate) before ranking badges or royalty multipliers apply.
4. **DPA & Data Minimization:** Confirm Rain processes zero prospect PII under this contract (making Rain a non-PII marketplace vendor rather than a GDPR prospect-data subprocessor).
5. **Stub Rain Server Scope:** Elephant ships an in-repo `StubRainServer` implementing all 6 JSON-RPC methods with 10+ original clean-room seed GTM skills (covering all Sellbird-inspired GTM categories: ICP/offer, prospecting, signal playbooks, account research, email frameworks, LinkedIn etiquette, objection handling, vertical/regional, sales methodology) so M4, M6, M7, M8, M9, and M10 run end-to-end without waiting for Rain production hosting.

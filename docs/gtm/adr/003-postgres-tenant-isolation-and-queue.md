# ADR 003: PostgreSQL Database, Mandatory RLS Tenant Isolation & Job Queue

**Status:** `ACCEPTED`  
**Date:** 2026-12-07  
**Deciders:** Architect, Skeptic, Trust (Phase 2 Debate)

## Context
Elephant's Vision product stores video metadata and screening telemetry in Cloudflare D1 (SQLite), while `docs/deployment-record.md:11` confirms Cloudflare Vectorize has no EU jurisdiction option. The GTM core requires multi-tenant CRM isolation, custom typed properties, transactional outboxes, durable agent checkpoints, job queues, and EU vector storage without breaking Vision D1.

## Options Considered
1. **Dedicated EU PostgreSQL 16+ (with `pgvector`, mandatory `FORCE ROW LEVEL SECURITY`, PgBouncer transaction pooling, and `FOR UPDATE SKIP LOCKED` job queues).**
2. **Extend Vision's Cloudflare D1 SQLite database.** (Rejected: no Postgres RLS, no `SKIP LOCKED`, no `pgvector`, couples Vision risk to GTM load.)
3. **Introduce NATS JetStream / Kafka + Redis queues on Day 1.** (Rejected: premature infrastructure complexity before measured throughput requires it.)

## Decision
1. **Strict Separation from Vision D1:** GTM lives in its own PostgreSQL 16+ database (`services/gtm/migrations/` via `sqlx-cli`). Zero cross-DB transactions; Deal Rooms bridge asynchronously via immutable `(vision_deal_room_id, account_domain)` references. All GTM embeddings use EU Postgres `pgvector` (never non-EU Vectorize).
2. **Defense-in-Depth RLS Enforcement:**
   - Split roles: `elephant_migrator` (table owner, migrations only), `elephant_app` (`NOSUPERUSER NOBYPASSRLS NOCREATEDB`, asserted at service boot), `elephant_queue_broker` (`SELECT, UPDATE` on `gtm_jobs` only, zero CRM/secret grants), `elephant_enrichment_writer` (writes `gtm_global.domain_directory` only).
   - Every tenant-scoped table enforces BOTH `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`, composite `(tenant_id, id)` primary/foreign keys, and fail-closed policies:
     `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')`
   - All SQL views require `WITH (security_invoker = true)`. `SECURITY DEFINER` is banned outside an audited `auth_bootstrap` schema.
   - Compile-time Rust guard: `PgPool` is private to `gtm-db`; callers must acquire `TenantTx<'_>` which opens a transaction and calls `set_config('app.tenant_id', $1, true)` (`SET LOCAL`), compatible with PgBouncer `pool_mode = transaction` (`statement_cache_capacity(0)`). Atomic serialization uses `pg_advisory_xact_lock`, never session advisory locks.
3. **Global Non-Tenant Domain Directory Exception:** `gtm_global.domain_directory` stores strictly public firmographic/DNS/ATS fields (zero PII, zero tenant notes, zero timing/hit-count exposure to tenants). Tenant overrides (`custom_name`, tags) stay in RLS-scoped `crm_companies`.
4. **Postgres `SKIP LOCKED` Queue + Transactional Outbox + DLQ:** Jobs, Rain metering telemetry, and webhooks write inside the same `TenantTx` as domain mutations. `elephant_queue_broker` claims `(job_id, tenant_id)` with per-tenant fairness caps, then hands off to `elephant_app` opening a fresh `TenantTx` bound to that exact `tenant_id` and re-fetching all referenced entities under RLS.
5. **7 Blocking Cross-Tenant CI Attack Tests:** Catalog audit (`pg_class`/`pg_policy`/`pg_views`/`pg_roles`), missing-context fail-closed, `max_connections=1` pool-bleed stress (500 interleaved txns with forced rollbacks), cross-tenant IDOR/FK oracle, `ViewQuery` SQLi fuzz, worker tenant-impersonation test, and `domain_directory` side-channel test.

## Reason
PostgreSQL 16+ gives cryptographic-grade structural tenant isolation, EU vector storage, transactional outbox guarantees, and `>=250 jobs/sec` queue throughput in a single operational datastore.

## What Would Reverse This Decision
- Sustained job throughput exceeds **500 jobs/sec** (~43M/day), or queue WAL/autovacuum consumes **>20% of Postgres CPU**, or multi-region active-active fan-out is required -> graduate the queue transport behind Elephant's `JobQueue` trait to **NATS JetStream**.

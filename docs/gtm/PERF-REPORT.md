# Elephant GTM Core — Live PostgreSQL 16 Performance Report

Measured end-to-end against live PostgreSQL 16 (`elephant-gtm-pg`, `FORCE ROW LEVEL SECURITY` enabled on all tenant tables, `elephant_app` `NOSUPERUSER NOBYPASSRLS` + `elephant_queue_broker`) via `cargo test -p gtm-http --test perf_budgets`.

## Environment & Hardware Specification

| Parameter | Value |
| --- | --- |
| Measured At (UTC) | `2026-12-08T12:36:23.610822377+00:00` |
| OS / Arch | `linux / x86_64` |
| CPU | `Intel(R) Xeon(R) CPU @ 2.30GHz` (2 logical cores) |
| Memory | `7.8 GiB` |
| Database | PostgreSQL `16.16` (`127.0.0.1:5439/elephant_gtm`, 42 RLS tables) |
| Bulk Seed Time (10,500 deals) | `900.76 ms` |

## Latency Budgets (Full HTTP + Edge HMAC + RLS Transaction)

| Workload | Samples | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Budget (p95) | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| Single-record CRM read (`GET /v1/gtm/crm/companies/{id}`) | 60 | 3.79 | 5.08 | 11.97 | 16.91 | 16.91 | <= 35 ms | **PASS** |
| 500-row Kanban board read (`GET /v1/gtm/crm/pipelines/{id}/board`) | 30 | 43.39 | 49.19 | 79.60 | 92.73 | 92.73 | <= 85 ms | **PASS** |
| 10,000-deal server aggregates (`v_pipeline_aggregates`) | 30 | 16.99 | 17.48 | 20.40 | 20.44 | 20.44 | <= 120 ms | **PASS** |
| Signed `Cal.diy` webhook ingest (`POST /webhooks/cal`, unique CRM sync) | 25 | 22.13 | 25.01 | 47.21 | 48.72 | 48.72 | <= 500 ms | **PASS** |

## Throughput Budget (`FOR UPDATE SKIP LOCKED` Job Queue)

| Metric | Jobs | Elapsed (ms) | Measured Throughput | Budget | Status |
| --- | ---: | ---: | ---: | ---: | :---: |
| Enqueue (4 concurrent RLS producers -> `gtm.gtm_jobs`) | 480 | 733.29 | **654.6 jobs/sec** | >= 250 jobs/sec | **PASS** |
| Concurrent `SKIP LOCKED` Claim (48 workers via `elephant_queue_broker`) | 480 | 1713.42 | **280.1 jobs/sec** | >= 250 jobs/sec | **PASS** |
| Serial Combined Lifecycle (`enqueue_ms + claim_ms`, 2-stage total) | 480 | 2446.71 | 196.2 jobs/sec (392.4 queue ops/sec) | — | INFO |

## Notes

- Every HTTP latency measurement includes full 13-line Edge HMAC-SHA256 verification, raw body SHA-256 verification, `SET LOCAL app.tenant_id` transaction setup, PostgreSQL 16 RLS policy evaluation, JSON serialization, and transaction commit.
- Every `Cal.diy` webhook sample uses a unique `X-Cal-Delivery-Id` and attendee email so full `X-Cal-Signature-256` verification, idempotency insert, booking upsert, contact/company CRM sync, activity logging, Rain outcome telemetry, and hash-chained audit logging execute on every iteration.
- All timings were captured directly from `std::time::Instant` in `crates/gtm-http/tests/perf_budgets.rs` against live PostgreSQL 16.

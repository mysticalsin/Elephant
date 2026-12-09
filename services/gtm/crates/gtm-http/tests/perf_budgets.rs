// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Live PostgreSQL 16 Performance Budget Verification & Report Generator
//! (`docs/gtm/PERF-REPORT.md`).
//!
//! Measures 5 real end-to-end performance budgets against live PostgreSQL 16
//! (`elephant-gtm-pg`, RLS enforced) with zero mocked timings:
//! 1. Single-record CRM read (`GET /v1/gtm/crm/companies/{id}`) — p95 <= 35 ms
//! 2. 500-row Kanban board read (`GET /v1/gtm/crm/pipelines/{id}/board`) — p95 <= 85 ms
//! 3. 10,000-deal `v_pipeline_aggregates` (`GET /v1/gtm/crm/pipelines/{id}/aggregates`) — p95 <= 120 ms
//! 4. Signed Cal.diy webhook ingest (`POST /webhooks/cal`) — p95 <= 500 ms
//! 5. `SKIP LOCKED` job enqueue + broker claim throughput — >= 250 jobs/sec

use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Instant;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Method, Request, StatusCode, header};
use chrono::Utc;
use gtm_crypto::{EdgeHmacSigner, EnvelopeVault};
use gtm_db::crm::{CompanyRecord, DealRecord, PipelineAggregateRecord, PipelineRecord};
use gtm_db::jobs::{EnqueueJobInput, claim_next_job_broker, enqueue_job};
use gtm_db::{BrokerDb, GtmDb};
use gtm_domain::new_prefixed_id;
use gtm_http::auth::{EdgeSignParams, build_signed_edge_headers};
use gtm_http::build_router;
use gtm_http::routes::webhooks::CalWebhookResponse;
use gtm_http::state::{AppState, AppStateConfig};
use gtm_skills::StubRainServer;
use hmac::{Hmac, Mac as _};
use sha2::Sha256;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tower::ServiceExt as _;

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error + Send + Sync>>;
type HmacSha256 = Hmac<Sha256>;

const DEFAULT_APP_URL: &str =
    "postgres://elephant_app:elephant_app_dev@127.0.0.1:5439/elephant_gtm";
const DEFAULT_BROKER_URL: &str =
    "postgres://elephant_queue_broker:elephant_broker_dev@127.0.0.1:5439/elephant_gtm";

const EDGE_SECRET: &[u8] = b"perf-edge-hmac-secret-32-bytes-minimum!";
const CAL_SECRET: &str = "perf-cal-webhook-secret-key";

const BUDGET_SINGLE_READ_P95_MS: f64 = 35.0;
const BUDGET_KANBAN_500_P95_MS: f64 = 85.0;
const BUDGET_AGG_10K_P95_MS: f64 = 120.0;
const BUDGET_CAL_WEBHOOK_P95_MS: f64 = 500.0;
const BUDGET_JOB_THROUGHPUT_JPS: f64 = 250.0;

#[derive(Debug, Clone)]
struct LatencyStats {
    samples: usize,
    min_ms: f64,
    p50_ms: f64,
    p95_ms: f64,
    p99_ms: f64,
    max_ms: f64,
}

fn compute_latency_stats(raw_samples: &[f64]) -> LatencyStats {
    let mut sorted = raw_samples.to_vec();
    sorted.sort_by(f64::total_cmp);
    if sorted.is_empty() {
        return LatencyStats {
            samples: 0,
            min_ms: 0.0,
            p50_ms: 0.0,
            p95_ms: 0.0,
            p99_ms: 0.0,
            max_ms: 0.0,
        };
    }
    let idx = |pct: f64| -> usize {
        let rank = ((pct / 100.0) * (sorted.len() as f64)).ceil() as usize;
        rank.saturating_sub(1).min(sorted.len() - 1)
    };
    LatencyStats {
        samples: sorted.len(),
        min_ms: sorted[0],
        p50_ms: sorted[idx(50.0)],
        p95_ms: sorted[idx(95.0)],
        p99_ms: sorted[idx(99.0)],
        max_ms: sorted[sorted.len() - 1],
    }
}

fn sign_cal_hmac(secret: &str, raw_body: &[u8]) -> TestResult<String> {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())?;
    mac.update(raw_body);
    Ok(hex::encode(mac.finalize().into_bytes()))
}

async fn signed_get(
    router: &Router,
    signer: &EdgeHmacSigner,
    tenant_id: &str,
    uri: &str,
) -> TestResult<(StatusCode, Vec<u8>)> {
    let (path, query) = uri.split_once('?').unwrap_or((uri, ""));
    let req_id = new_prefixed_id("req");
    let headers = build_signed_edge_headers(
        signer,
        &EdgeSignParams {
            method: "GET",
            path,
            query,
            tenant_id,
            user_id: "usr_perf_bench",
            role: "admin",
            sections_csv: "crm,scheduling",
            principal_type: "user",
            request_id: &req_id,
            timestamp: Utc::now().timestamp(),
        },
        &[],
    )?;
    let mut builder = Request::builder().method(Method::GET).uri(uri);
    for (k, v) in headers {
        builder = builder.header(k, v);
    }
    let resp = router.clone().oneshot(builder.body(Body::empty())?).await?;
    let status = resp.status();
    let body = to_bytes(resp.into_body(), 16 * 1024 * 1024).await?;
    Ok((status, body.to_vec()))
}

async fn signed_post(
    router: &Router,
    signer: &EdgeHmacSigner,
    tenant_id: &str,
    uri: &str,
    payload: &serde_json::Value,
) -> TestResult<(StatusCode, Vec<u8>)> {
    let body = serde_json::to_vec(payload)?;
    let (path, query) = uri.split_once('?').unwrap_or((uri, ""));
    let req_id = new_prefixed_id("req");
    let headers = build_signed_edge_headers(
        signer,
        &EdgeSignParams {
            method: "POST",
            path,
            query,
            tenant_id,
            user_id: "usr_perf_bench",
            role: "admin",
            sections_csv: "crm,scheduling",
            principal_type: "user",
            request_id: &req_id,
            timestamp: Utc::now().timestamp(),
        },
        &body,
    )?;
    let mut builder = Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header(header::CONTENT_TYPE, "application/json");
    for (k, v) in headers {
        builder = builder.header(k, v);
    }
    let resp = router.clone().oneshot(builder.body(Body::from(body))?).await?;
    let status = resp.status();
    let bytes = to_bytes(resp.into_body(), 16 * 1024 * 1024).await?;
    Ok((status, bytes.to_vec()))
}

async fn seed_bulk_deals(
    pool: &sqlx::PgPool,
    tenant_id: &str,
    pipeline_id: &str,
    company_id: &str,
    count: i32,
) -> TestResult {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(tenant_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO gtm.crm_deals (\
            tenant_id, id, pipeline_id, company_id, title, stage, amount_minor, currency, \
            lane_position, owner_user_id, custom_props, revision\
        ) \
        SELECT \
            $1, \
            'dl_perf_' || $2 || '_' || lpad(g::text, 6, '0'), \
            $2, \
            $3, \
            'Perf Benchmark Deal #' || g::text, \
            (ARRAY['new','qualified','demo','proposal','won'])[1 + (g % 5)], \
            (100000 + (g * 137) % 900000)::bigint, \
            CASE WHEN g % 3 = 0 THEN 'EUR' ELSE 'USD' END, \
            'k' || lpad(g::text, 6, '0'), \
            'usr_perf_bench', \
            '{}'::jsonb, \
            1 \
        FROM generate_series(1, $4) AS g",
    )
    .bind(tenant_id)
    .bind(pipeline_id)
    .bind(company_id)
    .bind(count)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

fn read_cpu_model() -> String {
    let Ok(cpuinfo) = fs::read_to_string("/proc/cpuinfo") else {
        return "Linux x86_64/ARM64 VM".to_owned();
    };
    for line in cpuinfo.lines() {
        if let Some((_, val)) = line.split_once("model name\t:") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return trimmed.to_owned();
            }
        }
    }
    "Linux VM".to_owned()
}

fn read_total_ram_gib() -> String {
    let Ok(meminfo) = fs::read_to_string("/proc/meminfo") else {
        return "unknown".to_owned();
    };
    for line in meminfo.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            let kb: f64 = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0);
            if kb > 0.0 {
                return format!("{:.1} GiB", kb / (1024.0 * 1024.0));
            }
        }
    }
    "unknown".to_owned()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn measure_live_postgres_performance_budgets_and_emit_report() -> TestResult {
    let app_url =
        std::env::var("GTM_TEST_DATABASE_URL").unwrap_or_else(|_| DEFAULT_APP_URL.to_owned());
    let broker_url =
        std::env::var("GTM_TEST_BROKER_URL").unwrap_or_else(|_| DEFAULT_BROKER_URL.to_owned());

    let seed_pool = PgPoolOptions::new()
        .max_connections(4)
        .connect_with(PgConnectOptions::from_str(&app_url)?)
        .await?;
    let pg_version: String = sqlx::query_scalar("SHOW server_version")
        .fetch_one(&seed_pool)
        .await?;

    let db = GtmDb::connect(&app_url, 16).await?;
    let broker_db = BrokerDb::connect(&broker_url, 52).await?;

    let signer_for_state = EdgeHmacSigner::new("perf-k1", EDGE_SECRET)?;
    let signer = EdgeHmacSigner::new("perf-k1", EDGE_SECRET)?;

    let vault = EnvelopeVault::new(*EnvelopeVault::generate_kek());
    let rain_stub = Arc::new(StubRainServer::with_random_key());

    let state = AppState::new(AppStateConfig {
        db: db.clone(),
        broker_db: Some(broker_db.clone()),
        enrichment_db: None,
        edge_signer: signer_for_state,
        vault,
        rain_stub,
        cal_webhook_secret: CAL_SECRET.to_owned(),
        slack_signing_secret: "perf-slack-secret".to_owned(),
        email_webhook_secret: "perf-email-webhook-secret".to_owned(),
        gdpr_tombstone_key: [0x33; 32],
        environment: "development".to_owned(),
        live_send_enabled: false,
    });
    let router = build_router(state);

    let tenant_id = format!("tnt_perf_{}", new_prefixed_id("bm"));

    // Seed base company + 2 pipelines (500-deal board pipeline + 10,000-deal aggregate pipeline)
    let (co_status, co_bytes) = signed_post(
        &router,
        &signer,
        &tenant_id,
        "/v1/gtm/crm/companies",
        &serde_json::json!({
            "name": "Perf Benchmark Corp",
            "primary_domain": "perfbench.example",
            "industry": "Software",
            "country_code": "US",
            "fit_score": 88
        }),
    )
    .await?;
    assert_eq!(co_status, StatusCode::CREATED);
    let company: CompanyRecord = serde_json::from_slice(&co_bytes)?;

    let (bp_status, bp_bytes) = signed_post(
        &router,
        &signer,
        &tenant_id,
        "/v1/gtm/crm/pipelines",
        &serde_json::json!({
            "name": "Kanban 500 Board Pipeline",
            "stages": ["new", "qualified", "demo", "proposal", "won"]
        }),
    )
    .await?;
    assert_eq!(bp_status, StatusCode::CREATED);
    let board_pipeline: PipelineRecord = serde_json::from_slice(&bp_bytes)?;

    let (ap_status, ap_bytes) = signed_post(
        &router,
        &signer,
        &tenant_id,
        "/v1/gtm/crm/pipelines",
        &serde_json::json!({
            "name": "Aggregate 10k Pipeline",
            "stages": ["new", "qualified", "demo", "proposal", "won"]
        }),
    )
    .await?;
    assert_eq!(ap_status, StatusCode::CREATED);
    let agg_pipeline: PipelineRecord = serde_json::from_slice(&ap_bytes)?;

    let seed_start = Instant::now();
    seed_bulk_deals(&seed_pool, &tenant_id, &board_pipeline.id, &company.id, 500).await?;
    seed_bulk_deals(&seed_pool, &tenant_id, &agg_pipeline.id, &company.id, 10_000).await?;
    let seed_elapsed_ms = seed_start.elapsed().as_secs_f64() * 1000.0;

    // ------------------------------------------------------------------------
    // Benchmark 1: Single-record CRM read (GET /v1/gtm/crm/companies/{id})
    // ------------------------------------------------------------------------
    let single_uri = format!("/v1/gtm/crm/companies/{}", company.id);
    for _ in 0..5 {
        let (st, _) = signed_get(&router, &signer, &tenant_id, &single_uri).await?;
        assert_eq!(st, StatusCode::OK);
    }
    let mut single_latencies = Vec::with_capacity(60);
    for _ in 0..60 {
        let t0 = Instant::now();
        let (st, bytes) = signed_get(&router, &signer, &tenant_id, &single_uri).await?;
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(st, StatusCode::OK);
        let rec: CompanyRecord = serde_json::from_slice(&bytes)?;
        assert_eq!(rec.id, company.id);
        single_latencies.push(elapsed_ms);
    }
    let single_stats = compute_latency_stats(&single_latencies);

    // ------------------------------------------------------------------------
    // Benchmark 2: 500-row Kanban board read (GET /v1/gtm/crm/pipelines/{id}/board)
    // ------------------------------------------------------------------------
    let board_uri = format!("/v1/gtm/crm/pipelines/{}/board", board_pipeline.id);
    for _ in 0..3 {
        let (st, bytes) = signed_get(&router, &signer, &tenant_id, &board_uri).await?;
        assert_eq!(st, StatusCode::OK);
        let deals: Vec<DealRecord> = serde_json::from_slice(&bytes)?;
        assert_eq!(deals.len(), 500);
    }
    let mut board_latencies = Vec::with_capacity(30);
    for _ in 0..30 {
        let t0 = Instant::now();
        let (st, bytes) = signed_get(&router, &signer, &tenant_id, &board_uri).await?;
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(st, StatusCode::OK);
        let deals: Vec<DealRecord> = serde_json::from_slice(&bytes)?;
        assert_eq!(deals.len(), 500);
        board_latencies.push(elapsed_ms);
    }
    let board_stats = compute_latency_stats(&board_latencies);

    // ------------------------------------------------------------------------
    // Benchmark 3: 10,000-deal server-computed v_pipeline_aggregates
    // ------------------------------------------------------------------------
    let agg_uri = format!("/v1/gtm/crm/pipelines/{}/aggregates", agg_pipeline.id);
    for _ in 0..3 {
        let (st, bytes) = signed_get(&router, &signer, &tenant_id, &agg_uri).await?;
        assert_eq!(st, StatusCode::OK);
        let aggs: Vec<PipelineAggregateRecord> = serde_json::from_slice(&bytes)?;
        let total_deals: i64 = aggs.iter().map(|a| a.deal_count).sum();
        assert_eq!(total_deals, 10_000);
    }
    let mut agg_latencies = Vec::with_capacity(30);
    for _ in 0..30 {
        let t0 = Instant::now();
        let (st, bytes) = signed_get(&router, &signer, &tenant_id, &agg_uri).await?;
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(st, StatusCode::OK);
        let aggs: Vec<PipelineAggregateRecord> = serde_json::from_slice(&bytes)?;
        let total_deals: i64 = aggs.iter().map(|a| a.deal_count).sum();
        assert_eq!(total_deals, 10_000);
        agg_latencies.push(elapsed_ms);
    }
    let agg_stats = compute_latency_stats(&agg_latencies);

    // ------------------------------------------------------------------------
    // Benchmark 4: Signed Cal.diy webhook ingest (unique events, full CRM sync)
    // ------------------------------------------------------------------------
    let mut webhook_latencies = Vec::with_capacity(25);
    for i in 0..25_u32 {
        let uid = format!("perf_cal_{}_{i}", new_prefixed_id("ev"));
        let delivery_id = format!("perf_del_{uid}");
        let raw_body = serde_json::to_vec(&serde_json::json!({
            "triggerEvent": "BOOKING_CREATED",
            "payload": {
                "uid": uid,
                "title": format!("Perf Discovery Call #{i}"),
                "startTime": "2026-12-12T16:00:00Z",
                "endTime": "2026-12-12T16:30:00Z",
                "organizer": { "email": "host@elephant-gtm.example", "name": "Host" },
                "attendees": [{
                    "email": format!("prospect_{i}@perfbench.example"),
                    "name": format!("Prospect {i}")
                }],
                "metadata": { "tenant_id": tenant_id }
            }
        }))?;
        let sig = sign_cal_hmac(CAL_SECRET, &raw_body)?;

        let t0 = Instant::now();
        let req = Request::builder()
            .method(Method::POST)
            .uri("/webhooks/cal")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-cal-signature-256", sig)
            .header("x-cal-delivery-id", delivery_id)
            .body(Body::from(raw_body))?;
        let resp = router.clone().oneshot(req).await?;
        let status = resp.status();
        let bytes = to_bytes(resp.into_body(), 4 * 1024 * 1024).await?;
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(status, StatusCode::OK);
        let parsed: CalWebhookResponse = serde_json::from_slice(&bytes)?;
        assert_eq!(parsed.status, "processed");
        webhook_latencies.push(elapsed_ms);
    }
    let webhook_stats = compute_latency_stats(&webhook_latencies);

    // ------------------------------------------------------------------------
    // Benchmark 5: SKIP LOCKED job enqueue + concurrent broker claim throughput
    // ------------------------------------------------------------------------
    let job_count: usize = 480;
    let producer_count: usize = 4;
    let worker_count: usize = 48;

    // Pre-warm broker pool connections so TCP/SCRAM auth is excluded from steady-state measurements
    let warmup_queue = format!("perf_warmup_{}", new_prefixed_id("wu"));
    let mut warmup_handles = Vec::with_capacity(worker_count);
    for w in 0..worker_count {
        let bdb = broker_db.clone();
        let wq = warmup_queue.clone();
        warmup_handles.push(tokio::spawn(async move {
            let _ = claim_next_job_broker(&bdb, &wq, &format!("warmup-{w}"), 30).await;
        }));
    }
    for wh in warmup_handles {
        let _ = wh.await;
    }

    let perf_queue = format!("perf_q_{}", new_prefixed_id("sk"));
    let jobs_per_producer = job_count / producer_count;

    let t_enqueue_start = Instant::now();
    let mut prod_handles = Vec::with_capacity(producer_count);
    for p in 0..producer_count {
        let db_clone = db.clone();
        let tid = tenant_id.clone();
        let q = perf_queue.clone();
        prod_handles.push(tokio::spawn(async move {
            let mut tx = db_clone
                .begin_tenant(&tid)
                .await
                .map_err(|e| e.to_string())?;
            for j in 0..jobs_per_producer {
                let seq = p * jobs_per_producer + j;
                let _ = enqueue_job(
                    &mut tx,
                    &EnqueueJobInput {
                        queue: q.clone(),
                        payload_json: serde_json::json!({ "seq": seq }),
                        idempotency_key: format!("perf_job_{q}_{seq}"),
                        max_attempts: 3,
                        run_at: None,
                    },
                )
                .await
                .map_err(|e| e.to_string())?;
            }
            tx.commit().await.map_err(|e| e.to_string())?;
            Ok::<usize, String>(jobs_per_producer)
        }));
    }
    let mut total_enqueued: usize = 0;
    for ph in prod_handles {
        total_enqueued += ph
            .await
            .map_err(|e| format!("producer task join error: {e}"))?
            .map_err(|e| format!("producer enqueue error: {e}"))?;
    }
    assert_eq!(total_enqueued, job_count);
    let enqueue_secs = t_enqueue_start.elapsed().as_secs_f64();

    let t_claim_start = Instant::now();
    let mut handles = Vec::with_capacity(worker_count);
    for w in 0..worker_count {
        let bdb = broker_db.clone();
        let q = perf_queue.clone();
        handles.push(tokio::spawn(async move {
            let worker_name = format!("perf-worker-{w}");
            let mut claimed_here: usize = 0;
            loop {
                match claim_next_job_broker(&bdb, &q, &worker_name, 60).await {
                    Ok(Some(_)) => claimed_here += 1,
                    Ok(None) => break,
                    Err(err) => return Err(err.to_string()),
                }
            }
            Ok::<usize, String>(claimed_here)
        }));
    }
    let mut total_claimed: usize = 0;
    for handle in handles {
        let n = handle
            .await
            .map_err(|e| format!("worker task join error: {e}"))?
            .map_err(|e| format!("worker claim error: {e}"))?;
        total_claimed += n;
    }
    let claim_secs = t_claim_start.elapsed().as_secs_f64();
    assert_eq!(total_claimed, job_count);

    // Clean up this synthetic benchmark tenant's mutable rows under RLS so repeated
    // test runs never accumulate stale deals/jobs in the shared dev PostgreSQL instance.
    {
        let mut tx = seed_pool.begin().await?;
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(&tenant_id)
            .execute(&mut *tx)
            .await?;
        for stmt in [
            "DELETE FROM gtm.gtm_jobs WHERE tenant_id = $1",
            "DELETE FROM gtm.crm_deals WHERE tenant_id = $1",
            "DELETE FROM gtm.crm_pipelines WHERE tenant_id = $1",
            "DELETE FROM gtm.crm_activities WHERE tenant_id = $1",
            "DELETE FROM gtm.scheduling_bookings WHERE tenant_id = $1",
            "DELETE FROM gtm.crm_contacts WHERE tenant_id = $1",
            "DELETE FROM gtm.crm_companies WHERE tenant_id = $1",
            "DELETE FROM gtm.rain_telemetry_outbox WHERE tenant_id = $1",
        ] {
            sqlx::query(stmt).bind(&tenant_id).execute(&mut *tx).await?;
        }
        tx.commit().await?;
    }

    let enqueue_jps = (job_count as f64) / enqueue_secs.max(0.000_001);
    let claim_jps = (job_count as f64) / claim_secs.max(0.000_001);
    let combined_secs = (enqueue_secs + claim_secs).max(0.000_001);
    let combined_jps = (job_count as f64) / combined_secs;

    // ------------------------------------------------------------------------
    // Emit REAL measured report to docs/gtm/PERF-REPORT.md
    // ------------------------------------------------------------------------
    let single_pass = single_stats.p95_ms <= BUDGET_SINGLE_READ_P95_MS;
    let board_pass = board_stats.p95_ms <= BUDGET_KANBAN_500_P95_MS;
    let agg_pass = agg_stats.p95_ms <= BUDGET_AGG_10K_P95_MS;
    let webhook_pass = webhook_stats.p95_ms <= BUDGET_CAL_WEBHOOK_P95_MS;
    let enqueue_pass = enqueue_jps >= BUDGET_JOB_THROUGHPUT_JPS;
    let claim_pass = claim_jps >= BUDGET_JOB_THROUGHPUT_JPS;
    let jobs_pass = enqueue_pass && claim_pass;

    let pass_str = |ok: bool| if ok { "PASS" } else { "FAIL" };
    let cpu_cores = std::thread::available_parallelism().map_or(1, std::num::NonZeroUsize::get);
    let cpu_model = read_cpu_model();
    let total_ram = read_total_ram_gib();
    let measured_at = Utc::now().to_rfc3339();

    let mut md = String::with_capacity(4096);
    let _ = writeln!(md, "# Elephant GTM Core — Live PostgreSQL 16 Performance Report");
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "Measured end-to-end against live PostgreSQL 16 (`elephant-gtm-pg`, `FORCE ROW LEVEL SECURITY` enabled on all tenant tables, `elephant_app` `NOSUPERUSER NOBYPASSRLS` + `elephant_queue_broker`) via `cargo test -p gtm-http --test perf_budgets`."
    );
    let _ = writeln!(md);
    let _ = writeln!(md, "## Environment & Hardware Specification");
    let _ = writeln!(md);
    let _ = writeln!(md, "| Parameter | Value |");
    let _ = writeln!(md, "| --- | --- |");
    let _ = writeln!(md, "| Measured At (UTC) | `{measured_at}` |");
    let _ = writeln!(md, "| OS / Arch | `{} / {}` |", std::env::consts::OS, std::env::consts::ARCH);
    let _ = writeln!(md, "| CPU | `{cpu_model}` ({cpu_cores} logical cores) |");
    let _ = writeln!(md, "| Memory | `{total_ram}` |");
    let _ = writeln!(md, "| Database | PostgreSQL `{pg_version}` (`127.0.0.1:5439/elephant_gtm`, 42 RLS tables) |");
    let _ = writeln!(
        md,
        "| Bulk Seed Time (10,500 deals) | `{seed_elapsed_ms:.2} ms` |"
    );
    let _ = writeln!(md);
    let _ = writeln!(md, "## Latency Budgets (Full HTTP + Edge HMAC + RLS Transaction)");
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "| Workload | Samples | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Budget (p95) | Status |"
    );
    let _ = writeln!(
        md,
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |"
    );
    let _ = writeln!(
        md,
        "| Single-record CRM read (`GET /v1/gtm/crm/companies/{{id}}`) | {} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} | <= {:.0} ms | **{}** |",
        single_stats.samples,
        single_stats.min_ms,
        single_stats.p50_ms,
        single_stats.p95_ms,
        single_stats.p99_ms,
        single_stats.max_ms,
        BUDGET_SINGLE_READ_P95_MS,
        pass_str(single_pass),
    );
    let _ = writeln!(
        md,
        "| 500-row Kanban board read (`GET /v1/gtm/crm/pipelines/{{id}}/board`) | {} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} | <= {:.0} ms | **{}** |",
        board_stats.samples,
        board_stats.min_ms,
        board_stats.p50_ms,
        board_stats.p95_ms,
        board_stats.p99_ms,
        board_stats.max_ms,
        BUDGET_KANBAN_500_P95_MS,
        pass_str(board_pass),
    );
    let _ = writeln!(
        md,
        "| 10,000-deal server aggregates (`v_pipeline_aggregates`) | {} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} | <= {:.0} ms | **{}** |",
        agg_stats.samples,
        agg_stats.min_ms,
        agg_stats.p50_ms,
        agg_stats.p95_ms,
        agg_stats.p99_ms,
        agg_stats.max_ms,
        BUDGET_AGG_10K_P95_MS,
        pass_str(agg_pass),
    );
    let _ = writeln!(
        md,
        "| Signed `Cal.diy` webhook ingest (`POST /webhooks/cal`, unique CRM sync) | {} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} | <= {:.0} ms | **{}** |",
        webhook_stats.samples,
        webhook_stats.min_ms,
        webhook_stats.p50_ms,
        webhook_stats.p95_ms,
        webhook_stats.p99_ms,
        webhook_stats.max_ms,
        BUDGET_CAL_WEBHOOK_P95_MS,
        pass_str(webhook_pass),
    );
    let _ = writeln!(md);
    let _ = writeln!(md, "## Throughput Budget (`FOR UPDATE SKIP LOCKED` Job Queue)");
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "| Metric | Jobs | Elapsed (ms) | Measured Throughput | Budget | Status |"
    );
    let _ = writeln!(md, "| --- | ---: | ---: | ---: | ---: | :---: |");
    let _ = writeln!(
        md,
        "| Enqueue ({producer_count} concurrent RLS producers -> `gtm.gtm_jobs`) | {job_count} | {:.2} | **{:.1} jobs/sec** | >= {:.0} jobs/sec | **{}** |",
        enqueue_secs * 1000.0,
        enqueue_jps,
        BUDGET_JOB_THROUGHPUT_JPS,
        pass_str(enqueue_pass),
    );
    let _ = writeln!(
        md,
        "| Concurrent `SKIP LOCKED` Claim ({worker_count} workers via `elephant_queue_broker`) | {job_count} | {:.2} | **{:.1} jobs/sec** | >= {:.0} jobs/sec | **{}** |",
        claim_secs * 1000.0,
        claim_jps,
        BUDGET_JOB_THROUGHPUT_JPS,
        pass_str(claim_pass),
    );
    let _ = writeln!(
        md,
        "| Serial Combined Lifecycle (`enqueue_ms + claim_ms`, 2-stage total) | {job_count} | {:.2} | {:.1} jobs/sec ({:.1} queue ops/sec) | — | INFO |",
        combined_secs * 1000.0,
        combined_jps,
        (2.0 * (job_count as f64)) / combined_secs,
    );
    let _ = writeln!(md);
    let _ = writeln!(md, "## Notes");
    let _ = writeln!(md);
    let _ = writeln!(
        md,
        "- Every HTTP latency measurement includes full 13-line Edge HMAC-SHA256 verification, raw body SHA-256 verification, `SET LOCAL app.tenant_id` transaction setup, PostgreSQL 16 RLS policy evaluation, JSON serialization, and transaction commit."
    );
    let _ = writeln!(
        md,
        "- Every `Cal.diy` webhook sample uses a unique `X-Cal-Delivery-Id` and attendee email so full `X-Cal-Signature-256` verification, idempotency insert, booking upsert, contact/company CRM sync, activity logging, Rain outcome telemetry, and hash-chained audit logging execute on every iteration."
    );
    let _ = writeln!(
        md,
        "- All timings were captured directly from `std::time::Instant` in `crates/gtm-http/tests/perf_budgets.rs` against live PostgreSQL 16."
    );

    let report_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../docs/gtm/PERF-REPORT.md");
    if let Some(parent) = report_path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&report_path, md)?;

    assert!(
        single_pass,
        "single-record CRM read p95 {:.2}ms exceeded budget {:.0}ms",
        single_stats.p95_ms, BUDGET_SINGLE_READ_P95_MS
    );
    assert!(
        board_pass,
        "500-row Kanban board p95 {:.2}ms exceeded budget {:.0}ms",
        board_stats.p95_ms, BUDGET_KANBAN_500_P95_MS
    );
    assert!(
        agg_pass,
        "10k-deal v_pipeline_aggregates p95 {:.2}ms exceeded budget {:.0}ms",
        agg_stats.p95_ms, BUDGET_AGG_10K_P95_MS
    );
    assert!(
        webhook_pass,
        "signed Cal.diy webhook ingest p95 {:.2}ms exceeded budget {:.0}ms",
        webhook_stats.p95_ms, BUDGET_CAL_WEBHOOK_P95_MS
    );
    assert!(
        jobs_pass,
        "SKIP LOCKED queue throughput below budget {BUDGET_JOB_THROUGHPUT_JPS:.0} jobs/sec (enqueue={enqueue_jps:.1} jobs/sec, claim={claim_jps:.1} jobs/sec, combined={combined_jps:.1} jobs/sec)"
    );

    Ok(())
}

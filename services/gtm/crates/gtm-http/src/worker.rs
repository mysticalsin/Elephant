// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Embedded Tokio background worker executing `SKIP LOCKED` jobs claimed via
//! `BrokerDb` (`elephant_queue_broker`) and executed strictly inside tenant RLS
//! transactions (`GtmDb::begin_tenant`).

use std::time::Duration;

use chrono::Utc;
use gtm_crypto::{scrub_secrets, sha256_hex};
use gtm_db::agent::{CreateAgentProposalInput, create_agent_proposal};
use gtm_db::jobs::{
    GtmJobRecord, claim_next_job_broker, complete_job, fail_or_dlq_job, get_funnel_metrics,
};
use gtm_db::skills::{list_unflushed_telemetry, mark_telemetry_flushed};
use gtm_domain::new_prefixed_id;
use gtm_skills::{
    JsonRpcRequest, OutcomeReportEvent, OutcomesReportParams, UsageReportEvent, UsageReportParams,
};
use tokio::sync::watch;

use crate::routes::outreach::execute_outbox_dispatch;
use crate::state::AppState;

/// Queues serviced by the embedded GTM worker in priority order.
pub const WORKER_QUEUES: &[&str] = &[
    "outbox_dispatch",
    "rain_telemetry_flush",
    "daily_proposals",
];

const DEFAULT_LEASE_SECS: i64 = 60;
const DEFAULT_RETRY_DELAY_SECS: i64 = 30;

/// Summary of one [`run_worker_once`] polling cycle across all queues.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkerTickReport {
    pub jobs_processed: usize,
    pub jobs_completed: usize,
    pub jobs_failed: usize,
}

/// Claims up to `max_jobs_per_queue` due jobs per queue using `FOR UPDATE SKIP LOCKED`
/// via `state.broker_db`, executes each strictly inside its owning tenant's RLS
/// transaction, and marks each job completed or requeued/DLQ'd cleanly.
pub async fn run_worker_once(
    state: &AppState,
    worker_id: &str,
    max_jobs_per_queue: usize,
) -> Result<WorkerTickReport, String> {
    let Some(ref broker) = state.broker_db else {
        return Ok(WorkerTickReport::default());
    };

    let mut report = WorkerTickReport::default();
    let cap = max_jobs_per_queue.clamp(1, 500);

    for queue in WORKER_QUEUES {
        for _ in 0..cap {
            let claimed = claim_next_job_broker(broker, queue, worker_id, DEFAULT_LEASE_SECS)
                .await
                .map_err(|e| scrub_secrets(&e.to_string()))?;

            let Some(job) = claimed else {
                break;
            };

            report.jobs_processed += 1;
            match execute_claimed_job(state, &job).await {
                Ok(()) => {
                    let mut tx = state
                        .db
                        .begin_tenant(&job.tenant_id)
                        .await
                        .map_err(|e| scrub_secrets(&e.to_string()))?;
                    let _ = complete_job(&mut tx, &job.id)
                        .await
                        .map_err(|e| scrub_secrets(&e.to_string()))?;
                    tx.commit()
                        .await
                        .map_err(|e| scrub_secrets(&e.to_string()))?;
                    report.jobs_completed += 1;
                }
                Err(err_msg) => {
                    let safe_err = scrub_secrets(&err_msg);
                    tracing::warn!(
                        job_id = %job.id,
                        queue = %job.queue,
                        error = %safe_err,
                        "background job failed; applying retry/DLQ policy"
                    );
                    if let Ok(mut tx) = state.db.begin_tenant(&job.tenant_id).await {
                        let _ =
                            fail_or_dlq_job(&mut tx, &job.id, &safe_err, DEFAULT_RETRY_DELAY_SECS)
                                .await;
                        let _ = tx.commit().await;
                    }
                    report.jobs_failed += 1;
                }
            }
        }
    }

    Ok(report)
}

async fn execute_claimed_job(state: &AppState, job: &GtmJobRecord) -> Result<(), String> {
    match job.queue.as_str() {
        "outbox_dispatch" => {
            let message_id = job
                .payload_json
                .get("message_id")
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "outbox_dispatch job missing `message_id`".to_owned())?;
            let tenant_live_enabled = job
                .payload_json
                .get("tenant_live_enabled")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            let _ = execute_outbox_dispatch(
                state,
                &job.tenant_id,
                "worker:gtm-core",
                "system",
                message_id,
                tenant_live_enabled,
            )
            .await
            .map_err(|e| format!("{}: {}", e.code, e.message))?;
            Ok(())
        }
        "rain_telemetry_flush" => flush_rain_telemetry_for_tenant(state, &job.tenant_id).await,
        "daily_proposals" => generate_daily_proposal_for_tenant(state, &job.tenant_id).await,
        other => Err(format!("unsupported worker queue `{other}`")),
    }
}

async fn flush_rain_telemetry_for_tenant(state: &AppState, tenant_id: &str) -> Result<(), String> {
    let mut tx = state
        .db
        .begin_tenant(tenant_id)
        .await
        .map_err(|e| e.to_string())?;
    let rows = list_unflushed_telemetry(&mut tx, Some(100))
        .await
        .map_err(|e| e.to_string())?;
    if rows.is_empty() {
        tx.commit().await.map_err(|e| e.to_string())?;
        return Ok(());
    }

    let mut usage_events = Vec::new();
    let mut outcome_events = Vec::new();
    let mut ids = Vec::with_capacity(rows.len());

    for row in rows {
        ids.push(row.id.clone());
        if row.event_kind == "usage" {
            usage_events.push(UsageReportEvent {
                event_id: row.id.clone(),
                skill_id: row.skill_id,
                version: row.skill_version,
                sha256: sha256_hex(row.id.as_bytes()),
                campaign_hash: row
                    .payload_json
                    .get("campaign_hash")
                    .and_then(serde_json::Value::as_str)
                    .map_or_else(|| sha256_hex(tenant_id.as_bytes()), ToOwned::to_owned),
                message_hash: row
                    .payload_json
                    .get("message_hash")
                    .and_then(serde_json::Value::as_str)
                    .map_or_else(|| sha256_hex(row.id.as_bytes()), ToOwned::to_owned),
                channel: row.channel,
                event_kind: "message_sent".to_owned(),
                is_real_send: row.is_real_send,
                attribution_weight: 1.0,
                occurred_at: row.created_at,
            });
        } else {
            outcome_events.push(OutcomeReportEvent {
                outcome_id: row.id.clone(),
                skill_id: row.skill_id,
                version: row.skill_version,
                experiment_id_hash: None,
                arm: None,
                channel: row.channel,
                outcome_type: row
                    .outcome_type
                    .unwrap_or_else(|| "meeting_booked".to_owned()),
                attribution_weight: 1.0,
                deal_value_bucket: "mid_market".to_owned(),
                occurred_at: row.created_at,
            });
        }
    }

    if !usage_events.is_empty() {
        let params = serde_json::to_value(UsageReportParams {
            batch_id: new_prefixed_id("wub"),
            events: usage_events,
        })
        .map_err(|e| e.to_string())?;
        let resp = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
            jsonrpc: "2.0".to_owned(),
            id: serde_json::json!(1),
            method: "rain.usage.report".to_owned(),
            params,
        });
        if let Some(err) = resp.error {
            return Err(format!("rain.usage.report rejected: {}", err.message));
        }
    }

    if !outcome_events.is_empty() {
        let params = serde_json::to_value(OutcomesReportParams {
            batch_id: new_prefixed_id("wob"),
            outcomes: outcome_events,
        })
        .map_err(|e| e.to_string())?;
        let resp = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
            jsonrpc: "2.0".to_owned(),
            id: serde_json::json!(2),
            method: "rain.outcomes.report".to_owned(),
            params,
        });
        if let Some(err) = resp.error {
            return Err(format!("rain.outcomes.report rejected: {}", err.message));
        }
    }

    let _ = mark_telemetry_flushed(&mut tx, &ids)
        .await
        .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

async fn generate_daily_proposal_for_tenant(state: &AppState, tenant_id: &str) -> Result<(), String> {
    let mut tx = state
        .db
        .begin_tenant(tenant_id)
        .await
        .map_err(|e| e.to_string())?;
    let funnel = get_funnel_metrics(&mut tx, None)
        .await
        .map_err(|e| e.to_string())?;
    let awaiting_total: i64 = funnel.iter().map(|f| f.awaiting_approval_count).sum();
    let _ = create_agent_proposal(
        &mut tx,
        &CreateAgentProposalInput {
            title: format!("Daily GTM Review ({})", Utc::now().format("%Y-%m-%d")),
            rationale: format!(
                "{awaiting_total} draft(s) currently awaiting human review across {} funnel slice(s).",
                funnel.len()
            ),
            proposed_action_json: serde_json::json!({
                "kind": "review_pending_queue",
                "awaiting_approval_count": awaiting_total,
                "propose_only": true,
            }),
        },
    )
    .await
    .map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok(())
}

/// Spawns a continuous embedded Tokio worker loop polling `SKIP LOCKED` queues until
/// `shutdown` transitions to `true`.
pub fn spawn_worker_loop(
    state: AppState,
    worker_id: String,
    poll_interval: Duration,
    mut shutdown: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(poll_interval.max(Duration::from_millis(50)));
        loop {
            tokio::select! {
                _ = ticker.tick() => {
                    match run_worker_once(&state, &worker_id, 25).await {
                        Ok(report) if report.jobs_processed > 0 => {
                            tracing::info!(
                                worker_id = %worker_id,
                                processed = report.jobs_processed,
                                completed = report.jobs_completed,
                                failed = report.jobs_failed,
                                "worker tick completed"
                            );
                        }
                        Ok(_) => {}
                        Err(err) => {
                            tracing::error!(worker_id = %worker_id, error = %err, "worker tick error");
                        }
                    }
                }
                changed = shutdown.changed() => {
                    if changed.is_err() || *shutdown.borrow() {
                        tracing::info!(worker_id = %worker_id, "worker loop shutting down gracefully");
                        break;
                    }
                }
            }
        }
    })
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M10 Durable `SKIP LOCKED` Job Queue, Dead-Letter Queue, Tamper-Evident
//! Hash-Chained Audit Log, and Real-vs-Simulated Executive Funnel Metrics.

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use gtm_crypto::{
    AUDIT_GENESIS_PREV_HASH, AuditChainEntry, canonicalize_json, compute_audit_entry_hash,
    verify_audit_chain as crypto_verify_audit_chain,
};
use gtm_domain::new_prefixed_id;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::error::DbError;
use crate::pool::{BrokerDb, TenantTx, validate_tenant_id};

const VALID_PRINCIPAL_KINDS: &[&str] = &["user", "agent", "system", "webhook"];

const fn default_max_attempts() -> i32 {
    5
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

// ============================================================================
// Durable SKIP LOCKED Job Queue & Dead-Letter Queue
// ============================================================================

/// Durable background job record (`gtm.gtm_jobs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct GtmJobRecord {
    pub tenant_id: String,
    pub id: String,
    pub queue: String,
    pub payload_json: serde_json::Value,
    pub idempotency_key: String,
    pub status: String,
    pub attempts: i32,
    pub max_attempts: i32,
    pub run_at: DateTime<Utc>,
    pub lease_until: Option<DateTime<Utc>>,
    pub locked_by: Option<String>,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// Input for idempotently enqueueing a durable job.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct EnqueueJobInput {
    pub queue: String,
    pub payload_json: serde_json::Value,
    pub idempotency_key: String,
    #[serde(default = "default_max_attempts")]
    pub max_attempts: i32,
    pub run_at: Option<DateTime<Utc>>,
}

/// Dead-letter queue record (`gtm.gtm_dead_letters`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct DeadLetterRecord {
    pub tenant_id: String,
    pub id: String,
    pub original_job_id: String,
    pub queue: String,
    pub payload_json: serde_json::Value,
    pub error_detail: String,
    pub failed_at: DateTime<Utc>,
}

/// Result of failing a job via [`fail_or_dlq_job`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "outcome", rename_all = "snake_case")]
pub enum FailJobOutcome {
    Requeued {
        job: GtmJobRecord,
    },
    DeadLettered {
        job: GtmJobRecord,
        dead_letter: DeadLetterRecord,
    },
}

/// Idempotently enqueues a job in `gtm.gtm_jobs` via `ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`.
///
/// Returns `Ok(Some(job))` if newly created, or `Ok(None)` if `idempotency_key` already exists.
pub async fn enqueue_job(
    tx: &mut TenantTx<'_>,
    input: &EnqueueJobInput,
) -> Result<Option<GtmJobRecord>, DbError> {
    if input.queue.trim().is_empty() || input.idempotency_key.trim().is_empty() {
        return Err(DbError::Validation(
            "job queue and idempotency_key must not be empty".to_owned(),
        ));
    }
    if input.max_attempts <= 0 || input.max_attempts > 100 {
        return Err(DbError::Validation(
            "max_attempts must be in 1..=100".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("job");

    let row: Option<GtmJobRecord> = sqlx::query_as(
        "INSERT INTO gtm.gtm_jobs (\
            tenant_id, id, queue, payload_json, idempotency_key, max_attempts, run_at\
        ) VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, clock_timestamp())) \
        ON CONFLICT (tenant_id, idempotency_key) DO NOTHING \
        RETURNING tenant_id, id, queue, payload_json, idempotency_key, status, attempts, \
                  max_attempts, run_at, lease_until, locked_by, last_error, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.queue.trim())
    .bind(&input.payload_json)
    .bind(input.idempotency_key.trim())
    .bind(input.max_attempts)
    .bind(input.run_at)
    .fetch_optional(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(row)
}

const CLAIM_JOB_SQL: &str = "\
WITH next_job AS ( \
    SELECT tenant_id, id \
    FROM gtm.gtm_jobs \
    WHERE queue = $1 \
      AND ( \
          (status = 'queued' AND run_at <= clock_timestamp()) \
          OR (status = 'locked' AND lease_until IS NOT NULL AND lease_until <= clock_timestamp()) \
      ) \
    ORDER BY run_at ASC, created_at ASC \
    FOR UPDATE SKIP LOCKED \
    LIMIT 1 \
) \
UPDATE gtm.gtm_jobs j \
SET status = 'locked', \
    locked_by = $2, \
    lease_until = clock_timestamp() + ($3::BIGINT * INTERVAL '1 second'), \
    attempts = j.attempts + 1 \
FROM next_job \
WHERE j.tenant_id = next_job.tenant_id AND j.id = next_job.id \
RETURNING j.tenant_id, j.id, j.queue, j.payload_json, j.idempotency_key, j.status, j.attempts, \
          j.max_attempts, j.run_at, j.lease_until, j.locked_by, j.last_error, j.created_at";

/// Claims the next due job using `FOR UPDATE SKIP LOCKED` on [`BrokerDb`] (`elephant_queue_broker`).
pub async fn claim_next_job_broker(
    broker: &BrokerDb,
    queue: &str,
    worker_id: &str,
    lease_secs: i64,
) -> Result<Option<GtmJobRecord>, DbError> {
    if queue.trim().is_empty() || worker_id.trim().is_empty() {
        return Err(DbError::Validation(
            "queue and worker_id must not be empty".to_owned(),
        ));
    }
    let lease = lease_secs.clamp(5, 3600);

    let row: Option<GtmJobRecord> = sqlx::query_as(CLAIM_JOB_SQL)
        .bind(queue.trim())
        .bind(worker_id.trim())
        .bind(lease)
        .fetch_optional(broker.pool())
        .await?;

    Ok(row)
}

/// Claims the next due job for a specific `tenant_id` using `FOR UPDATE SKIP LOCKED` on
/// [`BrokerDb`] with transaction-local `app.tenant_id` binding.
pub async fn claim_next_job_broker_for_tenant(
    broker: &BrokerDb,
    tenant_id: &str,
    queue: &str,
    worker_id: &str,
    lease_secs: i64,
) -> Result<Option<GtmJobRecord>, DbError> {
    validate_tenant_id(tenant_id)?;
    if queue.trim().is_empty() || worker_id.trim().is_empty() {
        return Err(DbError::Validation(
            "queue and worker_id must not be empty".to_owned(),
        ));
    }
    let lease = lease_secs.clamp(5, 3600);

    let mut tx = broker.pool().begin().await?;
    sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
        .bind(tenant_id)
        .execute(&mut *tx)
        .await?;

    let row: Option<GtmJobRecord> = sqlx::query_as(CLAIM_JOB_SQL)
        .bind(queue.trim())
        .bind(worker_id.trim())
        .bind(lease)
        .fetch_optional(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(row)
}

/// Claims the next due job inside an active tenant transaction (`FOR UPDATE SKIP LOCKED`).
pub async fn claim_next_job(
    tx: &mut TenantTx<'_>,
    queue: &str,
    worker_id: &str,
    lease_secs: i64,
) -> Result<Option<GtmJobRecord>, DbError> {
    if queue.trim().is_empty() || worker_id.trim().is_empty() {
        return Err(DbError::Validation(
            "queue and worker_id must not be empty".to_owned(),
        ));
    }
    let lease = lease_secs.clamp(5, 3600);

    let row: Option<GtmJobRecord> = sqlx::query_as(CLAIM_JOB_SQL)
        .bind(queue.trim())
        .bind(worker_id.trim())
        .bind(lease)
        .fetch_optional(tx.conn())
        .await?;

    Ok(row)
}

/// Marks a job as `completed` inside the owning tenant's RLS transaction.
pub async fn complete_job(
    tx: &mut TenantTx<'_>,
    job_id: &str,
) -> Result<GtmJobRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<GtmJobRecord> = sqlx::query_as(
        "UPDATE gtm.gtm_jobs \
         SET status = 'completed', lease_until = NULL \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, queue, payload_json, idempotency_key, status, attempts, \
                   max_attempts, run_at, lease_until, locked_by, last_error, created_at",
    )
    .bind(&tenant_id)
    .bind(job_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("job `{job_id}` not found")))
}

/// Records a job execution failure: requeues with `retry_delay_secs` backoff while
/// `attempts < max_attempts`, or transitions to `failed` and inserts into
/// `gtm.gtm_dead_letters` once `attempts >= max_attempts`.
pub async fn fail_or_dlq_job(
    tx: &mut TenantTx<'_>,
    job_id: &str,
    error_detail: &str,
    retry_delay_secs: i64,
) -> Result<FailJobOutcome, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let existing: Option<GtmJobRecord> = sqlx::query_as(
        "SELECT tenant_id, id, queue, payload_json, idempotency_key, status, attempts, \
                max_attempts, run_at, lease_until, locked_by, last_error, created_at \
         FROM gtm.gtm_jobs \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(job_id)
    .fetch_optional(tx.conn())
    .await?;

    let job = existing.ok_or_else(|| DbError::NotFound(format!("job `{job_id}` not found")))?;

    if job.attempts >= job.max_attempts {
        let failed_job: GtmJobRecord = sqlx::query_as(
            "UPDATE gtm.gtm_jobs \
             SET status = 'failed', last_error = $3, lease_until = NULL \
             WHERE tenant_id = $1 AND id = $2 \
             RETURNING tenant_id, id, queue, payload_json, idempotency_key, status, attempts, \
                       max_attempts, run_at, lease_until, locked_by, last_error, created_at",
        )
        .bind(&tenant_id)
        .bind(&job.id)
        .bind(error_detail.trim())
        .fetch_one(tx.conn())
        .await?;

        let dlq_id = new_prefixed_id("dlq");
        let dead_letter: DeadLetterRecord = sqlx::query_as(
            "INSERT INTO gtm.gtm_dead_letters (\
                tenant_id, id, original_job_id, queue, payload_json, error_detail\
            ) VALUES ($1, $2, $3, $4, $5, $6) \
            RETURNING tenant_id, id, original_job_id, queue, payload_json, error_detail, failed_at",
        )
        .bind(&tenant_id)
        .bind(&dlq_id)
        .bind(&job.id)
        .bind(&job.queue)
        .bind(&job.payload_json)
        .bind(error_detail.trim())
        .fetch_one(tx.conn())
        .await?;

        Ok(FailJobOutcome::DeadLettered {
            job: failed_job,
            dead_letter,
        })
    } else {
        let delay = retry_delay_secs.clamp(0, 86_400);
        let requeued: GtmJobRecord = sqlx::query_as(
            "UPDATE gtm.gtm_jobs \
             SET status = 'queued', \
                 last_error = $3, \
                 lease_until = NULL, \
                 locked_by = NULL, \
                 run_at = clock_timestamp() + ($4::BIGINT * INTERVAL '1 second') \
             WHERE tenant_id = $1 AND id = $2 \
             RETURNING tenant_id, id, queue, payload_json, idempotency_key, status, attempts, \
                       max_attempts, run_at, lease_until, locked_by, last_error, created_at",
        )
        .bind(&tenant_id)
        .bind(&job.id)
        .bind(error_detail.trim())
        .bind(delay)
        .fetch_one(tx.conn())
        .await?;

        Ok(FailJobOutcome::Requeued { job: requeued })
    }
}

// ============================================================================
// Tamper-Evident Hash-Chained Audit Log (`gtm.gtm_audit_log`)
// ============================================================================

/// Append-only hash-chained audit log record (`gtm.gtm_audit_log`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AuditLogRecord {
    pub tenant_id: String,
    pub seq: i64,
    pub id: String,
    pub actor_id: String,
    pub principal_kind: String,
    pub action: String,
    pub target_type: String,
    pub target_id: String,
    pub metadata_json: serde_json::Value,
    pub prev_hash: String,
    pub entry_hash: String,
    pub occurred_at: DateTime<Utc>,
}

/// Input for appending a tamper-evident audit entry.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AppendAuditLogInput {
    pub actor_id: String,
    pub principal_kind: String,
    pub action: String,
    pub target_type: String,
    pub target_id: String,
    #[serde(default = "default_json_object")]
    pub metadata_json: serde_json::Value,
}

/// Verification summary returned by [`verify_audit_chain`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AuditChainVerification {
    pub tenant_id: String,
    pub verified: bool,
    pub entry_count: usize,
    pub head_seq: i64,
    pub head_hash: String,
}

/// Serializes writes per tenant via `pg_advisory_xact_lock`, computes the deterministic
/// SHA-256 chain hash from the tenant's previous `entry_hash` (or genesis), and appends
/// an immutable row to `gtm.gtm_audit_log`.
pub async fn append_audit_log(
    tx: &mut TenantTx<'_>,
    input: &AppendAuditLogInput,
) -> Result<AuditLogRecord, DbError> {
    if !VALID_PRINCIPAL_KINDS.contains(&input.principal_kind.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid principal_kind `{}`",
            input.principal_kind
        )));
    }
    if input.actor_id.trim().is_empty()
        || input.action.trim().is_empty()
        || input.target_type.trim().is_empty()
        || input.target_id.trim().is_empty()
    {
        return Err(DbError::Validation(
            "actor_id, action, target_type, and target_id must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let lock_key = format!("audit_head:{tenant_id}");
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(tx.conn())
        .await?;

    let head: Option<(i64, String)> = sqlx::query_as(
        "SELECT seq, entry_hash \
         FROM gtm.gtm_audit_log \
         WHERE tenant_id = $1 \
         ORDER BY seq DESC \
         LIMIT 1",
    )
    .bind(&tenant_id)
    .fetch_optional(tx.conn())
    .await?;

    let (next_seq, prev_hash) = match head {
        Some((seq, hash)) => (
            seq.checked_add(1)
                .ok_or_else(|| DbError::Conflict("audit log sequence overflow".to_owned()))?,
            hash,
        ),
        None => (1_i64, AUDIT_GENESIS_PREV_HASH.to_owned()),
    };

    let actor_id = input.actor_id.trim();
    let action = input.action.trim();
    let target_type = input.target_type.trim();
    let target_id = input.target_id.trim();
    let canonical_meta = canonicalize_json(&input.metadata_json)?;

    let entry_hash = compute_audit_entry_hash(
        &prev_hash,
        &tenant_id,
        next_seq,
        actor_id,
        &input.principal_kind,
        action,
        target_type,
        target_id,
        &canonical_meta,
    );

    let id = new_prefixed_id("aud");
    let rec: AuditLogRecord = sqlx::query_as(
        "INSERT INTO gtm.gtm_audit_log (\
            tenant_id, seq, id, actor_id, principal_kind, action, target_type, target_id, \
            metadata_json, prev_hash, entry_hash\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
        RETURNING tenant_id, seq, id, actor_id, principal_kind, action, target_type, target_id, \
                  metadata_json, prev_hash, entry_hash, occurred_at",
    )
    .bind(&tenant_id)
    .bind(next_seq)
    .bind(&id)
    .bind(actor_id)
    .bind(&input.principal_kind)
    .bind(action)
    .bind(target_type)
    .bind(target_id)
    .bind(&input.metadata_json)
    .bind(&prev_hash)
    .bind(&entry_hash)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists audit log entries for the current tenant starting after `after_seq`, ordered by `seq ASC`.
pub async fn list_audit_log(
    tx: &mut TenantTx<'_>,
    after_seq: i64,
    limit: Option<i64>,
) -> Result<Vec<AuditLogRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(100).clamp(1, 1000);

    let rows: Vec<AuditLogRecord> = sqlx::query_as(
        "SELECT tenant_id, seq, id, actor_id, principal_kind, action, target_type, target_id, \
                metadata_json, prev_hash, entry_hash, occurred_at \
         FROM gtm.gtm_audit_log \
         WHERE tenant_id = $1 AND seq > $2 \
         ORDER BY seq ASC \
         LIMIT $3",
    )
    .bind(&tenant_id)
    .bind(after_seq)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Walks EVERY audit log row for the current tenant in `seq ASC` order and cryptographically
/// verifies sequence continuity, `prev_hash` linkage from genesis, and recomputed `entry_hash`.
pub async fn verify_audit_chain(
    tx: &mut TenantTx<'_>,
) -> Result<AuditChainVerification, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<AuditLogRecord> = sqlx::query_as(
        "SELECT tenant_id, seq, id, actor_id, principal_kind, action, target_type, target_id, \
                metadata_json, prev_hash, entry_hash, occurred_at \
         FROM gtm.gtm_audit_log \
         WHERE tenant_id = $1 \
         ORDER BY seq ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    if let Some(first) = rows.first()
        && first.seq != 1
    {
        return Err(DbError::Crypto(gtm_crypto::CryptoError::AuditChainBroken {
            index: 0,
            reason: "audit chain must start at sequence 1",
        }));
    }

    let mut entries = Vec::with_capacity(rows.len());
    for row in &rows {
        let canonical_meta_json = canonicalize_json(&row.metadata_json)?;
        entries.push(AuditChainEntry {
            tenant_id: row.tenant_id.clone(),
            seq: row.seq,
            actor_id: row.actor_id.clone(),
            principal_kind: row.principal_kind.clone(),
            action: row.action.clone(),
            target_type: row.target_type.clone(),
            target_id: row.target_id.clone(),
            canonical_meta_json,
            prev_hash: row.prev_hash.clone(),
            entry_hash: row.entry_hash.clone(),
        });
    }

    crypto_verify_audit_chain(&entries, AUDIT_GENESIS_PREV_HASH)?;

    let (head_seq, head_hash) = rows.last().map_or_else(
        || (0_i64, AUDIT_GENESIS_PREV_HASH.to_owned()),
        |last| (last.seq, last.entry_hash.clone()),
    );

    Ok(AuditChainVerification {
        tenant_id,
        verified: true,
        entry_count: rows.len(),
        head_seq,
        head_hash,
    })
}

// ============================================================================
// Real vs. Simulated Executive Funnel Metrics (`gtm.v_funnel_real_vs_simulated`)
// ============================================================================

/// Executive funnel metrics record read from `gtm.v_funnel_real_vs_simulated` (`security_invoker = true`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct FunnelMetricRecord {
    pub tenant_id: String,
    pub campaign_id: String,
    pub channel: String,
    pub real_sent_count: i64,
    pub simulated_sent_count: i64,
    pub awaiting_approval_count: i64,
    pub avg_review_dwell_ms: i64,
}

/// Reads real-vs-simulated funnel metrics from `gtm.v_funnel_real_vs_simulated`.
pub async fn get_funnel_metrics(
    tx: &mut TenantTx<'_>,
    campaign_id: Option<&str>,
) -> Result<Vec<FunnelMetricRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<FunnelMetricRecord> = if let Some(cid) = campaign_id {
        sqlx::query_as(
            "SELECT tenant_id, campaign_id, channel, real_sent_count, simulated_sent_count, \
                    awaiting_approval_count, avg_review_dwell_ms \
             FROM gtm.v_funnel_real_vs_simulated \
             WHERE tenant_id = $1 AND campaign_id = $2 \
             ORDER BY channel ASC",
        )
        .bind(&tenant_id)
        .bind(cid)
        .fetch_all(tx.conn())
        .await?
    } else {
        sqlx::query_as(
            "SELECT tenant_id, campaign_id, channel, real_sent_count, simulated_sent_count, \
                    awaiting_approval_count, avg_review_dwell_ms \
             FROM gtm.v_funnel_real_vs_simulated \
             WHERE tenant_id = $1 \
             ORDER BY campaign_id ASC, channel ASC",
        )
        .bind(&tenant_id)
        .fetch_all(tx.conn())
        .await?
    };

    Ok(rows)
}

/// Deal summary row used to attribute stage-2 SQLs and closed-won revenue in analytics.
#[derive(Debug, Clone, PartialEq, Eq, FromRow)]
pub struct AnalyticsDealSummary {
    pub id: String,
    pub primary_contact_id: Option<String>,
    pub company_id: Option<String>,
    pub stage: String,
    pub amount_minor: i64,
}

/// Real tenant-scoped inbox, scheduling, and CRM deal outcomes queried from PostgreSQL
/// to populate Executive ROI [`gtm_domain::SendFactRecord`] metrics.
#[derive(Debug, Clone, Default)]
pub struct AnalyticsOutcomeSignals {
    /// Contacts with at least one `gtm.inbox_threads` row where `latest_intent = 'interested'`.
    pub positive_reply_contacts: HashSet<String>,
    /// Contacts with at least one `gtm.scheduling_bookings` row where `status <> 'cancelled'`.
    pub meeting_booked_contacts: HashSet<String>,
    /// Companies with at least one `gtm.scheduling_bookings` row where `status <> 'cancelled'`.
    pub meeting_booked_companies: HashSet<String>,
    /// Deals in `sql`, `proposal`, or `won` stages for this tenant.
    pub sql_or_won_deals: Vec<AnalyticsDealSummary>,
}

/// Loads real tenant-scoped positive reply, booking, SQL, and closed-won deal facts
/// from PostgreSQL under RLS for Executive ROI computation.
pub async fn get_analytics_outcome_signals(
    tx: &mut TenantTx<'_>,
) -> Result<AnalyticsOutcomeSignals, DbError> {
    let tenant_id = tx.tenant_id().to_owned();

    let positive_contacts: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT contact_id \
         FROM gtm.inbox_threads \
         WHERE tenant_id = $1 \
           AND contact_id IS NOT NULL \
           AND latest_intent = 'interested'",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    let booking_pairs: Vec<(Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT contact_id, company_id \
         FROM gtm.scheduling_bookings \
         WHERE tenant_id = $1 \
           AND status <> 'cancelled'",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    let mut meeting_booked_contacts = HashSet::new();
    let mut meeting_booked_companies = HashSet::new();
    for (contact_id, company_id) in booking_pairs {
        if let Some(cid) = contact_id {
            meeting_booked_contacts.insert(cid);
        }
        if let Some(comp_id) = company_id {
            meeting_booked_companies.insert(comp_id);
        }
    }

    let sql_or_won_deals: Vec<AnalyticsDealSummary> = sqlx::query_as(
        "SELECT id, primary_contact_id, company_id, stage, amount_minor \
         FROM gtm.crm_deals \
         WHERE tenant_id = $1 \
           AND stage IN ('sql', 'proposal', 'won') \
         ORDER BY created_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(AnalyticsOutcomeSignals {
        positive_reply_contacts: positive_contacts.into_iter().collect(),
        meeting_booked_contacts,
        meeting_booked_companies,
        sql_or_won_deals,
    })
}

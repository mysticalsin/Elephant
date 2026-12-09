// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M4 Rain Expertise Marketplace repository: cached pinned skills, kill-switch revocation,
//! A/B skill experiments, and real-vs-simulated royalty telemetry outbox.

use chrono::{DateTime, Utc};
use gtm_domain::new_prefixed_id;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::error::DbError;
use crate::pool::TenantTx;

const VALID_SKILL_SOURCES: &[&str] = &["rain", "uploaded", "builtin", "mcp"];
const VALID_SKILL_KINDS: &[&str] = &["declarative_markdown", "wasm_executable"];
const VALID_EXPERIMENT_STATUSES: &[&str] = &[
    "running",
    "winner_control",
    "winner_treatment",
    "paused",
];
const VALID_TELEMETRY_KINDS: &[&str] = &["usage", "outcome"];

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

const fn default_true() -> bool {
    true
}

const fn default_min_sample() -> i32 {
    100
}

/// Cached pinned skill record (`gtm.rain_skill_cache`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct CachedSkillRecord {
    pub tenant_id: String,
    pub id: String,
    pub source: String,
    pub skill_id: String,
    pub version: String,
    pub sha256: String,
    pub ed25519_signature: String,
    pub kind: String,
    pub category: String,
    pub author_name: String,
    pub royalty_bps: i32,
    pub routing_json: serde_json::Value,
    pub permissions_json: serde_json::Value,
    pub markdown_body: String,
    pub wasm_b64: Option<String>,
    pub entitled: bool,
    pub kill_switch_revoked: bool,
    pub cached_at: DateTime<Utc>,
}

/// Input for caching or updating a version-pinned skill.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertCachedSkillInput {
    pub source: String,
    pub skill_id: String,
    pub version: String,
    pub sha256: String,
    #[serde(default)]
    pub ed25519_signature: String,
    pub kind: String,
    pub category: String,
    #[serde(default)]
    pub author_name: String,
    #[serde(default)]
    pub royalty_bps: i32,
    #[serde(default = "default_json_object")]
    pub routing_json: serde_json::Value,
    #[serde(default = "default_json_object")]
    pub permissions_json: serde_json::Value,
    #[serde(default)]
    pub markdown_body: String,
    pub wasm_b64: Option<String>,
    #[serde(default = "default_true")]
    pub entitled: bool,
}

/// Skill A/B experiment record (`gtm.skill_experiments`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct SkillExperimentRecord {
    pub tenant_id: String,
    pub id: String,
    pub name: String,
    pub segment_key: String,
    pub control_skill_id: String,
    pub control_version: String,
    pub treatment_skill_id: String,
    pub treatment_version: String,
    pub min_sample_per_arm: i32,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

/// Input for creating a skill A/B experiment.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateExperimentInput {
    pub name: String,
    pub segment_key: String,
    pub control_skill_id: String,
    pub control_version: String,
    pub treatment_skill_id: String,
    pub treatment_version: String,
    #[serde(default = "default_min_sample")]
    pub min_sample_per_arm: i32,
}

/// Rain usage/outcome telemetry outbox record (`gtm.rain_telemetry_outbox`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct RainTelemetryRecord {
    pub tenant_id: String,
    pub id: String,
    pub event_kind: String,
    pub skill_id: String,
    pub skill_version: String,
    pub channel: String,
    pub is_real_send: bool,
    pub outcome_type: Option<String>,
    pub royalty_microcents: i64,
    pub payload_json: serde_json::Value,
    pub flushed_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// Input for enqueueing Rain royalty/usage telemetry.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct EnqueueTelemetryInput {
    pub event_kind: String,
    pub skill_id: String,
    pub skill_version: String,
    pub channel: String,
    pub is_real_send: bool,
    pub outcome_type: Option<String>,
    pub royalty_microcents: i64,
    #[serde(default = "default_json_object")]
    pub payload_json: serde_json::Value,
}

/// Aggregated Rain royalty summary strictly separating real sends from dry-run simulations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct RainRoyaltySummary {
    pub skill_id: String,
    pub skill_version: String,
    pub real_send_events: i64,
    pub real_royalty_microcents: i64,
    pub simulated_events: i64,
    pub simulated_royalty_microcents: i64,
}

/// Caches or updates a version-pinned skill in `gtm.rain_skill_cache`.
pub async fn upsert_cached_skill(
    tx: &mut TenantTx<'_>,
    input: &UpsertCachedSkillInput,
) -> Result<CachedSkillRecord, DbError> {
    if !VALID_SKILL_SOURCES.contains(&input.source.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid skill source `{}`",
            input.source
        )));
    }
    if !VALID_SKILL_KINDS.contains(&input.kind.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid skill kind `{}`",
            input.kind
        )));
    }
    if input.skill_id.trim().is_empty()
        || input.version.trim().is_empty()
        || input.sha256.trim().is_empty()
        || input.category.trim().is_empty()
    {
        return Err(DbError::Validation(
            "skill_id, version, sha256, and category must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("skl");

    let rec: CachedSkillRecord = sqlx::query_as(
        "INSERT INTO gtm.rain_skill_cache (\
            tenant_id, id, source, skill_id, version, sha256, ed25519_signature, kind, \
            category, author_name, royalty_bps, routing_json, permissions_json, \
            markdown_body, wasm_b64, entitled\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) \
        ON CONFLICT (tenant_id, skill_id, version) DO UPDATE SET \
            source = EXCLUDED.source, \
            sha256 = EXCLUDED.sha256, \
            ed25519_signature = EXCLUDED.ed25519_signature, \
            kind = EXCLUDED.kind, \
            category = EXCLUDED.category, \
            author_name = EXCLUDED.author_name, \
            royalty_bps = EXCLUDED.royalty_bps, \
            routing_json = EXCLUDED.routing_json, \
            permissions_json = EXCLUDED.permissions_json, \
            markdown_body = EXCLUDED.markdown_body, \
            wasm_b64 = EXCLUDED.wasm_b64, \
            entitled = EXCLUDED.entitled, \
            cached_at = NOW() \
        RETURNING tenant_id, id, source, skill_id, version, sha256, ed25519_signature, kind, \
                  category, author_name, royalty_bps, routing_json, permissions_json, \
                  markdown_body, wasm_b64, entitled, kill_switch_revoked, cached_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.source)
    .bind(input.skill_id.trim())
    .bind(input.version.trim())
    .bind(input.sha256.trim())
    .bind(input.ed25519_signature.trim())
    .bind(&input.kind)
    .bind(input.category.trim())
    .bind(input.author_name.trim())
    .bind(input.royalty_bps)
    .bind(&input.routing_json)
    .bind(&input.permissions_json)
    .bind(&input.markdown_body)
    .bind(input.wasm_b64.as_deref())
    .bind(input.entitled)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists cached skills for the current tenant.
pub async fn list_cached_skills(
    tx: &mut TenantTx<'_>,
    category: Option<&str>,
    include_revoked: bool,
) -> Result<Vec<CachedSkillRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<CachedSkillRecord> = sqlx::query_as(
        "SELECT tenant_id, id, source, skill_id, version, sha256, ed25519_signature, kind, \
                category, author_name, royalty_bps, routing_json, permissions_json, \
                markdown_body, wasm_b64, entitled, kill_switch_revoked, cached_at \
         FROM gtm.rain_skill_cache \
         WHERE tenant_id = $1 \
           AND ($2::TEXT IS NULL OR category = $2) \
           AND ($3 OR kill_switch_revoked = FALSE) \
         ORDER BY skill_id ASC, version DESC",
    )
    .bind(&tenant_id)
    .bind(category)
    .bind(include_revoked)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Retrieves a specific version-pinned skill.
pub async fn get_cached_skill(
    tx: &mut TenantTx<'_>,
    skill_id: &str,
    version: &str,
) -> Result<CachedSkillRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<CachedSkillRecord> = sqlx::query_as(
        "SELECT tenant_id, id, source, skill_id, version, sha256, ed25519_signature, kind, \
                category, author_name, royalty_bps, routing_json, permissions_json, \
                markdown_body, wasm_b64, entitled, kill_switch_revoked, cached_at \
         FROM gtm.rain_skill_cache \
         WHERE tenant_id = $1 AND skill_id = $2 AND version = $3",
    )
    .bind(&tenant_id)
    .bind(skill_id)
    .bind(version)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("skill `{skill_id}@{version}` not found")))
}

/// Trips the kill switch for a cached skill (specific version or all cached versions),
/// setting `kill_switch_revoked = TRUE` and `entitled = FALSE`.
pub async fn revoke_skill_kill_switch(
    tx: &mut TenantTx<'_>,
    skill_id: &str,
    version: Option<&str>,
) -> Result<u64, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let res = sqlx::query(
        "UPDATE gtm.rain_skill_cache \
         SET kill_switch_revoked = TRUE, entitled = FALSE \
         WHERE tenant_id = $1 AND skill_id = $2 AND ($3::TEXT IS NULL OR version = $3)",
    )
    .bind(&tenant_id)
    .bind(skill_id)
    .bind(version)
    .execute(tx.conn())
    .await?;

    Ok(res.rows_affected())
}

/// Creates a skill A/B experiment.
pub async fn create_experiment(
    tx: &mut TenantTx<'_>,
    input: &CreateExperimentInput,
) -> Result<SkillExperimentRecord, DbError> {
    if input.name.trim().is_empty()
        || input.segment_key.trim().is_empty()
        || input.control_skill_id.trim().is_empty()
        || input.treatment_skill_id.trim().is_empty()
    {
        return Err(DbError::Validation(
            "experiment name, segment_key, and arm skill IDs must not be empty".to_owned(),
        ));
    }
    if input.min_sample_per_arm <= 0 {
        return Err(DbError::Validation(
            "min_sample_per_arm must be positive".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("exp");

    let rec: SkillExperimentRecord = sqlx::query_as(
        "INSERT INTO gtm.skill_experiments (\
            tenant_id, id, name, segment_key, control_skill_id, control_version, \
            treatment_skill_id, treatment_version, min_sample_per_arm\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
        RETURNING tenant_id, id, name, segment_key, control_skill_id, control_version, \
                  treatment_skill_id, treatment_version, min_sample_per_arm, status, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.name.trim())
    .bind(input.segment_key.trim())
    .bind(input.control_skill_id.trim())
    .bind(input.control_version.trim())
    .bind(input.treatment_skill_id.trim())
    .bind(input.treatment_version.trim())
    .bind(input.min_sample_per_arm)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists skill A/B experiments for the current tenant.
pub async fn list_experiments(
    tx: &mut TenantTx<'_>,
    status: Option<&str>,
) -> Result<Vec<SkillExperimentRecord>, DbError> {
    if let Some(st) = status
        && !VALID_EXPERIMENT_STATUSES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid experiment status `{st}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<SkillExperimentRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, segment_key, control_skill_id, control_version, \
                treatment_skill_id, treatment_version, min_sample_per_arm, status, created_at \
         FROM gtm.skill_experiments \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR status = $2) \
         ORDER BY created_at DESC, id DESC",
    )
    .bind(&tenant_id)
    .bind(status)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Updates the status of a skill experiment.
pub async fn update_experiment_status(
    tx: &mut TenantTx<'_>,
    experiment_id: &str,
    status: &str,
) -> Result<SkillExperimentRecord, DbError> {
    if !VALID_EXPERIMENT_STATUSES.contains(&status) {
        return Err(DbError::Validation(format!(
            "invalid experiment status `{status}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<SkillExperimentRecord> = sqlx::query_as(
        "UPDATE gtm.skill_experiments \
         SET status = $3 \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, name, segment_key, control_skill_id, control_version, \
                   treatment_skill_id, treatment_version, min_sample_per_arm, status, created_at",
    )
    .bind(&tenant_id)
    .bind(experiment_id)
    .bind(status)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("skill experiment `{experiment_id}` not found")))
}

/// Enqueues a Rain skill usage or outcome telemetry event.
pub async fn enqueue_rain_telemetry(
    tx: &mut TenantTx<'_>,
    input: &EnqueueTelemetryInput,
) -> Result<RainTelemetryRecord, DbError> {
    if !VALID_TELEMETRY_KINDS.contains(&input.event_kind.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid telemetry event_kind `{}`",
            input.event_kind
        )));
    }
    if input.royalty_microcents < 0 {
        return Err(DbError::Validation(
            "royalty_microcents must be non-negative".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("rtm");

    let rec: RainTelemetryRecord = sqlx::query_as(
        "INSERT INTO gtm.rain_telemetry_outbox (\
            tenant_id, id, event_kind, skill_id, skill_version, channel, is_real_send, \
            outcome_type, royalty_microcents, payload_json\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) \
        RETURNING tenant_id, id, event_kind, skill_id, skill_version, channel, is_real_send, \
                  outcome_type, royalty_microcents, payload_json, flushed_at, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.event_kind)
    .bind(input.skill_id.trim())
    .bind(input.skill_version.trim())
    .bind(input.channel.trim())
    .bind(input.is_real_send)
    .bind(input.outcome_type.as_deref())
    .bind(input.royalty_microcents)
    .bind(&input.payload_json)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists unflushed Rain telemetry rows ordered FIFO for batched Rain API export.
pub async fn list_unflushed_telemetry(
    tx: &mut TenantTx<'_>,
    limit: Option<i64>,
) -> Result<Vec<RainTelemetryRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(100).clamp(1, 500);

    let rows: Vec<RainTelemetryRecord> = sqlx::query_as(
        "SELECT tenant_id, id, event_kind, skill_id, skill_version, channel, is_real_send, \
                outcome_type, royalty_microcents, payload_json, flushed_at, created_at \
         FROM gtm.rain_telemetry_outbox \
         WHERE tenant_id = $1 AND flushed_at IS NULL \
         ORDER BY created_at ASC, id ASC \
         LIMIT $2",
    )
    .bind(&tenant_id)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Marks a batch of Rain telemetry rows as flushed.
pub async fn mark_telemetry_flushed(
    tx: &mut TenantTx<'_>,
    ids: &[String],
) -> Result<u64, DbError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let tenant_id = tx.tenant_id().to_owned();
    let res = sqlx::query(
        "UPDATE gtm.rain_telemetry_outbox \
         SET flushed_at = NOW() \
         WHERE tenant_id = $1 AND id = ANY($2) AND flushed_at IS NULL",
    )
    .bind(&tenant_id)
    .bind(ids)
    .execute(tx.conn())
    .await?;

    Ok(res.rows_affected())
}

/// Summarizes Rain skill royalties strictly separating real sends (`is_real_send = TRUE`)
/// from dry-run / simulated sends (`is_real_send = FALSE`).
pub async fn summarize_rain_royalties(
    tx: &mut TenantTx<'_>,
) -> Result<Vec<RainRoyaltySummary>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<RainRoyaltySummary> = sqlx::query_as(
        "SELECT \
            skill_id, \
            skill_version, \
            COUNT(*) FILTER (WHERE is_real_send = TRUE)::BIGINT AS real_send_events, \
            COALESCE(SUM(royalty_microcents) FILTER (WHERE is_real_send = TRUE), 0)::BIGINT AS real_royalty_microcents, \
            COUNT(*) FILTER (WHERE is_real_send = FALSE)::BIGINT AS simulated_events, \
            COALESCE(SUM(royalty_microcents) FILTER (WHERE is_real_send = FALSE), 0)::BIGINT AS simulated_royalty_microcents \
         FROM gtm.rain_telemetry_outbox \
         WHERE tenant_id = $1 \
         GROUP BY skill_id, skill_version \
         ORDER BY real_royalty_microcents DESC, skill_id ASC, skill_version ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

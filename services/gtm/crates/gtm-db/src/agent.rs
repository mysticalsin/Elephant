// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M9 Selix-class Long-Horizon Agent + Beacon M4/M9 repository:
//! agent runs, OTel-normalized trace events, review-gated self-improving memory candidates
//! (trace -> candidate -> approve/reject/supersede -> promote to `SKILL.md`),
//! structured security findings & lethal-trifecta send gate, proposals, and RLS-enforced MCP API keys.

use chrono::{DateTime, Duration, Utc};
use gtm_crypto::sha256_hex;
use gtm_domain::new_prefixed_id;
use rand::RngCore as _;
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::error::DbError;
use crate::pool::{TenantTx, validate_tenant_id};

const VALID_SURFACES: &[&str] = &["elephant_chat", "slack", "mcp"];
const VALID_RUN_STATES: &[&str] = &[
    "briefing",
    "clarifying",
    "planning",
    "executing",
    "verifying",
    "awaiting_approval",
    "running",
    "paused",
    "completed",
];
const VALID_TRACE_FIDELITY: &[&str] = &["observed", "inferred"];
const VALID_TRACE_RISK_CLASSES: &[&str] = &[
    "none",
    "untrusted_input",
    "sensitive_access",
    "consequential_action",
];
const VALID_TRACE_STATUSES: &[&str] = &["ok", "error", "denied", "quarantined"];
const VALID_CANDIDATE_KINDS: &[&str] = &[
    "icp",
    "exclusion",
    "winning_angle",
    "flop_angle",
    "voice_rule",
    "objection_playbook",
    "workflow",
    "gotcha",
];
const VALID_MEMORY_ENTRY_KINDS: &[&str] = &[
    "icp",
    "exclusion",
    "winning_angle",
    "flop_angle",
    "voice_rule",
    "objection_playbook",
];
const VALID_CANDIDATE_STATES: &[&str] = &["candidate", "approved", "rejected", "superseded"];
const VALID_FINDING_SEVERITIES: &[&str] = &["low", "medium", "high", "critical"];
const VALID_FINDING_RISK_CLASSES: &[&str] = &[
    "untrusted_input",
    "sensitive_access",
    "consequential_action",
    "lethal_trifecta",
];
const VALID_FINDING_DISPOSITIONS: &[&str] = &["open", "acknowledged", "dismissed", "enforced"];
const VALID_PROPOSAL_STATUSES: &[&str] = &["pending", "approved", "dismissed"];

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

fn default_json_array() -> serde_json::Value {
    serde_json::json!([])
}

fn default_run_state() -> String {
    "planning".to_owned()
}

fn default_fidelity() -> String {
    "observed".to_owned()
}

fn default_collection_surface() -> String {
    "gtm_core".to_owned()
}

fn default_risk_none() -> String {
    "none".to_owned()
}

fn default_status_ok() -> String {
    "ok".to_owned()
}

const fn default_memory_confidence() -> f32 {
    0.85
}

const fn default_memory_ttl_days() -> i64 {
    30
}

// ============================================================================
// Agent Runs
// ============================================================================

/// Long-horizon agent run record (`gtm.agent_runs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AgentRunRecord {
    pub tenant_id: String,
    pub id: String,
    pub surface: String,
    pub brief_text: String,
    pub state: String,
    pub campaign_id: Option<String>,
    pub plan_steps_json: serde_json::Value,
    pub verifier_report_json: serde_json::Value,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input for creating an agent run.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateAgentRunInput {
    pub surface: String,
    pub brief_text: String,
    #[serde(default = "default_run_state")]
    pub state: String,
    pub campaign_id: Option<String>,
    #[serde(default = "default_json_array")]
    pub plan_steps_json: serde_json::Value,
    pub created_by: String,
}

/// Creates a new long-horizon agent run.
pub async fn create_agent_run(
    tx: &mut TenantTx<'_>,
    input: &CreateAgentRunInput,
) -> Result<AgentRunRecord, DbError> {
    if !VALID_SURFACES.contains(&input.surface.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid agent surface `{}`",
            input.surface
        )));
    }
    if !VALID_RUN_STATES.contains(&input.state.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid agent run state `{}`",
            input.state
        )));
    }
    if input.brief_text.trim().is_empty() || input.created_by.trim().is_empty() {
        return Err(DbError::Validation(
            "brief_text and created_by must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("run");

    let rec: AgentRunRecord = sqlx::query_as(
        "INSERT INTO gtm.agent_runs (\
            tenant_id, id, surface, brief_text, state, campaign_id, plan_steps_json, created_by\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) \
        RETURNING tenant_id, id, surface, brief_text, state, campaign_id, plan_steps_json, \
                  verifier_report_json, created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.surface)
    .bind(input.brief_text.trim())
    .bind(&input.state)
    .bind(input.campaign_id.as_deref())
    .bind(&input.plan_steps_json)
    .bind(input.created_by.trim())
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Fetches a single agent run by ID.
pub async fn get_agent_run(tx: &mut TenantTx<'_>, run_id: &str) -> Result<AgentRunRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<AgentRunRecord> = sqlx::query_as(
        "SELECT tenant_id, id, surface, brief_text, state, campaign_id, plan_steps_json, \
                verifier_report_json, created_by, created_at, updated_at \
         FROM gtm.agent_runs \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(run_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("agent run `{run_id}` not found")))
}

/// Lists agent runs for the current tenant, optionally filtered by state.
pub async fn list_agent_runs(
    tx: &mut TenantTx<'_>,
    state: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<AgentRunRecord>, DbError> {
    if let Some(st) = state
        && !VALID_RUN_STATES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid agent run state `{st}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<AgentRunRecord> = sqlx::query_as(
        "SELECT tenant_id, id, surface, brief_text, state, campaign_id, plan_steps_json, \
                verifier_report_json, created_by, created_at, updated_at \
         FROM gtm.agent_runs \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR state = $2) \
         ORDER BY created_at DESC, id DESC \
         LIMIT $3",
    )
    .bind(&tenant_id)
    .bind(state)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Updates an agent run's state and optionally its plan steps, verifier report, or campaign ID.
pub async fn update_agent_run_state(
    tx: &mut TenantTx<'_>,
    run_id: &str,
    state: &str,
    plan_steps_json: Option<&serde_json::Value>,
    verifier_report_json: Option<&serde_json::Value>,
    campaign_id: Option<&str>,
) -> Result<AgentRunRecord, DbError> {
    if !VALID_RUN_STATES.contains(&state) {
        return Err(DbError::Validation(format!(
            "invalid agent run state `{state}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<AgentRunRecord> = sqlx::query_as(
        "UPDATE gtm.agent_runs \
         SET state = $3, \
             plan_steps_json = COALESCE($4, plan_steps_json), \
             verifier_report_json = COALESCE($5, verifier_report_json), \
             campaign_id = COALESCE($6, campaign_id), \
             updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, surface, brief_text, state, campaign_id, plan_steps_json, \
                   verifier_report_json, created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(run_id)
    .bind(state)
    .bind(plan_steps_json)
    .bind(verifier_report_json)
    .bind(campaign_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("agent run `{run_id}` not found")))
}

// ============================================================================
// OTel-Normalized Agent Trace Events (Beacon-inspired Lenses)
// ============================================================================

/// OTel-normalized agent trace event record (`gtm.agent_trace_events`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AgentTraceEventRecord {
    pub tenant_id: String,
    pub id: String,
    pub run_id: String,
    pub prompt_id: String,
    pub seq: i32,
    pub event_action: String,
    pub event_fidelity: String,
    pub collection_surface: String,
    pub risk_class: String,
    pub skill_id: Option<String>,
    pub skill_version: Option<String>,
    pub mcp_server: Option<String>,
    pub mcp_tool: Option<String>,
    pub model_name: Option<String>,
    pub token_input: i32,
    pub token_output: i32,
    pub cost_microcents: i64,
    pub status: String,
    pub payload_json: serde_json::Value,
    pub payload_sha256: String,
    pub truncated: bool,
    pub occurred_at: DateTime<Utc>,
}

/// Input for recording an OTel-normalized trace event.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordTraceEventInput {
    pub run_id: String,
    #[serde(default)]
    pub prompt_id: String,
    pub seq: Option<i32>,
    pub event_action: String,
    #[serde(default = "default_fidelity")]
    pub event_fidelity: String,
    #[serde(default = "default_collection_surface")]
    pub collection_surface: String,
    #[serde(default = "default_risk_none")]
    pub risk_class: String,
    pub skill_id: Option<String>,
    pub skill_version: Option<String>,
    pub mcp_server: Option<String>,
    pub mcp_tool: Option<String>,
    pub model_name: Option<String>,
    #[serde(default)]
    pub token_input: i32,
    #[serde(default)]
    pub token_output: i32,
    #[serde(default)]
    pub cost_microcents: i64,
    #[serde(default = "default_status_ok")]
    pub status: String,
    #[serde(default = "default_json_object")]
    pub payload_json: serde_json::Value,
    #[serde(default)]
    pub truncated: bool,
}

/// Records a trace event for an agent run, computing `payload_sha256` and monotonically
/// assigning `seq` if not explicitly supplied.
pub async fn record_trace_event(
    tx: &mut TenantTx<'_>,
    input: &RecordTraceEventInput,
) -> Result<AgentTraceEventRecord, DbError> {
    if !VALID_TRACE_FIDELITY.contains(&input.event_fidelity.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid event_fidelity `{}`",
            input.event_fidelity
        )));
    }
    if !VALID_TRACE_RISK_CLASSES.contains(&input.risk_class.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid trace risk_class `{}`",
            input.risk_class
        )));
    }
    if !VALID_TRACE_STATUSES.contains(&input.status.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid trace status `{}`",
            input.status
        )));
    }
    if input.event_action.trim().is_empty() {
        return Err(DbError::Validation(
            "event_action must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let seq = if let Some(explicit) = input.seq {
        explicit
    } else {
        let next: i32 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(seq), 0) + 1 \
             FROM gtm.agent_trace_events \
             WHERE tenant_id = $1 AND run_id = $2",
        )
        .bind(&tenant_id)
        .bind(&input.run_id)
        .fetch_one(tx.conn())
        .await?;
        next
    };

    let canonical_payload = gtm_crypto::canonicalize_json(&input.payload_json)?;
    let payload_sha256 = sha256_hex(canonical_payload.as_bytes());
    let id = new_prefixed_id("trc");

    let rec: AgentTraceEventRecord = sqlx::query_as(
        "INSERT INTO gtm.agent_trace_events (\
            tenant_id, id, run_id, prompt_id, seq, event_action, event_fidelity, \
            collection_surface, risk_class, skill_id, skill_version, mcp_server, mcp_tool, \
            model_name, token_input, token_output, cost_microcents, status, payload_json, \
            payload_sha256, truncated\
        ) VALUES (\
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21\
        ) \
        RETURNING tenant_id, id, run_id, prompt_id, seq, event_action, event_fidelity, \
                  collection_surface, risk_class, skill_id, skill_version, mcp_server, mcp_tool, \
                  model_name, token_input, token_output, cost_microcents, status, payload_json, \
                  payload_sha256, truncated, occurred_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.run_id)
    .bind(input.prompt_id.trim())
    .bind(seq)
    .bind(input.event_action.trim())
    .bind(&input.event_fidelity)
    .bind(input.collection_surface.trim())
    .bind(&input.risk_class)
    .bind(input.skill_id.as_deref())
    .bind(input.skill_version.as_deref())
    .bind(input.mcp_server.as_deref())
    .bind(input.mcp_tool.as_deref())
    .bind(input.model_name.as_deref())
    .bind(input.token_input)
    .bind(input.token_output)
    .bind(input.cost_microcents)
    .bind(&input.status)
    .bind(&input.payload_json)
    .bind(&payload_sha256)
    .bind(input.truncated)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists trace events for a given `run_id` ordered deterministically by `seq ASC` (ready for OTLP/JSONL export).
pub async fn list_trace_events(
    tx: &mut TenantTx<'_>,
    run_id: &str,
) -> Result<Vec<AgentTraceEventRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<AgentTraceEventRecord> = sqlx::query_as(
        "SELECT tenant_id, id, run_id, prompt_id, seq, event_action, event_fidelity, \
                collection_surface, risk_class, skill_id, skill_version, mcp_server, mcp_tool, \
                model_name, token_input, token_output, cost_microcents, status, payload_json, \
                payload_sha256, truncated, occurred_at \
         FROM gtm.agent_trace_events \
         WHERE tenant_id = $1 AND run_id = $2 \
         ORDER BY seq ASC, occurred_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .bind(run_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

// ============================================================================
// Review-Gated Self-Improving Memory Candidates & Approved Memory Entries
// ============================================================================

/// Review-gated memory candidate record (`gtm.agent_memory_candidates`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct MemoryCandidateRecord {
    pub tenant_id: String,
    pub id: String,
    pub source_run_id: Option<String>,
    pub trace_event_ids_json: serde_json::Value,
    pub kind: String,
    pub title: String,
    pub applicability: String,
    pub body_markdown: String,
    pub evaluator_task_success: Option<f32>,
    pub evaluator_reusable_score: Option<f32>,
    pub evaluator_evidence_score: Option<f32>,
    pub state: String,
    pub superseded_by_id: Option<String>,
    pub reviewed_by: Option<String>,
    pub review_reason: String,
    pub reviewed_at: Option<DateTime<Utc>>,
    pub approved_memory_id: Option<String>,
    pub promoted_skill_id: Option<String>,
    pub promoted_skill_version: Option<String>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input for creating a review-gated memory candidate distilled from traces.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateMemoryCandidateInput {
    pub source_run_id: Option<String>,
    #[serde(default)]
    pub trace_event_ids: Vec<String>,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub applicability: String,
    pub body_markdown: String,
    pub evaluator_task_success: Option<f32>,
    pub evaluator_reusable_score: Option<f32>,
    pub evaluator_evidence_score: Option<f32>,
    pub created_by: String,
}

/// Human review decision applied to a memory candidate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ReviewCandidateDecision {
    Approve {
        ttl_days: Option<i64>,
    },
    Reject,
    Supersede {
        superseded_by_id: String,
    },
}

/// Input for reviewing a memory candidate.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ReviewMemoryCandidateInput {
    pub candidate_id: String,
    pub reviewed_by: String,
    #[serde(default)]
    pub review_reason: String,
    pub decision: ReviewCandidateDecision,
}

/// Approved durable agent memory entry (`gtm.agent_memory_entries`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AgentMemoryEntryRecord {
    pub tenant_id: String,
    pub id: String,
    pub kind: String,
    pub content: String,
    pub source_ref: String,
    pub confidence: f32,
    pub verified_by_human: bool,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

/// Input for directly adding a durable agent memory entry.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AddMemoryEntryInput {
    pub kind: String,
    pub content: String,
    #[serde(default)]
    pub source_ref: String,
    #[serde(default = "default_memory_confidence")]
    pub confidence: f32,
    #[serde(default)]
    pub verified_by_human: bool,
    #[serde(default = "default_memory_ttl_days")]
    pub ttl_days: i64,
}

fn map_candidate_kind_to_memory_kind(candidate_kind: &str) -> &'static str {
    match candidate_kind {
        "icp" => "icp",
        "exclusion" | "gotcha" => "exclusion",
        "winning_angle" | "workflow" => "winning_angle",
        "flop_angle" => "flop_angle",
        "voice_rule" => "voice_rule",
        _ => "objection_playbook",
    }
}

/// Creates a memory candidate awaiting human review.
pub async fn create_memory_candidate(
    tx: &mut TenantTx<'_>,
    input: &CreateMemoryCandidateInput,
) -> Result<MemoryCandidateRecord, DbError> {
    if !VALID_CANDIDATE_KINDS.contains(&input.kind.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid memory candidate kind `{}`",
            input.kind
        )));
    }
    if input.title.trim().is_empty()
        || input.body_markdown.trim().is_empty()
        || input.created_by.trim().is_empty()
    {
        return Err(DbError::Validation(
            "title, body_markdown, and created_by must not be empty".to_owned(),
        ));
    }

    let trace_ids_json = serde_json::to_value(&input.trace_event_ids)?;
    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("mcd");

    let rec: MemoryCandidateRecord = sqlx::query_as(
        "INSERT INTO gtm.agent_memory_candidates (\
            tenant_id, id, source_run_id, trace_event_ids_json, kind, title, applicability, \
            body_markdown, evaluator_task_success, evaluator_reusable_score, \
            evaluator_evidence_score, created_by\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) \
        RETURNING tenant_id, id, source_run_id, trace_event_ids_json, kind, title, applicability, \
                  body_markdown, evaluator_task_success, evaluator_reusable_score, \
                  evaluator_evidence_score, state, superseded_by_id, reviewed_by, review_reason, \
                  reviewed_at, approved_memory_id, promoted_skill_id, promoted_skill_version, \
                  created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.source_run_id.as_deref())
    .bind(&trace_ids_json)
    .bind(&input.kind)
    .bind(input.title.trim())
    .bind(input.applicability.trim())
    .bind(input.body_markdown.trim())
    .bind(input.evaluator_task_success)
    .bind(input.evaluator_reusable_score)
    .bind(input.evaluator_evidence_score)
    .bind(input.created_by.trim())
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists memory candidates, optionally filtered by state (`candidate`, `approved`, `rejected`, `superseded`).
pub async fn list_memory_candidates(
    tx: &mut TenantTx<'_>,
    state: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<MemoryCandidateRecord>, DbError> {
    if let Some(st) = state
        && !VALID_CANDIDATE_STATES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid memory candidate state `{st}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<MemoryCandidateRecord> = sqlx::query_as(
        "SELECT tenant_id, id, source_run_id, trace_event_ids_json, kind, title, applicability, \
                body_markdown, evaluator_task_success, evaluator_reusable_score, \
                evaluator_evidence_score, state, superseded_by_id, reviewed_by, review_reason, \
                reviewed_at, approved_memory_id, promoted_skill_id, promoted_skill_version, \
                created_by, created_at, updated_at \
         FROM gtm.agent_memory_candidates \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR state = $2) \
         ORDER BY created_at DESC, id DESC \
         LIMIT $3",
    )
    .bind(&tenant_id)
    .bind(state)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Applies a human review decision (`approve`, `reject`, or `supersede`) to a memory candidate.
///
/// On `Approve`, also inserts a verified entry (`verified_by_human = TRUE`) into
/// `gtm.agent_memory_entries` and records its ID in `approved_memory_id`.
pub async fn review_memory_candidate(
    tx: &mut TenantTx<'_>,
    input: &ReviewMemoryCandidateInput,
) -> Result<MemoryCandidateRecord, DbError> {
    if input.reviewed_by.trim().is_empty() {
        return Err(DbError::Validation(
            "reviewed_by must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let existing: Option<MemoryCandidateRecord> = sqlx::query_as(
        "SELECT tenant_id, id, source_run_id, trace_event_ids_json, kind, title, applicability, \
                body_markdown, evaluator_task_success, evaluator_reusable_score, \
                evaluator_evidence_score, state, superseded_by_id, reviewed_by, review_reason, \
                reviewed_at, approved_memory_id, promoted_skill_id, promoted_skill_version, \
                created_by, created_at, updated_at \
         FROM gtm.agent_memory_candidates \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(&input.candidate_id)
    .fetch_optional(tx.conn())
    .await?;

    let candidate = existing.ok_or_else(|| {
        DbError::NotFound(format!("memory candidate `{}` not found", input.candidate_id))
    })?;

    let (new_state, superseded_by_id, approved_memory_id) = match &input.decision {
        ReviewCandidateDecision::Approve { ttl_days } => {
            let mapped_kind = map_candidate_kind_to_memory_kind(&candidate.kind);
            let confidence = candidate
                .evaluator_evidence_score
                .or(candidate.evaluator_reusable_score)
                .unwrap_or(0.90)
                .clamp(0.0, 1.0);
            let content = format!("{}\n\n{}", candidate.title, candidate.body_markdown);
            let mem = add_memory_entry(
                tx,
                &AddMemoryEntryInput {
                    kind: mapped_kind.to_owned(),
                    content,
                    source_ref: format!("candidate:{}:{}", candidate.id, candidate.kind),
                    confidence,
                    verified_by_human: true,
                    ttl_days: ttl_days.unwrap_or(90).max(1),
                },
            )
            .await?;
            ("approved", None, Some(mem.id))
        }
        ReviewCandidateDecision::Reject => ("rejected", None, candidate.approved_memory_id.clone()),
        ReviewCandidateDecision::Supersede { superseded_by_id } => {
            if superseded_by_id.trim().is_empty() || superseded_by_id.trim() == candidate.id {
                return Err(DbError::Validation(
                    "superseded_by_id must be a non-empty distinct candidate ID".to_owned(),
                ));
            }
            (
                "superseded",
                Some(superseded_by_id.trim().to_owned()),
                candidate.approved_memory_id.clone(),
            )
        }
    };

    let updated: MemoryCandidateRecord = sqlx::query_as(
        "UPDATE gtm.agent_memory_candidates \
         SET state = $3, \
             superseded_by_id = $4, \
             reviewed_by = $5, \
             review_reason = $6, \
             reviewed_at = NOW(), \
             approved_memory_id = $7, \
             updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, source_run_id, trace_event_ids_json, kind, title, applicability, \
                   body_markdown, evaluator_task_success, evaluator_reusable_score, \
                   evaluator_evidence_score, state, superseded_by_id, reviewed_by, review_reason, \
                   reviewed_at, approved_memory_id, promoted_skill_id, promoted_skill_version, \
                   created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&candidate.id)
    .bind(new_state)
    .bind(superseded_by_id.as_deref())
    .bind(input.reviewed_by.trim())
    .bind(input.review_reason.trim())
    .bind(approved_memory_id.as_deref())
    .fetch_one(tx.conn())
    .await?;

    Ok(updated)
}

/// Records the promoted `SKILL.md` ID and version after promoting an approved memory candidate.
pub async fn mark_candidate_promoted(
    tx: &mut TenantTx<'_>,
    candidate_id: &str,
    promoted_skill_id: &str,
    promoted_skill_version: &str,
) -> Result<MemoryCandidateRecord, DbError> {
    if promoted_skill_id.trim().is_empty() || promoted_skill_version.trim().is_empty() {
        return Err(DbError::Validation(
            "promoted_skill_id and promoted_skill_version must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<MemoryCandidateRecord> = sqlx::query_as(
        "UPDATE gtm.agent_memory_candidates \
         SET promoted_skill_id = $3, promoted_skill_version = $4, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 AND state = 'approved' \
         RETURNING tenant_id, id, source_run_id, trace_event_ids_json, kind, title, applicability, \
                   body_markdown, evaluator_task_success, evaluator_reusable_score, \
                   evaluator_evidence_score, state, superseded_by_id, reviewed_by, review_reason, \
                   reviewed_at, approved_memory_id, promoted_skill_id, promoted_skill_version, \
                   created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(candidate_id)
    .bind(promoted_skill_id.trim())
    .bind(promoted_skill_version.trim())
    .fetch_optional(tx.conn())
    .await?;

    if let Some(updated) = row {
        return Ok(updated);
    }

    let exists: Option<String> = sqlx::query_scalar(
        "SELECT state FROM gtm.agent_memory_candidates WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(candidate_id)
    .fetch_optional(tx.conn())
    .await?;

    match exists {
        Some(st) => Err(DbError::Conflict(format!(
            "cannot promote candidate `{candidate_id}` in state `{st}` (must be `approved`)"
        ))),
        None => Err(DbError::NotFound(format!(
            "memory candidate `{candidate_id}` not found"
        ))),
    }
}

/// Inserts a durable agent memory entry into `gtm.agent_memory_entries`.
pub async fn add_memory_entry(
    tx: &mut TenantTx<'_>,
    input: &AddMemoryEntryInput,
) -> Result<AgentMemoryEntryRecord, DbError> {
    if !VALID_MEMORY_ENTRY_KINDS.contains(&input.kind.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid memory entry kind `{}`",
            input.kind
        )));
    }
    if input.content.trim().is_empty() {
        return Err(DbError::Validation(
            "memory entry content must not be empty".to_owned(),
        ));
    }
    if !input.confidence.is_finite() || !(0.0..=1.0).contains(&input.confidence) {
        return Err(DbError::Validation(
            "memory entry confidence must be finite in 0.0..=1.0".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("mem");
    let expires_at = Utc::now() + Duration::days(input.ttl_days.clamp(1, 3650));

    let rec: AgentMemoryEntryRecord = sqlx::query_as(
        "INSERT INTO gtm.agent_memory_entries (\
            tenant_id, id, kind, content, source_ref, confidence, verified_by_human, expires_at\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) \
        RETURNING tenant_id, id, kind, content, source_ref, confidence, verified_by_human, \
                  expires_at, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.kind)
    .bind(input.content.trim())
    .bind(input.source_ref.trim())
    .bind(input.confidence)
    .bind(input.verified_by_human)
    .bind(expires_at)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists top-N non-expired approved agent memory entries, prioritizing human-verified entries.
pub async fn list_approved_memories(
    tx: &mut TenantTx<'_>,
    kind: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<AgentMemoryEntryRecord>, DbError> {
    if let Some(k) = kind
        && !VALID_MEMORY_ENTRY_KINDS.contains(&k)
    {
        return Err(DbError::Validation(format!(
            "invalid memory entry kind `{k}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(20).clamp(1, 200);

    let rows: Vec<AgentMemoryEntryRecord> = sqlx::query_as(
        "SELECT tenant_id, id, kind, content, source_ref, confidence, verified_by_human, \
                expires_at, created_at \
         FROM gtm.agent_memory_entries \
         WHERE tenant_id = $1 \
           AND expires_at > NOW() \
           AND ($2::TEXT IS NULL OR kind = $2) \
         ORDER BY verified_by_human DESC, confidence DESC, created_at DESC \
         LIMIT $3",
    )
    .bind(&tenant_id)
    .bind(kind)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

// ============================================================================
// Structured Security Findings & Lethal-Trifecta Send Gate
// ============================================================================

/// Structured agent security finding record (`gtm.agent_security_findings`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct SecurityFindingRecord {
    pub tenant_id: String,
    pub id: String,
    pub run_id: Option<String>,
    pub outbox_message_id: Option<String>,
    pub inbox_message_id: Option<String>,
    pub rule_id: String,
    pub category: String,
    pub severity: String,
    pub risk_class: String,
    pub owasp_llm: String,
    pub mitre_atlas: String,
    pub reason: String,
    pub evidence_event_ids_json: serde_json::Value,
    pub lethal_trifecta_triggered: bool,
    pub blocked_egress: bool,
    pub disposition: String,
    pub reviewed_by: Option<String>,
    pub review_note: String,
    pub created_at: DateTime<Utc>,
}

/// Input for recording a structured security finding.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordSecurityFindingInput {
    pub run_id: Option<String>,
    pub outbox_message_id: Option<String>,
    pub inbox_message_id: Option<String>,
    pub rule_id: String,
    pub category: String,
    pub severity: String,
    pub risk_class: String,
    #[serde(default)]
    pub owasp_llm: String,
    #[serde(default)]
    pub mitre_atlas: String,
    pub reason: String,
    #[serde(default)]
    pub evidence_event_ids: Vec<String>,
    #[serde(default)]
    pub lethal_trifecta_triggered: bool,
    #[serde(default)]
    pub blocked_egress: bool,
}

/// Records a structured security finding (including lethal-trifecta correlation alerts).
pub async fn record_security_finding(
    tx: &mut TenantTx<'_>,
    input: &RecordSecurityFindingInput,
) -> Result<SecurityFindingRecord, DbError> {
    if !VALID_FINDING_SEVERITIES.contains(&input.severity.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid finding severity `{}`",
            input.severity
        )));
    }
    if !VALID_FINDING_RISK_CLASSES.contains(&input.risk_class.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid finding risk_class `{}`",
            input.risk_class
        )));
    }
    if input.rule_id.trim().is_empty()
        || input.category.trim().is_empty()
        || input.reason.trim().is_empty()
    {
        return Err(DbError::Validation(
            "rule_id, category, and reason must not be empty".to_owned(),
        ));
    }

    let evidence_json = serde_json::to_value(&input.evidence_event_ids)?;
    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("sec");

    let rec: SecurityFindingRecord = sqlx::query_as(
        "INSERT INTO gtm.agent_security_findings (\
            tenant_id, id, run_id, outbox_message_id, inbox_message_id, rule_id, category, \
            severity, risk_class, owasp_llm, mitre_atlas, reason, evidence_event_ids_json, \
            lethal_trifecta_triggered, blocked_egress\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) \
        RETURNING tenant_id, id, run_id, outbox_message_id, inbox_message_id, rule_id, category, \
                  severity, risk_class, owasp_llm, mitre_atlas, reason, evidence_event_ids_json, \
                  lethal_trifecta_triggered, blocked_egress, disposition, reviewed_by, \
                  review_note, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.run_id.as_deref())
    .bind(input.outbox_message_id.as_deref())
    .bind(input.inbox_message_id.as_deref())
    .bind(input.rule_id.trim())
    .bind(input.category.trim())
    .bind(&input.severity)
    .bind(&input.risk_class)
    .bind(input.owasp_llm.trim())
    .bind(input.mitre_atlas.trim())
    .bind(input.reason.trim())
    .bind(&evidence_json)
    .bind(input.lethal_trifecta_triggered)
    .bind(input.blocked_egress)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists security findings for the current tenant, optionally filtered by `run_id` or `disposition`.
pub async fn list_security_findings(
    tx: &mut TenantTx<'_>,
    run_id: Option<&str>,
    disposition: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<SecurityFindingRecord>, DbError> {
    if let Some(d) = disposition
        && !VALID_FINDING_DISPOSITIONS.contains(&d)
    {
        return Err(DbError::Validation(format!(
            "invalid finding disposition `{d}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<SecurityFindingRecord> = sqlx::query_as(
        "SELECT tenant_id, id, run_id, outbox_message_id, inbox_message_id, rule_id, category, \
                severity, risk_class, owasp_llm, mitre_atlas, reason, evidence_event_ids_json, \
                lethal_trifecta_triggered, blocked_egress, disposition, reviewed_by, \
                review_note, created_at \
         FROM gtm.agent_security_findings \
         WHERE tenant_id = $1 \
           AND ($2::TEXT IS NULL OR run_id = $2) \
           AND ($3::TEXT IS NULL OR disposition = $3) \
         ORDER BY created_at DESC, id DESC \
         LIMIT $4",
    )
    .bind(&tenant_id)
    .bind(run_id)
    .bind(disposition)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Updates a security finding's human disposition (`open`, `acknowledged`, `dismissed`, `enforced`).
pub async fn update_finding_disposition(
    tx: &mut TenantTx<'_>,
    finding_id: &str,
    disposition: &str,
    reviewed_by: &str,
    review_note: &str,
) -> Result<SecurityFindingRecord, DbError> {
    if !VALID_FINDING_DISPOSITIONS.contains(&disposition) {
        return Err(DbError::Validation(format!(
            "invalid finding disposition `{disposition}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<SecurityFindingRecord> = sqlx::query_as(
        "UPDATE gtm.agent_security_findings \
         SET disposition = $3, reviewed_by = $4, review_note = $5 \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, run_id, outbox_message_id, inbox_message_id, rule_id, category, \
                   severity, risk_class, owasp_llm, mitre_atlas, reason, evidence_event_ids_json, \
                   lethal_trifecta_triggered, blocked_egress, disposition, reviewed_by, \
                   review_note, created_at",
    )
    .bind(&tenant_id)
    .bind(finding_id)
    .bind(disposition)
    .bind(reviewed_by.trim())
    .bind(review_note.trim())
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("security finding `{finding_id}` not found")))
}

/// Returns `true` if there is any active (`open` or `enforced`) lethal-trifecta / egress-blocking
/// security finding correlated with `run_id`, `outbox_message_id`, or any `agent_run` linked to
/// `campaign_id`.
pub async fn has_active_lethal_trifecta(
    tx: &mut TenantTx<'_>,
    run_id: Option<&str>,
    outbox_message_id: Option<&str>,
    campaign_id: Option<&str>,
) -> Result<bool, DbError> {
    if run_id.is_none() && outbox_message_id.is_none() && campaign_id.is_none() {
        return Ok(false);
    }

    let tenant_id = tx.tenant_id().to_owned();
    let blocked: bool = sqlx::query_scalar(
        "SELECT EXISTS(\
            SELECT 1 \
            FROM gtm.agent_security_findings f \
            LEFT JOIN gtm.agent_runs r \
              ON r.tenant_id = f.tenant_id AND r.id = f.run_id \
            WHERE f.tenant_id = $1 \
              AND f.disposition IN ('open', 'enforced') \
              AND (f.lethal_trifecta_triggered = TRUE OR f.blocked_egress = TRUE OR f.risk_class = 'lethal_trifecta') \
              AND (\
                  ($2::TEXT IS NOT NULL AND f.run_id = $2) \
                  OR ($3::TEXT IS NOT NULL AND f.outbox_message_id = $3) \
                  OR ($4::TEXT IS NOT NULL AND r.campaign_id = $4)\
              )\
        )",
    )
    .bind(&tenant_id)
    .bind(run_id)
    .bind(outbox_message_id)
    .bind(campaign_id)
    .fetch_one(tx.conn())
    .await?;

    Ok(blocked)
}

// ============================================================================
// Agent Proposals
// ============================================================================

/// Proactive agent proposal record (`gtm.agent_proposals`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct AgentProposalRecord {
    pub tenant_id: String,
    pub id: String,
    pub title: String,
    pub rationale: String,
    pub proposed_action_json: serde_json::Value,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

/// Input for creating an agent proposal.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateAgentProposalInput {
    pub title: String,
    pub rationale: String,
    pub proposed_action_json: serde_json::Value,
}

/// Creates a new proactive agent proposal (`status = 'pending'`).
pub async fn create_agent_proposal(
    tx: &mut TenantTx<'_>,
    input: &CreateAgentProposalInput,
) -> Result<AgentProposalRecord, DbError> {
    if input.title.trim().is_empty() || input.rationale.trim().is_empty() {
        return Err(DbError::Validation(
            "proposal title and rationale must not be empty".to_owned(),
        ));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("prp");

    let rec: AgentProposalRecord = sqlx::query_as(
        "INSERT INTO gtm.agent_proposals (\
            tenant_id, id, title, rationale, proposed_action_json\
        ) VALUES ($1, $2, $3, $4, $5) \
        RETURNING tenant_id, id, title, rationale, proposed_action_json, status, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.title.trim())
    .bind(input.rationale.trim())
    .bind(&input.proposed_action_json)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists agent proposals for the current tenant.
pub async fn list_agent_proposals(
    tx: &mut TenantTx<'_>,
    status: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<AgentProposalRecord>, DbError> {
    if let Some(st) = status
        && !VALID_PROPOSAL_STATUSES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid proposal status `{st}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<AgentProposalRecord> = sqlx::query_as(
        "SELECT tenant_id, id, title, rationale, proposed_action_json, status, created_at \
         FROM gtm.agent_proposals \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR status = $2) \
         ORDER BY created_at DESC, id DESC \
         LIMIT $3",
    )
    .bind(&tenant_id)
    .bind(status)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Updates an agent proposal's status (`pending`, `approved`, `dismissed`).
pub async fn update_proposal_status(
    tx: &mut TenantTx<'_>,
    proposal_id: &str,
    status: &str,
) -> Result<AgentProposalRecord, DbError> {
    if !VALID_PROPOSAL_STATUSES.contains(&status) {
        return Err(DbError::Validation(format!(
            "invalid proposal status `{status}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<AgentProposalRecord> = sqlx::query_as(
        "UPDATE gtm.agent_proposals \
         SET status = $3 \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, title, rationale, proposed_action_json, status, created_at",
    )
    .bind(&tenant_id)
    .bind(proposal_id)
    .bind(status)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("agent proposal `{proposal_id}` not found")))
}

// ============================================================================
// RLS-Enforced MCP API Keys (`ek_<tenant_id>_<random_hex>`)
// ============================================================================

/// Stored MCP API key metadata (`gtm.mcp_api_keys` — never contains raw key).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct McpApiKeyRecord {
    pub tenant_id: String,
    pub id: String,
    pub name: String,
    pub allowed_tools_json: serde_json::Value,
    pub revoked_at: Option<DateTime<Utc>>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

/// One-time creation response containing the plaintext bearer token (`ek_<tenant_id>_<hex>`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CreatedMcpApiKey {
    pub key: McpApiKeyRecord,
    pub raw_api_key: String,
}

/// Input for issuing a scoped MCP API key.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateMcpApiKeyInput {
    pub name: String,
    pub allowed_tools: Option<Vec<String>>,
    pub created_by: String,
}

/// Extracts `tenant_id` from a bearer MCP key formatted as `ek_<tenant_id>_<random_hex>`.
///
/// The caller uses the parsed `tenant_id` to open `GtmDb::begin_tenant(tenant_id)` and then
/// calls [`verify_mcp_api_key`] strictly INSIDE PostgreSQL RLS so NO table ever bypasses RLS.
pub fn parse_mcp_key_tenant(raw_key: &str) -> Result<&str, DbError> {
    let trimmed = raw_key.trim();
    let without_prefix = trimmed
        .strip_prefix("ek_")
        .ok_or_else(|| DbError::Forbidden("malformed MCP API key prefix".to_owned()))?;
    let (tenant_id, random_part) = without_prefix
        .rsplit_once('_')
        .ok_or_else(|| DbError::Forbidden("malformed MCP API key structure".to_owned()))?;

    validate_tenant_id(tenant_id)?;
    if random_part.len() < 32 || !random_part.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(DbError::Forbidden(
            "malformed MCP API key secret segment".to_owned(),
        ));
    }
    Ok(tenant_id)
}

/// Issues a new scoped MCP API key formatted as `ek_<tenant_id>_<64-hex-chars>`, persisting
/// only its `SHA-256` digest in `gtm.mcp_api_keys`.
pub async fn create_mcp_api_key(
    tx: &mut TenantTx<'_>,
    input: &CreateMcpApiKeyInput,
) -> Result<CreatedMcpApiKey, DbError> {
    if input.name.trim().is_empty() || input.created_by.trim().is_empty() {
        return Err(DbError::Validation(
            "API key name and created_by must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let mut secret_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut secret_bytes);
    let random_hex = hex::encode(secret_bytes);
    let raw_api_key = format!("ek_{tenant_id}_{random_hex}");
    let key_sha256 = sha256_hex(raw_api_key.as_bytes());

    let allowed_tools_json = match &input.allowed_tools {
        Some(tools) => serde_json::to_value(tools)?,
        None => serde_json::json!([
            "crm.query_pipeline",
            "crm.list_companies",
            "memory.recall",
            "agent.create_brief",
            "memory.propose_candidate"
        ]),
    };

    let id = new_prefixed_id("mcpk");
    let key: McpApiKeyRecord = sqlx::query_as(
        "INSERT INTO gtm.mcp_api_keys (\
            tenant_id, id, name, key_sha256, allowed_tools_json, created_by\
        ) VALUES ($1, $2, $3, $4, $5, $6) \
        RETURNING tenant_id, id, name, allowed_tools_json, revoked_at, created_by, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.name.trim())
    .bind(&key_sha256)
    .bind(&allowed_tools_json)
    .bind(input.created_by.trim())
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(CreatedMcpApiKey { key, raw_api_key })
}

/// Verifies a raw MCP API key strictly INSIDE `tx`'s tenant RLS context by matching
/// `tenant_id` and `SHA-256(raw_key)` on non-revoked rows in `gtm.mcp_api_keys`.
pub async fn verify_mcp_api_key(
    tx: &mut TenantTx<'_>,
    raw_key: &str,
) -> Result<McpApiKeyRecord, DbError> {
    let parsed_tenant = parse_mcp_key_tenant(raw_key)?;
    if parsed_tenant != tx.tenant_id() {
        return Err(DbError::Forbidden(
            "MCP API key tenant does not match active transaction tenant".to_owned(),
        ));
    }

    let key_sha256 = sha256_hex(raw_key.trim().as_bytes());
    let tenant_id = tx.tenant_id().to_owned();

    let row: Option<McpApiKeyRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, allowed_tools_json, revoked_at, created_by, created_at \
         FROM gtm.mcp_api_keys \
         WHERE tenant_id = $1 AND key_sha256 = $2 AND revoked_at IS NULL",
    )
    .bind(&tenant_id)
    .bind(&key_sha256)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::Forbidden("invalid or revoked MCP API key".to_owned()))
}

/// Lists all MCP API keys for the current tenant (digests omitted).
pub async fn list_mcp_api_keys(tx: &mut TenantTx<'_>) -> Result<Vec<McpApiKeyRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<McpApiKeyRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, allowed_tools_json, revoked_at, created_by, created_at \
         FROM gtm.mcp_api_keys \
         WHERE tenant_id = $1 \
         ORDER BY created_at DESC, id DESC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Revokes an MCP API key by setting `revoked_at = NOW()`.
pub async fn revoke_mcp_api_key(
    tx: &mut TenantTx<'_>,
    key_id: &str,
) -> Result<McpApiKeyRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<McpApiKeyRecord> = sqlx::query_as(
        "UPDATE gtm.mcp_api_keys \
         SET revoked_at = COALESCE(revoked_at, NOW()) \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, name, allowed_tools_json, revoked_at, created_by, created_at",
    )
    .bind(&tenant_id)
    .bind(key_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("MCP API key `{key_id}` not found")))
}

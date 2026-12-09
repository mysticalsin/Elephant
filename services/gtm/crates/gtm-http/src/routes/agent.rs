// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M9 Selix-class Long-Horizon Agent, Beacon Traces/Lenses, 48 KiB Handoff Brief,
//! Review-Gated Memory-to-Skill Promotion, Security Findings, and MCP API Keys
//! (`/v1/gtm/agent/*`, `/v1/gtm/memory/*`, `/v1/gtm/security/*`).

use std::collections::{BTreeMap, HashSet};

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use gtm_db::agent::{
    AgentMemoryEntryRecord, AgentProposalRecord, AgentRunRecord, AgentTraceEventRecord,
    CreateAgentProposalInput, CreateAgentRunInput, CreateMcpApiKeyInput,
    CreateMemoryCandidateInput, CreatedMcpApiKey, McpApiKeyRecord, MemoryCandidateRecord,
    RecordSecurityFindingInput, RecordTraceEventInput, ReviewCandidateDecision,
    ReviewMemoryCandidateInput, SecurityFindingRecord, create_agent_proposal, create_agent_run,
    create_mcp_api_key, create_memory_candidate, get_agent_run, list_agent_proposals,
    list_agent_runs, list_approved_memories, list_mcp_api_keys, list_memory_candidates,
    list_security_findings, list_trace_events, mark_candidate_promoted, record_security_finding,
    record_trace_event, review_memory_candidate, revoke_mcp_api_key, update_agent_run_state,
    update_finding_disposition, update_proposal_status,
};
use gtm_db::crm::{
    ContactQuery, ContactRecord, get_company, get_contact, list_contacts, update_contact_fit,
};
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::outreach::{
    CreateCampaignInput, CreateOutboxDraftInput, OutboxFilter, OutboxMessageRecord,
    create_campaign, create_outbox_draft, get_campaign, list_linkedin_accounts, list_mailboxes,
    list_outbox_messages,
};
use gtm_db::prospecting::{SuppressionCheck, is_suppressed, list_observations};
use gtm_db::scheduling::list_pools;
use gtm_db::skills::{
    CachedSkillRecord, UpsertCachedSkillInput, list_cached_skills, upsert_cached_skill,
};
use gtm_domain::{
    ChannelKind, DimensionInput, FitScoreInput, FitScoreResult, HandoffBrief, HandoffBriefRequest,
    HandoffStep, HumanizerInput, ReviewHealthReport, build_redacted_handoff_brief,
    compute_fit_score, evaluate_humanizer, evaluate_review_health, is_eea_or_uk_country,
    normalize_domain,
};
use gtm_skills::{
    MemoryCandidateDraft, PromotedSkillMarkdown, RunSecurityVerdict, SkillArtifact, SkillKind,
    SkillMatch, SkillRouteRequest, TraceSignalEvent, WasmSandboxConfig, evaluate_run_trace,
    promote_approved_memory_to_skill, route_skills, run_wasm_score_skill, sha256_hex,
    sign_skill_artifact,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::routes::outreach::{risk_class_as_str, severity_as_str};
use crate::routes::skills::build_routable_catalog;
use crate::state::AppState;

/// ICP targeting parameters submitted in a natural-language agent brief.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct AgentBriefIcp {
    pub persona: Option<String>,
    pub industry: Option<String>,
    pub region: Option<String>,
    pub language: Option<String>,
    pub country_code: Option<String>,
}

/// Request body for the full Selix-class brief orchestrator (`POST /v1/gtm/agent/brief`).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AgentBriefRequest {
    pub campaign_name: String,
    pub offer_summary: String,
    #[serde(default)]
    pub brief_text: String,
    #[serde(default)]
    pub icp: AgentBriefIcp,
    #[serde(default = "default_brief_channels")]
    pub channels: Vec<String>,
    #[serde(default)]
    pub contact_ids: Vec<String>,
    pub booking_pool_id: Option<String>,
    pub mailbox_id: Option<String>,
    pub linkedin_account_id: Option<String>,
    pub postal_address: Option<String>,
    #[serde(default = "default_surface")]
    pub surface: String,
}

/// Per-contact combined `wasmtime` + tri-state Model 3 fit score summary.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ContactScoreSummary {
    pub contact_id: String,
    pub tri_state_score: u8,
    pub wasm_boosted_score: i32,
    pub final_fit_score: u8,
    pub wasm_skill_pin: String,
    pub breakdown: FitScoreResult,
}

/// Full Glass-Box output of `POST /v1/gtm/agent/brief`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct AgentBriefResponse {
    pub run: AgentRunRecord,
    pub campaign_id: String,
    pub booking_url: String,
    pub recalled_memories: Vec<AgentMemoryEntryRecord>,
    pub routed_skills: Vec<SkillMatch>,
    pub contact_scores: Vec<ContactScoreSummary>,
    pub drafts: Vec<OutboxMessageRecord>,
    pub security_verdict: RunSecurityVerdict,
    pub trace_events: Vec<AgentTraceEventRecord>,
}

/// Query parameters for listing agent runs.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListAgentRunsParams {
    pub state: Option<String>,
    pub limit: Option<i64>,
}

/// Query parameters for exporting trace events (`format=json|jsonl`).
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct TraceExportParams {
    pub format: Option<String>,
}

/// Request body for recording an OTel-normalized trace event on a run.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AppendRunTraceRequest {
    #[serde(default)]
    pub prompt_id: String,
    pub event_action: String,
    #[serde(default = "default_fidelity")]
    pub event_fidelity: String,
    #[serde(default = "default_surface_gtm")]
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

/// Response returned after appending a trace event and evaluating Beacon threat rules.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AppendRunTraceResponse {
    pub event: AgentTraceEventRecord,
    pub security_verdict: RunSecurityVerdict,
    pub persisted_findings: Vec<SecurityFindingRecord>,
}

// ============================================================================
// 6 Beacon-Inspired Structured Lens Payloads
// ============================================================================

/// Lens 1: Skills loaded during the run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillLoadedLensEntry {
    pub skill_id: String,
    pub skill_version: String,
    pub event_count: usize,
    pub trace_event_ids: Vec<String>,
}

/// Lens 2: Approvals & anti-rubber-stamping policy health.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ApprovalsPolicyLens {
    pub total_drafts: usize,
    pub needs_approval: usize,
    pub approved: usize,
    pub sent_real: usize,
    pub sent_simulated: usize,
    pub rejected: usize,
    pub median_dwell_ms: u64,
    pub review_health: ReviewHealthReport,
}

/// Lens 3: Beacon security review & lethal-trifecta posture.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SecurityReviewLens {
    pub verdict: RunSecurityVerdict,
    pub persisted_findings: Vec<SecurityFindingRecord>,
    pub open_findings_count: usize,
    pub lethal_trifecta_triggered: bool,
    pub egress_blocked: bool,
}

/// Lens 4: MCP tool invocations observed during the run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct McpCallLensEntry {
    pub event_id: String,
    pub mcp_server: String,
    pub mcp_tool: String,
    pub status: String,
    pub occurred_at: chrono::DateTime<chrono::Utc>,
}

/// Per-model token & spend breakdown for Lens 5.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ModelTokenBill {
    pub model_name: String,
    pub token_input: i64,
    pub token_output: i64,
    pub cost_microcents: i64,
    pub event_count: usize,
}

/// Lens 5: Token & cost bill.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct TokenBillLens {
    pub total_token_input: i64,
    pub total_token_output: i64,
    pub total_cost_microcents: i64,
    pub by_model: Vec<ModelTokenBill>,
}

/// Lens 6: Failures, denials, quarantines, and retries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct FailureRetryLensEntry {
    pub event_id: String,
    pub event_action: String,
    pub status: String,
    pub occurred_at: chrono::DateTime<chrono::Utc>,
    pub payload_json: serde_json::Value,
}

/// Complete 6-Lens Beacon inspection payload (`GET /v1/gtm/agent/runs/{id}/lenses`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct RunLensesResponse {
    pub run_id: String,
    pub skills_loaded: Vec<SkillLoadedLensEntry>,
    pub approvals_policy: ApprovalsPolicyLens,
    pub security_review: SecurityReviewLens,
    pub mcp_calls: Vec<McpCallLensEntry>,
    pub token_bill: TokenBillLens,
    pub failures_retries: Vec<FailureRetryLensEntry>,
}

/// Query parameters for listing agent proposals.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListProposalsParams {
    pub status: Option<String>,
    pub limit: Option<i64>,
}

/// Request body for deciding on an agent proposal.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct DecideProposalRequest {
    /// `"approved"` or `"dismissed"`.
    pub status: String,
}

/// Query parameters for listing memory candidates.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListMemoryCandidatesParams {
    pub state: Option<String>,
    pub limit: Option<i64>,
}

/// Request body for creating a trace-backed memory candidate.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateMemoryCandidateRequest {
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
    pub created_by: Option<String>,
}

/// Request body for reviewing a memory candidate (`approve | reject | supersede`).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ReviewMemoryCandidateRequest {
    pub action: String,
    #[serde(default)]
    pub review_reason: String,
    pub ttl_days: Option<i64>,
    pub superseded_by_id: Option<String>,
}

/// Request body for promoting an approved memory candidate into a signed `SKILL.md`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct PromoteMemoryRequest {
    pub slug: String,
    pub author: Option<String>,
    #[serde(default = "default_royalty_bps")]
    pub royalty_bps: u16,
    #[serde(default)]
    pub for_rain_marketplace: bool,
    #[serde(default = "default_promoted_version")]
    pub version: String,
    #[serde(default)]
    pub channels: Vec<String>,
}

/// Response returned after promoting an approved memory candidate to a signed cached skill.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PromoteMemoryResponse {
    pub candidate: MemoryCandidateRecord,
    pub promoted: PromotedSkillMarkdown,
    pub cached_skill: CachedSkillRecord,
}

/// Query parameters for listing approved memories.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListApprovedMemoriesParams {
    pub kind: Option<String>,
    pub limit: Option<i64>,
}

/// Query parameters for listing security findings.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListSecurityFindingsParams {
    pub run_id: Option<String>,
    pub disposition: Option<String>,
    pub limit: Option<i64>,
}

/// Request body for updating a security finding's human disposition.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct FindingDispositionRequest {
    pub disposition: String,
    #[serde(default)]
    pub review_note: String,
}

/// Request body for creating a scoped MCP API key.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateMcpKeyRequest {
    pub name: String,
    pub allowed_tools: Option<Vec<String>>,
    pub created_by: Option<String>,
}

fn default_brief_channels() -> Vec<String> {
    vec!["email".to_owned(), "linkedin_invite".to_owned()]
}

fn default_surface() -> String {
    "elephant_chat".to_owned()
}

fn default_fidelity() -> String {
    "observed".to_owned()
}

fn default_surface_gtm() -> String {
    "gtm_core".to_owned()
}

fn default_risk_none() -> String {
    "none".to_owned()
}

fn default_status_ok() -> String {
    "ok".to_owned()
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

const fn default_royalty_bps() -> u16 {
    500
}

fn default_promoted_version() -> String {
    "1.0.0".to_owned()
}

/// Converts database trace events into Beacon [`TraceSignalEvent`] inputs for rule correlation.
pub(crate) fn trace_records_to_signals(records: &[AgentTraceEventRecord]) -> Vec<TraceSignalEvent> {
    records
        .iter()
        .map(|rec| {
            let text = rec
                .payload_json
                .get("text")
                .and_then(serde_json::Value::as_str)
                .or_else(|| {
                    rec.payload_json
                        .get("summary")
                        .and_then(serde_json::Value::as_str)
                })
                .map_or_else(|| rec.payload_json.to_string(), ToOwned::to_owned);

            let tool_description = rec
                .payload_json
                .get("tool_description")
                .and_then(serde_json::Value::as_str)
                .map(ToOwned::to_owned);
            let approval_decision = rec
                .payload_json
                .get("approval_decision")
                .and_then(serde_json::Value::as_str)
                .map(ToOwned::to_owned);
            let approval_required = rec
                .payload_json
                .get("approval_required")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            let approval_reason = rec
                .payload_json
                .get("approval_reason")
                .and_then(serde_json::Value::as_str)
                .map(ToOwned::to_owned);
            let dwell_ms = rec
                .payload_json
                .get("dwell_ms")
                .and_then(serde_json::Value::as_u64);

            TraceSignalEvent {
                event_id: rec.id.clone(),
                action: rec.event_action.clone(),
                text,
                mcp_server: rec.mcp_server.clone(),
                mcp_tool: rec.mcp_tool.clone(),
                tool_description,
                approval_decision,
                approval_required,
                approval_reason,
                dwell_ms,
                occurred_at_secs: rec.occurred_at.timestamp(),
            }
        })
        .collect()
}

fn build_fit_input_for_contact(
    contact: &ContactRecord,
    company_industry: Option<&str>,
    icp: &AgentBriefIcp,
    observation_count: usize,
) -> FitScoreInput {
    let role_score = match icp.persona.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(persona) => {
            let title_l = contact.title.to_ascii_lowercase();
            let persona_l = persona.to_ascii_lowercase();
            if title_l.contains(&persona_l)
                || title_l.contains("vp")
                || title_l.contains("head")
                || title_l.contains("chief")
                || title_l.contains("director")
            {
                DimensionInput::Scored(90.0)
            } else if !title_l.is_empty() {
                DimensionInput::Scored(68.0)
            } else {
                DimensionInput::Unknown
            }
        }
        None => DimensionInput::Scored(75.0),
    };

    let industry_score = match (
        icp.industry.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        company_industry.map(str::trim).filter(|s| !s.is_empty()),
    ) {
        (Some(target), Some(actual)) => {
            if actual.eq_ignore_ascii_case(target)
                || actual.to_ascii_lowercase().contains(&target.to_ascii_lowercase())
            {
                DimensionInput::Scored(95.0)
            } else {
                DimensionInput::Scored(55.0)
            }
        }
        (Some(_), None) => DimensionInput::Unknown,
        (None, _) => DimensionInput::NotApplicable,
    };

    let location_score = match icp.country_code.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(cc) if !contact.country_code.trim().is_empty() => {
            if contact.country_code.eq_ignore_ascii_case(cc) {
                DimensionInput::Scored(95.0)
            } else {
                DimensionInput::Scored(60.0)
            }
        }
        Some(_) => DimensionInput::Unknown,
        None => DimensionInput::NotApplicable,
    };

    let activity_score = if observation_count > 0 {
        DimensionInput::Scored(90.0)
    } else {
        DimensionInput::Unknown
    };

    FitScoreInput {
        role: role_score,
        skills: if observation_count > 0 {
            DimensionInput::Scored(82.0)
        } else {
            DimensionInput::Scored(70.0)
        },
        experience: DimensionInput::Scored(76.0),
        location: location_score,
        company_stage: DimensionInput::Unknown,
        industry: industry_score,
        activity: activity_score,
    }
}

fn sanitize_quote_for_humanizer(raw: &str) -> String {
    raw.replace(['\u{2014}', '\u{2013}', '\u{2015}'], ",")
        .replace("--", ",")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Full Selix-class brief orchestrator: recalls top-5 approved memories, routes Rain
/// skills, scores contacts via `wasmtime` + tri-state fit radar, drafts cited Email &
/// `LinkedIn` messages carrying Cal.diy booking URLs, records `OTel` traces, and runs
/// Beacon threat rules.
#[utoipa::path(
    post,
    path = "/v1/gtm/agent/brief",
    tag = "agent",
    request_body = AgentBriefRequest,
    responses(
        (status = 201, description = "Agent brief orchestrated and drafts queued for approval", body = AgentBriefResponse),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn agent_brief_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<AgentBriefRequest>,
) -> Result<(StatusCode, Json<AgentBriefResponse>), ApiError> {
    if req.campaign_name.trim().is_empty() || req.offer_summary.trim().is_empty() {
        return Err(ApiError::bad_request(
            "campaign_name and offer_summary must not be empty",
        ));
    }

    let brief_text = if req.brief_text.trim().is_empty() {
        format!("Campaign {}: {}", req.campaign_name.trim(), req.offer_summary.trim())
    } else {
        req.brief_text.trim().to_owned()
    };

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let mut trace_events = Vec::new();

    // 1. Create agent run in `planning` state
    let run = create_agent_run(
        &mut tx,
        &CreateAgentRunInput {
            surface: req.surface.clone(),
            brief_text: brief_text.clone(),
            state: "planning".to_owned(),
            campaign_id: None,
            plan_steps_json: serde_json::json!([
                "recall_memories",
                "route_rain_skills",
                "score_contacts_wasm",
                "draft_cited_messages",
                "evaluate_beacon_threats"
            ]),
            created_by: auth.user_id.clone(),
        },
    )
    .await?;

    // 2. Recall top-5 approved memories
    let recalled_memories = list_approved_memories(&mut tx, None, Some(5)).await?;
    let ev_mem = record_trace_event(
        &mut tx,
        &RecordTraceEventInput {
            run_id: run.id.clone(),
            prompt_id: "step_1_memory_recall".to_owned(),
            seq: None,
            event_action: "memory.recall".to_owned(),
            event_fidelity: "observed".to_owned(),
            collection_surface: "gtm_core".to_owned(),
            risk_class: "none".to_owned(),
            skill_id: None,
            skill_version: None,
            mcp_server: None,
            mcp_tool: None,
            model_name: Some("deterministic-recall".to_owned()),
            token_input: 120,
            token_output: 64,
            cost_microcents: 450,
            status: "ok".to_owned(),
            payload_json: serde_json::json!({
                "summary": format!("Recalled {} approved tenant memories", recalled_memories.len()),
                "memory_ids": recalled_memories.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(),
            }),
            truncated: false,
        },
    )
    .await?;
    trace_events.push(ev_mem);

    // 3. Route Rain skills per requested channel
    let cached_skills = list_cached_skills(&mut tx, None, false).await?;
    let catalog = build_routable_catalog(&cached_skills, &state.rain_stub);

    let mut routed_skills: Vec<SkillMatch> = Vec::new();
    let mut seen_skill_ids = HashSet::new();
    for ch in &req.channels {
        let route_channel = if ch.starts_with("linkedin") {
            "linkedin".to_owned()
        } else {
            ch.clone()
        };
        let matches = route_skills(
            &catalog,
            &SkillRouteRequest {
                channel: Some(route_channel),
                persona: req.icp.persona.clone(),
                industry: req.icp.industry.clone(),
                region: req.icp.region.clone(),
                language: req.icp.language.clone().or_else(|| Some("en".to_owned())),
                categories: Vec::new(),
                limit: Some(3),
            },
        );
        for m in matches {
            let key = format!("{}@{}", m.skill_id, m.version);
            if seen_skill_ids.insert(key) {
                let ev_skill = record_trace_event(
                    &mut tx,
                    &RecordTraceEventInput {
                        run_id: run.id.clone(),
                        prompt_id: "step_2_skill_route".to_owned(),
                        seq: None,
                        event_action: "skill.loaded".to_owned(),
                        event_fidelity: "observed".to_owned(),
                        collection_surface: "rain_router".to_owned(),
                        risk_class: "none".to_owned(),
                        skill_id: Some(m.skill_id.clone()),
                        skill_version: Some(m.version.clone()),
                        mcp_server: Some("local:rain_stub".to_owned()),
                        mcp_tool: Some("rain.skills.search".to_owned()),
                        model_name: None,
                        token_input: 0,
                        token_output: 0,
                        cost_microcents: 0,
                        status: "ok".to_owned(),
                        payload_json: serde_json::json!({
                            "summary": format!("Routed {}@{} (score={})", m.skill_id, m.version, m.score),
                            "score": m.score,
                            "match_reasons": m.match_reasons,
                        }),
                        truncated: false,
                    },
                )
                .await?;
                trace_events.push(ev_skill);
                routed_skills.push(m);
            }
        }
    }

    let pinned_skill_strings: Vec<String> = routed_skills
        .iter()
        .map(|m| format!("{}@{}#{}", m.skill_id, m.version, m.sha256))
        .collect();

    // 4. Resolve scheduling pool & booking URL
    let pools = list_pools(&mut tx).await?;
    let selected_pool = match req.booking_pool_id.as_deref() {
        Some(pid) => pools.iter().find(|p| p.id == pid).cloned(),
        None => pools.first().cloned(),
    };
    let booking_url = selected_pool.as_ref().map_or_else(
        || "https://cal.diy/elephant/intro".to_owned(),
        |p| {
            let base = p.cal_base_url.trim_end_matches('/');
            if base.is_empty() {
                format!("https://cal.diy/{}", p.slug)
            } else {
                format!("{base}/{}", p.slug)
            }
        },
    );

    // 5. Create campaign linked to this agent run
    let icp_json = serde_json::to_value(&req.icp).unwrap_or_else(|_| serde_json::json!({}));
    let channels_json = serde_json::to_value(&req.channels).unwrap_or_else(|_| serde_json::json!(["email"]));
    let pinned_skills_json =
        serde_json::to_value(&pinned_skill_strings).unwrap_or_else(|_| serde_json::json!([]));

    let campaign = create_campaign(
        &mut tx,
        &CreateCampaignInput {
            name: req.campaign_name.clone(),
            offer_summary: req.offer_summary.clone(),
            icp_json,
            channels_json,
            pinned_skills_json,
            booking_pool_id: selected_pool.as_ref().map(|p| p.id.clone()),
            created_by: auth.user_id.clone(),
        },
    )
    .await?;

    // 6. Resolve sender accounts (mailbox + LinkedIn seat)
    let default_mailbox_id = match req.mailbox_id.clone() {
        Some(mid) => mid,
        None => list_mailboxes(&mut tx)
            .await?
            .into_iter()
            .next()
            .map_or_else(String::new, |m| m.id),
    };
    let default_linkedin_id = match req.linkedin_account_id.clone() {
        Some(lid) => lid,
        None => list_linkedin_accounts(&mut tx)
            .await?
            .into_iter()
            .next()
            .map_or_else(String::new, |a| a.id),
    };

    // 7. Resolve target contacts
    let target_contacts: Vec<ContactRecord> = if req.contact_ids.is_empty() {
        list_contacts(
            &mut tx,
            &ContactQuery {
                limit: Some(20),
                ..ContactQuery::default()
            },
        )
        .await?
    } else {
        let mut out = Vec::with_capacity(req.contact_ids.len());
        for cid in &req.contact_ids {
            out.push(get_contact(&mut tx, cid).await?);
        }
        out
    };

    // Locate WASM executable scoring skill
    let wasm_skill: Option<&SkillArtifact> = catalog
        .iter()
        .find(|a| a.kind == SkillKind::WasmExecutable && a.wasm_module_base64.is_some());
    let (wasm_skill_id, wasm_skill_ver, wasm_bytes) = if let Some(art) = wasm_skill {
        let raw = art
            .wasm_module_base64
            .as_deref()
            .and_then(|b64| STANDARD.decode(b64.trim()).ok())
            .unwrap_or_else(|| gtm_skills::SEED_SIGNAL_SCORER_WASM.to_vec());
        (art.skill_id.clone(), art.version.clone(), raw)
    } else {
        (
            "rain.elephant.signal-score-wasm".to_owned(),
            "1.0.0".to_owned(),
            gtm_skills::SEED_SIGNAL_SCORER_WASM.to_vec(),
        )
    };
    let wasm_pin = format!("{wasm_skill_id}@{wasm_skill_ver}");
    let wasm_cfg = WasmSandboxConfig::default();

    // 8. Score each target contact (tri-state + wasmtime) and generate cited drafts
    let mut contact_scores = Vec::new();
    let mut drafts = Vec::new();
    let postal_address = req
        .postal_address
        .clone()
        .unwrap_or_else(|| "500 Congress Ave, Austin, TX 78701".to_owned());

    let mut allowed_hosts = vec!["cal.diy".to_owned()];
    if let Some(host) = normalize_domain(&booking_url) {
        allowed_hosts.push(host);
    }

    for contact in &target_contacts {
        let sup_check = SuppressionCheck {
            email: contact.primary_email.as_deref(),
            domain: None,
            phone: None,
            linkedin: contact.linkedin_slug.as_deref(),
        };
        if is_suppressed(&mut tx, &state.gdpr_tombstone_key, &sup_check).await? {
            continue;
        }

        let company = match contact.company_id.as_deref() {
            Some(cid) => get_company(&mut tx, cid).await.ok(),
            None => None,
        };
        let mut obs = list_observations(&mut tx, None, Some(&contact.id), Some(5)).await?;
        if obs.is_empty()
            && let Some(ref cid) = contact.company_id
        {
            obs = list_observations(&mut tx, Some(cid), None, Some(5)).await?;
        }

        // Compute Model 3 tri-state fit score + run real wasmtime sandbox boost
        let fit_input = build_fit_input_for_contact(
            contact,
            company.as_ref().map(|c| c.industry.as_str()),
            &req.icp,
            obs.len(),
        );
        let breakdown = compute_fit_score(&fit_input);
        let tri_state_total = i32::from(breakdown.total);

        let bytes_for_wasm = wasm_bytes.clone();
        let cfg_for_wasm = wasm_cfg.clone();
        let wasm_boosted = tokio::task::spawn_blocking(move || {
            run_wasm_score_skill(&bytes_for_wasm, tri_state_total, &cfg_for_wasm)
        })
        .await
        .map_err(|_| ApiError::internal("WASM scoring task panicked"))?
        .map_err(|err| ApiError::unprocessable("wasm_sandbox_error", err.to_string()))?;

        let final_fit = u8::try_from(wasm_boosted.clamp(0, 100)).unwrap_or(0);
        let breakdown_json = serde_json::to_value(&breakdown.breakdown)
            .unwrap_or_else(|_| serde_json::json!([]));
        let _ = update_contact_fit(&mut tx, &contact.id, i16::from(final_fit), breakdown_json)
            .await?;

        let ev_wasm = record_trace_event(
            &mut tx,
            &RecordTraceEventInput {
                run_id: run.id.clone(),
                prompt_id: "step_3_wasm_score".to_owned(),
                seq: None,
                event_action: "wasm.score_eval".to_owned(),
                event_fidelity: "observed".to_owned(),
                collection_surface: "wasmtime_sandbox".to_owned(),
                risk_class: "none".to_owned(),
                skill_id: Some(wasm_skill_id.clone()),
                skill_version: Some(wasm_skill_ver.clone()),
                mcp_server: None,
                mcp_tool: None,
                model_name: Some("wasmtime-cranelift".to_owned()),
                token_input: 64,
                token_output: 16,
                cost_microcents: 100,
                status: "ok".to_owned(),
                payload_json: serde_json::json!({
                    "summary": format!(
                        "Scored {} via {}: tri_state={} -> wasm={}",
                        contact.full_name, wasm_pin, breakdown.total, final_fit
                    ),
                    "contact_id": contact.id,
                    "tri_state_score": breakdown.total,
                    "wasm_boosted_score": wasm_boosted,
                }),
                truncated: false,
            },
        )
        .await?;
        trace_events.push(ev_wasm);

        contact_scores.push(ContactScoreSummary {
            contact_id: contact.id.clone(),
            tri_state_score: breakdown.total,
            wasm_boosted_score: wasm_boosted,
            final_fit_score: final_fit,
            wasm_skill_pin: wasm_pin.clone(),
            breakdown,
        });

        let Some(top_obs) = obs.first() else {
            // Mandatory citation rule: never draft personalized copy without a verified observation!
            continue;
        };
        let obs_ids = vec![top_obs.id.clone()];
        let first_name = contact
            .full_name
            .split_whitespace()
            .next()
            .unwrap_or("there");
        let company_label = company
            .as_ref()
            .map_or("your team", |c| c.name.as_str());
        let clean_quote = sanitize_quote_for_humanizer(&top_obs.verbatim_quote);
        let clean_offer = sanitize_quote_for_humanizer(&req.offer_summary);
        let country_opt = if contact.country_code.trim().is_empty() {
            Some("US")
        } else {
            Some(contact.country_code.as_str())
        };
        let gdpr_footer = if is_eea_or_uk_country(country_opt) {
            "\n\nPrivacy notice (GDPR Art. 14): sourced from public records; reply stop to opt out."
        } else {
            ""
        };

        for ch in &req.channels {
            let (channel_kind, channel_db_str, recipient_opt, sender_id, subject, body_text) =
                match ch.as_str() {
                    "email" => {
                        let subj = format!("Quick note on {company_label}");
                        let body = format!(
                            "Hi {first_name},\n\nSaw {company_label} noted: \"{clean_quote}\". {clean_offer}\n\nOpen to a 15-minute chat next week? {booking_url}{gdpr_footer}"
                        );
                        (
                            ChannelKind::Email,
                            "email",
                            contact.primary_email.clone(),
                            default_mailbox_id.clone(),
                            subj,
                            body,
                        )
                    }
                    "linkedin" | "linkedin_invite" => {
                        let mut body = format!(
                            "Hi {first_name}, saw {company_label}'s update (\"{clean_quote}\"). {clean_offer} Happy to connect: {booking_url}"
                        );
                        if body.chars().count() > 295 {
                            body = body.chars().take(292).collect::<String>();
                            body.push_str("...");
                        }
                        (
                            ChannelKind::LinkedinInvite,
                            "linkedin_invite",
                            contact
                                .linkedin_slug
                                .clone()
                                .or_else(|| contact.linkedin_url.clone()),
                            default_linkedin_id.clone(),
                            String::new(),
                            body,
                        )
                    }
                    "linkedin_dm" => {
                        let body = format!(
                            "Hi {first_name}, saw {company_label} shared \"{clean_quote}\". {clean_offer} Worth a quick 15-minute conversation? {booking_url}"
                        );
                        (
                            ChannelKind::LinkedinDm,
                            "linkedin_dm",
                            contact
                                .linkedin_slug
                                .clone()
                                .or_else(|| contact.linkedin_url.clone()),
                            default_linkedin_id.clone(),
                            String::new(),
                            body,
                        )
                    }
                    _ => continue,
                };

            let Some(recipient_canonical) = recipient_opt else {
                continue;
            };

            let hum_report = evaluate_humanizer(&HumanizerInput {
                channel: channel_kind,
                step_number: 1,
                recipient_email: if channel_kind == ChannelKind::Email {
                    Some(recipient_canonical.clone())
                } else {
                    None
                },
                recipient_country: country_opt.map(ToOwned::to_owned),
                company_name: company.as_ref().map(|c| c.name.clone()),
                subject: subject.clone(),
                body: body_text.clone(),
                allowed_hosts: allowed_hosts.clone(),
                cited_observation_ids: obs_ids.clone(),
                postal_address: Some(postal_address.clone()),
                require_gdpr_art14: false,
                has_explicit_opt_in: false,
                canary_token: None,
            });
            if !hum_report.passed {
                continue;
            }

            let gate_report_json = serde_json::json!({
                "humanizer": hum_report,
                "glass_box": {
                    "recalled_memory_count": recalled_memories.len(),
                    "routed_skills": routed_skills.iter().map(|s| serde_json::json!({
                        "skill_id": s.skill_id,
                        "version": s.version,
                        "score": s.score,
                        "match_reasons": s.match_reasons,
                    })).collect::<Vec<_>>(),
                    "evidence_url": top_obs.evidence_url,
                    "verbatim_quote": top_obs.verbatim_quote,
                    "wasm_fit_score": final_fit,
                }
            });

            let draft = create_outbox_draft(
                &mut tx,
                &CreateOutboxDraftInput {
                    campaign_id: campaign.id.clone(),
                    contact_id: contact.id.clone(),
                    company_id: contact.company_id.clone(),
                    channel: channel_db_str.to_owned(),
                    step_number: 1,
                    sender_account_id: sender_id,
                    recipient_canonical,
                    subject,
                    body_text,
                    booking_url: booking_url.clone(),
                    skill_pins: pinned_skill_strings.clone(),
                    observation_ids: obs_ids.clone(),
                    gate_report_json,
                    scheduled_for: None,
                },
            )
            .await?;

            let primary_skill = routed_skills.first();
            let ev_draft = record_trace_event(
                &mut tx,
                &RecordTraceEventInput {
                    run_id: run.id.clone(),
                    prompt_id: "step_4_draft_outreach".to_owned(),
                    seq: None,
                    event_action: "outbox.draft_created".to_owned(),
                    event_fidelity: "observed".to_owned(),
                    collection_surface: "gtm_agent".to_owned(),
                    risk_class: "consequential_action".to_owned(),
                    skill_id: primary_skill.map(|s| s.skill_id.clone()),
                    skill_version: primary_skill.map(|s| s.version.clone()),
                    mcp_server: None,
                    mcp_tool: None,
                    model_name: Some("elephant-gtm-drafter-v1".to_owned()),
                    token_input: 420,
                    token_output: 145,
                    cost_microcents: 2_400,
                    status: "ok".to_owned(),
                    payload_json: serde_json::json!({
                        "summary": format!(
                            "Drafted {} message {} for {} citing {}",
                            draft.channel, draft.id, contact.full_name, top_obs.id
                        ),
                        "outbox_id": draft.id,
                        "channel": draft.channel,
                        "approval_hash": draft.approval_hash,
                    }),
                    truncated: false,
                },
            )
            .await?;
            trace_events.push(ev_draft);
            drafts.push(draft);
        }
    }

    // 9. Evaluate Beacon threat rules over all recorded trace events
    let signal_events = trace_records_to_signals(&trace_events);
    let security_verdict = evaluate_run_trace(&signal_events);
    for finding in &security_verdict.findings {
        let _ = record_security_finding(
            &mut tx,
            &RecordSecurityFindingInput {
                run_id: Some(run.id.clone()),
                outbox_message_id: None,
                inbox_message_id: None,
                rule_id: finding.rule_id.clone(),
                category: finding.category.clone(),
                severity: severity_as_str(finding.severity).to_owned(),
                risk_class: risk_class_as_str(finding.risk_class).to_owned(),
                owasp_llm: finding.owasp_llm.clone(),
                mitre_atlas: finding.mitre_atlas.clone().unwrap_or_default(),
                reason: finding.reason.clone(),
                evidence_event_ids: finding.evidence_event_ids.clone(),
                lethal_trifecta_triggered: finding.lethal_trifecta,
                blocked_egress: finding.block_egress,
            },
        )
        .await?;
    }

    // 10. Transition run to `awaiting_approval` with Glass-Box verifier summary
    let verifier_report_json = serde_json::json!({
        "glass_box": {
            "recalled_memories_count": recalled_memories.len(),
            "routed_skills": routed_skills,
            "contact_scores_count": contact_scores.len(),
            "drafts_created": drafts.len(),
            "booking_url": booking_url,
            "lethal_trifecta_triggered": security_verdict.lethal_trifecta_triggered,
            "findings_count": security_verdict.findings.len(),
        }
    });

    let updated_run = update_agent_run_state(
        &mut tx,
        &run.id,
        "awaiting_approval",
        None,
        Some(&verifier_report_json),
        Some(&campaign.id),
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "agent.brief_completed".to_owned(),
            target_type: "agent_run".to_owned(),
            target_id: updated_run.id.clone(),
            metadata_json: serde_json::json!({
                "campaign_id": campaign.id,
                "drafts_created": drafts.len(),
                "routed_skills_count": routed_skills.len(),
                "trace_events_count": trace_events.len(),
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(AgentBriefResponse {
            run: updated_run,
            campaign_id: campaign.id,
            booking_url,
            recalled_memories,
            routed_skills,
            contact_scores,
            drafts,
            security_verdict,
            trace_events,
        }),
    ))
}

/// Lists long-horizon agent runs for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/agent/runs",
    tag = "agent",
    params(ListAgentRunsParams),
    responses(
        (status = 200, description = "Agent runs", body = Vec<AgentRunRecord>)
    )
)]
pub async fn list_agent_runs_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListAgentRunsParams>,
) -> Result<Json<Vec<AgentRunRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_agent_runs(&mut tx, params.state.as_deref(), params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Lists OTel-normalized trace events for an agent run (`?format=jsonl` for OTLP/SIEM export).
#[utoipa::path(
    get,
    path = "/v1/gtm/agent/runs/{id}/traces",
    tag = "agent",
    params(
        ("id" = String, Path, description = "Agent run ID"),
        TraceExportParams
    ),
    responses(
        (status = 200, description = "Ordered trace events (JSON array or NDJSON when format=jsonl)", body = Vec<AgentTraceEventRecord>)
    )
)]
pub async fn get_run_traces_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Query(params): Query<TraceExportParams>,
) -> Result<Response, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let _ = get_agent_run(&mut tx, &id).await?;
    let events = list_trace_events(&mut tx, &id).await?;
    tx.commit().await?;

    if params
        .format
        .as_deref()
        .is_some_and(|f| f.eq_ignore_ascii_case("jsonl"))
    {
        let mut ndjson = String::new();
        for ev in &events {
            let line = serde_json::to_string(ev)
                .map_err(|_| ApiError::internal("failed to serialize trace event"))?;
            ndjson.push_str(&line);
            ndjson.push('\n');
        }
        let mut resp = ndjson.into_response();
        resp.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/x-ndjson; charset=utf-8"),
        );
        Ok(resp)
    } else {
        Ok(Json(events).into_response())
    }
}

/// Appends a trace event to an agent run and re-evaluates Beacon threat rules
/// (including Lethal-Trifecta egress blocking).
#[utoipa::path(
    post,
    path = "/v1/gtm/agent/runs/{id}/traces",
    tag = "agent",
    params(("id" = String, Path, description = "Agent run ID")),
    request_body = AppendRunTraceRequest,
    responses(
        (status = 201, description = "Trace event appended and threat rules evaluated", body = AppendRunTraceResponse),
        (status = 404, description = "Agent run not found", body = ErrorEnvelope)
    )
)]
pub async fn append_run_trace_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<AppendRunTraceRequest>,
) -> Result<(StatusCode, Json<AppendRunTraceResponse>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let _ = get_agent_run(&mut tx, &id).await?;

    let event = record_trace_event(
        &mut tx,
        &RecordTraceEventInput {
            run_id: id.clone(),
            prompt_id: req.prompt_id,
            seq: None,
            event_action: req.event_action,
            event_fidelity: req.event_fidelity,
            collection_surface: req.collection_surface,
            risk_class: req.risk_class,
            skill_id: req.skill_id,
            skill_version: req.skill_version,
            mcp_server: req.mcp_server,
            mcp_tool: req.mcp_tool,
            model_name: req.model_name,
            token_input: req.token_input,
            token_output: req.token_output,
            cost_microcents: req.cost_microcents,
            status: req.status,
            payload_json: req.payload_json,
            truncated: req.truncated,
        },
    )
    .await?;

    let all_events = list_trace_events(&mut tx, &id).await?;
    let signals = trace_records_to_signals(&all_events);
    let security_verdict = evaluate_run_trace(&signals);

    let existing_findings = list_security_findings(&mut tx, Some(&id), None, Some(200)).await?;
    let existing_rules: HashSet<String> = existing_findings
        .iter()
        .map(|f| format!("{}:{}", f.rule_id, f.evidence_event_ids_json))
        .collect();

    let mut persisted_findings = Vec::new();
    for f in &security_verdict.findings {
        let ev_json = serde_json::to_value(&f.evidence_event_ids)
            .unwrap_or_else(|_| serde_json::json!([]));
        let dedupe_key = format!("{}:{}", f.rule_id, ev_json);
        if existing_rules.contains(&dedupe_key) {
            continue;
        }
        let rec = record_security_finding(
            &mut tx,
            &RecordSecurityFindingInput {
                run_id: Some(id.clone()),
                outbox_message_id: None,
                inbox_message_id: None,
                rule_id: f.rule_id.clone(),
                category: f.category.clone(),
                severity: severity_as_str(f.severity).to_owned(),
                risk_class: risk_class_as_str(f.risk_class).to_owned(),
                owasp_llm: f.owasp_llm.clone(),
                mitre_atlas: f.mitre_atlas.clone().unwrap_or_default(),
                reason: f.reason.clone(),
                evidence_event_ids: f.evidence_event_ids.clone(),
                lethal_trifecta_triggered: f.lethal_trifecta,
                blocked_egress: f.block_egress,
            },
        )
        .await?;
        persisted_findings.push(rec);
    }

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(AppendRunTraceResponse {
            event,
            security_verdict,
            persisted_findings,
        }),
    ))
}

/// Computes all 6 Beacon-inspired structured Lens payloads for an agent run.
#[utoipa::path(
    get,
    path = "/v1/gtm/agent/runs/{id}/lenses",
    tag = "agent",
    params(("id" = String, Path, description = "Agent run ID")),
    responses(
        (status = 200, description = "All 6 structured Beacon run lenses", body = RunLensesResponse),
        (status = 404, description = "Agent run not found", body = ErrorEnvelope)
    )
)]
pub async fn get_run_lenses_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<RunLensesResponse>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let run = get_agent_run(&mut tx, &id).await?;
    let traces = list_trace_events(&mut tx, &id).await?;
    let persisted_findings = list_security_findings(&mut tx, Some(&id), None, Some(200)).await?;
    let outbox_rows = if let Some(ref cid) = run.campaign_id {
        list_outbox_messages(
            &mut tx,
            &OutboxFilter {
                campaign_id: Some(cid.clone()),
                limit: Some(200),
                ..OutboxFilter::default()
            },
        )
        .await?
    } else {
        Vec::new()
    };
    tx.commit().await?;

    // Lens 1: skills_loaded
    let mut skills_map: BTreeMap<(String, String), Vec<String>> = BTreeMap::new();
    for ev in &traces {
        if let Some(ref sid) = ev.skill_id {
            let ver = ev.skill_version.clone().unwrap_or_else(|| "1.0.0".to_owned());
            skills_map
                .entry((sid.clone(), ver))
                .or_default()
                .push(ev.id.clone());
        }
    }
    let skills_loaded: Vec<SkillLoadedLensEntry> = skills_map
        .into_iter()
        .map(|((skill_id, skill_version), trace_event_ids)| SkillLoadedLensEntry {
            skill_id,
            skill_version,
            event_count: trace_event_ids.len(),
            trace_event_ids,
        })
        .collect();

    // Lens 2: approvals_policy
    let mut needs_approval = 0usize;
    let mut approved = 0usize;
    let mut sent_real = 0usize;
    let mut sent_simulated = 0usize;
    let mut rejected = 0usize;
    let mut dwells: Vec<u64> = Vec::new();
    for msg in &outbox_rows {
        match msg.status.as_str() {
            "needs_approval" => needs_approval += 1,
            "approved" | "queued" | "sending" => approved += 1,
            "sent" => {
                if msg.is_real_send_fact {
                    sent_real += 1;
                } else {
                    sent_simulated += 1;
                }
            }
            "rejected" => rejected += 1,
            _ => {}
        }
        if let Some(d) = msg.review_dwell_ms
            && d >= 0
        {
            dwells.push(u64::try_from(d).unwrap_or(0));
        }
    }
    dwells.sort_unstable();
    let median_dwell_ms = if dwells.is_empty() {
        10_000
    } else {
        dwells[dwells.len() / 2]
    };
    let review_health = evaluate_review_health(median_dwell_ms, 0.0, 1.0);
    let approvals_policy = ApprovalsPolicyLens {
        total_drafts: outbox_rows.len(),
        needs_approval,
        approved,
        sent_real,
        sent_simulated,
        rejected,
        median_dwell_ms,
        review_health,
    };

    // Lens 3: security_review
    let signals = trace_records_to_signals(&traces);
    let verdict = evaluate_run_trace(&signals);
    let open_findings_count = persisted_findings
        .iter()
        .filter(|f| f.disposition == "open" || f.disposition == "enforced")
        .count();
    let lethal_trifecta_triggered = verdict.lethal_trifecta_triggered
        || persisted_findings
            .iter()
            .any(|f| f.lethal_trifecta_triggered);
    let egress_blocked = verdict.block_egress
        || persisted_findings
            .iter()
            .any(|f| f.blocked_egress && matches!(f.disposition.as_str(), "open" | "enforced"));
    let security_review = SecurityReviewLens {
        verdict,
        persisted_findings,
        open_findings_count,
        lethal_trifecta_triggered,
        egress_blocked,
    };

    // Lens 4: mcp_calls
    let mcp_calls: Vec<McpCallLensEntry> = traces
        .iter()
        .filter(|ev| ev.mcp_server.is_some() || ev.mcp_tool.is_some())
        .map(|ev| McpCallLensEntry {
            event_id: ev.id.clone(),
            mcp_server: ev.mcp_server.clone().unwrap_or_default(),
            mcp_tool: ev.mcp_tool.clone().unwrap_or_default(),
            status: ev.status.clone(),
            occurred_at: ev.occurred_at,
        })
        .collect();

    // Lens 5: token_bill
    let mut total_token_input = 0_i64;
    let mut total_token_output = 0_i64;
    let mut total_cost_microcents = 0_i64;
    let mut model_map: BTreeMap<String, (i64, i64, i64, usize)> = BTreeMap::new();
    for ev in &traces {
        let inp = i64::from(ev.token_input.max(0));
        let out = i64::from(ev.token_output.max(0));
        let cost = ev.cost_microcents.max(0);
        total_token_input = total_token_input.saturating_add(inp);
        total_token_output = total_token_output.saturating_add(out);
        total_cost_microcents = total_cost_microcents.saturating_add(cost);
        if inp > 0 || out > 0 || cost > 0 || ev.model_name.is_some() {
            let model = ev
                .model_name
                .clone()
                .unwrap_or_else(|| "unspecified".to_owned());
            let entry = model_map.entry(model).or_insert((0, 0, 0, 0));
            entry.0 = entry.0.saturating_add(inp);
            entry.1 = entry.1.saturating_add(out);
            entry.2 = entry.2.saturating_add(cost);
            entry.3 += 1;
        }
    }
    let by_model: Vec<ModelTokenBill> = model_map
        .into_iter()
        .map(|(model_name, (ti, to, cost, count))| ModelTokenBill {
            model_name,
            token_input: ti,
            token_output: to,
            cost_microcents: cost,
            event_count: count,
        })
        .collect();
    let token_bill = TokenBillLens {
        total_token_input,
        total_token_output,
        total_cost_microcents,
        by_model,
    };

    // Lens 6: failures_retries
    let failures_retries: Vec<FailureRetryLensEntry> = traces
        .iter()
        .filter(|ev| ev.status != "ok")
        .map(|ev| FailureRetryLensEntry {
            event_id: ev.id.clone(),
            event_action: ev.event_action.clone(),
            status: ev.status.clone(),
            occurred_at: ev.occurred_at,
            payload_json: ev.payload_json.clone(),
        })
        .collect();

    Ok(Json(RunLensesResponse {
        run_id: run.id,
        skills_loaded,
        approvals_policy,
        security_review,
        mcp_calls,
        token_bill,
        failures_retries,
    }))
}

/// Builds a secret-redacted, deterministic `<= 48 KiB` Markdown handoff brief for an agent run.
#[utoipa::path(
    get,
    path = "/v1/gtm/agent/runs/{id}/handoff",
    tag = "agent",
    params(("id" = String, Path, description = "Agent run ID")),
    responses(
        (status = 200, description = "Bounded 48 KiB redacted handoff brief", body = HandoffBrief),
        (status = 404, description = "Agent run not found", body = ErrorEnvelope)
    )
)]
pub async fn get_run_handoff_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<HandoffBrief>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let run = get_agent_run(&mut tx, &id).await?;
    let traces = list_trace_events(&mut tx, &id).await?;
    let findings = list_security_findings(&mut tx, Some(&id), Some("open"), Some(200)).await?;

    let (campaign_name, offer_summary, pending_approvals) = if let Some(ref cid) = run.campaign_id {
        let camp = get_campaign(&mut tx, cid).await.ok();
        let pending = list_outbox_messages(
            &mut tx,
            &OutboxFilter {
                campaign_id: Some(cid.clone()),
                status: Some("needs_approval".to_owned()),
                limit: Some(200),
                ..OutboxFilter::default()
            },
        )
        .await?
        .len();
        match camp {
            Some(c) => (c.name, c.offer_summary, pending),
            None => (run.id.clone(), run.brief_text.clone(), pending),
        }
    } else {
        (run.id.clone(), run.brief_text.clone(), 0)
    };
    tx.commit().await?;

    let mut active_skills = Vec::new();
    let mut seen_sk = HashSet::new();
    let mut steps = Vec::with_capacity(traces.len());
    for ev in &traces {
        if let Some(ref sid) = ev.skill_id {
            let label = format!(
                "{sid}@{}",
                ev.skill_version.as_deref().unwrap_or("1.0.0")
            );
            if seen_sk.insert(label.clone()) {
                active_skills.push(label);
            }
        }
        let summary = ev
            .payload_json
            .get("summary")
            .and_then(serde_json::Value::as_str)
            .map_or_else(|| ev.payload_json.to_string(), ToOwned::to_owned);
        steps.push(HandoffStep {
            event_id: ev.id.clone(),
            occurred_at: ev.occurred_at.to_rfc3339(),
            surface: ev.collection_surface.clone(),
            action: ev.event_action.clone(),
            summary,
        });
    }

    let brief = build_redacted_handoff_brief(&HandoffBriefRequest {
        run_id: run.id,
        campaign_name,
        offer_summary,
        active_skills,
        pending_approvals,
        open_findings: findings.len(),
        steps,
    });

    Ok(Json(brief))
}

/// Lists proactive agent proposals for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/agent/proposals",
    tag = "agent",
    params(ListProposalsParams),
    responses(
        (status = 200, description = "Agent proposals", body = Vec<AgentProposalRecord>)
    )
)]
pub async fn list_proposals_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListProposalsParams>,
) -> Result<Json<Vec<AgentProposalRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_agent_proposals(&mut tx, params.status.as_deref(), params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a new proactive agent proposal (`status = 'pending'`).
#[utoipa::path(
    post,
    path = "/v1/gtm/agent/proposals",
    tag = "agent",
    request_body = CreateAgentProposalInput,
    responses(
        (status = 201, description = "Proposal created", body = AgentProposalRecord)
    )
)]
pub async fn create_proposal_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreateAgentProposalInput>,
) -> Result<(StatusCode, Json<AgentProposalRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let prop = create_agent_proposal(&mut tx, &input).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(prop)))
}

/// Records a human decision (`approved` or `dismissed`) on an agent proposal.
#[utoipa::path(
    post,
    path = "/v1/gtm/agent/proposals/{id}/decide",
    tag = "agent",
    params(("id" = String, Path, description = "Proposal ID")),
    request_body = DecideProposalRequest,
    responses(
        (status = 200, description = "Proposal updated", body = AgentProposalRecord),
        (status = 404, description = "Proposal not found", body = ErrorEnvelope)
    )
)]
pub async fn decide_proposal_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<DecideProposalRequest>,
) -> Result<Json<AgentProposalRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let prop = update_proposal_status(&mut tx, &id, &req.status).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "agent.proposal_decided".to_owned(),
            target_type: "agent_proposal".to_owned(),
            target_id: prop.id.clone(),
            metadata_json: serde_json::json!({ "status": prop.status }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(prop))
}

/// Lists review-gated memory candidates.
#[utoipa::path(
    get,
    path = "/v1/gtm/memory/candidates",
    tag = "memory",
    params(ListMemoryCandidatesParams),
    responses(
        (status = 200, description = "Memory candidates", body = Vec<MemoryCandidateRecord>)
    )
)]
pub async fn list_memory_candidates_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListMemoryCandidatesParams>,
) -> Result<Json<Vec<MemoryCandidateRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_memory_candidates(&mut tx, params.state.as_deref(), params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a trace-cited memory candidate awaiting human review.
#[utoipa::path(
    post,
    path = "/v1/gtm/memory/candidates",
    tag = "memory",
    request_body = CreateMemoryCandidateRequest,
    responses(
        (status = 201, description = "Memory candidate created", body = MemoryCandidateRecord)
    )
)]
pub async fn create_memory_candidate_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<CreateMemoryCandidateRequest>,
) -> Result<(StatusCode, Json<MemoryCandidateRecord>), ApiError> {
    let created_by = req
        .created_by
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rec = create_memory_candidate(
        &mut tx,
        &CreateMemoryCandidateInput {
            source_run_id: req.source_run_id,
            trace_event_ids: req.trace_event_ids,
            kind: req.kind,
            title: req.title,
            applicability: req.applicability,
            body_markdown: req.body_markdown,
            evaluator_task_success: req.evaluator_task_success,
            evaluator_reusable_score: req.evaluator_reusable_score,
            evaluator_evidence_score: req.evaluator_evidence_score,
            created_by,
        },
    )
    .await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "memory.candidate_created".to_owned(),
            target_type: "memory_candidate".to_owned(),
            target_id: rec.id.clone(),
            metadata_json: serde_json::json!({
                "kind": rec.kind,
                "source_run_id": rec.source_run_id,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

/// Applies a human review decision (`approve | reject | supersede`) to a memory candidate.
#[utoipa::path(
    post,
    path = "/v1/gtm/memory/candidates/{id}/review",
    tag = "memory",
    params(("id" = String, Path, description = "Memory candidate ID")),
    request_body = ReviewMemoryCandidateRequest,
    responses(
        (status = 200, description = "Memory candidate reviewed", body = MemoryCandidateRecord),
        (status = 400, description = "Invalid review action", body = ErrorEnvelope)
    )
)]
pub async fn review_memory_candidate_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<ReviewMemoryCandidateRequest>,
) -> Result<Json<MemoryCandidateRecord>, ApiError> {
    let decision = match req.action.trim().to_ascii_lowercase().as_str() {
        "approve" => ReviewCandidateDecision::Approve {
            ttl_days: req.ttl_days,
        },
        "reject" => ReviewCandidateDecision::Reject,
        "supersede" => {
            let sup = req.superseded_by_id.ok_or_else(|| {
                ApiError::bad_request("`supersede` action requires `superseded_by_id`")
            })?;
            ReviewCandidateDecision::Supersede {
                superseded_by_id: sup,
            }
        }
        other => {
            return Err(ApiError::bad_request(format!(
                "invalid memory review action `{other}` (expected approve, reject, or supersede)"
            )));
        }
    };

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let updated = review_memory_candidate(
        &mut tx,
        &ReviewMemoryCandidateInput {
            candidate_id: id,
            reviewed_by: auth.user_id.clone(),
            review_reason: req.review_reason,
            decision,
        },
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: format!("memory.candidate_{}", updated.state),
            target_type: "memory_candidate".to_owned(),
            target_id: updated.id.clone(),
            metadata_json: serde_json::json!({
                "approved_memory_id": updated.approved_memory_id,
                "review_reason": updated.review_reason,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok(Json(updated))
}

/// Promotes an approved memory candidate into a PII-scrubbed, linted, Ed25519-signed
/// `SKILL.md` and installs it directly into `gtm.rain_skill_cache`.
#[utoipa::path(
    post,
    path = "/v1/gtm/memory/candidates/{id}/promote",
    tag = "memory",
    params(("id" = String, Path, description = "Approved memory candidate ID")),
    request_body = PromoteMemoryRequest,
    responses(
        (status = 200, description = "Approved memory promoted to signed SKILL.md and installed in cache", body = PromoteMemoryResponse),
        (status = 409, description = "Candidate not approved", body = ErrorEnvelope),
        (status = 422, description = "Promotion eligibility, PII scrub, or threat check failed", body = ErrorEnvelope)
    )
)]
pub async fn promote_memory_candidate_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<PromoteMemoryRequest>,
) -> Result<Json<PromoteMemoryResponse>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let candidates = list_memory_candidates(&mut tx, None, Some(200)).await?;
    let candidate = candidates
        .into_iter()
        .find(|c| c.id == id)
        .ok_or_else(|| ApiError::not_found(format!("memory candidate `{id}` not found")))?;

    if candidate.state != "approved" {
        return Err(ApiError::conflict(format!(
            "memory candidate `{}` is in state `{}` (must be `approved` before promotion)",
            candidate.id, candidate.state
        )));
    }

    let trace_event_ids: Vec<String> =
        serde_json::from_value(candidate.trace_event_ids_json.clone()).unwrap_or_default();
    let draft = MemoryCandidateDraft {
        id: candidate.id.clone(),
        source_run_id: candidate
            .source_run_id
            .clone()
            .unwrap_or_else(|| "manual-run".to_owned()),
        trace_event_ids,
        kind: candidate.kind.clone(),
        title: candidate.title.clone(),
        applicability: candidate.applicability.clone(),
        body_markdown: candidate.body_markdown.clone(),
        task_success_score: candidate.evaluator_task_success.unwrap_or(0.0),
        reusable_score: candidate.evaluator_reusable_score.unwrap_or(0.0),
        evidence_score: candidate.evaluator_evidence_score.unwrap_or(0.0),
    };

    let author = req
        .author
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Elephant Tenant Playbook Desk".to_owned());

    let promoted = promote_approved_memory_to_skill(
        &draft,
        &req.slug,
        &author,
        req.royalty_bps,
        req.for_rain_marketplace,
    )
    .map_err(|err| ApiError::unprocessable("memory_promotion_rejected", err))?;

    // Build and Ed25519-sign the resulting SkillArtifact for `gtm.rain_skill_cache`
    let skill_id = format!("tenant.memory.{}", promoted.slug);
    let channels = if req.channels.is_empty() {
        vec!["email".to_owned(), "linkedin".to_owned()]
    } else {
        req.channels.clone()
    };
    let unsigned = SkillArtifact {
        skill_id: skill_id.clone(),
        version: req.version.clone(),
        sha256: sha256_hex(promoted.skill_markdown.as_bytes()),
        ed25519_signature: String::new(),
        signing_key_id: "elephant-memory-signer".to_owned(),
        kind: SkillKind::DeclarativeMarkdown,
        category: promoted.kind.clone(),
        author_name: promoted.author.clone(),
        royalty_bps: u32::from(promoted.royalty_bps),
        channels: channels.clone(),
        personas: vec!["*".to_owned()],
        industries: vec!["*".to_owned()],
        regions: vec!["*".to_owned()],
        languages: vec!["en".to_owned()],
        allowed_tools: Vec::new(),
        max_wasm_fuel: 0,
        max_wasm_memory_bytes: 0,
        markdown_body: promoted.skill_markdown.clone(),
        wasm_module_base64: None,
    };
    let signed = sign_skill_artifact(unsigned, None, &state.skill_signing_key);

    let cached_skill = upsert_cached_skill(
        &mut tx,
        &UpsertCachedSkillInput {
            source: "uploaded".to_owned(),
            skill_id: signed.skill_id.clone(),
            version: signed.version.clone(),
            sha256: signed.sha256.clone(),
            ed25519_signature: signed.ed25519_signature.clone(),
            kind: "declarative_markdown".to_owned(),
            category: signed.category.clone(),
            author_name: signed.author_name.clone(),
            royalty_bps: i32::from(promoted.royalty_bps),
            routing_json: serde_json::json!({
                "channels": signed.channels,
                "personas": signed.personas,
                "industries": signed.industries,
                "regions": signed.regions,
                "languages": signed.languages,
                "provenance": promoted.provenance,
                "source_trace_events": promoted.source_trace_events,
            }),
            permissions_json: serde_json::json!({ "allowed_tools": [] }),
            markdown_body: signed.markdown_body,
            wasm_b64: None,
            entitled: true,
        },
    )
    .await?;

    let updated_candidate =
        mark_candidate_promoted(&mut tx, &candidate.id, &cached_skill.skill_id, &cached_skill.version)
            .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "memory.promoted_to_skill".to_owned(),
            target_type: "skill".to_owned(),
            target_id: format!("{}@{}", cached_skill.skill_id, cached_skill.version),
            metadata_json: serde_json::json!({
                "candidate_id": updated_candidate.id,
                "sha256": cached_skill.sha256,
                "redacted_categories": promoted.redacted_categories,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok(Json(PromoteMemoryResponse {
        candidate: updated_candidate,
        promoted,
        cached_skill,
    }))
}

/// Lists non-expired approved agent memory entries.
#[utoipa::path(
    get,
    path = "/v1/gtm/memory/approved",
    tag = "memory",
    params(ListApprovedMemoriesParams),
    responses(
        (status = 200, description = "Approved memory entries", body = Vec<AgentMemoryEntryRecord>)
    )
)]
pub async fn list_approved_memories_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListApprovedMemoriesParams>,
) -> Result<Json<Vec<AgentMemoryEntryRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_approved_memories(&mut tx, params.kind.as_deref(), params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Lists structured Beacon security findings for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/security/findings",
    tag = "security",
    params(ListSecurityFindingsParams),
    responses(
        (status = 200, description = "Security findings", body = Vec<SecurityFindingRecord>)
    )
)]
pub async fn list_security_findings_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListSecurityFindingsParams>,
) -> Result<Json<Vec<SecurityFindingRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_security_findings(
        &mut tx,
        params.run_id.as_deref(),
        params.disposition.as_deref(),
        params.limit,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Updates a security finding's human disposition (`open | acknowledged | dismissed | enforced`).
#[utoipa::path(
    post,
    path = "/v1/gtm/security/findings/{id}/disposition",
    tag = "security",
    params(("id" = String, Path, description = "Security finding ID")),
    request_body = FindingDispositionRequest,
    responses(
        (status = 200, description = "Finding disposition updated", body = SecurityFindingRecord),
        (status = 404, description = "Security finding not found", body = ErrorEnvelope)
    )
)]
pub async fn update_finding_disposition_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<FindingDispositionRequest>,
) -> Result<Json<SecurityFindingRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let updated = update_finding_disposition(
        &mut tx,
        &id,
        &req.disposition,
        &auth.user_id,
        &req.review_note,
    )
    .await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "security.finding_disposition_updated".to_owned(),
            target_type: "security_finding".to_owned(),
            target_id: updated.id.clone(),
            metadata_json: serde_json::json!({
                "disposition": updated.disposition,
                "rule_id": updated.rule_id,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(updated))
}

/// Lists MCP API keys for the authenticated tenant (key digests omitted).
#[utoipa::path(
    get,
    path = "/v1/gtm/agent/mcp-keys",
    tag = "agent",
    responses(
        (status = 200, description = "MCP API keys", body = Vec<McpApiKeyRecord>)
    )
)]
pub async fn list_mcp_keys_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<McpApiKeyRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_mcp_api_keys(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Issues a new RLS-enforced propose-only MCP API key (`ek_<tenant_id>_<hex>`).
#[utoipa::path(
    post,
    path = "/v1/gtm/agent/mcp-keys",
    tag = "agent",
    request_body = CreateMcpKeyRequest,
    responses(
        (status = 201, description = "MCP API key issued (raw key returned once)", body = CreatedMcpApiKey)
    )
)]
pub async fn create_mcp_key_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<CreateMcpKeyRequest>,
) -> Result<(StatusCode, Json<CreatedMcpApiKey>), ApiError> {
    let created_by = req
        .created_by
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let created = create_mcp_api_key(
        &mut tx,
        &CreateMcpApiKeyInput {
            name: req.name,
            allowed_tools: req.allowed_tools,
            created_by,
        },
    )
    .await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "agent.mcp_key_created".to_owned(),
            target_type: "mcp_api_key".to_owned(),
            target_id: created.key.id.clone(),
            metadata_json: serde_json::json!({
                "name": created.key.name,
                "allowed_tools": created.key.allowed_tools_json,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(created)))
}

/// Revokes an MCP API key immediately.
#[utoipa::path(
    delete,
    path = "/v1/gtm/agent/mcp-keys/{id}",
    tag = "agent",
    params(("id" = String, Path, description = "MCP API key ID")),
    responses(
        (status = 200, description = "MCP API key revoked", body = McpApiKeyRecord),
        (status = 404, description = "MCP API key not found", body = ErrorEnvelope)
    )
)]
pub async fn revoke_mcp_key_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<McpApiKeyRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let revoked = revoke_mcp_api_key(&mut tx, &id).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "agent.mcp_key_revoked".to_owned(),
            target_type: "mcp_api_key".to_owned(),
            target_id: revoked.id.clone(),
            metadata_json: serde_json::json!({ "revoked_at": revoked.revoked_at }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(revoked))
}

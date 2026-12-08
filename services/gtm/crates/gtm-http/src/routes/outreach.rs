// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M6 & M7 Campaigns, Mailboxes, `LinkedIn` Accounts, and Approval-Bound Outbox
//! endpoints (`/v1/gtm/outreach/*`).

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use gtm_crypto::sha256_hex;
use gtm_db::agent::{
    RecordSecurityFindingInput, has_active_lethal_trifecta, record_security_finding,
};
use gtm_db::crm::{
    RecordActivityInput, get_contact, record_activity, update_contact_stage,
};
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::outreach::{
    ApproveOutboxInput, CampaignRecord, CreateCampaignInput, CreateOutboxDraftInput,
    LinkedinAccountRecord, MailboxRecord, OutboxFilter, OutboxMessageRecord,
    UpsertLinkedinAccountInput, UpsertMailboxInput, approve_outbox_message,
    claim_approved_outbox_for_send, claim_linkedin_slot, claim_mailbox_send_slot, create_campaign,
    create_outbox_draft, create_unsubscribe_token, get_campaign, get_outbox_message,
    list_campaigns, list_linkedin_accounts, list_mailboxes, list_outbox_messages, mark_outbox_sent,
    quarantine_linkedin_account, record_linkedin_tos_consent, reject_outbox_message,
    upsert_linkedin_account, upsert_mailbox,
};
use gtm_db::prospecting::{SuppressionCheck, is_suppressed};
use gtm_db::scheduling::list_pools;
use gtm_db::skills::{EnqueueTelemetryInput, enqueue_rain_telemetry};
use gtm_domain::{
    ChannelKind, HumanizerInput, HumanizerReport, LinkedinActionKind, evaluate_humanizer,
    new_prefixed_id, normalize_domain,
};
use gtm_net::{DnsHealthInput, DnsHealthReport, evaluate_dns_health};
use gtm_skills::{
    JsonRpcRequest, MIN_HIGH_RISK_APPROVAL_DWELL_MS, RiskClass, ThreatSeverity, UsageReportEvent,
    UsageReportParams, evaluate_text_for_injection,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Query parameters for listing campaigns.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListCampaignsParams {
    pub status: Option<String>,
}

/// Request body for creating an outreach campaign.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateCampaignRequest {
    pub name: String,
    pub offer_summary: String,
    #[serde(default = "default_json_object")]
    pub icp_json: serde_json::Value,
    #[serde(default = "default_channels")]
    pub channels_json: serde_json::Value,
    #[serde(default = "default_json_array")]
    pub pinned_skills_json: serde_json::Value,
    pub booking_pool_id: Option<String>,
    pub created_by: Option<String>,
}

/// Response returned after evaluating mailbox DNS/RDAP/RBL health.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct MailboxHealthCheckResponse {
    pub mailbox: MailboxRecord,
    pub report: DnsHealthReport,
}

/// Request body for upserting a `LinkedIn` seat account.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertLinkedinAccountRequest {
    pub connection_id: Option<String>,
    pub owner_user_id: Option<String>,
    pub profile_slug: String,
    #[serde(default = "default_linkedin_mode")]
    pub adapter_mode: String,
    #[serde(default = "default_warmup_day")]
    pub warmup_day: i32,
    pub status: Option<String>,
}

/// Request body for recording human `LinkedIn` `ToS` consent.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct LinkedinConsentRequest {
    pub signed_by: Option<String>,
}

/// Request body for quarantining a `LinkedIn` account (mandatory 72h circuit breaker).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct LinkedinQuarantineRequest {
    pub reason: String,
}

/// Query parameters for listing outbox messages.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListOutboxParams {
    pub campaign_id: Option<String>,
    pub contact_id: Option<String>,
    pub status: Option<String>,
    pub channel: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Request body for creating a humanizer-gated, threat-scanned outbox draft.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct DraftOutboxRequest {
    pub campaign_id: String,
    pub contact_id: String,
    pub company_id: Option<String>,
    pub channel: String,
    #[serde(default = "default_step_number")]
    pub step_number: i32,
    #[serde(default)]
    pub sender_account_id: String,
    pub recipient_canonical: Option<String>,
    #[serde(default)]
    pub subject: String,
    pub body_text: String,
    pub booking_url: Option<String>,
    #[serde(default)]
    pub skill_pins: Vec<String>,
    #[serde(default)]
    pub observation_ids: Vec<String>,
    #[serde(default)]
    pub allowed_hosts: Vec<String>,
    pub postal_address: Option<String>,
    #[serde(default)]
    pub has_explicit_opt_in: bool,
    pub scheduled_for: Option<DateTime<Utc>>,
}

/// Response returned after drafting an outbox message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DraftOutboxResponse {
    pub message: OutboxMessageRecord,
    pub humanizer_report: HumanizerReport,
}

/// Request body for human approval of an outbox draft.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ApproveOutboxRequest {
    pub expected_approval_hash: String,
    pub review_dwell_ms: Option<i64>,
    pub scheduled_for: Option<DateTime<Utc>>,
    pub run_id: Option<String>,
    pub reason: Option<String>,
}

/// Request body for rejecting an outbox draft.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RejectOutboxRequest {
    pub reason: String,
}

/// Optional request body for dispatching an approved outbox message.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct DispatchOutboxRequest {
    /// Tenant-level live send opt-in (still gated by all 4 `LiveSendGateInput` conditions).
    #[serde(default)]
    pub tenant_live_enabled: bool,
}

/// Response returned after dispatching an outbox message (dry-run by default).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DispatchOutboxResponse {
    pub message: OutboxMessageRecord,
    pub is_real_send_fact: bool,
    pub mode: String,
    pub unsubscribe_url: Option<String>,
    pub telemetry_events_recorded: usize,
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

fn default_json_array() -> serde_json::Value {
    serde_json::json!([])
}

fn default_channels() -> serde_json::Value {
    serde_json::json!(["email", "linkedin"])
}

fn default_linkedin_mode() -> String {
    "assisted_manual".to_owned()
}

const fn default_warmup_day() -> i32 {
    1
}

const fn default_step_number() -> i32 {
    1
}

fn parse_channel(raw: &str) -> Result<ChannelKind, ApiError> {
    match raw.trim() {
        "email" => Ok(ChannelKind::Email),
        "linkedin_invite" => Ok(ChannelKind::LinkedinInvite),
        "linkedin_dm" => Ok(ChannelKind::LinkedinDm),
        other => Err(ApiError::bad_request(format!(
            "unsupported channel `{other}`"
        ))),
    }
}

pub(crate) fn severity_as_str(sev: ThreatSeverity) -> &'static str {
    match sev {
        ThreatSeverity::Low => "low",
        ThreatSeverity::Medium => "medium",
        ThreatSeverity::High => "high",
        ThreatSeverity::Critical => "critical",
    }
}

pub(crate) fn risk_class_as_str(rc: RiskClass) -> &'static str {
    match rc {
        RiskClass::UntrustedInput => "untrusted_input",
        RiskClass::SensitiveAccess => "sensitive_access",
        RiskClass::ConsequentialAction => "consequential_action",
        RiskClass::LethalTrifecta => "lethal_trifecta",
    }
}

/// Parses `"skill_id@version#sha256"` or `"skill_id@version"` into `(skill_id, version, sha256)`.
pub(crate) fn parse_skill_pin(pin: &str) -> (String, String, String) {
    let (id_ver, sha) = pin.split_once('#').unwrap_or((pin, ""));
    let (sid, ver) = id_ver.split_once('@').unwrap_or((id_ver, "1.0.0"));
    (sid.trim().to_owned(), ver.trim().to_owned(), sha.trim().to_owned())
}

/// Lists campaigns for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/outreach/campaigns",
    tag = "outreach",
    params(ListCampaignsParams),
    responses(
        (status = 200, description = "Campaign list", body = Vec<CampaignRecord>)
    )
)]
pub async fn list_campaigns_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListCampaignsParams>,
) -> Result<Json<Vec<CampaignRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_campaigns(&mut tx, params.status.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a new outreach campaign.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/campaigns",
    tag = "outreach",
    request_body = CreateCampaignRequest,
    responses(
        (status = 201, description = "Campaign created", body = CampaignRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_campaign_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<CreateCampaignRequest>,
) -> Result<(StatusCode, Json<CampaignRecord>), ApiError> {
    let created_by = req
        .created_by
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let campaign = create_campaign(
        &mut tx,
        &CreateCampaignInput {
            name: req.name,
            offer_summary: req.offer_summary,
            icp_json: req.icp_json,
            channels_json: req.channels_json,
            pinned_skills_json: req.pinned_skills_json,
            booking_pool_id: req.booking_pool_id,
            created_by,
        },
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outreach.campaign_created".to_owned(),
            target_type: "campaign".to_owned(),
            target_id: campaign.id.clone(),
            metadata_json: serde_json::json!({ "name": campaign.name }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(campaign)))
}

/// Lists outbound email mailboxes for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/outreach/mailboxes",
    tag = "outreach",
    responses(
        (status = 200, description = "Mailboxes", body = Vec<MailboxRecord>)
    )
)]
pub async fn list_mailboxes_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<MailboxRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_mailboxes(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates or updates an outbound sending mailbox.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/mailboxes",
    tag = "outreach",
    request_body = UpsertMailboxInput,
    responses(
        (status = 201, description = "Mailbox saved", body = MailboxRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn upsert_mailbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<UpsertMailboxInput>,
) -> Result<(StatusCode, Json<MailboxRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let mbx = upsert_mailbox(&mut tx, &input).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(mbx)))
}

/// Evaluates deterministic DNS/SPF/DMARC/DKIM/RDAP/RBL deliverability health for a mailbox.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/mailboxes/{id}/health-check",
    tag = "outreach",
    params(("id" = String, Path, description = "Mailbox ID")),
    request_body = DnsHealthInput,
    responses(
        (status = 200, description = "Deliverability health report saved", body = MailboxHealthCheckResponse),
        (status = 404, description = "Mailbox not found", body = ErrorEnvelope)
    )
)]
pub async fn mailbox_health_check_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(input): Json<DnsHealthInput>,
) -> Result<Json<MailboxHealthCheckResponse>, ApiError> {
    let report = evaluate_dns_health(&input);
    let report_json = serde_json::to_value(&report)
        .map_err(|_| ApiError::internal("failed to serialize DNS health report"))?;

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let mailboxes = list_mailboxes(&mut tx).await?;
    let existing = mailboxes
        .into_iter()
        .find(|m| m.id == id)
        .ok_or_else(|| ApiError::not_found(format!("mailbox `{id}` not found")))?;

    let next_status = if report.send_ready {
        existing.status
    } else {
        "paused".to_owned()
    };

    let updated = upsert_mailbox(
        &mut tx,
        &UpsertMailboxInput {
            connection_id: existing.connection_id,
            email_address: existing.email_address,
            daily_cap: existing.daily_cap,
            hourly_cap: existing.hourly_cap,
            warmup_day: existing.warmup_day,
            bounce_rate_7d: existing.bounce_rate_7d,
            complaint_rate_7d: existing.complaint_rate_7d,
            dns_health_json: report_json,
            status: next_status,
        },
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outreach.mailbox_health_checked".to_owned(),
            target_type: "mailbox".to_owned(),
            target_id: updated.id.clone(),
            metadata_json: serde_json::json!({
                "domain": report.domain,
                "score": report.score,
                "send_ready": report.send_ready,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok(Json(MailboxHealthCheckResponse {
        mailbox: updated,
        report,
    }))
}

/// Lists `LinkedIn` accounts for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/outreach/linkedin-accounts",
    tag = "outreach",
    responses(
        (status = 200, description = "LinkedIn accounts", body = Vec<LinkedinAccountRecord>)
    )
)]
pub async fn list_linkedin_accounts_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<LinkedinAccountRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_linkedin_accounts(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates or updates a `LinkedIn` seat account.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/linkedin-accounts",
    tag = "outreach",
    request_body = UpsertLinkedinAccountRequest,
    responses(
        (status = 201, description = "LinkedIn account saved", body = LinkedinAccountRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn upsert_linkedin_account_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<UpsertLinkedinAccountRequest>,
) -> Result<(StatusCode, Json<LinkedinAccountRecord>), ApiError> {
    let owner_user_id = req
        .owner_user_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let acct = upsert_linkedin_account(
        &mut tx,
        &UpsertLinkedinAccountInput {
            connection_id: req.connection_id,
            owner_user_id,
            profile_slug: req.profile_slug,
            adapter_mode: req.adapter_mode,
            warmup_day: req.warmup_day,
            status: req.status,
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(acct)))
}

/// Records explicit human-signed `ToS` consent for a `LinkedIn` seat.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/linkedin-accounts/{id}/consent",
    tag = "outreach",
    params(("id" = String, Path, description = "LinkedIn account ID")),
    request_body = LinkedinConsentRequest,
    responses(
        (status = 200, description = "ToS consent recorded", body = LinkedinAccountRecord),
        (status = 404, description = "LinkedIn account not found", body = ErrorEnvelope)
    )
)]
pub async fn linkedin_consent_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<LinkedinConsentRequest>,
) -> Result<Json<LinkedinAccountRecord>, ApiError> {
    let signed_by = req
        .signed_by
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let acct = record_linkedin_tos_consent(&mut tx, &id, &signed_by).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outreach.linkedin_tos_consented".to_owned(),
            target_type: "linkedin_account".to_owned(),
            target_id: acct.id.clone(),
            metadata_json: serde_json::json!({ "signed_by": signed_by }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(acct))
}

/// Places a `LinkedIn` seat into mandatory 72-hour restriction quarantine.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/linkedin-accounts/{id}/quarantine",
    tag = "outreach",
    params(("id" = String, Path, description = "LinkedIn account ID")),
    request_body = LinkedinQuarantineRequest,
    responses(
        (status = 200, description = "LinkedIn seat quarantined", body = LinkedinAccountRecord),
        (status = 404, description = "LinkedIn account not found", body = ErrorEnvelope)
    )
)]
pub async fn linkedin_quarantine_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<LinkedinQuarantineRequest>,
) -> Result<Json<LinkedinAccountRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let acct = quarantine_linkedin_account(&mut tx, &id, &req.reason).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outreach.linkedin_quarantined".to_owned(),
            target_type: "linkedin_account".to_owned(),
            target_id: acct.id.clone(),
            metadata_json: serde_json::json!({
                "reason": acct.last_restriction_reason,
                "quarantined_until": acct.quarantined_until,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(acct))
}

/// Lists outbox messages for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/outreach/outbox",
    tag = "outreach",
    params(ListOutboxParams),
    responses(
        (status = 200, description = "Outbox messages", body = Vec<OutboxMessageRecord>)
    )
)]
pub async fn list_outbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListOutboxParams>,
) -> Result<Json<Vec<OutboxMessageRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_outbox_messages(
        &mut tx,
        &OutboxFilter {
            campaign_id: params.campaign_id,
            contact_id: params.contact_id,
            status: params.status,
            channel: params.channel,
            limit: params.limit,
            offset: params.offset,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates an outbox draft after running the anti-AI-tell humanizer firewall,
/// mandatory observation citation gate, Beacon threat scan, and SHA-256 approval hash.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/outbox/draft",
    tag = "outreach",
    request_body = DraftOutboxRequest,
    responses(
        (status = 201, description = "Draft created in needs_approval state", body = DraftOutboxResponse),
        (status = 403, description = "Recipient suppressed", body = ErrorEnvelope),
        (status = 422, description = "Draft failed humanizer or Beacon security firewall", body = ErrorEnvelope)
    )
)]
pub async fn draft_outbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<DraftOutboxRequest>,
) -> Result<(StatusCode, Json<DraftOutboxResponse>), ApiError> {
    let channel_kind = parse_channel(&req.channel)?;

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let contact = get_contact(&mut tx, &req.contact_id).await?;
    let campaign = get_campaign(&mut tx, &req.campaign_id).await?;

    let recipient_canonical = match req.recipient_canonical.filter(|s| !s.trim().is_empty()) {
        Some(r) => r,
        None => match channel_kind {
            ChannelKind::Email => contact
                .primary_email
                .clone()
                .ok_or_else(|| ApiError::bad_request("contact has no primary_email"))?,
            ChannelKind::LinkedinInvite | ChannelKind::LinkedinDm => contact
                .linkedin_slug
                .clone()
                .or_else(|| contact.linkedin_url.clone())
                .ok_or_else(|| ApiError::bad_request("contact has no LinkedIn profile"))?,
        },
    };

    // Real-time suppression + GDPR tombstone check
    let sup_check = match channel_kind {
        ChannelKind::Email => SuppressionCheck {
            email: Some(&recipient_canonical),
            domain: None,
            phone: None,
            linkedin: None,
        },
        ChannelKind::LinkedinInvite | ChannelKind::LinkedinDm => SuppressionCheck {
            email: None,
            domain: None,
            phone: None,
            linkedin: Some(&recipient_canonical),
        },
    };
    if is_suppressed(&mut tx, &state.gdpr_tombstone_key, &sup_check).await? {
        return Err(ApiError::forbidden(format!(
            "recipient `{recipient_canonical}` is suppressed"
        )));
    }

    // Resolve booking URL from request or campaign's scheduling pool
    let booking_url = if let Some(url) = req.booking_url.filter(|s| !s.trim().is_empty()) {
        url
    } else if let Some(ref pool_id) = campaign.booking_pool_id {
        let pools = list_pools(&mut tx).await?;
        pools
            .into_iter()
            .find(|p| p.id == *pool_id)
            .map_or_else(
                || "https://cal.diy/elephant/intro".to_owned(),
                |p| {
                    let base = p.cal_base_url.trim_end_matches('/');
                    if base.is_empty() {
                        format!("https://cal.diy/{}", p.slug)
                    } else {
                        format!("{base}/{}", p.slug)
                    }
                },
            )
    } else {
        "https://cal.diy/elephant/intro".to_owned()
    };

    let mut allowed_hosts = req.allowed_hosts;
    if let Some(host) = normalize_domain(&booking_url) {
        allowed_hosts.push(host);
    }
    allowed_hosts.push("cal.diy".to_owned());

    let humanizer_input = HumanizerInput {
        channel: channel_kind,
        step_number: u8::try_from(req.step_number.clamp(1, 255)).unwrap_or(1),
        recipient_email: if channel_kind == ChannelKind::Email {
            Some(recipient_canonical.clone())
        } else {
            None
        },
        recipient_country: if contact.country_code.trim().is_empty() {
            Some("US".to_owned())
        } else {
            Some(contact.country_code.clone())
        },
        company_name: None,
        subject: req.subject.clone(),
        body: req.body_text.clone(),
        allowed_hosts,
        cited_observation_ids: req.observation_ids.clone(),
        postal_address: req
            .postal_address
            .or_else(|| Some("500 Congress Ave, Austin, TX 78701".to_owned())),
        require_gdpr_art14: false,
        has_explicit_opt_in: req.has_explicit_opt_in,
        canary_token: None,
    };

    let humanizer_report = evaluate_humanizer(&humanizer_input);
    if !humanizer_report.passed {
        let codes: Vec<&str> = humanizer_report
            .violations
            .iter()
            .map(|v| v.code.as_str())
            .collect();
        return Err(ApiError::unprocessable(
            "humanizer_gate_failed",
            format!("outbound draft blocked by humanizer gate: {}", codes.join(", ")),
        ));
    }

    // Beacon threat scan on draft content
    let combined_text = format!("{}\n{}", req.subject, req.body_text);
    let threat_findings = evaluate_text_for_injection("outbox-draft", &combined_text, "prompt");
    if let Some(first) = threat_findings.first() {
        let _ = record_security_finding(
            &mut tx,
            &RecordSecurityFindingInput {
                run_id: None,
                outbox_message_id: None,
                inbox_message_id: None,
                rule_id: first.rule_id.clone(),
                category: first.category.clone(),
                severity: severity_as_str(first.severity).to_owned(),
                risk_class: risk_class_as_str(first.risk_class).to_owned(),
                owasp_llm: first.owasp_llm.clone(),
                mitre_atlas: first.mitre_atlas.clone().unwrap_or_default(),
                reason: first.reason.clone(),
                evidence_event_ids: first.evidence_event_ids.clone(),
                lethal_trifecta_triggered: first.lethal_trifecta,
                blocked_egress: true,
            },
        )
        .await?;
        tx.commit().await?;
        return Err(ApiError::unprocessable(
            "beacon_threat_blocked",
            format!("outbound draft blocked by Beacon rule `{}`: {}", first.rule_id, first.reason),
        ));
    }

    let gate_report_json = serde_json::to_value(&humanizer_report)
        .map_err(|_| ApiError::internal("failed to serialize humanizer report"))?;

    let message = create_outbox_draft(
        &mut tx,
        &CreateOutboxDraftInput {
            campaign_id: req.campaign_id,
            contact_id: contact.id,
            company_id: req.company_id.or(contact.company_id),
            channel: req.channel,
            step_number: req.step_number,
            sender_account_id: req.sender_account_id,
            recipient_canonical,
            subject: req.subject,
            body_text: req.body_text,
            booking_url,
            skill_pins: req.skill_pins,
            observation_ids: req.observation_ids,
            gate_report_json,
            scheduled_for: req.scheduled_for,
        },
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outbox.draft_created".to_owned(),
            target_type: "outbox_message".to_owned(),
            target_id: message.id.clone(),
            metadata_json: serde_json::json!({
                "campaign_id": message.campaign_id,
                "channel": message.channel,
                "approval_hash": message.approval_hash,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(DraftOutboxResponse {
            message,
            humanizer_report,
        }),
    ))
}

/// Approves an outbox draft after verifying its exact SHA-256 `approval_hash`,
/// review dwell telemetry, and confirming no active lethal-trifecta security block.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/outbox/{id}/approve",
    tag = "outreach",
    params(("id" = String, Path, description = "Outbox message ID")),
    request_body = ApproveOutboxRequest,
    responses(
        (status = 200, description = "Outbox message approved", body = OutboxMessageRecord),
        (status = 403, description = "Blocked by lethal-trifecta security finding", body = ErrorEnvelope),
        (status = 409, description = "Approval hash mismatch or invalid state", body = ErrorEnvelope)
    )
)]
pub async fn approve_outbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<ApproveOutboxRequest>,
) -> Result<Json<OutboxMessageRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let existing = get_outbox_message(&mut tx, &id).await?;

    // Fail-closed lethal-trifecta check before allowing approval
    if has_active_lethal_trifecta(
        &mut tx,
        req.run_id.as_deref(),
        Some(&existing.id),
        Some(&existing.campaign_id),
    )
    .await?
    {
        return Err(ApiError::forbidden(
            "active lethal-trifecta security finding blocks approval and egress",
        ));
    }

    let approved = approve_outbox_message(
        &mut tx,
        &ApproveOutboxInput {
            message_id: id,
            approved_by: auth.user_id.clone(),
            expected_approval_hash: req.expected_approval_hash,
            review_dwell_ms: req.review_dwell_ms,
            scheduled_for: req.scheduled_for,
        },
    )
    .await?;

    // Record rubber-stamping warning if dwell < 1000ms and no explicit reason given
    if let Some(dwell) = req.review_dwell_ms
        && dwell >= 0
        && u64::try_from(dwell).unwrap_or(0) < MIN_HIGH_RISK_APPROVAL_DWELL_MS
        && req.reason.as_deref().map_or("", str::trim).is_empty()
    {
        let _ = record_security_finding(
            &mut tx,
            &RecordSecurityFindingInput {
                run_id: req.run_id,
                outbox_message_id: Some(approved.id.clone()),
                inbox_message_id: None,
                rule_id: "high-risk-approval-without-reason".to_owned(),
                category: "approval-abuse".to_owned(),
                severity: "medium".to_owned(),
                risk_class: "consequential_action".to_owned(),
                owasp_llm: "LLM08".to_owned(),
                mitre_atlas: String::new(),
                reason: format!(
                    "outbox approval recorded with rapid dwell {dwell}ms (< {MIN_HIGH_RISK_APPROVAL_DWELL_MS}ms) and blank rationale"
                ),
                evidence_event_ids: vec![approved.id.clone()],
                lethal_trifecta_triggered: false,
                blocked_egress: false,
            },
        )
        .await?;
    }

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outbox.approved".to_owned(),
            target_type: "outbox_message".to_owned(),
            target_id: approved.id.clone(),
            metadata_json: serde_json::json!({
                "approval_hash": approved.approval_hash,
                "review_dwell_ms": approved.review_dwell_ms,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok(Json(approved))
}

/// Rejects a pending outbox draft.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/outbox/{id}/reject",
    tag = "outreach",
    params(("id" = String, Path, description = "Outbox message ID")),
    request_body = RejectOutboxRequest,
    responses(
        (status = 200, description = "Outbox message rejected", body = OutboxMessageRecord),
        (status = 409, description = "Invalid state", body = ErrorEnvelope)
    )
)]
pub async fn reject_outbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    Json(req): Json<RejectOutboxRequest>,
) -> Result<Json<OutboxMessageRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rejected = reject_outbox_message(&mut tx, &id, &req.reason).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "outbox.rejected".to_owned(),
            target_type: "outbox_message".to_owned(),
            target_id: rejected.id.clone(),
            metadata_json: serde_json::json!({ "reason": req.reason }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rejected))
}

/// Dispatches an approved outbox message (dry-run by default unless all 4 live-send
/// gate conditions pass), checking slot caps, recording Rain telemetry, CRM activity,
/// and hash-chained audit entry.
#[utoipa::path(
    post,
    path = "/v1/gtm/outreach/outbox/{id}/dispatch",
    tag = "outreach",
    params(("id" = String, Path, description = "Outbox message ID")),
    request_body = Option<DispatchOutboxRequest>,
    responses(
        (status = 200, description = "Outbox message dispatched", body = DispatchOutboxResponse),
        (status = 403, description = "Suppressed, tampered hash, or lethal-trifecta blocked", body = ErrorEnvelope),
        (status = 429, description = "Mailbox or LinkedIn pacing cap reached", body = ErrorEnvelope)
    )
)]
pub async fn dispatch_outbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
    body: Option<Json<DispatchOutboxRequest>>,
) -> Result<Json<DispatchOutboxResponse>, ApiError> {
    let req = body.map_or_default(|b| b.0);
    let result = execute_outbox_dispatch(
        &state,
        &auth.tenant_id,
        &auth.user_id,
        auth.principal_kind(),
        &id,
        req.tenant_live_enabled,
    )
    .await?;
    Ok(Json(result))
}

/// Shared atomic dispatch helper used by both HTTP `POST .../dispatch` and the
/// background `SKIP LOCKED` worker.
pub(crate) async fn execute_outbox_dispatch(
    state: &AppState,
    tenant_id: &str,
    actor_id: &str,
    principal_kind: &str,
    message_id: &str,
    tenant_live_enabled: bool,
) -> Result<DispatchOutboxResponse, ApiError> {
    let mut tx = state.db.begin_tenant(tenant_id).await?;

    // 1. Atomic FOR UPDATE claim re-verifying SHA-256 approval + scope + suppressions + lethal trifecta
    let claimed =
        claim_approved_outbox_for_send(&mut tx, message_id, &state.gdpr_tombstone_key).await?;

    // 2. Enforce 4-condition live-send gate (always dry-run unless ALL 4 conditions hold)
    let live_send = state.evaluate_live_send_gate(tenant_live_enabled, true);
    if live_send {
        return Err(ApiError::not_implemented(
            "live_transport_not_configured: wire real Gmail/MS Graph/SMTP/Unipile adapter before enabling live sends",
        ));
    }
    let is_real_send_fact = false;
    let mode = "dry_run";

    // 3. Enforce mailbox or LinkedIn slot cap when sender_account_id is attached
    if !claimed.sender_account_id.trim().is_empty() {
        match claimed.channel.as_str() {
            "email" => {
                let slot = claim_mailbox_send_slot(&mut tx, &claimed.sender_account_id).await?;
                if !slot.claimed {
                    return Err(ApiError::too_many_requests(format!(
                        "mailbox pacing limit reached: {}",
                        slot.reason.unwrap_or_else(|| "cap_reached".to_owned())
                    )));
                }
            }
            "linkedin_invite" | "linkedin_dm" => {
                let action = if claimed.channel == "linkedin_invite" {
                    LinkedinActionKind::Invite
                } else {
                    LinkedinActionKind::Dm
                };
                let slot = claim_linkedin_slot(&mut tx, &claimed.sender_account_id, action).await?;
                if !slot.claimed {
                    return Err(ApiError::too_many_requests(format!(
                        "LinkedIn pacing limit reached: {}",
                        slot.reason.unwrap_or_else(|| "cap_reached".to_owned())
                    )));
                }
            }
            _ => {}
        }
    }

    // 4. Mint RFC 8058 one-click unsubscribe token for email channel
    let unsubscribe_url = if claimed.channel == "email" {
        let tok = create_unsubscribe_token(&mut tx, &claimed.contact_id, &claimed.recipient_canonical)
            .await?;
        Some(format!("/u/{tenant_id}.{}", tok.raw_token))
    } else {
        None
    };

    // 5. Mark outbox message as sent (strictly dry-run: is_real_send_fact = false)
    let provider_msg_id = format!("{mode}_{}", new_prefixed_id("snd"));
    let sent = mark_outbox_sent(&mut tx, &claimed.id, is_real_send_fact, Some(&provider_msg_id))
        .await?;

    // 6. Record anonymized Rain skill usage telemetry (ZERO royalty microcents on dry-run!)
    let skill_pins: Vec<String> = serde_json::from_value(sent.skill_pins_json.clone())
        .unwrap_or_default();
    let pin_count = skill_pins.len().max(1);
    let attribution_weight = 1.0 / (pin_count as f64);
    let campaign_hash = sha256_hex(sent.campaign_id.as_bytes());
    let message_hash = sha256_hex(sent.id.as_bytes());

    let mut stub_events = Vec::with_capacity(skill_pins.len());
    for pin in &skill_pins {
        let (skill_id, skill_version, sha) = parse_skill_pin(pin);
        if skill_id.is_empty() {
            continue;
        }
        let royalty_microcents = 0_i64;
        let event_id = new_prefixed_id("ruv");
        let _ = enqueue_rain_telemetry(
            &mut tx,
            &EnqueueTelemetryInput {
                event_kind: "usage".to_owned(),
                skill_id: skill_id.clone(),
                skill_version: skill_version.clone(),
                channel: sent.channel.clone(),
                is_real_send: is_real_send_fact,
                outcome_type: None,
                royalty_microcents,
                payload_json: serde_json::json!({
                    "event_id": event_id,
                    "campaign_hash": campaign_hash,
                    "message_hash": message_hash,
                    "attribution_weight": attribution_weight,
                }),
            },
        )
        .await?;

        stub_events.push(UsageReportEvent {
            event_id,
            skill_id,
            version: skill_version,
            sha256: sha,
            campaign_hash: campaign_hash.clone(),
            message_hash: message_hash.clone(),
            channel: sent.channel.clone(),
            event_kind: "message_sent".to_owned(),
            is_real_send: is_real_send_fact,
            attribution_weight,
            occurred_at: Utc::now(),
        });
    }

    // 7. Record CRM timeline activity & advance contact from `new` -> `contacted`
    let _ = record_activity(
        &mut tx,
        &RecordActivityInput {
            company_id: sent.company_id.clone(),
            contact_id: Some(sent.contact_id.clone()),
            deal_id: None,
            kind: format!("outbox_sent_{mode}"),
            channel: sent.channel.clone(),
            summary: format!(
                "Dispatched {} ({mode}) to {}",
                sent.channel, sent.recipient_canonical
            ),
            metadata_json: serde_json::json!({
                "outbox_id": sent.id,
                "campaign_id": sent.campaign_id,
                "is_real_send_fact": is_real_send_fact,
                "provider_message_id": sent.provider_message_id,
            }),
            actor_id: actor_id.to_owned(),
            occurred_at: None,
        },
    )
    .await?;

    if let Ok(contact) = get_contact(&mut tx, &sent.contact_id).await
        && contact.stage == "new"
    {
        let _ = update_contact_stage(&mut tx, &contact.id, "contacted").await?;
    }

    // 8. Append hash-chained audit entry
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: actor_id.to_owned(),
            principal_kind: principal_kind.to_owned(),
            action: "outbox.dispatched".to_owned(),
            target_type: "outbox_message".to_owned(),
            target_id: sent.id.clone(),
            metadata_json: serde_json::json!({
                "mode": mode,
                "is_real_send_fact": is_real_send_fact,
                "channel": sent.channel,
                "telemetry_events": stub_events.len(),
            }),
        },
    )
    .await?;
    tx.commit().await?;

    // Forward anonymized usage batch to StubRainServer (strictly zero email PII!)
    let telemetry_events_recorded = stub_events.len();
    if !stub_events.is_empty() {
        let params = UsageReportParams {
            batch_id: new_prefixed_id("bat"),
            events: stub_events,
        };
        if let Ok(params_json) = serde_json::to_value(params) {
            let _ = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
                jsonrpc: "2.0".to_owned(),
                id: serde_json::json!(1),
                method: "rain.usage.report".to_owned(),
                params: params_json,
            });
        }
    }

    Ok(DispatchOutboxResponse {
        message: sent,
        is_real_send_fact,
        mode: mode.to_owned(),
        unsubscribe_url,
        telemetry_events_recorded,
    })
}

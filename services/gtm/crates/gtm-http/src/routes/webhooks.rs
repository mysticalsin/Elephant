// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Non-cookie machine endpoints mounted outside Edge HMAC authentication:
//! - `POST /webhooks/cal` (`Cal.diy` lowercase hex HMAC-SHA256 + idempotency + CRM sync)
//! - `POST /webhooks/slack` (Slack `v0=` HMAC + 5m replay window + propose-only slash commands)
//! - `POST /webhooks/email-delivery` (HMAC-verified bounce/complaint auto-suppression)
//! - `GET/POST /u/{token}` (RFC 8058 enumeration-safe one-click unsubscribe)
//! - `POST /mcp/v1` (Bearer `ek_<tenant>_<hex>` RLS-enforced propose-only MCP JSON-RPC 2.0)
//! - `POST /stub-rain/mcp/v1` (Embedded `StubRainServer` JSON-RPC 2.0)

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{DateTime, Duration, Utc};
use gtm_crypto::{sha256_hex, verify_cal_signature, verify_slack_signature};
use gtm_db::agent::{
    CreateAgentProposalInput, CreateAgentRunInput, CreateMemoryCandidateInput, create_agent_proposal,
    create_agent_run, create_memory_candidate, list_approved_memories, parse_mcp_key_tenant,
    verify_mcp_api_key,
};
use gtm_db::crm::{
    CompanyQuery, find_contact_by_email, get_pipeline_aggregates, list_companies, list_pipelines,
};
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::outreach::{cancel_pending_outbox_for_contact, redeem_unsubscribe_token};
use gtm_db::prospecting::{AddSuppressionInput, add_suppression};
use gtm_db::scheduling::{
    BookingSyncResult, UpsertBookingInput, record_webhook_delivery, upsert_booking_and_sync_crm,
};
use gtm_db::skills::{EnqueueTelemetryInput, enqueue_rain_telemetry, list_cached_skills};
use gtm_domain::{
    SlackPayload, new_prefixed_id, parse_cal_webhook_payload, parse_slack_payload,
};
use gtm_skills::{
    JSONRPC_ERR_INVALID_PARAMS, JSONRPC_ERR_INVALID_REQUEST, JSONRPC_ERR_METHOD_NOT_FOUND,
    JsonRpcError, JsonRpcRequest, JsonRpcResponse, OutcomeReportEvent, OutcomesReportParams,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Hardcoded allowlist of strictly read-only / propose-only tools exposed on `/mcp/v1`.
const PROPOSE_ONLY_MCP_TOOLS: &[&str] = &[
    "crm.query_pipeline",
    "crm.list_companies",
    "memory.recall",
    "agent.create_brief",
    "memory.propose_candidate",
];

/// JSON-RPC 2.0 error code for forbidden tool execution on propose-only MCP endpoint.
const JSONRPC_ERR_FORBIDDEN_TOOL: i32 = -32003;

/// Response returned from `POST /webhooks/cal`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CalWebhookResponse {
    pub status: String,
    pub delivery_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync: Option<BookingSyncResult>,
}

/// Request payload for `POST /webhooks/email-delivery`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct EmailDeliveryWebhookPayload {
    pub tenant_id: String,
    /// `"hard_bounce"`, `"soft_bounce"`, or `"complaint"`.
    pub event_type: String,
    pub email: String,
    pub delivery_id: Option<String>,
    pub reason: Option<String>,
}

/// Response returned from `POST /webhooks/email-delivery`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EmailDeliveryWebhookResponse {
    pub status: String,
    pub suppressed: bool,
    pub cancelled_outbox_count: u64,
}

/// Enumeration-safe response returned identically by `GET /u/{token}` and `POST /u/{token}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct UnsubscribeResponse {
    pub status: String,
    pub message: String,
}

/// Optional query parameters for `GET/POST /u/{token}` when tenant is not embedded in path.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct UnsubscribeQueryParams {
    pub tenant_id: Option<String>,
    pub t: Option<String>,
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok()).map(str::trim)
}

fn extract_tenant_from_cal_json(raw_json: &str) -> Option<String> {
    let val: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    val.pointer("/payload/metadata/tenant_id")
        .or_else(|| val.pointer("/metadata/tenant_id"))
        .or_else(|| val.pointer("/payload/tenant_id"))
        .or_else(|| val.get("tenant_id"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
}

fn extract_form_kv(body: &str, key: &str) -> Option<String> {
    for pair in body.split('&') {
        if let Some((k, v)) = pair.split_once('=')
            && k == key
        {
            let plus_decoded = v.replace('+', " ");
            return percent_decode_form(&plus_decoded);
        }
    }
    None
}

fn percent_decode_form(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push(u8::try_from((hi << 4) | lo).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Handles HMAC-signed `Cal.diy` webhooks (`BOOKING_CREATED`, `BOOKING_RESCHEDULED`,
/// `BOOKING_CANCELLED`, `BOOKING_NO_SHOW_UPDATED`) with idempotent replay protection,
/// atomic CRM sync, sequence cancellation, and Rain outcome telemetry.
#[utoipa::path(
    post,
    path = "/webhooks/cal",
    tag = "webhooks",
    request_body(content = serde_json::Value, description = "Raw Cal.diy webhook JSON payload"),
    responses(
        (status = 200, description = "Webhook processed or duplicate ignored", body = CalWebhookResponse),
        (status = 401, description = "Invalid X-Cal-Signature-256 HMAC", body = ErrorEnvelope)
    )
)]
pub async fn cal_webhook_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    raw_body: Bytes,
) -> Result<Json<CalWebhookResponse>, ApiError> {
    let sig = header_str(&headers, "x-cal-signature-256")
        .ok_or_else(|| ApiError::unauthorized("missing X-Cal-Signature-256 header"))?;

    if !verify_cal_signature(state.cal_webhook_secret.as_bytes(), &raw_body, sig) {
        return Err(ApiError::unauthorized("invalid Cal.diy webhook signature"));
    }

    let body_str = std::str::from_utf8(&raw_body)
        .map_err(|_| ApiError::bad_request("webhook body must be valid UTF-8"))?;
    let event = parse_cal_webhook_payload(body_str)?;

    // Always prefer tenant_id from the HMAC-verified signed payload over an unauthenticated header
    let tenant_id = extract_tenant_from_cal_json(body_str)
        .or_else(|| {
            header_str(&headers, "x-elephant-tenant-id")
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
        })
        .ok_or_else(|| {
            ApiError::bad_request(
                "missing tenant_id in signed payload metadata or X-Elephant-Tenant-Id header",
            )
        })?;

    let delivery_key = header_str(&headers, "x-cal-delivery-id")
        .filter(|s| !s.is_empty())
        .map_or_else(
            || {
                let fallback_uid = event
                    .uid
                    .clone()
                    .unwrap_or_else(|| sha256_hex(&raw_body));
                format!("{}:{fallback_uid}", event.trigger_event)
            },
            ToOwned::to_owned,
        );

    let mut tx = state.db.begin_tenant(&tenant_id).await?;
    let is_new = record_webhook_delivery(&mut tx, "cal_diy", &delivery_key, &event.trigger_event)
        .await?;
    if !is_new {
        tx.commit().await?;
        return Ok(Json(CalWebhookResponse {
            status: "duplicate_ignored".to_owned(),
            delivery_key,
            sync: None,
        }));
    }

    let booking_status = match event.trigger_event.as_str() {
        "BOOKING_RESCHEDULED" => "rescheduled",
        "BOOKING_CANCELLED" => "cancelled",
        "BOOKING_NO_SHOW_UPDATED" => "no_show",
        _ => "accepted",
    };

    let start_time = event
        .start_time
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map_or_else(Utc::now, |dt| dt.with_timezone(&Utc));
    let end_time = event
        .end_time
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map_or_else(|| start_time + Duration::minutes(30), |dt| dt.with_timezone(&Utc));

    let primary_attendee = event
        .attendees
        .first()
        .ok_or_else(|| ApiError::bad_request("Cal.diy booking payload has no valid attendee email"))?;

    let external_uid = event
        .uid
        .clone()
        .unwrap_or_else(|| new_prefixed_id("cal"));
    let host_user_id = event
        .organizer_email
        .clone()
        .unwrap_or_else(|| "host:cal_diy".to_owned());
    let title = if event.title.trim().is_empty() {
        "Discovery Call".to_owned()
    } else {
        event.title.clone()
    };

    let sync = upsert_booking_and_sync_crm(
        &mut tx,
        &UpsertBookingInput {
            external_uid,
            pool_id: None,
            host_user_id,
            deal_id: None,
            attendee_email: primary_attendee.email.clone(),
            attendee_name: primary_attendee.name.clone(),
            title,
            start_time,
            end_time,
            video_url: event.video_url.clone().unwrap_or_default(),
            status: booking_status.to_owned(),
            actor_id: Some("webhook:cal_diy".to_owned()),
        },
    )
    .await?;

    // Record anonymized Rain outcome telemetry (zero raw email PII)
    let mut stub_outcomes = Vec::new();
    if booking_status == "accepted" {
        let cached = list_cached_skills(&mut tx, None, false).await?;
        let top_skill = cached.first();
        let skill_id = top_skill.map_or_else(
            || "rain.elephant.concise-email-framework".to_owned(),
            |s| s.skill_id.clone(),
        );
        let skill_version = top_skill.map_or_else(|| "1.0.0".to_owned(), |s| s.version.clone());
        let outcome_id = new_prefixed_id("out");

        let _ = enqueue_rain_telemetry(
            &mut tx,
            &EnqueueTelemetryInput {
                event_kind: "outcome".to_owned(),
                skill_id: skill_id.clone(),
                skill_version: skill_version.clone(),
                channel: "email".to_owned(),
                is_real_send: false,
                outcome_type: Some("meeting_booked".to_owned()),
                royalty_microcents: 0,
                payload_json: serde_json::json!({
                    "outcome_id": outcome_id,
                    "booking_id_hash": sha256_hex(sync.booking.id.as_bytes()),
                    "deal_value_bucket": "mid_market",
                }),
            },
        )
        .await?;

        stub_outcomes.push(OutcomeReportEvent {
            outcome_id,
            skill_id,
            version: skill_version,
            experiment_id_hash: None,
            arm: None,
            channel: "email".to_owned(),
            outcome_type: "meeting_booked".to_owned(),
            attribution_weight: 1.0,
            deal_value_bucket: "mid_market".to_owned(),
            occurred_at: Utc::now(),
        });
    }

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: "webhook:cal_diy".to_owned(),
            principal_kind: "webhook".to_owned(),
            action: "webhook.cal_booking_synced".to_owned(),
            target_type: "scheduling_booking".to_owned(),
            target_id: sync.booking.id.clone(),
            metadata_json: serde_json::json!({
                "delivery_key": delivery_key,
                "trigger_event": event.trigger_event,
                "contact_id": sync.contact_id,
                "cancelled_outbox_count": sync.cancelled_outbox_count,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    if !stub_outcomes.is_empty()
        && let Ok(params_json) = serde_json::to_value(OutcomesReportParams {
            batch_id: new_prefixed_id("obat"),
            outcomes: stub_outcomes,
        })
    {
        let _ = state.rain_stub.handle_jsonrpc(&JsonRpcRequest {
            jsonrpc: "2.0".to_owned(),
            id: serde_json::json!(1),
            method: "rain.outcomes.report".to_owned(),
            params: params_json,
        });
    }

    Ok(Json(CalWebhookResponse {
        status: "processed".to_owned(),
        delivery_key,
        sync: Some(sync),
    }))
}

/// Handles Slack `v0=` HMAC-signed webhooks (5m replay window), URL verification challenges,
/// and `/elephant` slash commands creating strictly propose-only agent runs & proposals.
#[utoipa::path(
    post,
    path = "/webhooks/slack",
    tag = "webhooks",
    request_body(content = String, description = "Raw Slack JSON or form-encoded payload"),
    responses(
        (status = 200, description = "Slack webhook acknowledged", body = serde_json::Value),
        (status = 401, description = "Invalid or expired Slack signature", body = ErrorEnvelope)
    )
)]
pub async fn slack_webhook_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    raw_body: Bytes,
) -> Result<Json<serde_json::Value>, ApiError> {
    let ts_str = header_str(&headers, "x-slack-request-timestamp")
        .ok_or_else(|| ApiError::unauthorized("missing X-Slack-Request-Timestamp header"))?;
    let sig = header_str(&headers, "x-slack-signature")
        .ok_or_else(|| ApiError::unauthorized("missing X-Slack-Signature header"))?;
    let ts = ts_str
        .parse::<i64>()
        .map_err(|_| ApiError::unauthorized("invalid X-Slack-Request-Timestamp"))?;

    if !verify_slack_signature(
        state.slack_signing_secret.as_bytes(),
        ts,
        Utc::now().timestamp(),
        &raw_body,
        sig,
    ) {
        return Err(ApiError::unauthorized("invalid or expired Slack webhook signature"));
    }

    let body_str = std::str::from_utf8(&raw_body)
        .map_err(|_| ApiError::bad_request("Slack payload must be valid UTF-8"))?;

    // Check form-encoded `/elephant` slash command first
    if !body_str.trim_start().starts_with('{') && extract_form_kv(body_str, "command").is_some() {
        let command = extract_form_kv(body_str, "command").unwrap_or_default();
        let text = extract_form_kv(body_str, "text").unwrap_or_default();
        let team_id = extract_form_kv(body_str, "team_id").unwrap_or_default();
        let user_id = extract_form_kv(body_str, "user_id")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "slack_user".to_owned());

        // Prefer tenant_id / team_id from HMAC-verified signed payload over header
        let tenant_id = extract_form_kv(body_str, "tenant_id")
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                let trimmed = team_id.trim();
                (!trimmed.is_empty()).then(|| format!("slack_{trimmed}"))
            })
            .or_else(|| {
                header_str(&headers, "x-elephant-tenant-id")
                    .filter(|s| !s.is_empty())
                    .map(ToOwned::to_owned)
            })
            .ok_or_else(|| {
                ApiError::bad_request(
                    "missing tenant_id/team_id in signed Slack payload or X-Elephant-Tenant-Id header",
                )
            })?;

        let brief_text = if text.trim().is_empty() {
            format!("Slack command {command}")
        } else {
            text.trim().to_owned()
        };

        let mut tx = state.db.begin_tenant(&tenant_id).await?;
        let run = create_agent_run(
            &mut tx,
            &CreateAgentRunInput {
                surface: "slack".to_owned(),
                brief_text: brief_text.clone(),
                state: "briefing".to_owned(),
                campaign_id: None,
                plan_steps_json: serde_json::json!(["propose_only_from_slack"]),
                created_by: user_id.clone(),
            },
        )
        .await?;
        let proposal = create_agent_proposal(
            &mut tx,
            &CreateAgentProposalInput {
                title: format!("Slack Brief Proposal ({command})"),
                rationale: brief_text,
                proposed_action_json: serde_json::json!({
                    "kind": "agent_brief_proposal",
                    "run_id": run.id,
                    "propose_only": true,
                }),
            },
        )
        .await?;
        let _ = append_audit_log(
            &mut tx,
            &AppendAuditLogInput {
                actor_id: user_id,
                principal_kind: "webhook".to_owned(),
                action: "webhook.slack_slash_brief".to_owned(),
                target_type: "agent_run".to_owned(),
                target_id: run.id.clone(),
                metadata_json: serde_json::json!({
                    "command": command,
                    "proposal_id": proposal.id,
                }),
            },
        )
        .await?;
        tx.commit().await?;

        return Ok(Json(serde_json::json!({
            "response_type": "ephemeral",
            "text": format!("Created propose-only Elephant brief {} (proposal {}). Review and approve drafts in Elephant before any send.", run.id, proposal.id),
            "run_id": run.id,
            "proposal_id": proposal.id,
        })));
    }

    let parsed = parse_slack_payload(body_str)?;
    match parsed {
        SlackPayload::UrlVerification { challenge } => {
            Ok(Json(serde_json::json!({ "challenge": challenge })))
        }
        SlackPayload::EventCallback {
            team_id,
            event_id,
            event_type,
            user_id,
            text,
            ..
        } => {
            // Prefer tenant_id / team_id from HMAC-verified signed payload over header
            let tenant_id = extract_tenant_from_cal_json(body_str)
                .or_else(|| {
                    let trimmed = team_id.trim();
                    (!trimmed.is_empty()).then(|| format!("slack_{trimmed}"))
                })
                .or_else(|| {
                    header_str(&headers, "x-elephant-tenant-id")
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned)
                })
                .ok_or_else(|| {
                    ApiError::bad_request(
                        "missing tenant_id/team_id in signed Slack payload or X-Elephant-Tenant-Id header",
                    )
                })?;
            let mut tx = state.db.begin_tenant(&tenant_id).await?;
            let is_new = record_webhook_delivery(&mut tx, "slack", &event_id, &event_type).await?;
            if !is_new {
                tx.commit().await?;
                return Ok(Json(serde_json::json!({ "ok": true, "duplicate": true })));
            }

            let run = create_agent_run(
                &mut tx,
                &CreateAgentRunInput {
                    surface: "slack".to_owned(),
                    brief_text: if text.trim().is_empty() {
                        format!("Slack event {event_type}")
                    } else {
                        text
                    },
                    state: "briefing".to_owned(),
                    campaign_id: None,
                    plan_steps_json: serde_json::json!(["propose_only_from_slack_event"]),
                    created_by: user_id.unwrap_or_else(|| "slack_event".to_owned()),
                },
            )
            .await?;
            tx.commit().await?;
            Ok(Json(serde_json::json!({ "ok": true, "run_id": run.id })))
        }
        SlackPayload::BlockActions {
            user_id,
            action_ids,
            ..
        } => Ok(Json(serde_json::json!({
            "ok": true,
            "propose_only": true,
            "user_id": user_id,
            "acknowledged_actions": action_ids,
        }))),
    }
}

/// Processes HMAC-signed email bounce & complaint webhooks and auto-suppresses
/// hard-bounced or complained addresses while cancelling pending sends.
#[utoipa::path(
    post,
    path = "/webhooks/email-delivery",
    tag = "webhooks",
    request_body = EmailDeliveryWebhookPayload,
    responses(
        (status = 200, description = "Delivery event processed", body = EmailDeliveryWebhookResponse),
        (status = 401, description = "Invalid HMAC signature", body = ErrorEnvelope)
    )
)]
pub async fn email_delivery_webhook_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    raw_body: Bytes,
) -> Result<Json<EmailDeliveryWebhookResponse>, ApiError> {
    let sig = header_str(&headers, "x-elephant-webhook-signature")
        .ok_or_else(|| ApiError::unauthorized("missing X-Elephant-Webhook-Signature header"))?;
    if !verify_cal_signature(state.email_webhook_secret.as_bytes(), &raw_body, sig) {
        return Err(ApiError::unauthorized("invalid email-delivery webhook signature"));
    }

    let payload: EmailDeliveryWebhookPayload = serde_json::from_slice(&raw_body)
        .map_err(|_| ApiError::bad_request("invalid JSON in email-delivery webhook"))?;

    let delivery_key = payload
        .delivery_id
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| sha256_hex(&raw_body));

    let mut tx = state.db.begin_tenant(&payload.tenant_id).await?;
    let is_new = record_webhook_delivery(&mut tx, "email_delivery", &delivery_key, &payload.event_type)
        .await?;
    if !is_new {
        tx.commit().await?;
        return Ok(Json(EmailDeliveryWebhookResponse {
            status: "duplicate_ignored".to_owned(),
            suppressed: false,
            cancelled_outbox_count: 0,
        }));
    }

    let mut suppressed = false;
    let mut cancelled_outbox_count = 0_u64;

    if matches!(payload.event_type.as_str(), "hard_bounce" | "complaint") {
        let _ = add_suppression(
            &mut tx,
            &AddSuppressionInput {
                kind: "email".to_owned(),
                value: payload.email.clone(),
                reason: payload
                    .reason
                    .clone()
                    .unwrap_or_else(|| payload.event_type.clone()),
                source: "delivery_webhook".to_owned(),
            },
        )
        .await?;
        suppressed = true;

        if let Some(contact) = find_contact_by_email(&mut tx, &payload.email).await? {
            cancelled_outbox_count =
                cancel_pending_outbox_for_contact(&mut tx, &contact.id, &payload.event_type)
                    .await?;
        }

        let _ = append_audit_log(
            &mut tx,
            &AppendAuditLogInput {
                actor_id: "webhook:email_delivery".to_owned(),
                principal_kind: "webhook".to_owned(),
                action: format!("webhook.email_{}", payload.event_type),
                target_type: "suppression".to_owned(),
                target_id: sha256_hex(payload.email.trim().to_ascii_lowercase().as_bytes()),
                metadata_json: serde_json::json!({
                    "event_type": payload.event_type,
                    "cancelled_outbox_count": cancelled_outbox_count,
                }),
            },
        )
        .await?;
    }

    tx.commit().await?;

    Ok(Json(EmailDeliveryWebhookResponse {
        status: "processed".to_owned(),
        suppressed,
        cancelled_outbox_count,
    }))
}

fn enumeration_safe_unsubscribe_response() -> Json<UnsubscribeResponse> {
    Json(UnsubscribeResponse {
        status: "unsubscribed".to_owned(),
        message: "If this link was active, your email address has been unsubscribed.".to_owned(),
    })
}

async fn process_unsubscribe(
    state: &AppState,
    token_path: &str,
    params: &UnsubscribeQueryParams,
    headers: &HeaderMap,
) -> Json<UnsubscribeResponse> {
    // Support `<tenant_id>.<raw_b64url_token>` OR `?tenant_id=` / `?t=` / `X-Elephant-Tenant-Id`
    let (tenant_opt, raw_token) = if let Some((tid, tok)) = token_path.rsplit_once('.') {
        (Some(tid.to_owned()), tok)
    } else {
        let tid = params
            .tenant_id
            .clone()
            .or_else(|| params.t.clone())
            .or_else(|| header_str(headers, "x-elephant-tenant-id").map(ToOwned::to_owned));
        (tid, token_path)
    };

    if let Some(tenant_id) = tenant_opt
        && !tenant_id.trim().is_empty()
        && !raw_token.trim().is_empty()
        && let Ok(mut tx) = state.db.begin_tenant(tenant_id.trim()).await
        && let Ok(redeemed) = redeem_unsubscribe_token(&mut tx, raw_token).await
    {
        let _ = append_audit_log(
            &mut tx,
            &AppendAuditLogInput {
                actor_id: "public:unsubscribe".to_owned(),
                principal_kind: "webhook".to_owned(),
                action: "outreach.one_click_unsubscribed".to_owned(),
                target_type: "contact".to_owned(),
                target_id: redeemed.contact_id,
                metadata_json: serde_json::json!({
                    "already_redeemed": redeemed.already_redeemed,
                    "cancelled_outbox_count": redeemed.cancelled_outbox_count,
                }),
            },
        )
        .await;
        let _ = tx.commit().await;
    }

    // ALWAYS return the identical 200 payload regardless of whether the token existed!
    enumeration_safe_unsubscribe_response()
}

/// RFC 8058 enumeration-safe one-click unsubscribe (`GET /u/{token}`).
#[utoipa::path(
    get,
    path = "/u/{token}",
    tag = "webhooks",
    params(
        ("token" = String, Path, description = "Unsubscribe token"),
        UnsubscribeQueryParams
    ),
    responses(
        (status = 200, description = "Enumeration-safe unsubscribe acknowledgement", body = UnsubscribeResponse)
    )
)]
pub async fn unsubscribe_get_handler(
    State(state): State<AppState>,
    Path(token): Path<String>,
    Query(params): Query<UnsubscribeQueryParams>,
    headers: HeaderMap,
) -> Json<UnsubscribeResponse> {
    process_unsubscribe(&state, &token, &params, &headers).await
}

/// RFC 8058 enumeration-safe one-click unsubscribe (`POST /u/{token}`).
#[utoipa::path(
    post,
    path = "/u/{token}",
    tag = "webhooks",
    params(
        ("token" = String, Path, description = "Unsubscribe token"),
        UnsubscribeQueryParams
    ),
    responses(
        (status = 200, description = "Enumeration-safe unsubscribe acknowledgement", body = UnsubscribeResponse)
    )
)]
pub async fn unsubscribe_post_handler(
    State(state): State<AppState>,
    Path(token): Path<String>,
    Query(params): Query<UnsubscribeQueryParams>,
    headers: HeaderMap,
) -> Json<UnsubscribeResponse> {
    process_unsubscribe(&state, &token, &params, &headers).await
}

fn rpc_ok(id: serde_json::Value, result: serde_json::Value) -> JsonRpcResponse {
    JsonRpcResponse {
        jsonrpc: "2.0".to_owned(),
        id,
        result: Some(result),
        error: None,
    }
}

fn rpc_err(id: serde_json::Value, code: i32, message: impl Into<String>) -> JsonRpcResponse {
    JsonRpcResponse {
        jsonrpc: "2.0".to_owned(),
        id,
        result: None,
        error: Some(JsonRpcError {
            code,
            message: message.into(),
            data: None,
        }),
    }
}

/// Propose-only inbound MCP JSON-RPC 2.0 server (`POST /mcp/v1`) authenticated strictly
/// by `Authorization: Bearer ek_<tenant_id>_<hex>` inside PostgreSQL RLS.
///
/// Explicitly returns HTTP `403 Forbidden` on any mutating/forbidden tool (`outreach.send`,
/// `outreach.approve`, `suppressions.delete`, etc.).
#[utoipa::path(
    post,
    path = "/mcp/v1",
    tag = "mcp",
    request_body = JsonRpcRequest,
    responses(
        (status = 200, description = "JSON-RPC 2.0 MCP response", body = JsonRpcResponse),
        (status = 401, description = "Missing or invalid Bearer MCP API key", body = ErrorEnvelope),
        (status = 403, description = "Forbidden mutating tool blocked on propose-only MCP server", body = JsonRpcResponse)
    )
)]
pub async fn mcp_v1_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<JsonRpcRequest>,
) -> Result<Response, ApiError> {
    let auth_header = header_str(&headers, "authorization")
        .ok_or_else(|| ApiError::unauthorized("missing Authorization Bearer token"))?;
    let raw_key = auth_header
        .strip_prefix("Bearer ")
        .or_else(|| auth_header.strip_prefix("bearer "))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::unauthorized("expected `Authorization: Bearer <key>`"))?;

    let tenant_id = parse_mcp_key_tenant(raw_key)
        .map_err(|_| ApiError::unauthorized("malformed MCP API key"))?;

    let mut tx = state.db.begin_tenant(tenant_id).await?;
    let key_record = verify_mcp_api_key(&mut tx, raw_key)
        .await
        .map_err(|_| ApiError::unauthorized("invalid or revoked MCP API key"))?;

    if req.jsonrpc != "2.0" {
        tx.commit().await?;
        return Ok((
            StatusCode::BAD_REQUEST,
            Json(rpc_err(
                req.id,
                JSONRPC_ERR_INVALID_REQUEST,
                "unsupported jsonrpc version",
            )),
        )
            .into_response());
    }

    match req.method.as_str() {
        "initialize" => {
            tx.commit().await?;
            Ok(Json(rpc_ok(
                req.id,
                serde_json::json!({
                    "protocolVersion": "2024-11-05",
                    "serverInfo": {
                        "name": "elephant-gtm-mcp",
                        "version": "0.1.0",
                        "mode": "propose_only"
                    },
                    "capabilities": {
                        "tools": {}
                    }
                }),
            ))
            .into_response())
        }
        "tools/list" => {
            tx.commit().await?;
            Ok(Json(rpc_ok(
                req.id,
                serde_json::json!({
                    "tools": [
                        { "name": "crm.query_pipeline", "description": "Read pipelines and server-computed stage aggregates" },
                        { "name": "crm.list_companies", "description": "Read tenant CRM companies" },
                        { "name": "memory.recall", "description": "Read approved tenant GTM memory entries" },
                        { "name": "agent.create_brief", "description": "Create a propose-only GTM agent brief and pending proposal" },
                        { "name": "memory.propose_candidate", "description": "Propose a trace-cited memory candidate awaiting human review" }
                    ]
                }),
            ))
            .into_response())
        }
        "tools/call" => {
            let tool_name = req
                .params
                .get("name")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| ApiError::bad_request("tools/call missing `params.name`"))?;
            let arguments = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| serde_json::json!({}));

            let key_allowed_tools: Vec<String> =
                serde_json::from_value(key_record.allowed_tools_json.clone()).unwrap_or_default();

            // Fail-closed: tool MUST be in hardcoded propose-only allowlist AND key's allowed_tools_json
            let is_propose_only = PROPOSE_ONLY_MCP_TOOLS.contains(&tool_name);
            let is_key_permitted = key_allowed_tools.iter().any(|t| t == tool_name);

            if !is_propose_only || !is_key_permitted {
                let _ = append_audit_log(
                    &mut tx,
                    &AppendAuditLogInput {
                        actor_id: format!("mcp_key:{}", key_record.id),
                        principal_kind: "agent".to_owned(),
                        action: "mcp.tool_denied".to_owned(),
                        target_type: "mcp_tool".to_owned(),
                        target_id: tool_name.to_owned(),
                        metadata_json: serde_json::json!({
                            "propose_only_allowed": is_propose_only,
                            "key_permitted": is_key_permitted,
                        }),
                    },
                )
                .await?;
                tx.commit().await?;

                return Ok((
                    StatusCode::FORBIDDEN,
                    Json(rpc_err(
                        req.id,
                        JSONRPC_ERR_FORBIDDEN_TOOL,
                        format!(
                            "forbidden: tool `{tool_name}` is blocked on propose-only MCP endpoint"
                        ),
                    )),
                )
                    .into_response());
            }

            let tool_result = match tool_name {
                "crm.query_pipeline" => {
                    let pipeline_id = arguments
                        .get("pipeline_id")
                        .and_then(serde_json::Value::as_str);
                    let pipelines = list_pipelines(&mut tx).await?;
                    let aggregates = get_pipeline_aggregates(&mut tx, pipeline_id).await?;
                    serde_json::json!({
                        "pipelines": pipelines,
                        "aggregates": aggregates,
                    })
                }
                "crm.list_companies" => {
                    let limit = arguments.get("limit").and_then(serde_json::Value::as_i64);
                    let search = arguments
                        .get("search")
                        .and_then(serde_json::Value::as_str)
                        .map(ToOwned::to_owned);
                    let companies = list_companies(
                        &mut tx,
                        &CompanyQuery {
                            search,
                            limit,
                            ..CompanyQuery::default()
                        },
                    )
                    .await?;
                    serde_json::json!({ "companies": companies })
                }
                "memory.recall" => {
                    let kind = arguments.get("kind").and_then(serde_json::Value::as_str);
                    let limit = arguments.get("limit").and_then(serde_json::Value::as_i64);
                    let memories = list_approved_memories(&mut tx, kind, limit).await?;
                    serde_json::json!({ "memories": memories })
                }
                "agent.create_brief" => {
                    let brief_text = arguments
                        .get("brief_text")
                        .and_then(serde_json::Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .ok_or_else(|| {
                            ApiError::bad_request("agent.create_brief requires `brief_text`")
                        })?;
                    let run = create_agent_run(
                        &mut tx,
                        &CreateAgentRunInput {
                            surface: "mcp".to_owned(),
                            brief_text: brief_text.to_owned(),
                            state: "briefing".to_owned(),
                            campaign_id: None,
                            plan_steps_json: serde_json::json!(["propose_only_mcp_brief"]),
                            created_by: format!("mcp_key:{}", key_record.id),
                        },
                    )
                    .await?;
                    let proposal = create_agent_proposal(
                        &mut tx,
                        &CreateAgentProposalInput {
                            title: "MCP Proposed GTM Brief".to_owned(),
                            rationale: brief_text.to_owned(),
                            proposed_action_json: serde_json::json!({
                                "run_id": run.id,
                                "propose_only": true,
                            }),
                        },
                    )
                    .await?;
                    serde_json::json!({ "run": run, "proposal": proposal })
                }
                "memory.propose_candidate" => {
                    let title = arguments
                        .get("title")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("");
                    let body_markdown = arguments
                        .get("body_markdown")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("");
                    let kind = arguments
                        .get("kind")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("winning_angle");
                    let trace_event_ids: Vec<String> = arguments
                        .get("trace_event_ids")
                        .cloned()
                        .and_then(|v| serde_json::from_value(v).ok())
                        .unwrap_or_default();
                    let candidate = create_memory_candidate(
                        &mut tx,
                        &CreateMemoryCandidateInput {
                            source_run_id: arguments
                                .get("source_run_id")
                                .and_then(serde_json::Value::as_str)
                                .map(ToOwned::to_owned),
                            trace_event_ids,
                            kind: kind.to_owned(),
                            title: title.to_owned(),
                            applicability: arguments
                                .get("applicability")
                                .and_then(serde_json::Value::as_str)
                                .unwrap_or("")
                                .to_owned(),
                            body_markdown: body_markdown.to_owned(),
                            evaluator_task_success: None,
                            evaluator_reusable_score: None,
                            evaluator_evidence_score: None,
                            created_by: format!("mcp_key:{}", key_record.id),
                        },
                    )
                    .await?;
                    serde_json::json!({ "candidate": candidate })
                }
                _ => {
                    return Ok((
                        StatusCode::BAD_REQUEST,
                        Json(rpc_err(
                            req.id,
                            JSONRPC_ERR_INVALID_PARAMS,
                            "unsupported tool",
                        )),
                    )
                        .into_response());
                }
            };

            let _ = append_audit_log(
                &mut tx,
                &AppendAuditLogInput {
                    actor_id: format!("mcp_key:{}", key_record.id),
                    principal_kind: "agent".to_owned(),
                    action: "mcp.tool_called".to_owned(),
                    target_type: "mcp_tool".to_owned(),
                    target_id: tool_name.to_owned(),
                    metadata_json: serde_json::json!({ "key_name": key_record.name }),
                },
            )
            .await?;
            tx.commit().await?;

            Ok(Json(rpc_ok(req.id, tool_result)).into_response())
        }
        other => {
            tx.commit().await?;
            Ok(Json(rpc_err(
                req.id,
                JSONRPC_ERR_METHOD_NOT_FOUND,
                format!("unknown MCP method `{other}`"),
            ))
            .into_response())
        }
    }
}

/// Exposes the embedded clean-room `StubRainServer` over HTTP JSON-RPC 2.0 (dev/staging).
#[utoipa::path(
    post,
    path = "/stub-rain/mcp/v1",
    tag = "mcp",
    request_body = JsonRpcRequest,
    responses(
        (status = 200, description = "Rain MCP JSON-RPC 2.0 response", body = JsonRpcResponse)
    )
)]
pub async fn stub_rain_mcp_handler(
    State(state): State<AppState>,
    Json(req): Json<JsonRpcRequest>,
) -> Json<JsonRpcResponse> {
    Json(state.rain_stub.handle_jsonrpc(&req))
}

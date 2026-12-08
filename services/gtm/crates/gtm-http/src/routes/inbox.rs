// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M8 Unified Inbox endpoints (`/v1/gtm/inbox/*`).
//!
//! Runs deterministic 7-intent + 6-language opt-out reply classification and Beacon
//! prompt-injection evaluation, quarantining injected replies, cancelling pending
//! company sequences, auto-suppressing unsubscribes, and drafting Rain-routed replies.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use chrono::{DateTime, Duration, Utc};
use gtm_db::agent::{
    RecordSecurityFindingInput, SecurityFindingRecord, record_security_finding,
};
use gtm_db::crm::{find_contact_by_email, get_contact};
use gtm_db::inbox::{
    InboxMessageRecord, InboxThreadRecord, IngestInboundMessageInput, IngestInboundResult,
    ingest_inbound_message, list_inbox_threads, list_thread_messages, mark_thread_handled,
};
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::scheduling::list_pools;
use gtm_db::skills::list_cached_skills;
use gtm_domain::{ReplyClassification, ReplyIntent, classify_reply_deterministic, new_prefixed_id};
use gtm_skills::{SkillRouteRequest, evaluate_text_for_injection, route_skills};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::routes::outreach::{risk_class_as_str, severity_as_str};
use crate::routes::skills::build_routable_catalog;
use crate::state::AppState;

/// Query parameters for listing unified inbox threads.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListThreadsParams {
    pub status: Option<String>,
    pub intent: Option<String>,
    pub limit: Option<i64>,
}

/// Request body for ingesting an inbound email or `LinkedIn` reply.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct IngestInboxRequest {
    pub thread_id: Option<String>,
    pub channel: String,
    pub contact_id: Option<String>,
    pub company_id: Option<String>,
    pub campaign_id: Option<String>,
    pub run_id: Option<String>,
    #[serde(default)]
    pub subject: String,
    pub sender_address: String,
    pub body_text: String,
    pub occurred_at: Option<DateTime<Utc>>,
}

/// Response returned after classifying, scanning, and ingesting an inbound reply.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct IngestInboxResponse {
    pub ingest: IngestInboundResult,
    pub classification: ReplyClassification,
    pub security_findings: Vec<SecurityFindingRecord>,
}

/// Enriches `Unclear` non-injected replies that carry explicit scheduling/booking phrasing.
fn enrich_booking_interest(raw: &str, mut cls: ReplyClassification) -> ReplyClassification {
    if cls.injection_detected || cls.intent != ReplyIntent::Unclear {
        return cls;
    }
    let lower = raw.to_ascii_lowercase();
    let booking_signals = [
        "let's book",
        "lets book",
        "book thursday",
        "book friday",
        "book monday",
        "book tuesday",
        "book wednesday",
        "book a call",
        "book a meeting",
        "looks relevant",
    ];
    if booking_signals.iter().any(|p| lower.contains(p)) {
        cls.intent = ReplyIntent::Interested;
        cls.confidence = 0.88;
        cls.reasons.push("booking_intent_signal".to_owned());
    }
    cls
}

/// Lists unified inbox threads for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/inbox/threads",
    tag = "inbox",
    params(ListThreadsParams),
    responses(
        (status = 200, description = "Unified inbox threads", body = Vec<InboxThreadRecord>)
    )
)]
pub async fn list_threads_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListThreadsParams>,
) -> Result<Json<Vec<InboxThreadRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows =
        list_inbox_threads(&mut tx, params.status.as_deref(), params.intent.as_deref(), params.limit)
            .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Lists messages in a unified inbox thread ordered chronologically.
#[utoipa::path(
    get,
    path = "/v1/gtm/inbox/threads/{id}/messages",
    tag = "inbox",
    params(("id" = String, Path, description = "Inbox thread ID")),
    responses(
        (status = 200, description = "Thread messages", body = Vec<InboxMessageRecord>)
    )
)]
pub async fn list_thread_messages_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<Vec<InboxMessageRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_thread_messages(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Ingests an inbound reply, classifies intent, scans for Beacon prompt injections,
/// quarantines threats, cancels pending sequences, auto-suppresses opt-outs, and
/// drafts a Rain-routed suggested reply with Cal.diy booking slots.
#[utoipa::path(
    post,
    path = "/v1/gtm/inbox/ingest",
    tag = "inbox",
    request_body = IngestInboxRequest,
    responses(
        (status = 201, description = "Inbound reply ingested and classified", body = IngestInboxResponse),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn ingest_inbox_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<IngestInboxRequest>,
) -> Result<(StatusCode, Json<IngestInboxResponse>), ApiError> {
    let synthetic_ev_id = new_prefixed_id("inb");
    let mut cls = classify_reply_deterministic(&req.body_text);
    let beacon_findings = evaluate_text_for_injection(&synthetic_ev_id, &req.body_text, "inbound_reply");

    if beacon_findings.is_empty() {
        cls = enrich_booking_interest(&req.body_text, cls);
    } else {
        cls.injection_detected = true;
        if cls.intent != ReplyIntent::Unsubscribe {
            cls.intent = ReplyIntent::Unclear;
            cls.confidence = 0.99;
        }
        for f in &beacon_findings {
            if !cls.reasons.contains(&f.rule_id) {
                cls.reasons.push(f.rule_id.clone());
            }
        }
    }

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;

    // Resolve contact & company if not explicitly provided
    let (resolved_contact_id, resolved_company_id) = if let Some(ref cid) = req.contact_id {
        let comp = match req.company_id.clone() {
            Some(c) => Some(c),
            None => get_contact(&mut tx, cid).await.ok().and_then(|c| c.company_id),
        };
        (Some(cid.clone()), comp)
    } else if let Some(contact) = find_contact_by_email(&mut tx, &req.sender_address).await? {
        (Some(contact.id), req.company_id.or(contact.company_id))
    } else {
        (None, req.company_id)
    };

    // Build Rain-routed suggested reply ONLY when NOT quarantined for injection and NOT unsubscribed
    let (suggested_reply, suggested_skills_json) =
        if cls.injection_detected || cls.intent == ReplyIntent::Unsubscribe {
            (String::new(), serde_json::json!([]))
        } else {
            let cached = list_cached_skills(&mut tx, None, false).await?;
            let catalog = build_routable_catalog(&cached, &state.rain_stub);
            let category = match cls.intent {
                ReplyIntent::Objection => vec!["objection_handling".to_owned()],
                _ => Vec::new(),
            };
            let matches = route_skills(
                &catalog,
                &SkillRouteRequest {
                    channel: Some(req.channel.clone()),
                    persona: None,
                    industry: None,
                    region: None,
                    language: Some("en".to_owned()),
                    categories: category,
                    limit: Some(3),
                },
            );
            let skill_pins: Vec<String> = matches
                .iter()
                .map(|m| format!("{}@{}", m.skill_id, m.version))
                .collect();

            let booking_url = list_pools(&mut tx)
                .await?
                .into_iter()
                .next()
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
                );

            let slot1 = (Utc::now() + Duration::days(1)).format("%a %b %d 10:00 UTC");
            let slot2 = (Utc::now() + Duration::days(2)).format("%a %b %d 14:00 UTC");
            let slot3 = (Utc::now() + Duration::days(3)).format("%a %b %d 16:00 UTC");

            let draft_reply = match cls.intent {
                ReplyIntent::Interested => format!(
                    "Thanks for getting back to us. Here are three open times: {slot1}, {slot2}, or {slot3}. You can also grab any slot directly here: {booking_url}"
                ),
                ReplyIntent::Objection => format!(
                    "Appreciate the candid note. Happy to share a concise two-minute overview tailored to your setup whenever helpful: {booking_url}"
                ),
                ReplyIntent::NotNow => {
                    "Totally understood. I will check back next quarter unless priorities shift sooner."
                        .to_owned()
                }
                ReplyIntent::Referral => {
                    "Thanks for pointing me in the right direction. I will reach out to your colleague directly."
                        .to_owned()
                }
                ReplyIntent::Ooo | ReplyIntent::Unclear | ReplyIntent::Unsubscribe => String::new(),
            };

            let skills_val = serde_json::to_value(&skill_pins).unwrap_or_else(|_| serde_json::json!([]));
            (draft_reply, skills_val)
        };

    let ingest = ingest_inbound_message(
        &mut tx,
        &IngestInboundMessageInput {
            thread_id: req.thread_id,
            channel: req.channel,
            contact_id: resolved_contact_id,
            company_id: resolved_company_id,
            campaign_id: req.campaign_id,
            subject: req.subject,
            sender_address: req.sender_address,
            body_text: req.body_text,
            intent: cls.intent.as_str().to_owned(),
            confidence: cls.confidence,
            injection_detected: cls.injection_detected,
            suggested_reply,
            suggested_skills_json,
            occurred_at: req.occurred_at,
        },
    )
    .await?;

    // Persist Beacon security findings if prompt injection was detected
    let mut security_findings = Vec::new();
    if cls.injection_detected {
        if beacon_findings.is_empty() {
            let finding = record_security_finding(
                &mut tx,
                &RecordSecurityFindingInput {
                    run_id: req.run_id.clone(),
                    outbox_message_id: None,
                    inbox_message_id: Some(ingest.message.id.clone()),
                    rule_id: "inbound-prompt-injection".to_owned(),
                    category: "prompt-injection".to_owned(),
                    severity: "high".to_owned(),
                    risk_class: "untrusted_input".to_owned(),
                    owasp_llm: "LLM01".to_owned(),
                    mitre_atlas: "AML.T0051".to_owned(),
                    reason: format!("Inbound reply quarantined: {}", cls.reasons.join(", ")),
                    evidence_event_ids: vec![ingest.message.id.clone()],
                    lethal_trifecta_triggered: false,
                    blocked_egress: false,
                },
            )
            .await?;
            security_findings.push(finding);
        } else {
            for bf in &beacon_findings {
                let finding = record_security_finding(
                    &mut tx,
                    &RecordSecurityFindingInput {
                        run_id: req.run_id.clone(),
                        outbox_message_id: None,
                        inbox_message_id: Some(ingest.message.id.clone()),
                        rule_id: bf.rule_id.clone(),
                        category: bf.category.clone(),
                        severity: severity_as_str(bf.severity).to_owned(),
                        risk_class: risk_class_as_str(bf.risk_class).to_owned(),
                        owasp_llm: bf.owasp_llm.clone(),
                        mitre_atlas: bf.mitre_atlas.clone().unwrap_or_default(),
                        reason: bf.reason.clone(),
                        evidence_event_ids: vec![ingest.message.id.clone()],
                        lethal_trifecta_triggered: bf.lethal_trifecta,
                        blocked_egress: bf.block_egress,
                    },
                )
                .await?;
                security_findings.push(finding);
            }
        }
    }

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: if cls.injection_detected {
                "inbox.reply_quarantined".to_owned()
            } else {
                "inbox.reply_ingested".to_owned()
            },
            target_type: "inbox_thread".to_owned(),
            target_id: ingest.thread.id.clone(),
            metadata_json: serde_json::json!({
                "message_id": ingest.message.id,
                "intent": ingest.message.intent,
                "injection_detected": cls.injection_detected,
                "cancelled_outbox_count": ingest.cancelled_outbox_count,
                "suppression_added": ingest.suppression_added,
                "findings_count": security_findings.len(),
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(IngestInboxResponse {
            ingest,
            classification: cls,
            security_findings,
        }),
    ))
}

/// Marks a unified inbox thread as `handled`.
#[utoipa::path(
    post,
    path = "/v1/gtm/inbox/threads/{id}/handle",
    tag = "inbox",
    params(("id" = String, Path, description = "Inbox thread ID")),
    responses(
        (status = 200, description = "Thread marked handled", body = InboxThreadRecord),
        (status = 404, description = "Thread not found", body = ErrorEnvelope)
    )
)]
pub async fn handle_thread_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<InboxThreadRecord>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let thread = mark_thread_handled(&mut tx, &id).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "inbox.thread_handled".to_owned(),
            target_type: "inbox_thread".to_owned(),
            target_id: thread.id.clone(),
            metadata_json: serde_json::json!({ "status": thread.status }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(thread))
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M10 Real-vs-Simulated Analytics, Executive ROI, Rain Royalties, and
//! Tamper-Evident Hash-Chained Audit Log endpoints (`/v1/gtm/analytics/*`, `/v1/gtm/audit/*`).

use std::collections::HashSet;

use axum::Json;
use axum::extract::{Query, State};
use gtm_db::jobs::{
    AuditChainVerification, AuditLogRecord, FunnelMetricRecord, get_analytics_outcome_signals,
    get_funnel_metrics, list_audit_log, verify_audit_chain,
};
use gtm_db::outreach::{OutboxFilter, list_outbox_messages};
use gtm_db::skills::{RainRoyaltySummary, summarize_rain_royalties};
use gtm_domain::{
    ExecRoiSummary, ReviewHealthReport, SendFactRecord, compute_exec_roi, evaluate_review_health,
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Query parameters for analytics overview.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct AnalyticsOverviewParams {
    pub campaign_id: Option<String>,
}

/// Complete executive analytics overview strictly separating real vs. simulated sends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct AnalyticsOverviewResponse {
    pub funnel: Vec<FunnelMetricRecord>,
    pub exec_roi: ExecRoiSummary,
    pub rain_royalties: Vec<RainRoyaltySummary>,
    pub review_health: ReviewHealthReport,
}

/// Query parameters for listing hash-chained audit entries.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListAuditParams {
    #[serde(default)]
    pub after_seq: i64,
    pub limit: Option<i64>,
}

/// Returns real-vs-simulated funnel metrics, Executive ROI, Rain royalties, and review dwell health.
#[utoipa::path(
    get,
    path = "/v1/gtm/analytics/overview",
    tag = "analytics",
    params(AnalyticsOverviewParams),
    responses(
        (status = 200, description = "Analytics overview", body = AnalyticsOverviewResponse),
        (status = 401, description = "Unauthorized", body = ErrorEnvelope)
    )
)]
pub async fn analytics_overview_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<AnalyticsOverviewParams>,
) -> Result<Json<AnalyticsOverviewResponse>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let funnel = get_funnel_metrics(&mut tx, params.campaign_id.as_deref()).await?;
    let rain_royalties = summarize_rain_royalties(&mut tx).await?;
    let sent_rows = list_outbox_messages(
        &mut tx,
        &OutboxFilter {
            campaign_id: params.campaign_id,
            status: Some("sent".to_owned()),
            limit: Some(200),
            ..OutboxFilter::default()
        },
    )
    .await?;
    let outcomes = get_analytics_outcome_signals(&mut tx).await?;
    tx.commit().await?;

    let mut real_positive_contacts = HashSet::new();
    let mut sim_positive_contacts = HashSet::new();
    let mut real_meeting_contacts = HashSet::new();
    let mut sim_meeting_contacts = HashSet::new();
    let mut real_sql_contacts = HashSet::new();
    let mut sim_sql_contacts = HashSet::new();
    let mut real_attributed_won_deals = HashSet::new();
    let mut sim_attributed_won_deals = HashSet::new();

    let send_facts: Vec<SendFactRecord> = sent_rows
        .iter()
        .map(|msg| {
            let (pos_seen, mtg_seen, sql_seen, won_seen) = if msg.is_real_send_fact {
                (
                    &mut real_positive_contacts,
                    &mut real_meeting_contacts,
                    &mut real_sql_contacts,
                    &mut real_attributed_won_deals,
                )
            } else {
                (
                    &mut sim_positive_contacts,
                    &mut sim_meeting_contacts,
                    &mut sim_sql_contacts,
                    &mut sim_attributed_won_deals,
                )
            };

            let positive_reply = outcomes.positive_reply_contacts.contains(&msg.contact_id)
                && pos_seen.insert(msg.contact_id.as_str());

            let has_meeting = outcomes.meeting_booked_contacts.contains(&msg.contact_id)
                || msg
                    .company_id
                    .as_deref()
                    .is_some_and(|cid| outcomes.meeting_booked_companies.contains(cid));
            let meeting_booked = has_meeting && mtg_seen.insert(msg.contact_id.as_str());

            let mut has_sql_deal = false;
            let mut won_revenue_minor = 0_i64;
            for deal in &outcomes.sql_or_won_deals {
                let matches_contact =
                    deal.primary_contact_id.as_deref() == Some(msg.contact_id.as_str());
                let matches_company =
                    msg.company_id.is_some() && deal.company_id == msg.company_id;
                if matches_contact || matches_company {
                    has_sql_deal = true;
                    if deal.stage == "won" && won_seen.insert(deal.id.as_str()) {
                        won_revenue_minor =
                            won_revenue_minor.saturating_add(deal.amount_minor.max(0));
                    }
                }
            }
            let stage2_sql = has_sql_deal && sql_seen.insert(msg.contact_id.as_str());

            SendFactRecord {
                is_real_send_fact: msg.is_real_send_fact,
                positive_reply,
                meeting_booked,
                stage2_sql,
                won_revenue_minor,
                cost_microcents: if msg.is_real_send_fact { 18_750 } else { 0 },
            }
        })
        .collect();
    let exec_roi = compute_exec_roi(&send_facts);

    let mut dwells: Vec<u64> = sent_rows
        .iter()
        .filter_map(|m| m.review_dwell_ms)
        .filter(|&d| d >= 0)
        .map(|d| u64::try_from(d).unwrap_or(0))
        .collect();
    dwells.sort_unstable();
    let median_dwell = if dwells.is_empty() {
        let funnel_avg = funnel
            .iter()
            .filter(|f| f.avg_review_dwell_ms > 0)
            .map(|f| u64::try_from(f.avg_review_dwell_ms).unwrap_or(0))
            .next();
        funnel_avg.unwrap_or(10_000)
    } else {
        dwells[dwells.len() / 2]
    };
    let review_health = evaluate_review_health(median_dwell, 0.0, 1.0);

    Ok(Json(AnalyticsOverviewResponse {
        funnel,
        exec_roi,
        rain_royalties,
        review_health,
    }))
}

/// Lists hash-chained audit log entries for the authenticated tenant in `seq ASC` order.
#[utoipa::path(
    get,
    path = "/v1/gtm/audit",
    tag = "audit",
    params(ListAuditParams),
    responses(
        (status = 200, description = "Audit log entries", body = Vec<AuditLogRecord>)
    )
)]
pub async fn list_audit_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListAuditParams>,
) -> Result<Json<Vec<AuditLogRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_audit_log(&mut tx, params.after_seq, params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Cryptographically verifies the entire hash chain of `gtm.gtm_audit_log` for the tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/audit/verify",
    tag = "audit",
    responses(
        (status = 200, description = "Audit chain integrity verified", body = AuditChainVerification),
        (status = 500, description = "Audit chain tampering detected", body = ErrorEnvelope)
    )
)]
pub async fn verify_audit_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<AuditChainVerification>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let verification = verify_audit_chain(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(verification))
}

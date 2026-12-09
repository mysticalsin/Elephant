// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M5 Prospecting, Governed Signals, Verbatim Observations, Fit Scoring,
//! Suppressions, and Enrichment Spend Budgets (`/v1/gtm/prospecting/*`).

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use gtm_db::crm::update_contact_fit;
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::prospecting::{
    AddSuppressionInput, EnrichmentBudgetRecord, ObservationRecord, RecordObservationInput,
    SignalCodeRecord, SuppressionRecord, UpsertSignalCodeInput, add_suppression,
    get_or_init_budget, list_observations, list_signal_codes, list_suppressions,
    record_observation, upsert_signal_code,
};
use gtm_domain::{FitScoreInput, FitScoreResult, compute_fit_score, verify_observation_verbatim};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

const DEFAULT_BUDGET_ID: &str = "default";
const DEFAULT_MONTHLY_CAP_MICROCENTS: i64 = 50_000_000;

/// Query parameters for listing governed signal codes.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListSignalsParams {
    pub status: Option<String>,
}

/// Query parameters for listing verbatim observations.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListObservationsParams {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub limit: Option<i64>,
}

/// Request body for recording a verbatim-verified observation.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateObservationRequest {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub signal_code: String,
    pub source_provider: String,
    pub evidence_url: String,
    /// Full fetched source snippet against which `verbatim_quote` is verified.
    pub source_text: String,
    pub verbatim_quote: String,
    #[serde(default = "default_confidence")]
    pub confidence: f32,
}

/// Request body for Model 3 tri-state fit radar scoring.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ScoreFitRequest {
    pub contact_id: Option<String>,
    pub input: FitScoreInput,
}

/// Response returned from Model 3 tri-state fit scoring.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ScoreFitResponse {
    pub contact_id: Option<String>,
    pub persisted: bool,
    pub result: FitScoreResult,
}

/// Query parameters for listing suppressions.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListSuppressionsParams {
    pub kind: Option<String>,
    pub limit: Option<i64>,
}

/// Query parameters for fetching enrichment budget status.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct BudgetParams {
    pub budget_id: Option<String>,
}

const fn default_confidence() -> f32 {
    0.85
}

/// Lists governed signal codes for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/prospecting/signals",
    tag = "prospecting",
    params(ListSignalsParams),
    responses(
        (status = 200, description = "Governed signal codes", body = Vec<SignalCodeRecord>)
    )
)]
pub async fn list_signals_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListSignalsParams>,
) -> Result<Json<Vec<SignalCodeRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_signal_codes(&mut tx, params.status.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates or updates a governed signal code.
#[utoipa::path(
    post,
    path = "/v1/gtm/prospecting/signals",
    tag = "prospecting",
    request_body = UpsertSignalCodeInput,
    responses(
        (status = 201, description = "Signal code saved", body = SignalCodeRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn upsert_signal_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<UpsertSignalCodeInput>,
) -> Result<(StatusCode, Json<SignalCodeRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rec = upsert_signal_code(&mut tx, &input).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

/// Lists verbatim-cited observations.
#[utoipa::path(
    get,
    path = "/v1/gtm/prospecting/observations",
    tag = "prospecting",
    params(ListObservationsParams),
    responses(
        (status = 200, description = "Verified observations", body = Vec<ObservationRecord>)
    )
)]
pub async fn list_observations_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListObservationsParams>,
) -> Result<Json<Vec<ObservationRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_observations(
        &mut tx,
        params.company_id.as_deref(),
        params.contact_id.as_deref(),
        params.limit,
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Records an observation after strictly verifying that `verbatim_quote` appears
/// verbatim inside `source_text` (NFKC & whitespace normalized).
#[utoipa::path(
    post,
    path = "/v1/gtm/prospecting/observations",
    tag = "prospecting",
    request_body = CreateObservationRequest,
    responses(
        (status = 201, description = "Verified observation stored", body = ObservationRecord),
        (status = 422, description = "Quote failed verbatim verification", body = ErrorEnvelope)
    )
)]
pub async fn create_observation_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<CreateObservationRequest>,
) -> Result<(StatusCode, Json<ObservationRecord>), ApiError> {
    if !verify_observation_verbatim(&req.source_text, &req.verbatim_quote) {
        return Err(ApiError::unprocessable(
            "verbatim_quote_mismatch",
            "verbatim_quote must appear verbatim inside source_text after NFKC normalization",
        ));
    }

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rec = record_observation(
        &mut tx,
        &RecordObservationInput {
            company_id: req.company_id,
            contact_id: req.contact_id,
            signal_code: req.signal_code,
            source_provider: req.source_provider,
            evidence_url: req.evidence_url,
            verbatim_quote: req.verbatim_quote,
            confidence: req.confidence,
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

/// Computes the explainable 7-dimension Model 3 tri-state fit score and optionally
/// persists it onto a CRM contact.
#[utoipa::path(
    post,
    path = "/v1/gtm/prospecting/score",
    tag = "prospecting",
    request_body = ScoreFitRequest,
    responses(
        (status = 200, description = "Explainable fit score breakdown", body = ScoreFitResponse),
        (status = 404, description = "Contact not found", body = ErrorEnvelope)
    )
)]
pub async fn score_fit_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<ScoreFitRequest>,
) -> Result<Json<ScoreFitResponse>, ApiError> {
    let result = compute_fit_score(&req.input);
    let mut persisted = false;

    if let Some(ref cid) = req.contact_id {
        let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
        let breakdown_json = serde_json::to_value(&result.breakdown)
            .map_err(|_| ApiError::internal("failed to serialize fit breakdown"))?;
        let _ = update_contact_fit(&mut tx, cid, i16::from(result.total), breakdown_json).await?;
        tx.commit().await?;
        persisted = true;
    }

    Ok(Json(ScoreFitResponse {
        contact_id: req.contact_id,
        persisted,
        result,
    }))
}

/// Lists suppression entries for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/prospecting/suppressions",
    tag = "prospecting",
    params(ListSuppressionsParams),
    responses(
        (status = 200, description = "Suppression entries", body = Vec<SuppressionRecord>)
    )
)]
pub async fn list_suppressions_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListSuppressionsParams>,
) -> Result<Json<Vec<SuppressionRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_suppressions(&mut tx, params.kind.as_deref(), params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Adds a canonical email, domain, phone, or `LinkedIn` suppression entry.
#[utoipa::path(
    post,
    path = "/v1/gtm/prospecting/suppressions",
    tag = "prospecting",
    request_body = AddSuppressionInput,
    responses(
        (status = 201, description = "Suppression entry added", body = SuppressionRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn add_suppression_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<AddSuppressionInput>,
) -> Result<(StatusCode, Json<SuppressionRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rec = add_suppression(&mut tx, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "prospecting.suppression_added".to_owned(),
            target_type: "suppression".to_owned(),
            target_id: rec.id.clone(),
            metadata_json: serde_json::json!({
                "kind": rec.kind,
                "reason": rec.reason,
                "source": rec.source,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(rec)))
}

/// Returns the tenant's monthly enrichment spend budget (lazily initialized if absent).
#[utoipa::path(
    get,
    path = "/v1/gtm/prospecting/budget",
    tag = "prospecting",
    params(BudgetParams),
    responses(
        (status = 200, description = "Enrichment spend budget", body = EnrichmentBudgetRecord)
    )
)]
pub async fn get_budget_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<BudgetParams>,
) -> Result<Json<EnrichmentBudgetRecord>, ApiError> {
    let budget_id = params.budget_id.as_deref().unwrap_or(DEFAULT_BUDGET_ID);
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rec = get_or_init_budget(&mut tx, budget_id, DEFAULT_MONTHLY_CAP_MICROCENTS).await?;
    tx.commit().await?;
    Ok(Json(rec))
}

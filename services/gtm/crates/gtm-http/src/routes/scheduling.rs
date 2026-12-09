// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M3 Centralized Scheduling endpoints (`/v1/gtm/scheduling/*`).

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use gtm_db::scheduling::{
    BookingRecord, CreatePoolInput, RoundRobinAssignment, SchedulingPoolRecord,
    claim_next_round_robin_host, create_pool, list_bookings, list_pools,
};
use serde::Deserialize;
use utoipa::IntoParams;

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Query parameters for listing scheduling bookings.
#[derive(Debug, Clone, Default, Deserialize, IntoParams)]
pub struct ListBookingsParams {
    pub contact_id: Option<String>,
    pub limit: Option<i64>,
}

/// Lists all scheduling round-robin pools for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/scheduling/pools",
    tag = "scheduling",
    responses(
        (status = 200, description = "Scheduling pools", body = Vec<SchedulingPoolRecord>)
    )
)]
pub async fn list_pools_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<SchedulingPoolRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_pools(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates a scheduling round-robin pool.
#[utoipa::path(
    post,
    path = "/v1/gtm/scheduling/pools",
    tag = "scheduling",
    request_body = CreatePoolInput,
    responses(
        (status = 201, description = "Scheduling pool created", body = SchedulingPoolRecord),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn create_pool_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(input): Json<CreatePoolInput>,
) -> Result<(StatusCode, Json<SchedulingPoolRecord>), ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let pool = create_pool(&mut tx, &input).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "scheduling.pool_created".to_owned(),
            target_type: "scheduling_pool".to_owned(),
            target_id: pool.id.clone(),
            metadata_json: serde_json::json!({
                "name": pool.name,
                "slug": pool.slug,
                "duration_minutes": pool.duration_minutes,
            }),
        },
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(pool)))
}

/// Claims the next fair round-robin host from a scheduling pool (advisory-locked).
#[utoipa::path(
    post,
    path = "/v1/gtm/scheduling/pools/{id}/next-host",
    tag = "scheduling",
    params(("id" = String, Path, description = "Scheduling pool ID")),
    responses(
        (status = 200, description = "Assigned round-robin host", body = RoundRobinAssignment),
        (status = 404, description = "Pool not found", body = ErrorEnvelope)
    )
)]
pub async fn next_host_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<RoundRobinAssignment>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let assignment = claim_next_round_robin_host(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(assignment))
}

/// Lists scheduling bookings for the authenticated tenant.
#[utoipa::path(
    get,
    path = "/v1/gtm/scheduling/bookings",
    tag = "scheduling",
    params(ListBookingsParams),
    responses(
        (status = 200, description = "Scheduling bookings", body = Vec<BookingRecord>)
    )
)]
pub async fn list_bookings_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Query(params): Query<ListBookingsParams>,
) -> Result<Json<Vec<BookingRecord>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_bookings(&mut tx, params.contact_id.as_deref(), params.limit).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

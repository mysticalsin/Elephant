// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Health and readiness probes (`GET /healthz`, `GET /readyz`).

use axum::Json;
use axum::extract::State;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Liveness probe response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HealthResponse {
    pub status: String,
    pub service: String,
    pub environment: String,
    pub live_send_enabled: bool,
}

/// Readiness probe response verifying PostgreSQL connectivity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ReadyResponse {
    pub status: String,
    pub database: String,
}

/// Liveness check (no database or auth dependency).
#[utoipa::path(
    get,
    path = "/healthz",
    tag = "health",
    responses(
        (status = 200, description = "Service is alive", body = HealthResponse)
    )
)]
pub async fn healthz(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok".to_owned(),
        service: "gtm-core".to_owned(),
        environment: state.environment,
        live_send_enabled: state.live_send_enabled,
    })
}

/// Readiness check verifying live PostgreSQL connectivity.
#[utoipa::path(
    get,
    path = "/readyz",
    tag = "health",
    responses(
        (status = 200, description = "Service and database are ready", body = ReadyResponse),
        (status = 503, description = "Database unavailable", body = ErrorEnvelope)
    )
)]
pub async fn readyz(State(state): State<AppState>) -> Result<Json<ReadyResponse>, ApiError> {
    state
        .db
        .health_check()
        .await
        .map_err(|_| ApiError::service_unavailable("database readiness check failed"))?;

    Ok(Json(ReadyResponse {
        status: "ready".to_owned(),
        database: "ok".to_owned(),
    }))
}

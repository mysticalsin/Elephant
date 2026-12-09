// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M2 Centralized Connections Vault endpoints (`/v1/gtm/connections/*`).
//!
//! Plaintext credentials are envelope-encrypted with `XChaCha20-Poly1305` and AAD
//! binding and are NEVER returned in any HTTP response or log.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use gtm_db::connections::{
    ConnectionView, UpsertConnectionInput, get_connection, list_connections, revoke_connection,
    upsert_connection,
};
use gtm_db::jobs::{AppendAuditLogInput, append_audit_log};
use secrecy::SecretString;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::auth::AuthenticatedContext;
use crate::error::{ApiError, ErrorEnvelope};
use crate::state::AppState;

/// Request body for creating or updating an external connection.
#[derive(Clone, Deserialize, ToSchema)]
pub struct UpsertConnectionRequest {
    pub id: Option<String>,
    pub provider: String,
    pub display_name: String,
    pub owner_user_id: Option<String>,
    #[serde(default)]
    pub account_label: String,
    #[serde(default = "default_json_array")]
    pub scopes_json: serde_json::Value,
    #[serde(default = "default_json_object")]
    pub config_json: serde_json::Value,
    pub status: Option<String>,
    /// Sensitive credentials payload; sealed immediately with tenant DEK and never returned.
    pub secret_json: Option<serde_json::Value>,
}

/// Safe public response schema for a revoked connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RevokedConnectionResponse {
    pub connection: ConnectionView,
    pub ciphertext_wiped: bool,
}

fn default_json_array() -> serde_json::Value {
    serde_json::json!([])
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

/// Lists all connections for the authenticated tenant (zero secret fields exposed).
#[utoipa::path(
    get,
    path = "/v1/gtm/connections",
    tag = "connections",
    responses(
        (status = 200, description = "Tenant connections", body = Vec<ConnectionView>),
        (status = 401, description = "Unauthorized", body = ErrorEnvelope)
    )
)]
pub async fn list_connections_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
) -> Result<Json<Vec<ConnectionView>>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let rows = list_connections(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Creates or updates a connection, sealing credentials via KMS envelope encryption.
#[utoipa::path(
    post,
    path = "/v1/gtm/connections",
    tag = "connections",
    request_body = UpsertConnectionRequest,
    responses(
        (status = 201, description = "Connection created or updated (no secret returned)", body = ConnectionView),
        (status = 400, description = "Validation error", body = ErrorEnvelope)
    )
)]
pub async fn upsert_connection_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Json(req): Json<UpsertConnectionRequest>,
) -> Result<(StatusCode, Json<ConnectionView>), ApiError> {
    let secret_json = match req.secret_json {
        Some(val) => {
            let serialized = serde_json::to_string(&val)
                .map_err(|_| ApiError::bad_request("invalid secret_json payload"))?;
            Some(SecretString::from(serialized))
        }
        None => None,
    };

    let owner_user_id = req
        .owner_user_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| auth.user_id.clone());

    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let view = upsert_connection(
        &mut tx,
        &state.vault,
        &UpsertConnectionInput {
            id: req.id,
            provider: req.provider,
            display_name: req.display_name,
            owner_user_id,
            account_label: req.account_label,
            scopes_json: req.scopes_json,
            config_json: req.config_json,
            status: req.status,
            secret_json,
        },
    )
    .await?;

    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "connections.upserted".to_owned(),
            target_type: "connection".to_owned(),
            target_id: view.id.clone(),
            metadata_json: serde_json::json!({
                "provider": view.provider,
                "status": view.status,
                "has_secret": view.has_secret,
                "key_version": view.key_version,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(view)))
}

/// Fetches a single connection's safe metadata view (zero secret fields exposed).
#[utoipa::path(
    get,
    path = "/v1/gtm/connections/{id}",
    tag = "connections",
    params(("id" = String, Path, description = "Connection ID")),
    responses(
        (status = 200, description = "Connection metadata", body = ConnectionView),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn get_connection_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<ConnectionView>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let view = get_connection(&mut tx, &id).await?;
    tx.commit().await?;
    Ok(Json(view))
}

/// Revokes a connection and wipes its sealed ciphertext and nonce from PostgreSQL.
#[utoipa::path(
    delete,
    path = "/v1/gtm/connections/{id}",
    tag = "connections",
    params(("id" = String, Path, description = "Connection ID")),
    responses(
        (status = 200, description = "Connection revoked and ciphertext wiped", body = RevokedConnectionResponse),
        (status = 404, description = "Not found", body = ErrorEnvelope)
    )
)]
pub async fn revoke_connection_handler(
    State(state): State<AppState>,
    auth: AuthenticatedContext,
    Path(id): Path<String>,
) -> Result<Json<RevokedConnectionResponse>, ApiError> {
    let mut tx = state.db.begin_tenant(&auth.tenant_id).await?;
    let view = revoke_connection(&mut tx, &id).await?;
    let _ = append_audit_log(
        &mut tx,
        &AppendAuditLogInput {
            actor_id: auth.user_id.clone(),
            principal_kind: auth.principal_kind().to_owned(),
            action: "connections.revoked".to_owned(),
            target_type: "connection".to_owned(),
            target_id: view.id.clone(),
            metadata_json: serde_json::json!({
                "provider": view.provider,
                "ciphertext_wiped": !view.has_secret,
            }),
        },
    )
    .await?;
    tx.commit().await?;

    Ok(Json(RevokedConnectionResponse {
        ciphertext_wiped: !view.has_secret,
        connection: view,
    }))
}

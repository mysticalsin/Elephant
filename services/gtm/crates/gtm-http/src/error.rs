// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Structured HTTP error envelope and safe error mapping for Elephant GTM API.
//!
//! Guarantees zero leakage of stack traces, raw SQL internals, or secrets.

use axum::Json;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use gtm_crypto::scrub_secrets;
use gtm_db::DbError;
use gtm_domain::DomainError;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// Standardized error envelope returned on all non-2xx API responses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ErrorEnvelope {
    /// Human-safe error summary (scrubbed of any secret material).
    pub error: String,
    /// Stable machine-readable error code.
    pub code: String,
    /// Optional request correlation identifier.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Structured HTTP API error implementing [`IntoResponse`].
#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: String,
    pub message: String,
    pub request_id: Option<String>,
}

impl ApiError {
    /// Constructs a sanitized [`ApiError`].
    pub fn new(
        status: StatusCode,
        code: impl Into<String>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            status,
            code: code.into(),
            message: scrub_secrets(&message.into()),
            request_id: None,
        }
    }

    /// Attaches a request correlation ID to this error response.
    #[must_use]
    pub fn with_request_id(mut self, request_id: impl Into<String>) -> Self {
        let rid = request_id.into();
        if !rid.trim().is_empty() {
            self.request_id = Some(rid);
        }
        self
    }

    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", message)
    }

    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, "conflict", message)
    }

    pub fn unprocessable(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNPROCESSABLE_ENTITY, code, message)
    }

    pub fn too_many_requests(message: impl Into<String>) -> Self {
        Self::new(StatusCode::TOO_MANY_REQUESTS, "rate_limited", message)
    }

    pub fn service_unavailable(message: impl Into<String>) -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            message,
        )
    }

    pub fn not_implemented(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_IMPLEMENTED, "not_implemented", message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "internal_error", message)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let envelope = ErrorEnvelope {
            error: scrub_secrets(&self.message),
            code: self.code,
            request_id: self.request_id,
        };
        (self.status, Json(envelope)).into_response()
    }
}

impl From<DbError> for ApiError {
    fn from(err: DbError) -> Self {
        match err {
            DbError::NotFound(msg) => Self::not_found(msg),
            DbError::Conflict(msg) => Self::conflict(msg),
            DbError::Forbidden(msg) => Self::forbidden(msg),
            DbError::Validation(msg) => Self::bad_request(msg),
            DbError::Crypto(crypto_err) => {
                tracing::error!(
                    error = %scrub_secrets(&crypto_err.to_string()),
                    "cryptographic operation failed"
                );
                Self::internal("cryptographic verification or envelope operation failed")
            }
            DbError::InsecureRole { .. } => {
                tracing::error!("database role failed security policy check");
                Self::internal("service configuration error")
            }
            DbError::Sqlx(sqlx_err) => {
                tracing::error!(
                    error = %scrub_secrets(&sqlx_err.to_string()),
                    "database query failed"
                );
                Self::internal("internal database error")
            }
        }
    }
}

impl From<DomainError> for ApiError {
    fn from(err: DomainError) -> Self {
        match err {
            DomainError::ApprovalHashMismatch | DomainError::ApprovalScopeMismatch => {
                Self::conflict(err.to_string())
            }
            DomainError::Validation { .. }
            | DomainError::InvalidQuery(_)
            | DomainError::MalformedPayload { .. }
            | DomainError::InvalidFrontmatter(_) => Self::bad_request(err.to_string()),
        }
    }
}

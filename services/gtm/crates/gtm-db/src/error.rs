// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Database error types and PostgreSQL SQLSTATE error classification.

use thiserror::Error;

/// Unified error type returned by `gtm-db` repository and pool operations.
#[derive(Debug, Error)]
pub enum DbError {
    /// Underlying PostgreSQL / `SQLx` driver error.
    #[error("database error: {0}")]
    Sqlx(#[from] sqlx::Error),

    /// Requested record does not exist within the current tenant scope.
    #[error("not found: {0}")]
    NotFound(String),

    /// Optimistic concurrency mismatch, duplicate unique key, or invalid state transition.
    #[error("conflict: {0}")]
    Conflict(String),

    /// Access denied, RLS policy violation, budget cap exceeded, suppression, or security block.
    #[error("forbidden: {0}")]
    Forbidden(String),

    /// Input failed validation or closed query allowlist checks.
    #[error("validation error: {0}")]
    Validation(String),

    /// Envelope encryption, HMAC, or audit hash-chain cryptographic error.
    #[error("crypto error: {0}")]
    Crypto(#[from] gtm_crypto::CryptoError),

    /// Connected PostgreSQL role violates least-privilege RLS requirements.
    #[error(
        "insecure PostgreSQL role `{role}`: rolsuper={superuser}, rolbypassrls={bypass_rls} (must both be false)"
    )]
    InsecureRole {
        role: String,
        superuser: bool,
        bypass_rls: bool,
    },
}

impl From<gtm_domain::DomainError> for DbError {
    fn from(err: gtm_domain::DomainError) -> Self {
        Self::Validation(err.to_string())
    }
}

impl From<serde_json::Error> for DbError {
    fn from(err: serde_json::Error) -> Self {
        Self::Validation(format!("json serialization error: {err}"))
    }
}

impl DbError {
    /// Maps common PostgreSQL SQLSTATE error codes into domain-meaningful [`DbError`] variants
    /// while preserving all other driver errors as [`DbError::Sqlx`].
    pub fn from_sqlx_mapped(err: sqlx::Error) -> Self {
        if let sqlx::Error::Database(ref db_err) = err {
            match db_err.code().as_deref() {
                Some("23505") => {
                    return Self::Conflict(format!("unique constraint violation: {}", db_err.message()));
                }
                Some("23503") => {
                    return Self::Validation(format!(
                        "foreign key constraint violation: {}",
                        db_err.message()
                    ));
                }
                Some("23514") => {
                    return Self::Validation(format!(
                        "check constraint violation: {}",
                        db_err.message()
                    ));
                }
                Some("42501") => {
                    return Self::Forbidden(format!(
                        "insufficient privilege or RLS violation: {}",
                        db_err.message()
                    ));
                }
                _ => {}
            }
        }
        Self::Sqlx(err)
    }
}

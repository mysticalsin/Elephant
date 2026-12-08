// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M2 Connections Hub & Envelope-Encrypted KMS Vault repository.
//!
//! All credentials are envelope-encrypted using per-tenant 256-bit DEKs stored in
//! `gtm.tenant_keys` and `XChaCha20-Poly1305` AEAD with structured AAD binding
//! `tenant_id | connection_id | provider | key_version`. Plaintext secrets are
//! NEVER persisted to PostgreSQL and NEVER returned in [`ConnectionView`].

use std::fmt;

use chrono::{DateTime, Utc};
use gtm_crypto::{Dek, EnvelopeVault, SecretAad};
use gtm_domain::new_prefixed_id;
use secrecy::SecretString;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::error::DbError;
use crate::pool::TenantTx;

const VALID_PROVIDERS: &[&str] = &[
    "google_workspace",
    "microsoft_365",
    "zoom",
    "apple_caldav",
    "smtp_imap",
    "linkedin_vendor",
    "linkedin_bridge",
    "slack",
    "rain",
    "custom_mcp",
    "cal_diy",
];

const VALID_STATUSES: &[&str] = &[
    "connected",
    "degraded",
    "expired",
    "quarantined",
    "revoked",
];

/// Active unwrapped per-tenant Data Encryption Key (zeroized on drop).
pub struct TenantDek {
    pub key_version: i32,
    pub dek: Dek,
}

impl fmt::Debug for TenantDek {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TenantDek")
            .field("key_version", &self.key_version)
            .field("dek", &"[REDACTED]")
            .finish()
    }
}

/// Safe public view of a connection row (`gtm.gtm_connections`) with ZERO secret fields.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct ConnectionView {
    pub tenant_id: String,
    pub id: String,
    pub provider: String,
    pub display_name: String,
    pub owner_user_id: String,
    pub account_label: String,
    pub scopes_json: serde_json::Value,
    pub config_json: serde_json::Value,
    pub key_version: i32,
    pub status: String,
    pub has_secret: bool,
    pub last_health_check_at: Option<DateTime<Utc>>,
    pub last_error_class: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input payload for creating or updating an external connection.
///
/// Intentionally omits `Serialize` and redacts `secret_json` in `Debug` to prevent
/// accidental secret leakage in logs or HTTP responses.
pub struct UpsertConnectionInput {
    pub id: Option<String>,
    pub provider: String,
    pub display_name: String,
    pub owner_user_id: String,
    pub account_label: String,
    pub scopes_json: serde_json::Value,
    pub config_json: serde_json::Value,
    pub status: Option<String>,
    pub secret_json: Option<SecretString>,
}

impl fmt::Debug for UpsertConnectionInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("UpsertConnectionInput")
            .field("id", &self.id)
            .field("provider", &self.provider)
            .field("display_name", &self.display_name)
            .field("owner_user_id", &self.owner_user_id)
            .field("account_label", &self.account_label)
            .field("status", &self.status)
            .field("secret_json", &self.secret_json.as_ref().map(|_| "[REDACTED]"))
            .finish_non_exhaustive()
    }
}

#[derive(FromRow)]
struct WrappedKeyRow {
    key_version: i32,
    wrapped_dek_b64: String,
}

#[derive(FromRow)]
struct ConnectionSecretRow {
    provider: String,
    secret_ciphertext_b64: String,
    secret_nonce_b64: String,
    key_version: i32,
    status: String,
}

fn build_connection_aad(
    tenant_id: &str,
    connection_id: &str,
    provider: &str,
    key_version: i32,
) -> SecretAad {
    SecretAad {
        tenant_id: tenant_id.to_owned(),
        connection_id: connection_id.to_owned(),
        field: format!("provider:{provider}"),
        key_version,
    }
}

/// Ensures the current tenant has an active wrapped DEK in `gtm.tenant_keys`, generating
/// and persisting `key_version = 1` if absent, and returns the unwrapped active [`TenantDek`].
pub async fn ensure_tenant_dek(
    tx: &mut TenantTx<'_>,
    vault: &EnvelopeVault,
) -> Result<TenantDek, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lock_key = format!("tenant_dek:{tenant_id}");
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(tx.conn())
        .await?;

    let existing: Option<WrappedKeyRow> = sqlx::query_as(
        "SELECT key_version, wrapped_dek_b64 \
         FROM gtm.tenant_keys \
         WHERE tenant_id = $1 AND status = 'active' \
         ORDER BY key_version DESC \
         LIMIT 1",
    )
    .bind(&tenant_id)
    .fetch_optional(tx.conn())
    .await?;

    if let Some(row) = existing {
        let dek = vault.unwrap_dek(&tenant_id, &row.wrapped_dek_b64)?;
        return Ok(TenantDek {
            key_version: row.key_version,
            dek,
        });
    }

    let (wrapped_dek_b64, dek) = vault.generate_wrapped_dek(&tenant_id)?;
    let key_version = 1_i32;

    sqlx::query(
        "INSERT INTO gtm.tenant_keys (tenant_id, key_version, wrapped_dek_b64, status) \
         VALUES ($1, $2, $3, 'active')",
    )
    .bind(&tenant_id)
    .bind(key_version)
    .bind(&wrapped_dek_b64)
    .execute(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(TenantDek { key_version, dek })
}

async fn unwrap_tenant_dek_by_version(
    tx: &mut TenantTx<'_>,
    vault: &EnvelopeVault,
    key_version: i32,
) -> Result<Dek, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT wrapped_dek_b64, status \
         FROM gtm.tenant_keys \
         WHERE tenant_id = $1 AND key_version = $2",
    )
    .bind(&tenant_id)
    .bind(key_version)
    .fetch_optional(tx.conn())
    .await?;

    let (wrapped_dek_b64, status) = row.ok_or_else(|| {
        DbError::NotFound(format!("tenant key version {key_version} not found"))
    })?;
    if status == "revoked" {
        return Err(DbError::Forbidden(format!(
            "tenant key version {key_version} is revoked"
        )));
    }
    Ok(vault.unwrap_dek(&tenant_id, &wrapped_dek_b64)?)
}

/// Inserts or updates a connection, sealing `secret_json` with [`EnvelopeVault::seal_secret`]
/// using AAD binding `tenant_id | connection_id | provider | key_version`.
pub async fn upsert_connection(
    tx: &mut TenantTx<'_>,
    vault: &EnvelopeVault,
    input: &UpsertConnectionInput,
) -> Result<ConnectionView, DbError> {
    if !VALID_PROVIDERS.contains(&input.provider.as_str()) {
        return Err(DbError::Validation(format!(
            "unsupported connection provider `{}`",
            input.provider
        )));
    }
    if input.display_name.trim().is_empty() || input.owner_user_id.trim().is_empty() {
        return Err(DbError::Validation(
            "display_name and owner_user_id must not be empty".to_owned(),
        ));
    }

    let status = input.status.as_deref().unwrap_or("connected");
    if !VALID_STATUSES.contains(&status) {
        return Err(DbError::Validation(format!(
            "invalid connection status `{status}`"
        )));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let connection_id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(|| new_prefixed_id("conn"), ToOwned::to_owned);

    let tenant_dek = ensure_tenant_dek(tx, vault).await?;

    let (ciphertext_b64, nonce_b64, key_version, has_new_secret) =
        if let Some(ref secret) = input.secret_json {
            let aad = build_connection_aad(
                &tenant_id,
                &connection_id,
                &input.provider,
                tenant_dek.key_version,
            );
            let (ct, nonce) = EnvelopeVault::seal_secret(&tenant_dek.dek, &aad, secret)?;
            (ct, nonce, tenant_dek.key_version, true)
        } else {
            (String::new(), String::new(), tenant_dek.key_version, false)
        };

    let view: ConnectionView = sqlx::query_as(
        "INSERT INTO gtm.gtm_connections (\
            tenant_id, id, provider, display_name, owner_user_id, account_label, \
            scopes_json, config_json, secret_ciphertext_b64, secret_nonce_b64, \
            key_version, status\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) \
        ON CONFLICT (tenant_id, id) DO UPDATE SET \
            provider = EXCLUDED.provider, \
            display_name = EXCLUDED.display_name, \
            owner_user_id = EXCLUDED.owner_user_id, \
            account_label = EXCLUDED.account_label, \
            scopes_json = EXCLUDED.scopes_json, \
            config_json = EXCLUDED.config_json, \
            secret_ciphertext_b64 = CASE WHEN $13 THEN EXCLUDED.secret_ciphertext_b64 ELSE gtm.gtm_connections.secret_ciphertext_b64 END, \
            secret_nonce_b64 = CASE WHEN $13 THEN EXCLUDED.secret_nonce_b64 ELSE gtm.gtm_connections.secret_nonce_b64 END, \
            key_version = CASE WHEN $13 THEN EXCLUDED.key_version ELSE gtm.gtm_connections.key_version END, \
            status = EXCLUDED.status, \
            updated_at = NOW() \
        RETURNING tenant_id, id, provider, display_name, owner_user_id, account_label, \
                  scopes_json, config_json, key_version, status, \
                  (secret_ciphertext_b64 <> '' AND secret_nonce_b64 <> '') AS has_secret, \
                  last_health_check_at, last_error_class, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&connection_id)
    .bind(&input.provider)
    .bind(input.display_name.trim())
    .bind(input.owner_user_id.trim())
    .bind(input.account_label.trim())
    .bind(&input.scopes_json)
    .bind(&input.config_json)
    .bind(&ciphertext_b64)
    .bind(&nonce_b64)
    .bind(key_version)
    .bind(status)
    .bind(has_new_secret)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(view)
}

/// Lists all connections for the current tenant (ZERO secret fields exposed).
pub async fn list_connections(tx: &mut TenantTx<'_>) -> Result<Vec<ConnectionView>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<ConnectionView> = sqlx::query_as(
        "SELECT tenant_id, id, provider, display_name, owner_user_id, account_label, \
                scopes_json, config_json, key_version, status, \
                (secret_ciphertext_b64 <> '' AND secret_nonce_b64 <> '') AS has_secret, \
                last_health_check_at, last_error_class, created_at, updated_at \
         FROM gtm.gtm_connections \
         WHERE tenant_id = $1 \
         ORDER BY created_at DESC, id DESC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Fetches a single connection's safe metadata view (ZERO secret fields exposed).
pub async fn get_connection(
    tx: &mut TenantTx<'_>,
    connection_id: &str,
) -> Result<ConnectionView, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<ConnectionView> = sqlx::query_as(
        "SELECT tenant_id, id, provider, display_name, owner_user_id, account_label, \
                scopes_json, config_json, key_version, status, \
                (secret_ciphertext_b64 <> '' AND secret_nonce_b64 <> '') AS has_secret, \
                last_health_check_at, last_error_class, created_at, updated_at \
         FROM gtm.gtm_connections \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(connection_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("connection `{connection_id}` not found")))
}

/// Unseals a connection's envelope-encrypted credential secret for internal runtime
/// dispatch ONLY. Verifies structured AAD (`tenant_id | connection_id | provider | key_version`)
/// and fails closed on revoked connections or any AAD/ciphertext mismatch.
pub async fn open_connection_secret(
    tx: &mut TenantTx<'_>,
    vault: &EnvelopeVault,
    connection_id: &str,
) -> Result<SecretString, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<ConnectionSecretRow> = sqlx::query_as(
        "SELECT provider, secret_ciphertext_b64, secret_nonce_b64, key_version, status \
         FROM gtm.gtm_connections \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(connection_id)
    .fetch_optional(tx.conn())
    .await?;

    let secret_row = row
        .ok_or_else(|| DbError::NotFound(format!("connection `{connection_id}` not found")))?;

    if secret_row.status == "revoked" {
        return Err(DbError::Forbidden(format!(
            "connection `{connection_id}` is revoked"
        )));
    }
    if secret_row.secret_ciphertext_b64.is_empty() || secret_row.secret_nonce_b64.is_empty() {
        return Err(DbError::NotFound(format!(
            "connection `{connection_id}` has no sealed secret"
        )));
    }

    let dek = unwrap_tenant_dek_by_version(tx, vault, secret_row.key_version).await?;
    let aad = build_connection_aad(
        &tenant_id,
        connection_id,
        &secret_row.provider,
        secret_row.key_version,
    );

    let plaintext = EnvelopeVault::unseal_secret(
        &dek,
        &aad,
        &secret_row.secret_ciphertext_b64,
        &secret_row.secret_nonce_b64,
    )?;

    Ok(plaintext)
}

/// Revokes a connection, wipes its sealed ciphertext and nonce columns, and
/// atomically pauses any linked non-quarantined mailboxes and `LinkedIn` accounts.
pub async fn revoke_connection(
    tx: &mut TenantTx<'_>,
    connection_id: &str,
) -> Result<ConnectionView, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<ConnectionView> = sqlx::query_as(
        "UPDATE gtm.gtm_connections \
         SET status = 'revoked', secret_ciphertext_b64 = '', secret_nonce_b64 = '', \
             updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, provider, display_name, owner_user_id, account_label, \
                   scopes_json, config_json, key_version, status, \
                   (secret_ciphertext_b64 <> '' AND secret_nonce_b64 <> '') AS has_secret, \
                   last_health_check_at, last_error_class, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(connection_id)
    .fetch_optional(tx.conn())
    .await?;

    let revoked =
        row.ok_or_else(|| DbError::NotFound(format!("connection `{connection_id}` not found")))?;

    sqlx::query(
        "UPDATE gtm.mailboxes \
         SET status = 'paused' \
         WHERE tenant_id = $1 AND connection_id = $2 AND status <> 'quarantined'",
    )
    .bind(&tenant_id)
    .bind(connection_id)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.linkedin_accounts \
         SET status = 'paused' \
         WHERE tenant_id = $1 AND connection_id = $2 AND status <> 'quarantined'",
    )
    .bind(&tenant_id)
    .bind(connection_id)
    .execute(tx.conn())
    .await?;

    Ok(revoked)
}

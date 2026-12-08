// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Fail-closed tenant-scoped PostgreSQL pool wrappers (ADR-003).
//!
//! - Every connection uses `statement_cache_capacity(0)` for `PgBouncer` transaction-pooling safety.
//! - Every pool runs a boot-time `pg_roles` check refusing `rolsuper` or `rolbypassrls` roles.
//! - [`GtmDb`] keeps its inner `PgPool` strictly private so application code can NEVER bypass
//!   `SELECT set_config('app.tenant_id', $1, true)` inside [`TenantTx`].

use std::str::FromStr;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};

use crate::error::DbError;

/// Validates a PostgreSQL connection URL, disables prepared statement caching for
/// `PgBouncer` transaction pooling, connects a pool, and verifies the connected role
/// has `rolsuper = false` and `rolbypassrls = false`.
async fn connect_checked_pool(
    database_url: &str,
    max_connections: u32,
) -> Result<PgPool, DbError> {
    if max_connections == 0 {
        return Err(DbError::Validation(
            "max_connections must be at least 1".to_owned(),
        ));
    }

    let options = PgConnectOptions::from_str(database_url)
        .map_err(|err| DbError::Validation(format!("invalid database URL: {err}")))?
        .statement_cache_capacity(0);

    let pool = PgPoolOptions::new()
        .max_connections(max_connections)
        .connect_with(options)
        .await?;

    let role_check: Result<(String, bool, bool), sqlx::Error> = sqlx::query_as(
        "SELECT rolname::TEXT, rolsuper, rolbypassrls \
         FROM pg_roles \
         WHERE rolname = current_user",
    )
    .fetch_one(&pool)
    .await;

    let (role, superuser, bypass_rls) = match role_check {
        Ok(row) => row,
        Err(err) => {
            pool.close().await;
            return Err(DbError::Sqlx(err));
        }
    };

    if superuser || bypass_rls {
        pool.close().await;
        return Err(DbError::InsecureRole {
            role,
            superuser,
            bypass_rls,
        });
    }

    Ok(pool)
}

/// Validates a tenant identifier before binding it to `app.tenant_id`.
pub(crate) fn validate_tenant_id(tenant_id: &str) -> Result<(), DbError> {
    if tenant_id.is_empty() || tenant_id.len() > 128 {
        return Err(DbError::Validation(
            "tenant_id must be 1..=128 characters".to_owned(),
        ));
    }
    if tenant_id.trim() != tenant_id {
        return Err(DbError::Validation(
            "tenant_id must not have leading or trailing whitespace".to_owned(),
        ));
    }
    if tenant_id
        .chars()
        .any(|c| c.is_control() || c == '|' || c == '\0')
    {
        return Err(DbError::Validation(
            "tenant_id contains forbidden control or delimiter characters".to_owned(),
        ));
    }
    Ok(())
}

/// Primary tenant-isolated GTM database handle (`elephant_app` role).
///
/// The underlying `PgPool` is strictly private. All tenant data access MUST go
/// through [`GtmDb::begin_tenant`], which begins a transaction and sets
/// `app.tenant_id` transaction-locally (`is_local = true`).
#[derive(Debug, Clone)]
pub struct GtmDb {
    pool: PgPool,
}

impl GtmDb {
    /// Connects to PostgreSQL with `statement_cache_capacity(0)` and verifies
    /// the role is `NOSUPERUSER NOBYPASSRLS`.
    pub async fn connect(database_url: &str, max_connections: u32) -> Result<Self, DbError> {
        let pool = connect_checked_pool(database_url, max_connections).await?;
        Ok(Self { pool })
    }

    /// Starts a PostgreSQL transaction scoped to `tenant_id` via
    /// `SELECT set_config('app.tenant_id', $1, true)`.
    pub async fn begin_tenant(&self, tenant_id: &str) -> Result<TenantTx<'_>, DbError> {
        validate_tenant_id(tenant_id)?;
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT set_config('app.tenant_id', $1, true)")
            .bind(tenant_id)
            .execute(&mut *tx)
            .await?;
        Ok(TenantTx {
            tenant_id: tenant_id.to_owned(),
            tx,
        })
    }

    /// Lightweight readiness probe (`SELECT 1`).
    pub async fn health_check(&self) -> Result<(), DbError> {
        let _: i32 = sqlx::query_scalar("SELECT 1").fetch_one(&self.pool).await?;
        Ok(())
    }

    /// Gracefully closes all pooled connections.
    pub async fn close(&self) {
        self.pool.close().await;
    }
}

/// Active PostgreSQL transaction bound to a single validated `tenant_id` via
/// transaction-local `app.tenant_id` GUC (`set_config(..., true)`).
///
/// Dropping a `TenantTx` without calling [`TenantTx::commit`] automatically rolls
/// back the transaction and clears the transaction-local tenant context.
pub struct TenantTx<'a> {
    tenant_id: String,
    tx: Transaction<'a, Postgres>,
}

impl TenantTx<'_> {
    /// Returns the authenticated tenant ID bound to this transaction.
    pub fn tenant_id(&self) -> &str {
        &self.tenant_id
    }

    /// Commits the transaction.
    pub async fn commit(self) -> Result<(), DbError> {
        self.tx.commit().await?;
        Ok(())
    }

    /// Explicitly rolls back the transaction.
    pub async fn rollback(self) -> Result<(), DbError> {
        self.tx.rollback().await?;
        Ok(())
    }

    /// Crate-internal mutable access to the underlying PostgreSQL connection.
    /// Never exposed outside `gtm-db`.
    pub(crate) fn conn(&mut self) -> &mut PgConnection {
        &mut self.tx
    }
}

/// Least-privilege queue broker pool (`elephant_queue_broker` role) used for
/// `FOR UPDATE SKIP LOCKED` job claiming on `gtm.gtm_jobs`.
#[derive(Debug, Clone)]
pub struct BrokerDb {
    pool: PgPool,
}

impl BrokerDb {
    /// Connects as `elephant_queue_broker` with `statement_cache_capacity(0)` and
    /// verifies `NOSUPERUSER NOBYPASSRLS`.
    pub async fn connect(database_url: &str, max_connections: u32) -> Result<Self, DbError> {
        let pool = connect_checked_pool(database_url, max_connections).await?;
        Ok(Self { pool })
    }

    /// Gracefully closes all pooled connections.
    pub async fn close(&self) {
        self.pool.close().await;
    }

    pub(crate) fn pool(&self) -> &PgPool {
        &self.pool
    }
}

/// Least-privilege enrichment writer pool (`elephant_enrichment_writer` role)
/// permitted to insert/update strictly public firmographic facts in
/// `gtm_global.domain_directory`.
#[derive(Debug, Clone)]
pub struct EnrichmentWriterDb {
    pool: PgPool,
}

impl EnrichmentWriterDb {
    /// Connects as `elephant_enrichment_writer` with `statement_cache_capacity(0)`
    /// and verifies `NOSUPERUSER NOBYPASSRLS`.
    pub async fn connect(database_url: &str, max_connections: u32) -> Result<Self, DbError> {
        let pool = connect_checked_pool(database_url, max_connections).await?;
        Ok(Self { pool })
    }

    /// Gracefully closes all pooled connections.
    pub async fn close(&self) {
        self.pool.close().await;
    }

    pub(crate) fn pool(&self) -> &PgPool {
        &self.pool
    }
}

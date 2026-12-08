// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! PostgreSQL 16 fail-closed RLS database layer for Elephant GTM (`services/gtm`).
//!
//! Enforces ADR-003 tenant isolation at the type level:
//! - [`GtmDb`] keeps its underlying `PgPool` private and refuses to boot if connected as a
//!   `SUPERUSER` or `BYPASSRLS` role.
//! - Every tenant query executes inside a [`TenantTx`] initialized with
//!   `SELECT set_config('app.tenant_id', $1, true)` and `statement_cache_capacity(0)`.
//! - Separate least-privilege handles [`BrokerDb`] (`elephant_queue_broker`) and
//!   [`EnrichmentWriterDb`] (`elephant_enrichment_writer`) isolate cross-tenant queue
//!   claiming and public firmographic domain cache writes.

pub mod agent;
pub mod connections;
pub mod crm;
pub mod error;
pub mod inbox;
pub mod jobs;
pub mod outreach;
pub mod pool;
pub mod prospecting;
pub mod scheduling;
pub mod skills;

pub use error::DbError;
pub use pool::{BrokerDb, EnrichmentWriterDb, GtmDb, TenantTx};

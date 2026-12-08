// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! `gtm-core` single-binary Elephant GTM HTTP server, embedded `SKIP LOCKED`
//! worker, and SQL migration runner (`serve-all | serve-api | serve-worker | migrate`).

use std::net::SocketAddr;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use gtm_crypto::{EdgeHmacSigner, EnvelopeVault};
use gtm_db::{BrokerDb, EnrichmentWriterDb, GtmDb};
use gtm_http::build_router;
use gtm_http::state::{AppState, AppStateConfig};
use gtm_http::worker::spawn_worker_loop;
use gtm_skills::StubRainServer;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing_subscriber::EnvFilter;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RunMode {
    ServeAll,
    ServeApi,
    ServeWorker,
    Migrate,
}

fn parse_mode() -> Result<RunMode> {
    let arg = std::env::args().nth(1);
    match arg.as_deref() {
        None | Some("serve-all") => Ok(RunMode::ServeAll),
        Some("serve-api") => Ok(RunMode::ServeApi),
        Some("serve-worker") => Ok(RunMode::ServeWorker),
        Some("migrate") => Ok(RunMode::Migrate),
        Some(other) => bail!(
            "unsupported mode `{other}` (expected one of: serve-all, serve-api, serve-worker, migrate)"
        ),
    }
}

fn env_or_default(key: &str, default: &str) -> String {
    std::env::var(key)
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| default.to_owned())
}

fn env_required_in_prod(key: &str, env_name: &str, dev_default: &str) -> Result<String> {
    if let Ok(val) = std::env::var(key)
        && !val.trim().is_empty()
    {
        return Ok(val);
    }
    if env_name == "production" {
        bail!("environment variable `{key}` is required when GTM_ENVIRONMENT=production");
    }
    Ok(dev_default.to_owned())
}

fn load_vault(env_name: &str) -> Result<EnvelopeVault> {
    if let Ok(hex_key) = std::env::var("GTM_KMS_MASTER_KEY_HEX")
        && !hex_key.trim().is_empty()
    {
        return EnvelopeVault::from_hex_kek(&hex_key)
            .context("invalid GTM_KMS_MASTER_KEY_HEX (expected 64 hex chars / 32 bytes)");
    }
    if env_name == "production" {
        bail!("GTM_KMS_MASTER_KEY_HEX is required when GTM_ENVIRONMENT=production");
    }
    tracing::warn!("GTM_KMS_MASTER_KEY_HEX not set; generating ephemeral development KEK");
    Ok(EnvelopeVault::new(*EnvelopeVault::generate_kek()))
}

fn load_gdpr_key(env_name: &str) -> Result<[u8; 32]> {
    if let Ok(hex_key) = std::env::var("GTM_GDPR_TOMBSTONE_KEY_HEX")
        && !hex_key.trim().is_empty()
    {
        let raw = hex::decode(hex_key.trim())
            .context("invalid hex in GTM_GDPR_TOMBSTONE_KEY_HEX")?;
        let arr: [u8; 32] = raw
            .try_into()
            .map_err(|_| anyhow::anyhow!("GTM_GDPR_TOMBSTONE_KEY_HEX must decode to 32 bytes"))?;
        return Ok(arr);
    }
    if env_name == "production" {
        bail!("GTM_GDPR_TOMBSTONE_KEY_HEX is required when GTM_ENVIRONMENT=production");
    }
    Ok([0x42; 32])
}

async fn run_migrations() -> Result<()> {
    let db_url = std::env::var("GTM_MIGRATION_DATABASE_URL")
        .or_else(|_| std::env::var("GTM_DATABASE_URL"))
        .context("GTM_MIGRATION_DATABASE_URL or GTM_DATABASE_URL is required for `migrate`")?;

    let opts = PgConnectOptions::from_str(&db_url)
        .context("invalid database URL")?
        .statement_cache_capacity(0);
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect_with(opts)
        .await
        .context("failed to connect to PostgreSQL for migration")?;

    sqlx::migrate!("../../migrations")
        .run(&pool)
        .await
        .context("failed to apply SQL migrations")?;

    pool.close().await;
    tracing::info!("all GTM PostgreSQL migrations applied cleanly");
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            let _ = sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    tracing::info!("shutdown signal received");
}

async fn build_app_state() -> Result<AppState> {
    let environment = env_or_default("GTM_ENVIRONMENT", "development");
    let database_url = std::env::var("GTM_DATABASE_URL")
        .context("GTM_DATABASE_URL environment variable is required")?;

    let db = GtmDb::connect(&database_url, 20)
        .await
        .context("failed to connect GtmDb (must be NOSUPERUSER NOBYPASSRLS)")?;

    let broker_db = if let Ok(broker_url) = std::env::var("GTM_BROKER_DATABASE_URL")
        && !broker_url.trim().is_empty()
    {
        Some(
            BrokerDb::connect(&broker_url, 10)
                .await
                .context("failed to connect BrokerDb")?,
        )
    } else {
        None
    };

    let enrichment_db = if let Ok(enrich_url) = std::env::var("GTM_ENRICHMENT_DATABASE_URL")
        && !enrich_url.trim().is_empty()
    {
        Some(
            EnrichmentWriterDb::connect(&enrich_url, 4)
                .await
                .context("failed to connect EnrichmentWriterDb")?,
        )
    } else {
        None
    };

    let edge_kid = env_or_default("GTM_EDGE_HMAC_KID", "edge-v1");
    let edge_secret = env_required_in_prod(
        "GTM_EDGE_HMAC_SECRET",
        &environment,
        "dev-only-edge-hmac-secret-change-in-production",
    )?;
    let edge_signer = EdgeHmacSigner::new(edge_kid, edge_secret.as_bytes())
        .context("failed to initialize EdgeHmacSigner")?;

    let vault = load_vault(&environment)?;
    let gdpr_tombstone_key = load_gdpr_key(&environment)?;
    let cal_webhook_secret = env_required_in_prod(
        "GTM_CAL_WEBHOOK_SECRET",
        &environment,
        "dev-cal-webhook-secret",
    )?;
    let slack_signing_secret = env_required_in_prod(
        "GTM_SLACK_SIGNING_SECRET",
        &environment,
        "dev-slack-signing-secret",
    )?;
    let email_webhook_secret = env_required_in_prod(
        "GTM_EMAIL_WEBHOOK_SECRET",
        &environment,
        "dev-email-webhook-secret",
    )?;

    // Fail-closed live-send flag: ALWAYS false unless explicitly "true" AND production!
    let live_send_requested = env_or_default("GTM_LIVE_SEND_ENABLED", "false")
        .eq_ignore_ascii_case("true");
    let live_send_enabled = live_send_requested && environment == "production";

    let rain_stub = Arc::new(StubRainServer::with_random_key());

    Ok(AppState::new(AppStateConfig {
        db,
        broker_db,
        enrichment_db,
        edge_signer,
        vault,
        rain_stub,
        cal_webhook_secret,
        slack_signing_secret,
        email_webhook_secret,
        gdpr_tombstone_key,
        environment,
        live_send_enabled,
    }))
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .json()
        .init();

    let mode = parse_mode()?;
    if mode == RunMode::Migrate {
        return run_migrations().await;
    }

    let state = build_app_state().await?;
    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    let worker_handle = if matches!(mode, RunMode::ServeAll | RunMode::ServeWorker) {
        let worker_id = env_or_default("GTM_WORKER_ID", "gtm-core-worker-1");
        Some(spawn_worker_loop(
            state.clone(),
            worker_id,
            Duration::from_millis(500),
            shutdown_rx,
        ))
    } else {
        None
    };

    if matches!(mode, RunMode::ServeAll | RunMode::ServeApi) {
        let bind_raw = env_or_default("GTM_BIND_ADDR", "127.0.0.1:8090");
        let addr: SocketAddr = bind_raw
            .parse()
            .with_context(|| format!("invalid GTM_BIND_ADDR `{bind_raw}`"))?;
        let listener = TcpListener::bind(addr)
            .await
            .with_context(|| format!("failed to bind TCP listener on {addr}"))?;

        tracing::info!(
            bind_addr = %addr,
            environment = %state.environment,
            live_send_enabled = state.live_send_enabled,
            mode = ?mode,
            "Elephant GTM core listening"
        );

        let router = build_router(state.clone());
        axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                shutdown_signal().await;
                let _ = shutdown_tx.send(true);
            })
            .await
            .context("Axum HTTP server terminated with error")?;
    } else {
        tracing::info!(mode = ?mode, "Elephant GTM worker running");
        shutdown_signal().await;
        let _ = shutdown_tx.send(true);
    }

    if let Some(handle) = worker_handle {
        let _ = handle.await;
    }
    state.db.close().await;
    if let Some(ref broker) = state.broker_db {
        broker.close().await;
    }
    if let Some(ref enrich) = state.enrichment_db {
        enrich.close().await;
    }

    tracing::info!("Elephant GTM core shutdown complete");
    Ok(())
}

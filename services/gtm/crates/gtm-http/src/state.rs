// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Shared HTTP application state for Elephant GTM core.

use std::fmt;
use std::sync::Arc;

use ed25519_dalek::SigningKey;
use gtm_crypto::{EdgeHmacSigner, EnvelopeVault};
use gtm_db::{BrokerDb, EnrichmentWriterDb, GtmDb};
use gtm_domain::{LiveSendGateInput, OutboundMode, can_dispatch_live};
use gtm_skills::StubRainServer;
use rand::RngCore as _;

/// Shared runtime state injected into all Axum handlers and middleware.
#[derive(Clone)]
pub struct AppState {
    /// Primary RLS-enforced PostgreSQL pool (`elephant_app`, `NOSUPERUSER NOBYPASSRLS`).
    pub db: GtmDb,
    /// Optional least-privilege `SKIP LOCKED` job broker pool (`elephant_queue_broker`).
    pub broker_db: Option<BrokerDb>,
    /// Optional least-privilege public domain directory writer (`elephant_enrichment_writer`).
    pub enrichment_db: Option<EnrichmentWriterDb>,
    /// Edge-to-Rust 13-line HMAC-SHA256 signer/verifier.
    pub edge_signer: Arc<EdgeHmacSigner>,
    /// Master-KEK envelope encryption vault (`XChaCha20-Poly1305`).
    pub vault: Arc<EnvelopeVault>,
    /// Embedded clean-room Rain MCP JSON-RPC 2.0 stub server.
    pub rain_stub: Arc<StubRainServer>,
    /// Ed25519 signing key used to sign tenant-promoted `SKILL.md` artifacts.
    pub skill_signing_key: Arc<SigningKey>,
    /// Webhook signing secret for `Cal.diy` (`X-Cal-Signature-256`).
    pub cal_webhook_secret: String,
    /// Slack Events API & interactive webhook signing secret (`v0=` HMAC).
    pub slack_signing_secret: String,
    /// Dedicated webhook signing secret for email-delivery bounce/complaint hooks (`X-Elephant-Webhook-Signature`).
    pub email_webhook_secret: String,
    /// 256-bit pepper key for GDPR Art. 17 keyed-HMAC suppression tombstones.
    pub gdpr_tombstone_key: [u8; 32],
    /// Deployment environment name (`"development"`, `"staging"`, or `"production"`).
    pub environment: String,
    /// Master live-send enablement flag (defaults to `false`; fail-closed).
    pub live_send_enabled: bool,
}

impl fmt::Debug for AppState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AppState")
            .field("db", &self.db)
            .field("broker_db", &self.broker_db.is_some())
            .field("enrichment_db", &self.enrichment_db.is_some())
            .field("edge_signer", &self.edge_signer)
            .field("vault", &self.vault)
            .field("rain_stub_kid", &self.rain_stub.signing_key_id())
            .field("skill_signing_key", &"[REDACTED]")
            .field("cal_webhook_secret", &"[REDACTED]")
            .field("slack_signing_secret", &"[REDACTED]")
            .field("email_webhook_secret", &"[REDACTED]")
            .field("gdpr_tombstone_key", &"[REDACTED]")
            .field("environment", &self.environment)
            .field("live_send_enabled", &self.live_send_enabled)
            .finish()
    }
}

/// Configuration parameters for constructing [`AppState`].
pub struct AppStateConfig {
    pub db: GtmDb,
    pub broker_db: Option<BrokerDb>,
    pub enrichment_db: Option<EnrichmentWriterDb>,
    pub edge_signer: EdgeHmacSigner,
    pub vault: EnvelopeVault,
    pub rain_stub: Arc<StubRainServer>,
    pub cal_webhook_secret: String,
    pub slack_signing_secret: String,
    pub email_webhook_secret: String,
    pub gdpr_tombstone_key: [u8; 32],
    pub environment: String,
    pub live_send_enabled: bool,
}

impl AppState {
    /// Builds an [`AppState`] with a freshly generated Ed25519 signing key for
    /// memory-promoted skills.
    pub fn new(cfg: AppStateConfig) -> Self {
        let mut raw_sk = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut raw_sk);
        let skill_signing_key = SigningKey::from_bytes(&raw_sk);
        Self {
            db: cfg.db,
            broker_db: cfg.broker_db,
            enrichment_db: cfg.enrichment_db,
            edge_signer: Arc::new(cfg.edge_signer),
            vault: Arc::new(cfg.vault),
            rain_stub: cfg.rain_stub,
            skill_signing_key: Arc::new(skill_signing_key),
            cal_webhook_secret: cfg.cal_webhook_secret,
            slack_signing_secret: cfg.slack_signing_secret,
            email_webhook_secret: cfg.email_webhook_secret,
            gdpr_tombstone_key: cfg.gdpr_tombstone_key,
            environment: cfg.environment,
            live_send_enabled: cfg.live_send_enabled,
        }
    }

    /// Evaluates the 4-condition fail-closed live-send safety gate from `gtm-domain`.
    ///
    /// Returns `true` ONLY when `environment == "production"`, `live_send_enabled == true`,
    /// `tenant_live_enabled == true`, and `approval_verified == true`.
    pub fn evaluate_live_send_gate(
        &self,
        tenant_live_enabled: bool,
        approval_verified: bool,
    ) -> bool {
        let outbound_mode = if self.live_send_enabled {
            OutboundMode::Live
        } else {
            OutboundMode::DryRun
        };
        can_dispatch_live(&LiveSendGateInput {
            environment: self.environment.clone(),
            outbound_mode,
            tenant_live_enabled,
            approval_verified,
        })
    }
}

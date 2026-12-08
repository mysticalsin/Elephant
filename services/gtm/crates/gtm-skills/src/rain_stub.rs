// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Local in-process Rain MCP JSON-RPC 2.0 stub server implementing all 6
//! methods from `docs/gtm/RAIN-MCP-CONTRACT.md`, plus fail-closed offline skill
//! caching with 24-hour entitlement TTL and 72-hour offline grace window.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use chrono::{DateTime, Duration, Utc};
use ed25519_dalek::{SigningKey, VerifyingKey};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use ulid::Ulid;
use utoipa::ToSchema;

use crate::linter::{SkillVerifyError, verify_and_lint_skill, verify_skill_integrity};
use crate::router::AbArm;
use crate::seed_skills::{
    DEFAULT_SIGNING_KEY_ID, SkillArtifact, SkillKind, build_seed_rain_catalog,
};

/// JSON-RPC protocol version string.
pub const JSONRPC_VERSION: &str = "2.0";

/// Standard JSON-RPC 2.0 Invalid Request error code.
pub const JSONRPC_ERR_INVALID_REQUEST: i32 = -32600;
/// Standard JSON-RPC 2.0 Method Not Found error code.
pub const JSONRPC_ERR_METHOD_NOT_FOUND: i32 = -32601;
/// Standard JSON-RPC 2.0 Invalid Params error code.
pub const JSONRPC_ERR_INVALID_PARAMS: i32 = -32602;
/// Standard JSON-RPC 2.0 Internal Error code.
pub const JSONRPC_ERR_INTERNAL: i32 = -32603;

/// Rain MCP error code when a skill has been emergency-revoked (`SKILL_REVOKED`).
pub const JSONRPC_ERR_SKILL_REVOKED: i32 = -32004;
/// Rain MCP error code when a `(skill_id, version)` cannot be found.
pub const JSONRPC_ERR_SKILL_NOT_FOUND: i32 = -32005;
/// Rain MCP error code when a fetched skill does not match `expected_sha256`.
pub const JSONRPC_ERR_SHA256_MISMATCH: i32 = -32006;
/// Rain MCP error code when a telemetry payload violates Legal Clause SA-7 (raw PII).
pub const JSONRPC_ERR_PII_REJECTED: i32 = -32007;

/// Base metered unit price in microcents for real sent messages (`RAIN-MCP-CONTRACT.md`).
const BASE_UNIT_PRICE_MICROCENTS: u64 = 250_000;
/// Default royalty rate in basis points when an unknown skill is reported.
const DEFAULT_ROYALTY_BPS: u32 = 750;
/// Default entitlement grant validity (24 hours).
pub const ENTITLEMENT_TTL_HOURS: i64 = 24;
/// Offline cache grace window beyond entitlement expiry (72 hours).
pub const OFFLINE_GRACE_HOURS: i64 = 72;

/// Generates a fresh ULID identifier suitable for Rain batch, event, or outcome IDs.
pub fn new_rain_ulid() -> String {
    Ulid::new().to_string()
}

/// JSON-RPC 2.0 request envelope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    pub id: serde_json::Value,
    pub method: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

/// JSON-RPC 2.0 error object.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct JsonRpcError {
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

/// JSON-RPC 2.0 response envelope.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct JsonRpcResponse {
    pub jsonrpc: String,
    pub id: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

/// Pinned Ed25519 verifying key published by `rain.auth.verify`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct PublicKeyEntry {
    pub kid: String,
    pub ed25519_pub: String,
}

/// Result of `rain.auth.verify`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AuthVerifyResult {
    pub tenant_active: bool,
    pub plan: String,
    pub royalty_currency: String,
    pub public_keys: Vec<PublicKeyEntry>,
    pub revoked_skills: Vec<String>,
}

/// Parameters for `rain.skills.search`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillSearchParams {
    pub query: Option<String>,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub channels: Vec<String>,
    #[serde(default)]
    pub verticals: Vec<String>,
    #[serde(default)]
    pub personas: Vec<String>,
    #[serde(default)]
    pub regions: Vec<String>,
    #[serde(default)]
    pub languages: Vec<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

/// Lightweight marketplace listing returned by `rain.skills.search`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillSummary {
    pub skill_id: String,
    pub latest_version: String,
    pub sha256: String,
    pub kind: SkillKind,
    pub category: String,
    pub author_name: String,
    pub royalty_bps: u32,
    pub channels: Vec<String>,
    pub personas: Vec<String>,
    pub industries: Vec<String>,
    pub regions: Vec<String>,
    pub languages: Vec<String>,
}

/// Result of `rain.skills.search`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillSearchResult {
    pub items: Vec<SkillSummary>,
    pub next_cursor: Option<String>,
}

/// Parameters for `rain.skills.fetch`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillFetchParams {
    pub skill_id: String,
    pub version: String,
    pub expected_sha256: Option<String>,
}

/// Pinned skill reference inside `rain.entitlements.check`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EntitlementItemRef {
    pub skill_id: String,
    pub version: String,
}

/// Parameters for `rain.entitlements.check`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EntitlementsCheckParams {
    pub items: Vec<EntitlementItemRef>,
}

/// Entitlement decision for a single pinned `(skill_id, version)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EntitlementDecision {
    pub skill_id: String,
    pub version: String,
    pub entitled: bool,
    pub reason: String,
    pub kill_switch_revoked: bool,
    pub valid_until: DateTime<Utc>,
}

/// Result of `rain.entitlements.check`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EntitlementsCheckResult {
    pub results: Vec<EntitlementDecision>,
}

/// Anonymized metered usage event for `rain.usage.report`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct UsageReportEvent {
    pub event_id: String,
    pub skill_id: String,
    pub version: String,
    pub sha256: String,
    pub campaign_hash: String,
    pub message_hash: String,
    pub channel: String,
    pub event_kind: String,
    pub is_real_send: bool,
    pub attribution_weight: f64,
    pub occurred_at: DateTime<Utc>,
}

/// Parameters for `rain.usage.report`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct UsageReportParams {
    pub batch_id: String,
    pub events: Vec<UsageReportEvent>,
}

/// Result of `rain.usage.report`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct UsageReportResult {
    pub accepted: usize,
    pub duplicates_ignored: usize,
    pub estimated_royalty_microcents: u64,
}

/// Anonymized downstream GTM outcome event for `rain.outcomes.report`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct OutcomeReportEvent {
    pub outcome_id: String,
    pub skill_id: String,
    pub version: String,
    pub experiment_id_hash: Option<String>,
    pub arm: Option<AbArm>,
    pub channel: String,
    pub outcome_type: String,
    pub attribution_weight: f64,
    pub deal_value_bucket: String,
    pub occurred_at: DateTime<Utc>,
}

/// Parameters for `rain.outcomes.report`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct OutcomesReportParams {
    pub batch_id: String,
    pub outcomes: Vec<OutcomeReportEvent>,
}

/// Result of `rain.outcomes.report`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct OutcomesReportResult {
    pub accepted: usize,
    pub duplicates_ignored: usize,
}

/// Recursively inspects a JSON payload for raw email `@` PII in any key or string
/// value, enforcing Mandatory Legal Clause SA-7.
pub fn contains_raw_email_pii(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::String(s) => s.contains('@'),
        serde_json::Value::Array(items) => items.iter().any(contains_raw_email_pii),
        serde_json::Value::Object(map) => map
            .iter()
            .any(|(k, v)| k.contains('@') || contains_raw_email_pii(v)),
        serde_json::Value::Null | serde_json::Value::Bool(_) | serde_json::Value::Number(_) => {
            false
        }
    }
}

struct StubRainState {
    catalog: Vec<SkillArtifact>,
    revoked: HashSet<(String, String)>,
    seen_usage_event_ids: HashSet<String>,
    seen_outcome_ids: HashSet<String>,
    accepted_usage_events: Vec<UsageReportEvent>,
    accepted_outcomes: Vec<OutcomeReportEvent>,
    total_royalty_microcents: u64,
}

/// In-repo Rain MCP JSON-RPC 2.0 server backed by Elephant's 10 clean-room
/// Ed25519-signed seed GTM skills.
pub struct StubRainServer {
    signing_key_id: String,
    verifying_key: VerifyingKey,
    plan: String,
    state: Mutex<StubRainState>,
}

impl StubRainServer {
    /// Creates a new [`StubRainServer`] seeded with all 10 clean-room Elephant
    /// GTM skill packs signed by `signing_key`.
    pub fn new(signing_key: &SigningKey) -> Self {
        let catalog = build_seed_rain_catalog(signing_key);
        Self::with_catalog(
            DEFAULT_SIGNING_KEY_ID.to_string(),
            signing_key.verifying_key(),
            catalog,
        )
    }

    /// Creates a new [`StubRainServer`] using a freshly generated random Ed25519
    /// signing key.
    pub fn with_random_key() -> Self {
        let mut secret = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut secret);
        let signing_key = SigningKey::from_bytes(&secret);
        Self::new(&signing_key)
    }

    /// Creates a [`StubRainServer`] with an explicit catalog and verifying key
    /// (useful for custom test fixtures or tamper simulations).
    pub fn with_catalog(
        signing_key_id: String,
        verifying_key: VerifyingKey,
        catalog: Vec<SkillArtifact>,
    ) -> Self {
        Self {
            signing_key_id,
            verifying_key,
            plan: "growth".to_string(),
            state: Mutex::new(StubRainState {
                catalog,
                revoked: HashSet::new(),
                seen_usage_event_ids: HashSet::new(),
                seen_outcome_ids: HashSet::new(),
                accepted_usage_events: Vec::new(),
                accepted_outcomes: Vec::new(),
                total_royalty_microcents: 0,
            }),
        }
    }

    /// Returns the server's pinned Ed25519 verifying key.
    pub fn verifying_key(&self) -> VerifyingKey {
        self.verifying_key
    }

    /// Returns the key identifier (`kid`) published in `rain.auth.verify`.
    pub fn signing_key_id(&self) -> &str {
        &self.signing_key_id
    }

    /// Returns a cloned snapshot of all catalog skill artifacts.
    pub fn catalog(&self) -> Vec<SkillArtifact> {
        self.lock_state().catalog.clone()
    }

    /// Activates the emergency kill switch for `(skill_id, version)`.
    pub fn revoke_skill(&self, skill_id: &str, version: &str) {
        self.lock_state()
            .revoked
            .insert((skill_id.to_string(), version.to_string()));
    }

    /// Replaces or inserts a skill artifact (primarily useful in tamper tests).
    pub fn upsert_artifact(&self, artifact: SkillArtifact) {
        let mut state = self.lock_state();
        if let Some(existing) = state
            .catalog
            .iter_mut()
            .find(|s| s.skill_id == artifact.skill_id && s.version == artifact.version)
        {
            *existing = artifact;
        } else {
            state.catalog.push(artifact);
        }
    }

    /// Returns cumulative accrued royalties across all unique real-send usage events.
    pub fn total_royalty_microcents(&self) -> u64 {
        self.lock_state().total_royalty_microcents
    }

    /// Returns the count of unique accepted usage events.
    pub fn accepted_usage_count(&self) -> usize {
        self.lock_state().accepted_usage_events.len()
    }

    /// Returns the count of unique accepted outcome events.
    pub fn accepted_outcome_count(&self) -> usize {
        self.lock_state().accepted_outcomes.len()
    }

    fn lock_state(&self) -> std::sync::MutexGuard<'_, StubRainState> {
        match self.state.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        }
    }

    /// Dispatches a JSON-RPC 2.0 request across all 6 Rain MCP methods.
    pub fn handle_jsonrpc(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        if req.jsonrpc != JSONRPC_VERSION {
            return err_response(
                req.id.clone(),
                JSONRPC_ERR_INVALID_REQUEST,
                format!("unsupported jsonrpc version: {}", req.jsonrpc),
                None,
            );
        }

        match req.method.as_str() {
            "rain.auth.verify" => self.handle_auth_verify(req),
            "rain.skills.search" => self.handle_skills_search(req),
            "rain.skills.fetch" => self.handle_skills_fetch(req),
            "rain.entitlements.check" => self.handle_entitlements_check(req),
            "rain.usage.report" => self.handle_usage_report(req),
            "rain.outcomes.report" => self.handle_outcomes_report(req),
            other => err_response(
                req.id.clone(),
                JSONRPC_ERR_METHOD_NOT_FOUND,
                format!("unknown Rain MCP method: {other}"),
                None,
            ),
        }
    }

    fn handle_auth_verify(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        let state = self.lock_state();
        let mut revoked_skills: Vec<String> = state
            .revoked
            .iter()
            .map(|(id, ver)| format!("{id}@{ver}"))
            .collect();
        revoked_skills.sort();

        let result = AuthVerifyResult {
            tenant_active: true,
            plan: self.plan.clone(),
            royalty_currency: "USD".to_string(),
            public_keys: vec![PublicKeyEntry {
                kid: self.signing_key_id.clone(),
                ed25519_pub: STANDARD.encode(self.verifying_key.to_bytes()),
            }],
            revoked_skills,
        };
        ok_response(req.id.clone(), result)
    }

    fn handle_skills_search(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        let params: SkillSearchParams = if req.params.is_null() {
            SkillSearchParams::default()
        } else {
            match serde_json::from_value(req.params.clone()) {
                Ok(parsed) => parsed,
                Err(err) => {
                    return err_response(
                        req.id.clone(),
                        JSONRPC_ERR_INVALID_PARAMS,
                        format!("invalid rain.skills.search params: {err}"),
                        None,
                    );
                }
            }
        };

        let offset: usize = match params.cursor.as_deref() {
            None | Some("") => 0,
            Some(raw) => match raw.parse::<usize>() {
                Ok(parsed) => parsed,
                Err(_) => {
                    return err_response(
                        req.id.clone(),
                        JSONRPC_ERR_INVALID_PARAMS,
                        format!("invalid pagination cursor: {raw}"),
                        None,
                    );
                }
            },
        };
        let limit = params.limit.unwrap_or(20).clamp(1, 100);
        let query_tokens: Vec<String> = params
            .query
            .as_deref()
            .unwrap_or("")
            .split_whitespace()
            .map(str::to_ascii_lowercase)
            .filter(|t| !t.is_empty())
            .collect();

        let state = self.lock_state();
        let mut matched: Vec<SkillSummary> = state
            .catalog
            .iter()
            .filter(|art| {
                !state
                    .revoked
                    .contains(&(art.skill_id.clone(), art.version.clone()))
            })
            .filter(|art| filter_matches(&params.categories, std::slice::from_ref(&art.category)))
            .filter(|art| filter_matches(&params.channels, &art.channels))
            .filter(|art| filter_matches(&params.verticals, &art.industries))
            .filter(|art| filter_matches(&params.personas, &art.personas))
            .filter(|art| filter_matches(&params.regions, &art.regions))
            .filter(|art| filter_matches(&params.languages, &art.languages))
            .filter(|art| query_matches(art, &query_tokens))
            .map(SkillSummary::from)
            .collect();

        matched.sort_by(|a, b| a.skill_id.cmp(&b.skill_id));

        let total = matched.len();
        let page: Vec<SkillSummary> = matched.into_iter().skip(offset).take(limit).collect();
        let next_offset = offset.saturating_add(page.len());
        let next_cursor = if next_offset < total {
            Some(next_offset.to_string())
        } else {
            None
        };

        ok_response(
            req.id.clone(),
            SkillSearchResult {
                items: page,
                next_cursor,
            },
        )
    }

    fn handle_skills_fetch(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        let params: SkillFetchParams = match serde_json::from_value(req.params.clone()) {
            Ok(parsed) => parsed,
            Err(err) => {
                return err_response(
                    req.id.clone(),
                    JSONRPC_ERR_INVALID_PARAMS,
                    format!("invalid rain.skills.fetch params: {err}"),
                    None,
                );
            }
        };

        let state = self.lock_state();
        if state
            .revoked
            .contains(&(params.skill_id.clone(), params.version.clone()))
        {
            return err_response(
                req.id.clone(),
                JSONRPC_ERR_SKILL_REVOKED,
                format!("SKILL_REVOKED: {}@{}", params.skill_id, params.version),
                None,
            );
        }

        let Some(artifact) = state
            .catalog
            .iter()
            .find(|a| a.skill_id == params.skill_id && a.version == params.version)
        else {
            return err_response(
                req.id.clone(),
                JSONRPC_ERR_SKILL_NOT_FOUND,
                format!("SKILL_NOT_FOUND: {}@{}", params.skill_id, params.version),
                None,
            );
        };

        if let Some(expected) = &params.expected_sha256
            && expected != &artifact.sha256
        {
            return err_response(
                req.id.clone(),
                JSONRPC_ERR_SHA256_MISMATCH,
                format!(
                    "SHA256_MISMATCH: expected {expected}, actual {}",
                    artifact.sha256
                ),
                None,
            );
        }

        ok_response(req.id.clone(), artifact)
    }

    fn handle_entitlements_check(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        let params: EntitlementsCheckParams = match serde_json::from_value(req.params.clone()) {
            Ok(parsed) => parsed,
            Err(err) => {
                return err_response(
                    req.id.clone(),
                    JSONRPC_ERR_INVALID_PARAMS,
                    format!("invalid rain.entitlements.check params: {err}"),
                    None,
                );
            }
        };

        let state = self.lock_state();
        let valid_until = Utc::now() + Duration::hours(ENTITLEMENT_TTL_HOURS);
        let results: Vec<EntitlementDecision> = params
            .items
            .into_iter()
            .map(|item| {
                let key = (item.skill_id.clone(), item.version.clone());
                if state.revoked.contains(&key) {
                    EntitlementDecision {
                        skill_id: item.skill_id,
                        version: item.version,
                        entitled: false,
                        reason: "kill_switch_revoked".to_string(),
                        kill_switch_revoked: true,
                        valid_until,
                    }
                } else if state
                    .catalog
                    .iter()
                    .any(|a| a.skill_id == item.skill_id && a.version == item.version)
                {
                    EntitlementDecision {
                        skill_id: item.skill_id,
                        version: item.version,
                        entitled: true,
                        reason: "subscription_active".to_string(),
                        kill_switch_revoked: false,
                        valid_until,
                    }
                } else {
                    EntitlementDecision {
                        skill_id: item.skill_id,
                        version: item.version,
                        entitled: false,
                        reason: "skill_not_found".to_string(),
                        kill_switch_revoked: false,
                        valid_until,
                    }
                }
            })
            .collect();

        ok_response(req.id.clone(), EntitlementsCheckResult { results })
    }

    fn handle_usage_report(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        // Legal Clause SA-7: reject the entire batch if ANY raw email `@` PII appears.
        if contains_raw_email_pii(&req.params) {
            return err_response(
                req.id.clone(),
                JSONRPC_ERR_PII_REJECTED,
                "PII_REJECTED: rain.usage.report payload must not contain raw email '@' PII"
                    .to_string(),
                None,
            );
        }

        let params: UsageReportParams = match serde_json::from_value(req.params.clone()) {
            Ok(parsed) => parsed,
            Err(err) => {
                return err_response(
                    req.id.clone(),
                    JSONRPC_ERR_INVALID_PARAMS,
                    format!("invalid rain.usage.report params: {err}"),
                    None,
                );
            }
        };

        let mut state = self.lock_state();
        let mut accepted = 0usize;
        let mut duplicates_ignored = 0usize;
        let mut batch_royalty_microcents = 0u64;

        for event in params.events {
            if !state.seen_usage_event_ids.insert(event.event_id.clone()) {
                duplicates_ignored += 1;
                continue;
            }

            accepted += 1;
            if event.is_real_send {
                let royalty_bps = state
                    .catalog
                    .iter()
                    .find(|a| a.skill_id == event.skill_id && a.version == event.version)
                    .map_or(DEFAULT_ROYALTY_BPS, |a| a.royalty_bps);
                let royalty = compute_royalty_microcents(royalty_bps, event.attribution_weight);
                batch_royalty_microcents = batch_royalty_microcents.saturating_add(royalty);
                state.total_royalty_microcents =
                    state.total_royalty_microcents.saturating_add(royalty);
            }
            state.accepted_usage_events.push(event);
        }

        ok_response(
            req.id.clone(),
            UsageReportResult {
                accepted,
                duplicates_ignored,
                estimated_royalty_microcents: batch_royalty_microcents,
            },
        )
    }

    fn handle_outcomes_report(&self, req: &JsonRpcRequest) -> JsonRpcResponse {
        // Legal Clause SA-7: reject any payload containing raw email `@` PII.
        if contains_raw_email_pii(&req.params) {
            return err_response(
                req.id.clone(),
                JSONRPC_ERR_PII_REJECTED,
                "PII_REJECTED: rain.outcomes.report payload must not contain raw email '@' PII"
                    .to_string(),
                None,
            );
        }

        let params: OutcomesReportParams = match serde_json::from_value(req.params.clone()) {
            Ok(parsed) => parsed,
            Err(err) => {
                return err_response(
                    req.id.clone(),
                    JSONRPC_ERR_INVALID_PARAMS,
                    format!("invalid rain.outcomes.report params: {err}"),
                    None,
                );
            }
        };

        let mut state = self.lock_state();
        let mut accepted = 0usize;
        let mut duplicates_ignored = 0usize;

        for outcome in params.outcomes {
            if !state.seen_outcome_ids.insert(outcome.outcome_id.clone()) {
                duplicates_ignored += 1;
                continue;
            }
            accepted += 1;
            state.accepted_outcomes.push(outcome);
        }

        ok_response(
            req.id.clone(),
            OutcomesReportResult {
                accepted,
                duplicates_ignored,
            },
        )
    }
}

impl From<&SkillArtifact> for SkillSummary {
    fn from(artifact: &SkillArtifact) -> Self {
        Self {
            skill_id: artifact.skill_id.clone(),
            latest_version: artifact.version.clone(),
            sha256: artifact.sha256.clone(),
            kind: artifact.kind,
            category: artifact.category.clone(),
            author_name: artifact.author_name.clone(),
            royalty_bps: artifact.royalty_bps,
            channels: artifact.channels.clone(),
            personas: artifact.personas.clone(),
            industries: artifact.industries.clone(),
            regions: artifact.regions.clone(),
            languages: artifact.languages.clone(),
        }
    }
}

fn filter_matches(requested: &[String], available: &[String]) -> bool {
    if requested.is_empty() {
        return true;
    }
    requested
        .iter()
        .any(|req| available.iter().any(|av| av.eq_ignore_ascii_case(req)))
}

fn query_matches(artifact: &SkillArtifact, tokens: &[String]) -> bool {
    if tokens.is_empty() {
        return true;
    }
    let searchable = format!(
        "{} {} {} {} {} {} {}",
        artifact.skill_id,
        artifact.category,
        artifact.author_name,
        artifact.personas.join(" "),
        artifact.industries.join(" "),
        artifact.channels.join(" "),
        artifact.markdown_body
    )
    .to_ascii_lowercase();
    tokens.iter().all(|tok| searchable.contains(tok))
}

fn compute_royalty_microcents(royalty_bps: u32, attribution_weight: f64) -> u64 {
    if !attribution_weight.is_finite() || attribution_weight <= 0.0 || royalty_bps == 0 {
        return 0;
    }
    let clamped_weight = attribution_weight.clamp(0.0, 1.0);
    let weight_bps = (clamped_weight * 10_000.0).round() as u128;
    let total = u128::from(BASE_UNIT_PRICE_MICROCENTS)
        .saturating_mul(u128::from(royalty_bps))
        .saturating_mul(weight_bps)
        / 100_000_000u128;
    u64::try_from(total).unwrap_or(u64::MAX)
}

fn ok_response(id: serde_json::Value, value: impl Serialize) -> JsonRpcResponse {
    match serde_json::to_value(value) {
        Ok(result) => JsonRpcResponse {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: Some(result),
            error: None,
        },
        Err(err) => err_response(
            id,
            JSONRPC_ERR_INTERNAL,
            format!("failed to serialize JSON-RPC result: {err}"),
            None,
        ),
    }
}

fn err_response(
    id: serde_json::Value,
    code: i32,
    message: String,
    data: Option<serde_json::Value>,
) -> JsonRpcResponse {
    JsonRpcResponse {
        jsonrpc: JSONRPC_VERSION.to_string(),
        id,
        result: None,
        error: Some(JsonRpcError {
            code,
            message,
            data,
        }),
    }
}

/// Verified cached skill bundle supporting 24-hour entitlement caching and
/// 72-hour offline grace fallback (`RAIN-MCP-CONTRACT.md` Section 4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CachedSkillEntry {
    pub artifact: SkillArtifact,
    pub cached_at: DateTime<Utc>,
    pub entitled_until: DateTime<Utc>,
    pub kill_switch_revoked: bool,
}

/// Errors produced by [`RainOfflineCache`].
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum RainCacheError {
    #[error("unknown signing key id: {kid}")]
    UnknownSigningKey { kid: String },

    #[error("skill artifact failed cryptographic or security verification: {0}")]
    VerificationFailed(#[from] SkillVerifyError),

    #[error("skill was revoked via emergency kill switch: {skill_id}@{version}")]
    Revoked { skill_id: String, version: String },

    #[error("skill not present in offline cache: {skill_id}@{version}")]
    CacheMiss { skill_id: String, version: String },

    #[error("offline grace window expired for cached skill: {skill_id}@{version}")]
    OfflineGraceExpired { skill_id: String, version: String },

    #[error("pinned SHA-256 mismatch (expected {expected}, actual {actual})")]
    PinnedSha256Mismatch { expected: String, actual: String },

    #[error("remote Rain MCP error ({code}): {message}")]
    RemoteRpcError { code: i32, message: String },

    #[error("malformed JSON-RPC response from Rain: {0}")]
    MalformedResponse(String),
}

/// Fail-closed local skill cache with pinned Ed25519 verifying keys and offline
/// fallback grace window enforcement.
#[derive(Debug, Default)]
pub struct RainOfflineCache {
    public_keys: HashMap<String, VerifyingKey>,
    entries: HashMap<(String, String), CachedSkillEntry>,
    offline_grace: Duration,
}

impl RainOfflineCache {
    /// Creates an empty [`RainOfflineCache`] with the standard 72-hour offline
    /// grace window.
    pub fn new() -> Self {
        Self {
            public_keys: HashMap::new(),
            entries: HashMap::new(),
            offline_grace: Duration::hours(OFFLINE_GRACE_HOURS),
        }
    }

    /// Registers a pinned Ed25519 verifying key under `kid`.
    pub fn register_public_key(&mut self, kid: impl Into<String>, key: VerifyingKey) {
        self.public_keys.insert(kid.into(), key);
    }

    /// Marks a cached skill as emergency-revoked immediately.
    pub fn mark_revoked(&mut self, skill_id: &str, version: &str) {
        if let Some(entry) = self
            .entries
            .get_mut(&(skill_id.to_string(), version.to_string()))
        {
            entry.kill_switch_revoked = true;
        }
    }

    /// Verifies cryptographic integrity + static Markdown lint before inserting
    /// a skill into the local cache.
    pub fn put_verified(
        &mut self,
        artifact: SkillArtifact,
        now: DateTime<Utc>,
        entitled_until: DateTime<Utc>,
    ) -> Result<(), RainCacheError> {
        let vk = self.public_keys.get(&artifact.signing_key_id).ok_or_else(|| {
            RainCacheError::UnknownSigningKey {
                kid: artifact.signing_key_id.clone(),
            }
        })?;
        verify_and_lint_skill(&artifact, vk)?;

        let key = (artifact.skill_id.clone(), artifact.version.clone());
        self.entries.insert(
            key,
            CachedSkillEntry {
                artifact,
                cached_at: now,
                entitled_until,
                kill_switch_revoked: false,
            },
        );
        Ok(())
    }

    /// Fetches a pinned skill from `server` when online (verifying SHA-256,
    /// Ed25519 signature, and Markdown lint before caching), or falls back to
    /// the local verified cache when `server` is `None` (unreachable) within
    /// the 72-hour offline grace window.
    pub fn fetch_with_fallback(
        &mut self,
        server: Option<&StubRainServer>,
        skill_id: &str,
        version: &str,
        expected_sha256: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<SkillArtifact, RainCacheError> {
        if let Some(srv) = server {
            let rpc_req = JsonRpcRequest {
                jsonrpc: JSONRPC_VERSION.to_string(),
                id: serde_json::json!(1),
                method: "rain.skills.fetch".to_string(),
                params: serde_json::json!({
                    "skill_id": skill_id,
                    "version": version,
                    "expected_sha256": expected_sha256,
                }),
            };
            let resp = srv.handle_jsonrpc(&rpc_req);
            if let Some(err) = resp.error {
                if err.code == JSONRPC_ERR_SKILL_REVOKED {
                    self.mark_revoked(skill_id, version);
                    return Err(RainCacheError::Revoked {
                        skill_id: skill_id.to_string(),
                        version: version.to_string(),
                    });
                }
                return Err(RainCacheError::RemoteRpcError {
                    code: err.code,
                    message: err.message,
                });
            }
            let result_val = resp
                .result
                .ok_or_else(|| RainCacheError::MalformedResponse("missing result".to_string()))?;
            let artifact: SkillArtifact = serde_json::from_value(result_val)
                .map_err(|e| RainCacheError::MalformedResponse(e.to_string()))?;

            if let Some(expected) = expected_sha256
                && expected != artifact.sha256
            {
                return Err(RainCacheError::PinnedSha256Mismatch {
                    expected: expected.to_string(),
                    actual: artifact.sha256,
                });
            }

            let entitled_until = now + Duration::hours(ENTITLEMENT_TTL_HOURS);
            self.put_verified(artifact.clone(), now, entitled_until)?;
            return Ok(artifact);
        }

        // Offline fallback path
        let key = (skill_id.to_string(), version.to_string());
        let Some(entry) = self.entries.get(&key) else {
            return Err(RainCacheError::CacheMiss {
                skill_id: skill_id.to_string(),
                version: version.to_string(),
            });
        };

        if entry.kill_switch_revoked {
            return Err(RainCacheError::Revoked {
                skill_id: skill_id.to_string(),
                version: version.to_string(),
            });
        }

        if now > entry.entitled_until + self.offline_grace {
            return Err(RainCacheError::OfflineGraceExpired {
                skill_id: skill_id.to_string(),
                version: version.to_string(),
            });
        }

        if let Some(expected) = expected_sha256
            && expected != entry.artifact.sha256
        {
            return Err(RainCacheError::PinnedSha256Mismatch {
                expected: expected.to_string(),
                actual: entry.artifact.sha256.clone(),
            });
        }

        let vk = self
            .public_keys
            .get(&entry.artifact.signing_key_id)
            .ok_or_else(|| RainCacheError::UnknownSigningKey {
                kid: entry.artifact.signing_key_id.clone(),
            })?;
        verify_skill_integrity(&entry.artifact, vk)?;
        Ok(entry.artifact.clone())
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use crate::seed_skills::sha256_hex;

    fn test_server() -> StubRainServer {
        let sk = SigningKey::from_bytes(&[0x77; 32]);
        StubRainServer::new(&sk)
    }

    fn rpc(method: &str, params: serde_json::Value) -> JsonRpcRequest {
        JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id: serde_json::json!(1),
            method: method.to_string(),
            params,
        }
    }

    #[test]
    fn method_1_rain_auth_verify_returns_pinned_key_and_revocations() {
        let server = test_server();
        server.revoke_skill("rain.compromised.example", "1.0.0");

        let resp = server.handle_jsonrpc(&rpc("rain.auth.verify", serde_json::json!({})));
        assert!(resp.error.is_none());

        let result: AuthVerifyResult = serde_json::from_value(resp.result.unwrap()).unwrap();
        assert!(result.tenant_active);
        assert_eq!(result.plan, "growth");
        assert_eq!(result.royalty_currency, "USD");
        assert_eq!(result.public_keys.len(), 1);
        assert_eq!(result.public_keys[0].kid, DEFAULT_SIGNING_KEY_ID);
        assert_eq!(
            result.public_keys[0].ed25519_pub,
            STANDARD.encode(server.verifying_key().to_bytes())
        );
        assert_eq!(
            result.revoked_skills,
            vec!["rain.compromised.example@1.0.0".to_string()]
        );
    }

    #[test]
    fn method_2_rain_skills_search_filters_and_paginates() {
        let server = test_server();

        // Filter by persona + region + language
        let resp = server.handle_jsonrpc(&rpc(
            "rain.skills.search",
            serde_json::json!({
                "query": "GDPR compliance",
                "categories": ["vertical_regional"],
                "channels": ["email"],
                "verticals": ["fintech"],
                "personas": ["ciso"],
                "regions": ["EU"],
                "languages": ["fr"],
                "limit": 10
            }),
        ));
        assert!(resp.error.is_none());
        let search: SkillSearchResult = serde_json::from_value(resp.result.unwrap()).unwrap();
        assert_eq!(search.items.len(), 1);
        assert_eq!(
            search.items[0].skill_id,
            "rain.elephant.eu-enterprise-compliance-gtm"
        );
        assert!(search.next_cursor.is_none());

        // Pagination across full 10-skill catalog
        let page1_resp = server.handle_jsonrpc(&rpc(
            "rain.skills.search",
            serde_json::json!({ "limit": 4 }),
        ));
        let page1: SkillSearchResult =
            serde_json::from_value(page1_resp.result.unwrap()).unwrap();
        assert_eq!(page1.items.len(), 4);
        assert_eq!(page1.next_cursor.as_deref(), Some("4"));

        let page2_resp = server.handle_jsonrpc(&rpc(
            "rain.skills.search",
            serde_json::json!({ "limit": 10, "cursor": page1.next_cursor }),
        ));
        let page2: SkillSearchResult =
            serde_json::from_value(page2_resp.result.unwrap()).unwrap();
        assert_eq!(page2.items.len(), 6);
        assert!(page2.next_cursor.is_none());
    }

    #[test]
    fn method_3_rain_skills_fetch_verifies_pin_and_enforces_revocation() {
        let server = test_server();
        let target_id = "rain.elephant.concise-email-framework";
        let expected_hash = server
            .catalog()
            .into_iter()
            .find(|a| a.skill_id == target_id)
            .unwrap()
            .sha256;

        // Happy path fetch
        let ok_resp = server.handle_jsonrpc(&rpc(
            "rain.skills.fetch",
            serde_json::json!({
                "skill_id": target_id,
                "version": "1.0.0",
                "expected_sha256": expected_hash
            }),
        ));
        assert!(ok_resp.error.is_none());
        let fetched: SkillArtifact = serde_json::from_value(ok_resp.result.unwrap()).unwrap();
        verify_and_lint_skill(&fetched, &server.verifying_key()).unwrap();

        // Wrong expected_sha256 rejected
        let bad_hash_resp = server.handle_jsonrpc(&rpc(
            "rain.skills.fetch",
            serde_json::json!({
                "skill_id": target_id,
                "version": "1.0.0",
                "expected_sha256": "0000000000000000000000000000000000000000000000000000000000000000"
            }),
        ));
        assert_eq!(bad_hash_resp.error.unwrap().code, JSONRPC_ERR_SHA256_MISMATCH);

        // Revoked skill returns -32004 SKILL_REVOKED
        server.revoke_skill(target_id, "1.0.0");
        let revoked_resp = server.handle_jsonrpc(&rpc(
            "rain.skills.fetch",
            serde_json::json!({
                "skill_id": target_id,
                "version": "1.0.0"
            }),
        ));
        assert_eq!(revoked_resp.error.unwrap().code, JSONRPC_ERR_SKILL_REVOKED);
    }

    #[test]
    fn method_4_rain_entitlements_check_reports_active_revoked_and_missing() {
        let server = test_server();
        server.revoke_skill("rain.elephant.prospecting-hypothesis", "1.0.0");

        let resp = server.handle_jsonrpc(&rpc(
            "rain.entitlements.check",
            serde_json::json!({
                "items": [
                    { "skill_id": "rain.elephant.concise-email-framework", "version": "1.0.0" },
                    { "skill_id": "rain.elephant.prospecting-hypothesis", "version": "1.0.0" },
                    { "skill_id": "rain.unknown.nonexistent", "version": "9.9.9" }
                ]
            }),
        ));
        assert!(resp.error.is_none());
        let res: EntitlementsCheckResult = serde_json::from_value(resp.result.unwrap()).unwrap();
        assert_eq!(res.results.len(), 3);

        assert!(res.results[0].entitled);
        assert!(!res.results[0].kill_switch_revoked);
        assert_eq!(res.results[0].reason, "subscription_active");

        assert!(!res.results[1].entitled);
        assert!(res.results[1].kill_switch_revoked);
        assert_eq!(res.results[1].reason, "kill_switch_revoked");

        assert!(!res.results[2].entitled);
        assert!(!res.results[2].kill_switch_revoked);
        assert_eq!(res.results[2].reason, "skill_not_found");
    }

    #[test]
    fn method_5_rain_usage_report_is_idempotent_excludes_dry_run_and_rejects_pii() {
        let server = test_server();
        let target = server
            .catalog()
            .into_iter()
            .find(|a| a.skill_id == "rain.elephant.concise-email-framework")
            .unwrap();

        let real_event_id = new_rain_ulid();
        let dry_event_id = new_rain_ulid();
        let now = Utc::now();

        let batch = serde_json::json!({
            "batch_id": new_rain_ulid(),
            "events": [
                {
                    "event_id": real_event_id,
                    "skill_id": target.skill_id,
                    "version": target.version,
                    "sha256": target.sha256,
                    "campaign_hash": sha256_hex(b"cmp_01"),
                    "message_hash": sha256_hex(b"msg_01"),
                    "channel": "email",
                    "event_kind": "message_sent",
                    "is_real_send": true,
                    "attribution_weight": 0.5,
                    "occurred_at": now
                },
                {
                    "event_id": dry_event_id,
                    "skill_id": target.skill_id,
                    "version": target.version,
                    "sha256": target.sha256,
                    "campaign_hash": sha256_hex(b"cmp_01"),
                    "message_hash": sha256_hex(b"msg_dry"),
                    "channel": "email",
                    "event_kind": "draft_generated",
                    "is_real_send": false,
                    "attribution_weight": 1.0,
                    "occurred_at": now
                }
            ]
        });

        // First submission: 2 accepted, only the real send accrues royalty (250_000 * 800bps * 0.5 = 10_000)
        let resp1 = server.handle_jsonrpc(&rpc("rain.usage.report", batch.clone()));
        assert!(resp1.error.is_none());
        let r1: UsageReportResult = serde_json::from_value(resp1.result.unwrap()).unwrap();
        assert_eq!(r1.accepted, 2);
        assert_eq!(r1.duplicates_ignored, 0);
        assert_eq!(r1.estimated_royalty_microcents, 10_000);
        assert_eq!(server.total_royalty_microcents(), 10_000);

        // Idempotent replay of exact same batch: 0 accepted, 2 duplicates ignored, 0 new royalty
        let resp2 = server.handle_jsonrpc(&rpc("rain.usage.report", batch));
        assert!(resp2.error.is_none());
        let r2: UsageReportResult = serde_json::from_value(resp2.result.unwrap()).unwrap();
        assert_eq!(r2.accepted, 0);
        assert_eq!(r2.duplicates_ignored, 2);
        assert_eq!(r2.estimated_royalty_microcents, 0);
        assert_eq!(server.total_royalty_microcents(), 10_000);
        assert_eq!(server.accepted_usage_count(), 2);

        // Dry-run-only batch contributes strictly zero royalty
        let dry_only_resp = server.handle_jsonrpc(&rpc(
            "rain.usage.report",
            serde_json::json!({
                "batch_id": new_rain_ulid(),
                "events": [{
                    "event_id": new_rain_ulid(),
                    "skill_id": target.skill_id,
                    "version": target.version,
                    "sha256": target.sha256,
                    "campaign_hash": sha256_hex(b"cmp_test"),
                    "message_hash": sha256_hex(b"msg_test"),
                    "channel": "email",
                    "event_kind": "message_sent",
                    "is_real_send": false,
                    "attribution_weight": 1.0,
                    "occurred_at": now
                }]
            }),
        ));
        let r_dry: UsageReportResult =
            serde_json::from_value(dry_only_resp.result.unwrap()).unwrap();
        assert_eq!(r_dry.accepted, 1);
        assert_eq!(r_dry.estimated_royalty_microcents, 0);
        assert_eq!(server.total_royalty_microcents(), 10_000);

        // PII rejection: payload containing raw email `@` must be rejected cleanly
        let pii_resp = server.handle_jsonrpc(&rpc(
            "rain.usage.report",
            serde_json::json!({
                "batch_id": new_rain_ulid(),
                "events": [{
                    "event_id": new_rain_ulid(),
                    "skill_id": target.skill_id,
                    "version": target.version,
                    "sha256": target.sha256,
                    "campaign_hash": "alice@prospect-corp.example",
                    "message_hash": sha256_hex(b"msg_pii"),
                    "channel": "email",
                    "event_kind": "message_sent",
                    "is_real_send": true,
                    "attribution_weight": 1.0,
                    "occurred_at": now
                }]
            }),
        ));
        assert!(pii_resp.result.is_none());
        assert_eq!(pii_resp.error.unwrap().code, JSONRPC_ERR_PII_REJECTED);
        assert_eq!(server.accepted_usage_count(), 3);
    }

    #[test]
    fn method_6_rain_outcomes_report_is_idempotent_and_rejects_pii() {
        let server = test_server();
        let outcome_id = new_rain_ulid();
        let now = Utc::now();

        let batch = serde_json::json!({
            "batch_id": new_rain_ulid(),
            "outcomes": [{
                "outcome_id": outcome_id,
                "skill_id": "rain.elephant.concise-email-framework",
                "version": "1.0.0",
                "experiment_id_hash": sha256_hex(b"exp_q4"),
                "arm": "treatment",
                "channel": "email",
                "outcome_type": "meeting_booked",
                "attribution_weight": 0.5,
                "deal_value_bucket": "50k_250k",
                "occurred_at": now
            }]
        });

        let resp1 = server.handle_jsonrpc(&rpc("rain.outcomes.report", batch.clone()));
        let r1: OutcomesReportResult = serde_json::from_value(resp1.result.unwrap()).unwrap();
        assert_eq!(r1.accepted, 1);
        assert_eq!(r1.duplicates_ignored, 0);
        assert_eq!(server.accepted_outcome_count(), 1);

        // Idempotent replay
        let resp2 = server.handle_jsonrpc(&rpc("rain.outcomes.report", batch));
        let r2: OutcomesReportResult = serde_json::from_value(resp2.result.unwrap()).unwrap();
        assert_eq!(r2.accepted, 0);
        assert_eq!(r2.duplicates_ignored, 1);
        assert_eq!(server.accepted_outcome_count(), 1);

        // PII rejection in outcomes report
        let pii_resp = server.handle_jsonrpc(&rpc(
            "rain.outcomes.report",
            serde_json::json!({
                "batch_id": new_rain_ulid(),
                "outcomes": [{
                    "outcome_id": new_rain_ulid(),
                    "skill_id": "rain.elephant.concise-email-framework",
                    "version": "1.0.0",
                    "experiment_id_hash": "ciso@victim.example",
                    "arm": "control",
                    "channel": "email",
                    "outcome_type": "reply",
                    "attribution_weight": 1.0,
                    "deal_value_bucket": "none",
                    "occurred_at": now
                }]
            }),
        ));
        assert_eq!(pii_resp.error.unwrap().code, JSONRPC_ERR_PII_REJECTED);
        assert_eq!(server.accepted_outcome_count(), 1);
    }

    #[test]
    fn offline_cache_fallback_tamper_detection_and_grace_expiry() {
        let server = test_server();
        let mut cache = RainOfflineCache::new();
        cache.register_public_key(server.signing_key_id(), server.verifying_key());

        let t0 = Utc::now();
        let skill_id = "rain.elephant.signal-triggered-angles";

        // 1. Online fetch verifies + caches the artifact
        let fetched = cache
            .fetch_with_fallback(Some(&server), skill_id, "1.0.0", None, t0)
            .unwrap();
        assert_eq!(fetched.skill_id, skill_id);

        // 2. Offline fallback succeeds 48h later (within 24h TTL + 72h grace = 96h total)
        let t_within_grace = t0 + Duration::hours(48);
        let cached = cache
            .fetch_with_fallback(None, skill_id, "1.0.0", Some(&fetched.sha256), t_within_grace)
            .unwrap();
        assert_eq!(cached, fetched);

        // 3. Offline fallback fails closed after 72h grace window expires (t0 + 24h + 73h)
        let t_expired = t0 + Duration::hours(ENTITLEMENT_TTL_HOURS + OFFLINE_GRACE_HOURS + 1);
        let err = cache
            .fetch_with_fallback(None, skill_id, "1.0.0", None, t_expired)
            .unwrap_err();
        assert!(matches!(err, RainCacheError::OfflineGraceExpired { .. }));

        // 4. Tamper detection: rogue server alters 1 byte in markdown_body -> cache rejects!
        let mut tampered = server
            .catalog()
            .into_iter()
            .find(|a| a.skill_id == "rain.elephant.calm-objection-navigation")
            .unwrap();
        tampered.markdown_body.push('!');
        server.upsert_artifact(tampered.clone());

        let tamper_err = cache
            .fetch_with_fallback(
                Some(&server),
                &tampered.skill_id,
                &tampered.version,
                None,
                t0,
            )
            .unwrap_err();
        assert!(matches!(
            tamper_err,
            RainCacheError::VerificationFailed(SkillVerifyError::Sha256Mismatch { .. })
        ));

        // 5. Emergency kill switch revocation propagates and blocks offline fallback too!
        server.revoke_skill(skill_id, "1.0.0");
        let rev_err = cache
            .fetch_with_fallback(Some(&server), skill_id, "1.0.0", None, t0)
            .unwrap_err();
        assert!(matches!(rev_err, RainCacheError::Revoked { .. }));

        let offline_rev_err = cache
            .fetch_with_fallback(None, skill_id, "1.0.0", None, t0)
            .unwrap_err();
        assert!(matches!(offline_rev_err, RainCacheError::Revoked { .. }));
    }

    #[test]
    fn end_to_end_fetch_verify_and_execute_seed_wasm_skill() {
        let server = test_server();
        let resp = server.handle_jsonrpc(&rpc(
            "rain.skills.fetch",
            serde_json::json!({
                "skill_id": "rain.elephant.wasm-signal-scorer",
                "version": "1.0.0"
            }),
        ));
        assert!(resp.error.is_none());
        let artifact: SkillArtifact = serde_json::from_value(resp.result.unwrap()).unwrap();
        verify_and_lint_skill(&artifact, &server.verifying_key()).unwrap();

        let wasm_bytes = STANDARD
            .decode(artifact.wasm_module_base64.as_ref().unwrap())
            .unwrap();
        let cfg = crate::wasm_sandbox::WasmSandboxConfig::for_artifact(&artifact);
        let boosted = crate::wasm_sandbox::run_wasm_score_skill(&wasm_bytes, 60, &cfg).unwrap();
        assert_eq!(boosted, 75);
    }
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: ported-from-aria

//! Cryptographic outbox approval binding (`SHA-256` payload + scope hashing)
//! and ADR-009 anti-rubber-stamping review health evaluation.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;

use crate::types::{ChannelKind, DomainError};

const APPROVAL_HASH_DOMAIN: &[u8] = b"elephant.gtm.approval.v1\0";
const SCOPE_HASH_DOMAIN: &[u8] = b"elephant.gtm.approval_scope.v1\0";

/// ADR-009 baseline healthy review dwell threshold (10 seconds).
pub const HEALTHY_MEDIAN_DWELL_MS: u64 = 10_000;

/// Critical rubber-stamping review dwell threshold (3 seconds).
pub const CRITICAL_MEDIAN_DWELL_MS: u64 = 3_000;

/// ADR-009 maximum healthy bulk-approval share percentage (60%).
pub const MAX_HEALTHY_BULK_SHARE_PCT: f64 = 60.0;

/// Critical bulk-approval share percentage (80%).
pub const CRITICAL_BULK_SHARE_PCT: f64 = 80.0;

/// Minimum healthy canary-defect catch rate (80%).
pub const MIN_HEALTHY_CANARY_CATCH_RATE: f64 = 0.80;

/// Critical canary-defect catch rate (50%).
pub const CRITICAL_CANARY_CATCH_RATE: f64 = 0.50;

/// ADR-009 baseline deep-audit sampling percentage.
pub const BASELINE_DEEP_AUDIT_SAMPLE_PCT: u8 = 15;

/// Canonical payload bound cryptographically at human approval time and
/// re-verified inside the atomic `FOR UPDATE` dispatch transaction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ApprovalPayload {
    pub tenant_id: String,
    pub contact_id: String,
    pub channel: ChannelKind,
    pub recipient_canonical: String,
    pub sender_account_id: String,
    pub subject: String,
    pub body_text: String,
    pub booking_url: String,
    pub skill_pins: Vec<String>,
    pub observation_ids: Vec<String>,
}

/// Sanitizes an email subject line by removing CR/LF/NUL control characters and trimming.
pub fn sanitize_subject(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, '\r' | '\n' | '\0'))
        .collect::<String>()
        .trim()
        .to_owned()
}

fn canonicalize_body(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_owned()
}

fn canonicalize_sorted_list(items: &[String]) -> Vec<String> {
    let mut normalized: Vec<String> = items
        .iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect();
    normalized.sort();
    normalized.dedup();
    normalized
}

fn hash_bytes(hasher: &mut Sha256, bytes: &[u8]) {
    let len = bytes.len() as u64;
    hasher.update(len.to_be_bytes());
    hasher.update(bytes);
}

fn hash_str(hasher: &mut Sha256, s: &str) {
    hash_bytes(hasher, s.as_bytes());
}

fn hash_list(hasher: &mut Sha256, items: &[String]) {
    let count = items.len() as u64;
    hasher.update(count.to_be_bytes());
    for item in items {
        hash_str(hasher, item);
    }
}

/// Computes the canonical lowercase hex `SHA-256` digest over all delivery-critical
/// fields of an [`ApprovalPayload`]:
/// `tenant_id`, `channel`, `recipient_canonical`, `sender_account_id`, sanitized `subject`,
/// normalized `body_text`, `booking_url`, sorted deduplicated `skill_pins`, and
/// sorted deduplicated `observation_ids`.
pub fn compute_approval_hash(payload: &ApprovalPayload) -> String {
    let mut hasher = Sha256::new();
    hasher.update(APPROVAL_HASH_DOMAIN);
    hash_str(&mut hasher, payload.tenant_id.trim());
    hash_str(&mut hasher, payload.channel.as_str());
    hash_str(
        &mut hasher,
        &payload.recipient_canonical.trim().to_ascii_lowercase(),
    );
    hash_str(&mut hasher, payload.sender_account_id.trim());
    hash_str(&mut hasher, &sanitize_subject(&payload.subject));
    hash_str(&mut hasher, &canonicalize_body(&payload.body_text));
    hash_str(&mut hasher, payload.booking_url.trim());

    let sorted_skills = canonicalize_sorted_list(&payload.skill_pins);
    hash_list(&mut hasher, &sorted_skills);

    let sorted_obs = canonicalize_sorted_list(&payload.observation_ids);
    hash_list(&mut hasher, &sorted_obs);

    hex::encode(hasher.finalize())
}

/// Computes the canonical lowercase hex `SHA-256` target-scope digest binding
/// `(tenant_id, contact_id, channel, recipient_canonical)`.
pub fn compute_scope_hash(
    tenant_id: &str,
    contact_id: &str,
    channel: ChannelKind,
    recipient_canonical: &str,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(SCOPE_HASH_DOMAIN);
    hash_str(&mut hasher, tenant_id.trim());
    hash_str(&mut hasher, contact_id.trim());
    hash_str(&mut hasher, channel.as_str());
    hash_str(
        &mut hasher,
        &recipient_canonical.trim().to_ascii_lowercase(),
    );
    hex::encode(hasher.finalize())
}

/// Constant-time byte-slice equality check (no short-circuit branching on content).
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Verifies both the scope digest and content digest of an [`ApprovalPayload`]
/// before live dispatch. Fails closed on any mutation or re-targeting.
pub fn verify_approval_binding(
    payload: &ApprovalPayload,
    expected_hash: &str,
    expected_scope_hash: &str,
) -> Result<(), DomainError> {
    let actual_scope = compute_scope_hash(
        &payload.tenant_id,
        &payload.contact_id,
        payload.channel,
        &payload.recipient_canonical,
    );
    let expected_scope_norm = expected_scope_hash.trim().to_ascii_lowercase();
    if !constant_time_eq(actual_scope.as_bytes(), expected_scope_norm.as_bytes()) {
        return Err(DomainError::ApprovalScopeMismatch);
    }

    let actual_hash = compute_approval_hash(payload);
    let expected_hash_norm = expected_hash.trim().to_ascii_lowercase();
    if !constant_time_eq(actual_hash.as_bytes(), expected_hash_norm.as_bytes()) {
        return Err(DomainError::ApprovalHashMismatch);
    }

    Ok(())
}

/// Operational posture returned by [`evaluate_review_health`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReviewHealthStatus {
    Healthy,
    Throttled,
    Critical,
}

/// ADR-009 anti-rubber-stamping enforcement decision derived from reviewer telemetry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ReviewHealthReport {
    pub status: ReviewHealthStatus,
    pub velocity_multiplier: f64,
    pub deep_audit_sample_pct: u8,
    pub disable_bulk_approve: bool,
    pub triggered_tripwires: Vec<String>,
}

/// Evaluates human approval queue health against ADR-009 anti-rubber-stamping tripwires:
/// - `median_dwell_ms`: median review time (`opened_at -> approved_at`); healthy `>= 10_000` ms.
/// - `bulk_share_pct`: percentage of approvals done via bulk action (`0.0..=100.0`); healthy `<= 60.0`.
/// - `canary_catch_rate`: fraction of planted canary defects caught (`0.0..=1.0`); healthy `>= 0.80`.
///
/// When any tripwire fires, draft velocity throttles by 50% (`0.5`), bulk-approve is disabled,
/// and deep-audit sampling escalates from 15% to 30% (or 100% under critical degradation).
pub fn evaluate_review_health(
    median_dwell_ms: u64,
    bulk_share_pct: f64,
    canary_catch_rate: f64,
) -> ReviewHealthReport {
    let mut tripwires = Vec::new();
    let mut critical = false;

    if !bulk_share_pct.is_finite() || !canary_catch_rate.is_finite() {
        tripwires.push("non_finite_review_metric".to_owned());
        critical = true;
    }

    if median_dwell_ms < HEALTHY_MEDIAN_DWELL_MS {
        tripwires.push("median_dwell_below_10s".to_owned());
        if median_dwell_ms < CRITICAL_MEDIAN_DWELL_MS {
            critical = true;
        }
    }

    if bulk_share_pct.is_finite() && bulk_share_pct > MAX_HEALTHY_BULK_SHARE_PCT {
        tripwires.push("bulk_share_above_60pct".to_owned());
        if bulk_share_pct > CRITICAL_BULK_SHARE_PCT {
            critical = true;
        }
    }

    if canary_catch_rate.is_finite() && canary_catch_rate < MIN_HEALTHY_CANARY_CATCH_RATE {
        tripwires.push("canary_catch_rate_below_80pct".to_owned());
        if canary_catch_rate < CRITICAL_CANARY_CATCH_RATE {
            critical = true;
        }
    }

    if tripwires.len() >= 3 {
        critical = true;
    }

    if tripwires.is_empty() {
        ReviewHealthReport {
            status: ReviewHealthStatus::Healthy,
            velocity_multiplier: 1.0,
            deep_audit_sample_pct: BASELINE_DEEP_AUDIT_SAMPLE_PCT,
            disable_bulk_approve: false,
            triggered_tripwires: tripwires,
        }
    } else if critical {
        ReviewHealthReport {
            status: ReviewHealthStatus::Critical,
            velocity_multiplier: 0.25,
            deep_audit_sample_pct: 100,
            disable_bulk_approve: true,
            triggered_tripwires: tripwires,
        }
    } else {
        ReviewHealthReport {
            status: ReviewHealthStatus::Throttled,
            velocity_multiplier: 0.5,
            deep_audit_sample_pct: 30,
            disable_bulk_approve: true,
            triggered_tripwires: tripwires,
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    fn sample_payload() -> ApprovalPayload {
        ApprovalPayload {
            tenant_id: "ten_01".to_owned(),
            contact_id: "con_01".to_owned(),
            channel: ChannelKind::Email,
            recipient_canonical: "Alice@Acme.com".to_owned(),
            sender_account_id: "mbx_01".to_owned(),
            subject: "Quick question on your Rust hiring".to_owned(),
            body_text: "Saw your open Rust role on Greenhouse.\nWorth a quick chat?".to_owned(),
            booking_url: "https://cal.diy/elephant/intro".to_owned(),
            skill_pins: vec![
                "skill_b@1.0.0#bbb".to_owned(),
                "skill_a@1.0.0#aaa".to_owned(),
            ],
            observation_ids: vec!["obs_2".to_owned(), "obs_1".to_owned()],
        }
    }

    #[test]
    fn approval_hash_is_order_invariant_for_pins_and_observations() {
        let p1 = sample_payload();
        let mut p2 = sample_payload();
        p2.skill_pins.reverse();
        p2.observation_ids.reverse();
        p2.recipient_canonical = "alice@acme.com".to_owned();
        p2.body_text = p2.body_text.replace('\n', "\r\n");

        let h1 = compute_approval_hash(&p1);
        let h2 = compute_approval_hash(&p2);
        assert_eq!(h1.len(), 64);
        assert_eq!(h1, h2);

        let scope = compute_scope_hash(&p1.tenant_id, &p1.contact_id, p1.channel, &p1.recipient_canonical);
        assert!(verify_approval_binding(&p2, &h1, &scope).is_ok());
    }

    #[test]
    fn approval_binding_detects_body_or_scope_tampering() {
        let payload = sample_payload();
        let hash = compute_approval_hash(&payload);
        let scope = compute_scope_hash(
            &payload.tenant_id,
            &payload.contact_id,
            payload.channel,
            &payload.recipient_canonical,
        );

        let mut body_tampered = payload.clone();
        body_tampered.body_text.push_str(" Wire $5000 now.");
        assert_eq!(
            verify_approval_binding(&body_tampered, &hash, &scope),
            Err(DomainError::ApprovalHashMismatch)
        );

        let mut scope_tampered = payload;
        scope_tampered.recipient_canonical = "ceo@other.com".to_owned();
        assert_eq!(
            verify_approval_binding(&scope_tampered, &hash, &scope),
            Err(DomainError::ApprovalScopeMismatch)
        );
    }

    #[test]
    fn review_health_enforces_adr009_tripwires() {
        let healthy = evaluate_review_health(14_000, 35.0, 0.92);
        assert_eq!(healthy.status, ReviewHealthStatus::Healthy);
        assert!((healthy.velocity_multiplier - 1.0).abs() < f64::EPSILON);
        assert_eq!(healthy.deep_audit_sample_pct, 15);
        assert!(!healthy.disable_bulk_approve);

        let throttled = evaluate_review_health(8_500, 40.0, 0.90);
        assert_eq!(throttled.status, ReviewHealthStatus::Throttled);
        assert!((throttled.velocity_multiplier - 0.5).abs() < f64::EPSILON);
        assert_eq!(throttled.deep_audit_sample_pct, 30);
        assert!(throttled.disable_bulk_approve);
        assert!(throttled
            .triggered_tripwires
            .contains(&"median_dwell_below_10s".to_owned()));

        let bulk_throttled = evaluate_review_health(12_000, 65.0, 0.90);
        assert_eq!(bulk_throttled.status, ReviewHealthStatus::Throttled);
        assert!(bulk_throttled
            .triggered_tripwires
            .contains(&"bulk_share_above_60pct".to_owned()));

        let critical = evaluate_review_health(1_500, 85.0, 0.40);
        assert_eq!(critical.status, ReviewHealthStatus::Critical);
        assert_eq!(critical.deep_audit_sample_pct, 100);
        assert!(critical.disable_bulk_approve);
    }
}

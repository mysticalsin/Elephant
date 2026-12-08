// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Webhook HMAC verification, CSPRNG unsubscribe tokens, and GDPR Art. 17 tombstones.

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use rand::RngCore as _;
use rand::rngs::OsRng;
use zeroize::Zeroizing;

use crate::edge_hmac::{hmac_sha256_chunks, sha256_hex, verify_lowercase_hex_mac};

/// Maximum permitted replay window for Slack webhook requests (5 minutes).
pub const SLACK_REPLAY_WINDOW_SECS: u64 = 300;

/// Verifies a `Cal.diy` webhook HMAC-SHA256 signature.
///
/// Expects `signature_hex` to be raw 64-character lowercase hexadecimal HMAC-SHA256
/// with **NO** `sha256=` prefix, compared in constant time.
pub fn verify_cal_signature(secret: &[u8], raw_body: &[u8], signature_hex: &str) -> bool {
    if secret.is_empty() {
        return false;
    }
    let expected = hmac_sha256_chunks(secret, &[raw_body]);
    verify_lowercase_hex_mac(&expected, signature_hex)
}

/// Verifies a Slack webhook signature (`v0=<lowercase_hex>` over `v0:{ts}:{raw_body}`).
///
/// Enforces `|now_secs - timestamp_secs| <= 300` seconds replay protection and
/// constant-time HMAC-SHA256 comparison.
pub fn verify_slack_signature(
    secret: &[u8],
    timestamp_secs: i64,
    now_secs: i64,
    raw_body: &[u8],
    header_v0: &str,
) -> bool {
    if secret.is_empty() {
        return false;
    }
    if now_secs.abs_diff(timestamp_secs) > SLACK_REPLAY_WINDOW_SECS {
        return false;
    }
    let Some(provided_hex) = header_v0.strip_prefix("v0=") else {
        return false;
    };

    let ts_str = timestamp_secs.to_string();
    let expected = hmac_sha256_chunks(secret, &[b"v0:", ts_str.as_bytes(), b":", raw_body]);
    verify_lowercase_hex_mac(&expected, provided_hex)
}

/// Generates a 256-bit CSPRNG URL-safe unsubscribe token and its SHA-256 lookup digest.
///
/// Returns `(raw_b64url_token, sha256_hex)` where `sha256_hex = SHA-256(raw_b64url_token.as_bytes())`.
/// Persist only `sha256_hex` in `gtm.unsubscribe_tokens`; transmit `raw_b64url_token` in the email link.
pub fn generate_unsubscribe_token() -> (String, String) {
    let mut raw = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(&mut *raw);
    let raw_b64url_token = URL_SAFE_NO_PAD.encode(*raw);
    let digest = hash_unsubscribe_token(&raw_b64url_token);
    (raw_b64url_token, digest)
}

/// Computes the lookup digest (`sha256_hex`) for a raw URL-safe unsubscribe token.
pub fn hash_unsubscribe_token(raw_b64url_token: &str) -> String {
    sha256_hex(raw_b64url_token.as_bytes())
}

/// Computes a keyed HMAC-SHA256 suppression tombstone for GDPR Art. 17 erasure.
///
/// Binds domain tag `elephant:tombstone:v1`, suppression `kind`, and `normalized_value`
/// with null-byte separation so re-imports can be blocked without retaining raw PII.
pub fn keyed_suppression_tombstone(
    pepper: &[u8],
    kind: &str,
    normalized_value: &str,
) -> String {
    let kind_norm = kind.trim().to_ascii_lowercase();
    let value_norm = normalized_value.trim().to_ascii_lowercase();
    let digest = hmac_sha256_chunks(
        pepper,
        &[
            b"elephant:tombstone:v1\0",
            kind_norm.as_bytes(),
            b"\0",
            value_norm.as_bytes(),
        ],
    );
    hex::encode(digest)
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Edge-to-Rust HMAC-SHA256 context signing and constant-time verification.

use std::collections::BTreeMap;
use std::fmt;

use hmac::{Hmac, Mac as _};
use sha2::{Digest as _, Sha256};
use subtle::ConstantTimeEq as _;
use zeroize::Zeroizing;

use crate::error::CryptoError;

/// Default maximum permitted timestamp skew in seconds (`|now_secs - ts| <= 30`).
pub const DEFAULT_MAX_SKEW_SECS: i64 = 30;

/// SHA-256 block size in bytes (64 bytes) for RFC 2104 HMAC key padding.
const SHA256_BLOCK_LEN: usize = 64;

/// Computes lowercase hexadecimal SHA-256 over `data`.
pub fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    hex::encode(digest)
}

/// Computes RFC 2104 HMAC-SHA256 over one or more ordered byte chunks without panicking.
///
/// Pads or hashes `key` to the 64-byte SHA-256 block length per RFC 2104 Section 2,
/// ensuring infallible MAC construction with zeroized stack key material.
pub(crate) fn hmac_sha256_chunks(key: &[u8], chunks: &[&[u8]]) -> [u8; 32] {
    let mut key_block = Zeroizing::new([0u8; SHA256_BLOCK_LEN]);
    if key.len() > SHA256_BLOCK_LEN {
        let hashed = Sha256::digest(key);
        key_block[..32].copy_from_slice(&hashed);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut mac = Hmac::<Sha256>::new(&(*key_block).into());
    for chunk in chunks {
        mac.update(chunk);
    }
    let result = mac.finalize().into_bytes();
    let mut out = [0u8; 32];
    out.copy_from_slice(&result);
    out
}

/// Checks that `hex_str` is strictly lowercase 64-character hex and constant-time equals `expected_bytes`.
pub(crate) fn verify_lowercase_hex_mac(expected_bytes: &[u8; 32], provided_hex: &str) -> bool {
    let expected_hex = hex::encode(expected_bytes);
    if provided_hex.len() != expected_hex.len() {
        return false;
    }
    bool::from(expected_hex.as_bytes().ct_eq(provided_hex.as_bytes()))
}

/// Authenticated context forwarded from the Next.js/Edge gateway to the Rust GTM core.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct EdgeContext {
    /// Uppercase HTTP method (e.g., `"POST"`).
    pub method: String,
    /// Normalized request path (e.g., `"/v1/gtm/campaigns"`).
    pub path: String,
    /// Raw canonical query string without leading `?` (may be empty).
    pub query: String,
    /// Context schema version (e.g., `"v1"`).
    pub ctx_version: String,
    /// Key identifier for signing key rotation (e.g., `"edge-2026-01"`).
    pub kid: String,
    /// Authenticated tenant identifier.
    pub tenant_id: String,
    /// Authenticated user or principal identifier.
    pub user_id: String,
    /// Authenticated role (e.g., `"owner"`, `"admin"`, `"member"`).
    pub role: String,
    /// Comma-separated authorized product sections (e.g., `"crm,outreach,inbox"`).
    pub sections_csv: String,
    /// Principal type (e.g., `"user"`, `"agent"`, `"service"`).
    pub principal_type: String,
    /// Globally unique request correlation ID.
    pub request_id: String,
    /// Unix timestamp in seconds when the Edge gateway signed this context.
    pub timestamp: i64,
    /// Lowercase hex SHA-256 of the raw HTTP request body.
    pub body_sha256: String,
}

impl EdgeContext {
    /// Produces the exact newline-delimited canonical signing string:
    ///
    /// `method\npath\nquery\nctx_version\nkid\ntenant_id\nuser_id\nrole\nsections_csv\nprincipal_type\nrequest_id\ntimestamp\nbody_sha256`
    pub fn canonical_string(&self) -> Result<String, CryptoError> {
        validate_required_field(&self.method, "method")?;
        validate_required_field(&self.path, "path")?;
        validate_optional_field(&self.query, "query")?;
        validate_required_field(&self.ctx_version, "ctx_version")?;
        validate_required_field(&self.kid, "kid")?;
        validate_required_field(&self.tenant_id, "tenant_id")?;
        validate_optional_field(&self.user_id, "user_id")?;
        validate_optional_field(&self.role, "role")?;
        validate_optional_field(&self.sections_csv, "sections_csv")?;
        validate_required_field(&self.principal_type, "principal_type")?;
        validate_required_field(&self.request_id, "request_id")?;
        validate_required_field(&self.body_sha256, "body_sha256")?;

        Ok(format!(
            "{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
            self.method,
            self.path,
            self.query,
            self.ctx_version,
            self.kid,
            self.tenant_id,
            self.user_id,
            self.role,
            self.sections_csv,
            self.principal_type,
            self.request_id,
            self.timestamp,
            self.body_sha256,
        ))
    }
}

fn has_forbidden_control_chars(value: &str) -> bool {
    value.bytes().any(|b| b == b'\n' || b == b'\r' || b == 0)
}

fn validate_required_field(value: &str, name: &'static str) -> Result<(), CryptoError> {
    if value.is_empty() || has_forbidden_control_chars(value) {
        return Err(CryptoError::InvalidCanonicalField(name));
    }
    Ok(())
}

fn validate_optional_field(value: &str, name: &'static str) -> Result<(), CryptoError> {
    if has_forbidden_control_chars(value) {
        return Err(CryptoError::InvalidCanonicalField(name));
    }
    Ok(())
}

/// Signer and verifier for Edge-to-Rust HMAC-SHA256 authenticated context headers.
///
/// Supports multiple concurrent key IDs (`kid`) to allow zero-downtime key rotation.
pub struct EdgeHmacSigner {
    active_kid: String,
    keys: BTreeMap<String, Zeroizing<Vec<u8>>>,
}

impl fmt::Debug for EdgeHmacSigner {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let key_ids: Vec<&str> = self.keys.keys().map(String::as_str).collect();
        f.debug_struct("EdgeHmacSigner")
            .field("active_kid", &self.active_kid)
            .field("known_kids", &key_ids)
            .finish()
    }
}

impl EdgeHmacSigner {
    /// Creates an [`EdgeHmacSigner`] with a single active key ID and HMAC secret.
    pub fn new(kid: impl Into<String>, secret: impl AsRef<[u8]>) -> Result<Self, CryptoError> {
        let kid = kid.into();
        let secret = secret.as_ref();
        if kid.is_empty() || has_forbidden_control_chars(&kid) {
            return Err(CryptoError::InvalidCanonicalField("kid"));
        }
        if secret.is_empty() {
            return Err(CryptoError::InvalidSecretConfig(
                "edge HMAC secret must not be empty",
            ));
        }

        let mut keys = BTreeMap::new();
        keys.insert(kid.clone(), Zeroizing::new(secret.to_vec()));
        Ok(Self {
            active_kid: kid,
            keys,
        })
    }

    /// Creates an [`EdgeHmacSigner`] pre-populated with a keyring for key rotation.
    pub fn with_keys(
        active_kid: impl Into<String>,
        keys: BTreeMap<String, Zeroizing<Vec<u8>>>,
    ) -> Result<Self, CryptoError> {
        let active_kid = active_kid.into();
        if active_kid.is_empty() || !keys.contains_key(&active_kid) {
            return Err(CryptoError::UnknownKeyId(active_kid));
        }
        for (kid, secret) in &keys {
            if kid.is_empty() || has_forbidden_control_chars(kid) {
                return Err(CryptoError::InvalidCanonicalField("kid"));
            }
            if secret.is_empty() {
                return Err(CryptoError::InvalidSecretConfig(
                    "edge HMAC secret must not be empty",
                ));
            }
        }
        Ok(Self { active_kid, keys })
    }

    /// Registers an additional verification/signing key for rotation.
    pub fn add_key(
        &mut self,
        kid: impl Into<String>,
        secret: impl AsRef<[u8]>,
    ) -> Result<(), CryptoError> {
        let kid = kid.into();
        let secret = secret.as_ref();
        if kid.is_empty() || has_forbidden_control_chars(&kid) {
            return Err(CryptoError::InvalidCanonicalField("kid"));
        }
        if secret.is_empty() {
            return Err(CryptoError::InvalidSecretConfig(
                "edge HMAC secret must not be empty",
            ));
        }
        self.keys.insert(kid, Zeroizing::new(secret.to_vec()));
        Ok(())
    }

    /// Returns the active signing key ID.
    pub fn active_kid(&self) -> &str {
        &self.active_kid
    }

    /// Signs `ctx` using the key identified by `ctx.kid`, returning a 64-char lowercase hex MAC.
    pub fn sign(&self, ctx: &EdgeContext) -> Result<String, CryptoError> {
        let secret = self
            .keys
            .get(&ctx.kid)
            .ok_or_else(|| CryptoError::UnknownKeyId(ctx.kid.clone()))?;
        let canonical = ctx.canonical_string()?;
        let mac_bytes = hmac_sha256_chunks(secret, &[canonical.as_bytes()]);
        Ok(hex::encode(mac_bytes))
    }

    /// Verifies `ctx`, `raw_body`, `signature_hex`, and `|now_secs - ctx.timestamp| <= 30`.
    pub fn verify(
        &self,
        ctx: &EdgeContext,
        raw_body: &[u8],
        signature_hex: &str,
        now_secs: i64,
    ) -> Result<(), CryptoError> {
        self.verify_with_max_skew(ctx, raw_body, signature_hex, now_secs, DEFAULT_MAX_SKEW_SECS)
    }

    /// Verifies `ctx`, `raw_body`, `signature_hex` with an explicit maximum timestamp skew window.
    pub fn verify_with_max_skew(
        &self,
        ctx: &EdgeContext,
        raw_body: &[u8],
        signature_hex: &str,
        now_secs: i64,
        max_skew_secs: i64,
    ) -> Result<(), CryptoError> {
        if max_skew_secs < 0 {
            return Err(CryptoError::TimestampSkew {
                delta_secs: now_secs.saturating_sub(ctx.timestamp),
                max_skew_secs,
            });
        }

        let abs_delta = now_secs.abs_diff(ctx.timestamp);
        if abs_delta > u64::try_from(max_skew_secs).unwrap_or(0) {
            return Err(CryptoError::TimestampSkew {
                delta_secs: now_secs.saturating_sub(ctx.timestamp),
                max_skew_secs,
            });
        }

        let computed_body_sha256 = sha256_hex(raw_body);
        let body_matches = computed_body_sha256.len() == ctx.body_sha256.len()
            && bool::from(
                computed_body_sha256
                    .as_bytes()
                    .ct_eq(ctx.body_sha256.as_bytes()),
            );
        if !body_matches {
            return Err(CryptoError::BodyDigestMismatch);
        }

        let secret = self
            .keys
            .get(&ctx.kid)
            .ok_or_else(|| CryptoError::UnknownKeyId(ctx.kid.clone()))?;
        let canonical = ctx.canonical_string()?;
        let expected_mac = hmac_sha256_chunks(secret, &[canonical.as_bytes()]);

        if !verify_lowercase_hex_mac(&expected_mac, signature_hex) {
            return Err(CryptoError::InvalidSignature);
        }

        Ok(())
    }
}

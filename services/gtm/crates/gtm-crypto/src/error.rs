// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Error types for cryptographic operations in `gtm-crypto`.

use thiserror::Error;

/// Error returned by cryptographic operations in `gtm-crypto`.
///
/// Error messages intentionally omit secret material, keys, and raw plaintext.
#[derive(Debug, Error)]
pub enum CryptoError {
    /// Provided key material did not match the required fixed byte length.
    #[error("invalid key length: expected {expected} bytes, got {actual}")]
    InvalidKeyLength { expected: usize, actual: usize },

    /// Provided nonce did not match the required 24-byte `XChaCha20-Poly1305` length.
    #[error("invalid nonce length: expected {expected} bytes, got {actual}")]
    InvalidNonceLength { expected: usize, actual: usize },

    /// Base64 decoding failed.
    #[error("invalid base64 encoding: {0}")]
    InvalidBase64(#[from] base64::DecodeError),

    /// Hexadecimal decoding failed.
    #[error("invalid hex encoding: {0}")]
    InvalidHex(#[from] hex::FromHexError),

    /// Decrypted plaintext bytes were not valid UTF-8.
    #[error("decrypted plaintext is not valid UTF-8")]
    InvalidUtf8,

    /// An associated data (AAD) component was empty or contained forbidden delimiters.
    #[error("invalid AAD component: {0}")]
    InvalidAad(&'static str),

    /// Wrapped DEK blob was malformed or shorter than the minimum nonce + tag length.
    #[error("malformed wrapped DEK payload")]
    MalformedWrappedDek,

    /// AEAD encryption failed.
    #[error("AEAD encryption failed")]
    EncryptionFailed,

    /// AEAD decryption or authentication tag verification failed (including AAD mismatch).
    #[error("AEAD decryption failed")]
    DecryptionFailed,

    /// Signature or MAC verification failed.
    #[error("invalid cryptographic signature")]
    InvalidSignature,

    /// Provided Ed25519 key bytes could not be parsed as a valid key.
    #[error("invalid Ed25519 key material")]
    InvalidEd25519Key,

    /// Edge-to-Rust signed context timestamp exceeded the permitted clock skew window.
    #[error(
        "edge HMAC timestamp skew exceeded (delta={delta_secs}s, max_skew={max_skew_secs}s)"
    )]
    TimestampSkew { delta_secs: i64, max_skew_secs: i64 },

    /// Request body SHA-256 digest did not match the signed context digest.
    #[error("edge HMAC body SHA-256 digest mismatch")]
    BodyDigestMismatch,

    /// Edge-to-Rust signed context referenced an unknown key ID (`kid`).
    #[error("unknown edge HMAC key id: {0}")]
    UnknownKeyId(String),

    /// Edge-to-Rust canonical field was empty or contained forbidden control characters.
    #[error("invalid edge canonical field: {0}")]
    InvalidCanonicalField(&'static str),

    /// Secret key configuration was empty or invalid.
    #[error("invalid secret key configuration: {0}")]
    InvalidSecretConfig(&'static str),

    /// Audit log chain verification detected a break or mismatch.
    #[error("audit chain integrity failure at index {index}: {reason}")]
    AuditChainBroken { index: usize, reason: &'static str },

    /// Canonical JSON serialization failed.
    #[error("canonical JSON serialization failed: {0}")]
    JsonSerialization(#[from] serde_json::Error),
}

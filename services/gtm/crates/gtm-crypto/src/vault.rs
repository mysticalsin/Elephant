// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! KMS envelope encryption using `XChaCha20-Poly1305` with mandatory structured AAD.

use std::fmt;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};
use rand::RngCore as _;
use rand::rngs::OsRng;
use secrecy::{ExposeSecret as _, SecretString};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::error::CryptoError;

/// Length in bytes of symmetric KEKs and DEKs (256 bits).
pub const KEY_LEN: usize = 32;

/// Length in bytes of `XChaCha20-Poly1305` extended nonces (192 bits).
pub const XNONCE_LEN: usize = 24;

/// Length in bytes of the Poly1305 authentication tag (128 bits).
const POLY1305_TAG_LEN: usize = 16;

/// Exact decoded byte length of a wrapped 32-byte DEK: `nonce (24) || ct (32) || tag (16)`.
const WRAPPED_DEK_LEN: usize = XNONCE_LEN + KEY_LEN + POLY1305_TAG_LEN;

/// Data Encryption Key wrapped in [`Zeroizing`] so key bytes are wiped on drop.
pub type Dek = Zeroizing<[u8; KEY_LEN]>;

/// Structured Associated Authenticated Data (AAD) for credential sealing.
///
/// Binds every ciphertext to `elephant:cred:v1|{tenant_id}|{connection_id}|{field}|{key_version}`
/// so swapping any field, connection, tenant, or key version fails closed during decryption.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretAad {
    /// Owning tenant identifier.
    pub tenant_id: String,
    /// Owning connection identifier (`gtm_connections.id`).
    pub connection_id: String,
    /// Specific credential field name (e.g., `"oauth_refresh_token"`, `"smtp_password"`).
    pub field: String,
    /// Tenant key version (`tenant_keys.key_version`, must be >= 1).
    pub key_version: i32,
}

impl SecretAad {
    /// Builds the canonical AAD string `elephant:cred:v1|{tenant_id}|{connection_id}|{field}|{key_version}`.
    pub fn canonical_aad(&self) -> Result<String, CryptoError> {
        validate_aad_component(&self.tenant_id, "tenant_id")?;
        validate_aad_component(&self.connection_id, "connection_id")?;
        validate_aad_component(&self.field, "field")?;
        if self.key_version <= 0 {
            return Err(CryptoError::InvalidAad("key_version must be positive"));
        }
        Ok(format!(
            "elephant:cred:v1|{}|{}|{}|{}",
            self.tenant_id, self.connection_id, self.field, self.key_version
        ))
    }
}

/// Validates that an AAD component is non-empty and cannot cause delimiter injection.
fn validate_aad_component(value: &str, name: &'static str) -> Result<(), CryptoError> {
    if value.is_empty() {
        return Err(CryptoError::InvalidAad(name));
    }
    if value
        .bytes()
        .any(|b| b == b'|' || b == b'\n' || b == b'\r' || b == 0)
    {
        return Err(CryptoError::InvalidAad(name));
    }
    Ok(())
}

/// Builds the canonical DEK wrapping AAD `elephant:dek:v1|{tenant_id}`.
fn dek_wrapping_aad(tenant_id: &str) -> Result<String, CryptoError> {
    validate_aad_component(tenant_id, "tenant_id")?;
    Ok(format!("elephant:dek:v1|{tenant_id}"))
}

/// Generates a random 24-byte nonce using OS CSPRNG.
fn random_xnonce() -> [u8; XNONCE_LEN] {
    let mut nonce = [0u8; XNONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    nonce
}

/// Master-KEK envelope encryption vault.
///
/// Wraps per-tenant 256-bit DEKs using `XChaCha20-Poly1305` bound to
/// `elephant:dek:v1|{tenant_id}`, and seals/unseals connection credentials with
/// per-tenant DEKs bound to [`SecretAad`].
pub struct EnvelopeVault {
    kek: Zeroizing<[u8; KEY_LEN]>,
}

impl fmt::Debug for EnvelopeVault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EnvelopeVault")
            .field("kek", &"[REDACTED]")
            .finish()
    }
}

impl EnvelopeVault {
    /// Creates a new [`EnvelopeVault`] from a 32-byte master KEK.
    pub fn new(kek: [u8; KEY_LEN]) -> Self {
        Self {
            kek: Zeroizing::new(kek),
        }
    }

    /// Creates a new [`EnvelopeVault`] from a Base64-encoded 32-byte master KEK.
    pub fn from_base64_kek(kek_b64: &str) -> Result<Self, CryptoError> {
        let decoded = Zeroizing::new(BASE64_STANDARD.decode(kek_b64.trim())?);
        let kek: [u8; KEY_LEN] =
            decoded
                .as_slice()
                .try_into()
                .map_err(|_| CryptoError::InvalidKeyLength {
                    expected: KEY_LEN,
                    actual: decoded.len(),
                })?;
        Ok(Self::new(kek))
    }

    /// Creates a new [`EnvelopeVault`] from a hex-encoded 32-byte master KEK.
    pub fn from_hex_kek(kek_hex: &str) -> Result<Self, CryptoError> {
        let decoded = Zeroizing::new(hex::decode(kek_hex.trim())?);
        let kek: [u8; KEY_LEN] =
            decoded
                .as_slice()
                .try_into()
                .map_err(|_| CryptoError::InvalidKeyLength {
                    expected: KEY_LEN,
                    actual: decoded.len(),
                })?;
        Ok(Self::new(kek))
    }

    /// Generates a fresh 256-bit random master KEK from OS entropy.
    pub fn generate_kek() -> Zeroizing<[u8; KEY_LEN]> {
        let mut kek = Zeroizing::new([0u8; KEY_LEN]);
        OsRng.fill_bytes(&mut *kek);
        kek
    }

    /// Generates a fresh random 256-bit DEK for `tenant_id` and wraps it under the master KEK.
    ///
    /// Returns `(wrapped_dek_b64, dek)` where `wrapped_dek_b64` encodes
    /// `nonce (24B) || ciphertext (32B) || tag (16B)` with AAD `elephant:dek:v1|{tenant_id}`.
    pub fn generate_wrapped_dek(&self, tenant_id: &str) -> Result<(String, Dek), CryptoError> {
        let mut dek = Zeroizing::new([0u8; KEY_LEN]);
        OsRng.fill_bytes(&mut *dek);
        let wrapped_dek_b64 = self.wrap_dek(tenant_id, &dek)?;
        Ok((wrapped_dek_b64, dek))
    }

    /// Wraps an existing 256-bit DEK under the master KEK for `tenant_id`.
    pub fn wrap_dek(&self, tenant_id: &str, dek: &[u8; KEY_LEN]) -> Result<String, CryptoError> {
        let aad = dek_wrapping_aad(tenant_id)?;
        let nonce_bytes = random_xnonce();
        let nonce = XNonce::from(nonce_bytes);
        let key = Key::from(*self.kek);
        let cipher = XChaCha20Poly1305::new(&key);

        let ciphertext = cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: dek.as_slice(),
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| CryptoError::EncryptionFailed)?;

        let mut blob = Vec::with_capacity(XNONCE_LEN + ciphertext.len());
        blob.extend_from_slice(&nonce_bytes);
        blob.extend_from_slice(&ciphertext);
        Ok(BASE64_STANDARD.encode(&blob))
    }

    /// Unwraps a Base64-encoded tenant DEK, failing closed if `tenant_id` AAD does not match.
    pub fn unwrap_dek(&self, tenant_id: &str, wrapped_dek_b64: &str) -> Result<Dek, CryptoError> {
        let aad = dek_wrapping_aad(tenant_id)?;
        let blob = BASE64_STANDARD.decode(wrapped_dek_b64.trim())?;
        if blob.len() != WRAPPED_DEK_LEN {
            return Err(CryptoError::MalformedWrappedDek);
        }

        let nonce_bytes: [u8; XNONCE_LEN] = blob[..XNONCE_LEN]
            .try_into()
            .map_err(|_| CryptoError::MalformedWrappedDek)?;
        let ciphertext = &blob[XNONCE_LEN..];

        let key = Key::from(*self.kek);
        let cipher = XChaCha20Poly1305::new(&key);
        let plaintext = Zeroizing::new(
            cipher
                .decrypt(
                    &XNonce::from(nonce_bytes),
                    Payload {
                        msg: ciphertext,
                        aad: aad.as_bytes(),
                    },
                )
                .map_err(|_| CryptoError::DecryptionFailed)?,
        );

        let dek_array: [u8; KEY_LEN] =
            plaintext
                .as_slice()
                .try_into()
                .map_err(|_| CryptoError::InvalidKeyLength {
                    expected: KEY_LEN,
                    actual: plaintext.len(),
                })?;
        Ok(Zeroizing::new(dek_array))
    }

    /// Re-wraps a tenant DEK from `self` (old KEK) to `new_vault` (new KEK) without exposing the DEK.
    pub fn rotate_wrapped_dek(
        &self,
        new_vault: &Self,
        tenant_id: &str,
        wrapped_dek_b64: &str,
    ) -> Result<String, CryptoError> {
        let dek = self.unwrap_dek(tenant_id, wrapped_dek_b64)?;
        new_vault.wrap_dek(tenant_id, &dek)
    }

    /// Seals a credential secret using a tenant DEK and structured [`SecretAad`].
    ///
    /// Returns `(ciphertext_b64, nonce_b64)`.
    pub fn seal_secret(
        dek: &[u8; KEY_LEN],
        aad: &SecretAad,
        plaintext: &SecretString,
    ) -> Result<(String, String), CryptoError> {
        seal_secret(dek, aad, plaintext)
    }

    /// Unseals a credential secret using a tenant DEK and structured [`SecretAad`].
    ///
    /// Fails closed if ciphertext, nonce, DEK, or any [`SecretAad`] field was modified or swapped.
    pub fn unseal_secret(
        dek: &[u8; KEY_LEN],
        aad: &SecretAad,
        ciphertext_b64: &str,
        nonce_b64: &str,
    ) -> Result<SecretString, CryptoError> {
        unseal_secret(dek, aad, ciphertext_b64, nonce_b64)
    }
}

/// Seals a credential secret with `XChaCha20-Poly1305` under `dek` and [`SecretAad`].
///
/// Returns `(ciphertext_b64, nonce_b64)`.
pub fn seal_secret(
    dek: &[u8; KEY_LEN],
    aad: &SecretAad,
    plaintext: &SecretString,
) -> Result<(String, String), CryptoError> {
    let aad_str = aad.canonical_aad()?;
    let nonce_bytes = random_xnonce();
    let key = Key::from(*dek);
    let cipher = XChaCha20Poly1305::new(&key);

    let ciphertext = cipher
        .encrypt(
            &XNonce::from(nonce_bytes),
            Payload {
                msg: plaintext.expose_secret().as_bytes(),
                aad: aad_str.as_bytes(),
            },
        )
        .map_err(|_| CryptoError::EncryptionFailed)?;

    Ok((
        BASE64_STANDARD.encode(&ciphertext),
        BASE64_STANDARD.encode(nonce_bytes),
    ))
}

/// Unseals a credential secret encrypted by [`seal_secret`], failing closed on any AAD mismatch.
pub fn unseal_secret(
    dek: &[u8; KEY_LEN],
    aad: &SecretAad,
    ciphertext_b64: &str,
    nonce_b64: &str,
) -> Result<SecretString, CryptoError> {
    let aad_str = aad.canonical_aad()?;
    let nonce_vec = BASE64_STANDARD.decode(nonce_b64.trim())?;
    let nonce_bytes: [u8; XNONCE_LEN] =
        nonce_vec
            .as_slice()
            .try_into()
            .map_err(|_| CryptoError::InvalidNonceLength {
                expected: XNONCE_LEN,
                actual: nonce_vec.len(),
            })?;
    let ciphertext = BASE64_STANDARD.decode(ciphertext_b64.trim())?;
    if ciphertext.len() < POLY1305_TAG_LEN {
        return Err(CryptoError::DecryptionFailed);
    }

    let key = Key::from(*dek);
    let cipher = XChaCha20Poly1305::new(&key);
    let plaintext_bytes = Zeroizing::new(
        cipher
            .decrypt(
                &XNonce::from(nonce_bytes),
                Payload {
                    msg: &ciphertext,
                    aad: aad_str.as_bytes(),
                },
            )
            .map_err(|_| CryptoError::DecryptionFailed)?,
    );

    let plaintext_str =
        std::str::from_utf8(&plaintext_bytes).map_err(|_| CryptoError::InvalidUtf8)?;
    Ok(SecretString::from(plaintext_str))
}

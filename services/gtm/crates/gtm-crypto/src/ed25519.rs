// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Ed25519 signing and strict verification for Rain skill manifests.

use ed25519_dalek::{Signature, Signer as _, SigningKey, VerifyingKey};
use rand::rngs::OsRng;
use zeroize::Zeroizing;

use crate::error::CryptoError;

/// Generates a fresh Ed25519 keypair from OS CSPRNG.
///
/// Returns `(signing_key_bytes, verifying_key_bytes)`.
pub fn generate_ed25519_keypair() -> (Zeroizing<[u8; 32]>, [u8; 32]) {
    let signing_key = SigningKey::generate(&mut OsRng);
    let verifying_key_bytes = signing_key.verifying_key().to_bytes();
    let signing_key_bytes = Zeroizing::new(signing_key.to_bytes());
    (signing_key_bytes, verifying_key_bytes)
}

/// Signs `message` with an Ed25519 32-byte secret key, returning the 64-byte signature.
pub fn sign_ed25519(signing_key_bytes: &[u8; 32], message: &[u8]) -> [u8; 64] {
    let signing_key = SigningKey::from_bytes(signing_key_bytes);
    signing_key.sign(message).to_bytes()
}

/// Strictly verifies an Ed25519 signature over `message`.
///
/// Uses `verify_strict` to reject malleable and small-order signatures.
pub fn verify_ed25519(
    verifying_key_bytes: &[u8; 32],
    message: &[u8],
    signature_bytes: &[u8],
) -> Result<(), CryptoError> {
    let verifying_key = VerifyingKey::from_bytes(verifying_key_bytes)
        .map_err(|_| CryptoError::InvalidEd25519Key)?;
    let signature =
        Signature::from_slice(signature_bytes).map_err(|_| CryptoError::InvalidSignature)?;
    verifying_key
        .verify_strict(message, &signature)
        .map_err(|_| CryptoError::InvalidSignature)
}

/// Signs `message` with Ed25519 and returns the lowercase hex-encoded 64-byte signature.
pub fn sign_ed25519_hex(signing_key_bytes: &[u8; 32], message: &[u8]) -> String {
    hex::encode(sign_ed25519(signing_key_bytes, message))
}

/// Strictly verifies a hex-encoded Ed25519 signature over `message`.
pub fn verify_ed25519_hex(
    verifying_key_bytes: &[u8; 32],
    message: &[u8],
    signature_hex: &str,
) -> Result<(), CryptoError> {
    let sig_bytes = hex::decode(signature_hex.trim())?;
    verify_ed25519(verifying_key_bytes, message, &sig_bytes)
}

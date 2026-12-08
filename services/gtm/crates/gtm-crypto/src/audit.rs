// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Tamper-evident hash-chained audit log hashing and verification (`gtm_audit_log`).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};

use crate::error::CryptoError;

/// Genesis `prev_hash` value (64 hex zeros) used for sequence 1 of a tenant's audit chain.
pub const AUDIT_GENESIS_PREV_HASH: &str =
    "0000000000000000000000000000000000000000000000000000000000000000";

/// Domain separation prefix for audit log chain hashing.
const AUDIT_HASH_DOMAIN: &[u8] = b"elephant:audit:v1";

/// Updates a SHA-256 hasher with a length-prefixed UTF-8 string field to prevent boundary collisions.
fn update_length_prefixed(hasher: &mut Sha256, field: &str) {
    let len = u64::try_from(field.len()).unwrap_or(u64::MAX);
    hasher.update(len.to_be_bytes());
    hasher.update(field.as_bytes());
}

/// Computes the deterministic SHA-256 chain hash for a `gtm_audit_log` row.
///
/// Uses length-prefixed framing for every string field and big-endian encoding for `seq`,
/// making the preimage strictly injective against delimiter collision attacks.
#[allow(clippy::too_many_arguments)]
pub fn compute_audit_entry_hash(
    prev_hash: &str,
    tenant_id: &str,
    seq: i64,
    actor_id: &str,
    principal_kind: &str,
    action: &str,
    target_type: &str,
    target_id: &str,
    canonical_meta_json: &str,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(AUDIT_HASH_DOMAIN);
    update_length_prefixed(&mut hasher, prev_hash);
    update_length_prefixed(&mut hasher, tenant_id);
    hasher.update(seq.to_be_bytes());
    update_length_prefixed(&mut hasher, actor_id);
    update_length_prefixed(&mut hasher, principal_kind);
    update_length_prefixed(&mut hasher, action);
    update_length_prefixed(&mut hasher, target_type);
    update_length_prefixed(&mut hasher, target_id);
    update_length_prefixed(&mut hasher, canonical_meta_json);
    hex::encode(hasher.finalize())
}

/// Canonicalizes a [`serde_json::Value`] into a compact JSON string with recursively sorted object keys.
pub fn canonicalize_json(value: &serde_json::Value) -> Result<String, CryptoError> {
    let normalized = sort_json_keys(value);
    Ok(serde_json::to_string(&normalized)?)
}

fn sort_json_keys(value: &serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Object(map) => {
            let sorted: BTreeMap<&str, serde_json::Value> = map
                .iter()
                .map(|(k, v)| (k.as_str(), sort_json_keys(v)))
                .collect();
            let mut out = serde_json::Map::with_capacity(sorted.len());
            for (k, v) in sorted {
                out.insert(k.to_owned(), v);
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(items) => {
            serde_json::Value::Array(items.iter().map(sort_json_keys).collect())
        }
        other => other.clone(),
    }
}

/// Representation of an audit chain row for offline integrity verification.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditChainEntry {
    /// Owning tenant identifier.
    pub tenant_id: String,
    /// Strictly monotonic per-tenant sequence number (starting at 1).
    pub seq: i64,
    /// Actor identifier (user, agent, system, or webhook).
    pub actor_id: String,
    /// Principal kind (`"user"`, `"agent"`, `"system"`, or `"webhook"`).
    pub principal_kind: String,
    /// Action name (e.g., `"connection.sealed"`, `"outbox.approved"`).
    pub action: String,
    /// Target entity type (e.g., `"connection"`, `"outbox_message"`).
    pub target_type: String,
    /// Target entity identifier.
    pub target_id: String,
    /// Canonical JSON metadata string.
    pub canonical_meta_json: String,
    /// Hash of the immediately preceding entry (or [`AUDIT_GENESIS_PREV_HASH`]).
    pub prev_hash: String,
    /// Recorded SHA-256 hash of this entry.
    pub entry_hash: String,
}

/// Verifies a contiguous sequence of [`AuditChainEntry`] rows for a single tenant.
///
/// Checks sequence continuity, tenant consistency, `prev_hash` linkage, and exact recomputed `entry_hash`.
pub fn verify_audit_chain(
    entries: &[AuditChainEntry],
    expected_initial_prev_hash: &str,
) -> Result<(), CryptoError> {
    let mut expected_prev = expected_initial_prev_hash;
    let mut expected_tenant: Option<&str> = None;
    let mut expected_seq: Option<i64> = None;

    for (index, entry) in entries.iter().enumerate() {
        if let Some(tenant) = expected_tenant {
            if entry.tenant_id != tenant {
                return Err(CryptoError::AuditChainBroken {
                    index,
                    reason: "cross-tenant entry detected in audit chain",
                });
            }
        } else {
            expected_tenant = Some(&entry.tenant_id);
        }

        if let Some(seq) = expected_seq
            && entry.seq != seq
        {
            return Err(CryptoError::AuditChainBroken {
                index,
                reason: "non-contiguous sequence number",
            });
        }

        if entry.prev_hash != expected_prev {
            return Err(CryptoError::AuditChainBroken {
                index,
                reason: "prev_hash does not match preceding entry_hash",
            });
        }

        let recomputed = compute_audit_entry_hash(
            &entry.prev_hash,
            &entry.tenant_id,
            entry.seq,
            &entry.actor_id,
            &entry.principal_kind,
            &entry.action,
            &entry.target_type,
            &entry.target_id,
            &entry.canonical_meta_json,
        );

        if recomputed != entry.entry_hash {
            return Err(CryptoError::AuditChainBroken {
                index,
                reason: "entry_hash mismatch (row tampered)",
            });
        }

        expected_prev = &entry.entry_hash;
        expected_seq = entry.seq.checked_add(1);
    }

    Ok(())
}

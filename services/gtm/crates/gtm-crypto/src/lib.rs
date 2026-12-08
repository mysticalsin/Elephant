// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Clean-room cryptographic primitives for Elephant GTM core.
//!
//! Provides:
//! - KMS envelope encryption (`EnvelopeVault`) with `XChaCha20-Poly1305` and mandatory AAD binding
//! - Edge-to-Rust HMAC-SHA256 authenticated context signing (`EdgeHmacSigner`)
//! - Webhook signature verification (`Cal.diy`, Slack)
//! - CSPRNG unsubscribe tokens and GDPR Art. 17 keyed suppression tombstones
//! - Ed25519 manifest signing and strict verification
//! - Tamper-evident hash-chained audit log hashing
//! - Linear-time log secret redaction (`scrub_secrets`)

pub mod audit;
pub mod ed25519;
pub mod edge_hmac;
pub mod error;
pub mod redact;
pub mod vault;
pub mod webhooks;

pub use audit::{
    AUDIT_GENESIS_PREV_HASH, AuditChainEntry, canonicalize_json, compute_audit_entry_hash,
    verify_audit_chain,
};
pub use ed25519::{
    generate_ed25519_keypair, sign_ed25519, sign_ed25519_hex, verify_ed25519, verify_ed25519_hex,
};
pub use edge_hmac::{DEFAULT_MAX_SKEW_SECS, EdgeContext, EdgeHmacSigner, sha256_hex};
pub use error::CryptoError;
pub use redact::{REDACTED_MARKER, scrub_secrets};
pub use vault::{Dek, EnvelopeVault, KEY_LEN, SecretAad, XNONCE_LEN, seal_secret, unseal_secret};
pub use webhooks::{
    SLACK_REPLAY_WINDOW_SECS, generate_unsubscribe_token, hash_unsubscribe_token,
    keyed_suppression_tombstone, verify_cal_signature, verify_slack_signature,
};

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use std::collections::BTreeMap;

    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
    use secrecy::{ExposeSecret as _, SecretString};
    use zeroize::Zeroizing;

    use crate::edge_hmac::hmac_sha256_chunks;
    use crate::{
        AUDIT_GENESIS_PREV_HASH, AuditChainEntry, CryptoError, EdgeContext, EdgeHmacSigner,
        EnvelopeVault, SecretAad, canonicalize_json, compute_audit_entry_hash,
        generate_ed25519_keypair, generate_unsubscribe_token, hash_unsubscribe_token,
        keyed_suppression_tombstone, scrub_secrets, seal_secret, sha256_hex, sign_ed25519,
        sign_ed25519_hex, unseal_secret, verify_audit_chain, verify_cal_signature, verify_ed25519,
        verify_ed25519_hex, verify_slack_signature,
    };

    #[test]
    fn envelope_vault_roundtrip_and_aad_swap_fails_closed() {
        let kek = EnvelopeVault::generate_kek();
        let vault = EnvelopeVault::new(*kek);

        // Debug output must redact the master KEK.
        let debug_repr = format!("{vault:?}");
        assert!(debug_repr.contains("[REDACTED]"));

        let (wrapped_dek, dek) = vault.generate_wrapped_dek("tenant_alpha").unwrap();
        let unwrapped_dek = vault.unwrap_dek("tenant_alpha", &wrapped_dek).unwrap();
        assert_eq!(*dek, *unwrapped_dek);

        // Swapping tenant_id when unwrapping DEK MUST fail closed.
        let wrong_tenant_dek = vault.unwrap_dek("tenant_beta", &wrapped_dek);
        assert!(matches!(wrong_tenant_dek, Err(CryptoError::DecryptionFailed)));

        // Different KEK MUST fail closed.
        let other_vault = EnvelopeVault::new(*EnvelopeVault::generate_kek());
        assert!(matches!(
            other_vault.unwrap_dek("tenant_alpha", &wrapped_dek),
            Err(CryptoError::DecryptionFailed)
        ));

        let aad = SecretAad {
            tenant_id: "tenant_alpha".to_owned(),
            connection_id: "conn_01JABC".to_owned(),
            field: "oauth_refresh_token".to_owned(),
            key_version: 1,
        };
        let plaintext = SecretString::from("1//0g_super_secret_refresh_token");

        let (ct_b64, nonce_b64) = seal_secret(&dek, &aad, &plaintext).unwrap();
        let recovered = unseal_secret(&dek, &aad, &ct_b64, &nonce_b64).unwrap();
        assert_eq!(recovered.expose_secret(), plaintext.expose_secret());

        // Swapping tenant_id in SecretAad MUST fail closed.
        let mut swapped_tenant = aad.clone();
        swapped_tenant.tenant_id = "tenant_beta".to_owned();
        assert!(matches!(
            unseal_secret(&dek, &swapped_tenant, &ct_b64, &nonce_b64),
            Err(CryptoError::DecryptionFailed)
        ));

        // Swapping connection_id in SecretAad MUST fail closed.
        let mut swapped_conn = aad.clone();
        swapped_conn.connection_id = "conn_99ZXYZ".to_owned();
        assert!(matches!(
            unseal_secret(&dek, &swapped_conn, &ct_b64, &nonce_b64),
            Err(CryptoError::DecryptionFailed)
        ));

        // Swapping field in SecretAad MUST fail closed.
        let mut swapped_field = aad.clone();
        swapped_field.field = "smtp_password".to_owned();
        assert!(matches!(
            unseal_secret(&dek, &swapped_field, &ct_b64, &nonce_b64),
            Err(CryptoError::DecryptionFailed)
        ));

        // Swapping key_version in SecretAad MUST fail closed.
        let mut swapped_ver = aad.clone();
        swapped_ver.key_version = 2;
        assert!(matches!(
            unseal_secret(&dek, &swapped_ver, &ct_b64, &nonce_b64),
            Err(CryptoError::DecryptionFailed)
        ));

        // Tampering with ciphertext byte MUST fail closed.
        let mut ct_bytes = BASE64_STANDARD.decode(&ct_b64).unwrap();
        ct_bytes[0] ^= 0x01;
        let tampered_ct = BASE64_STANDARD.encode(&ct_bytes);
        assert!(matches!(
            unseal_secret(&dek, &aad, &tampered_ct, &nonce_b64),
            Err(CryptoError::DecryptionFailed)
        ));

        // KEK rotation preserves DEK decryptability under new vault.
        let rotated_wrapped = vault
            .rotate_wrapped_dek(&other_vault, "tenant_alpha", &wrapped_dek)
            .unwrap();
        let dek_after_rotate = other_vault
            .unwrap_dek("tenant_alpha", &rotated_wrapped)
            .unwrap();
        assert_eq!(*dek_after_rotate, *dek);

        // Verify exact canonical AAD formatting and base64/hex KEK constructors.
        assert_eq!(
            aad.canonical_aad().unwrap(),
            "elephant:cred:v1|tenant_alpha|conn_01JABC|oauth_refresh_token|1"
        );
        let vault_b64 = EnvelopeVault::from_base64_kek(&BASE64_STANDARD.encode(*kek)).unwrap();
        let vault_hex = EnvelopeVault::from_hex_kek(&hex::encode(*kek)).unwrap();
        assert_eq!(*vault_b64.unwrap_dek("tenant_alpha", &wrapped_dek).unwrap(), *dek);
        assert_eq!(*vault_hex.unwrap_dek("tenant_alpha", &wrapped_dek).unwrap(), *dek);
        assert!(matches!(
            EnvelopeVault::from_hex_kek("deadbeef"),
            Err(CryptoError::InvalidKeyLength { expected: 32, actual: 4 })
        ));
    }

    #[test]
    fn aad_delimiter_injection_and_invalid_version_rejected() {
        let vault = EnvelopeVault::new(*EnvelopeVault::generate_kek());
        assert!(matches!(
            vault.generate_wrapped_dek("tenant|injected"),
            Err(CryptoError::InvalidAad(_))
        ));
        assert!(matches!(
            vault.generate_wrapped_dek(""),
            Err(CryptoError::InvalidAad(_))
        ));

        let (_, dek) = vault.generate_wrapped_dek("tenant_ok").unwrap();
        let bad_aad = SecretAad {
            tenant_id: "tenant_ok".to_owned(),
            connection_id: "conn_1|extra".to_owned(),
            field: "token".to_owned(),
            key_version: 1,
        };
        assert!(matches!(
            seal_secret(&dek, &bad_aad, &SecretString::from("val")),
            Err(CryptoError::InvalidAad(_))
        ));

        let zero_ver_aad = SecretAad {
            tenant_id: "tenant_ok".to_owned(),
            connection_id: "conn_1".to_owned(),
            field: "token".to_owned(),
            key_version: 0,
        };
        assert!(matches!(
            seal_secret(&dek, &zero_ver_aad, &SecretString::from("val")),
            Err(CryptoError::InvalidAad(_))
        ));
    }

    #[test]
    fn edge_hmac_sign_verify_skew_body_tamper_and_rotation() {
        let mut keys = BTreeMap::new();
        keys.insert(
            "kid-v1".to_owned(),
            Zeroizing::new(b"super-secret-edge-hmac-key-v1-32b!".to_vec()),
        );
        keys.insert(
            "kid-v2".to_owned(),
            Zeroizing::new(b"super-secret-edge-hmac-key-v2-32b!".to_vec()),
        );
        let signer = EdgeHmacSigner::with_keys("kid-v2", keys).unwrap();

        let body = br#"{"name":"Q4 Outbound"}"#;
        let now = 1_760_000_000_i64;
        let ctx = EdgeContext {
            method: "POST".to_owned(),
            path: "/v1/gtm/campaigns".to_owned(),
            query: "dry_run=false".to_owned(),
            ctx_version: "v1".to_owned(),
            kid: "kid-v2".to_owned(),
            tenant_id: "ten_01".to_owned(),
            user_id: "usr_42".to_owned(),
            role: "admin".to_owned(),
            sections_csv: "crm,outreach,inbox".to_owned(),
            principal_type: "user".to_owned(),
            request_id: "req_999".to_owned(),
            timestamp: now,
            body_sha256: sha256_hex(body),
        };

        let expected_canonical = format!(
            "POST\n/v1/gtm/campaigns\ndry_run=false\nv1\nkid-v2\nten_01\nusr_42\nadmin\ncrm,outreach,inbox\nuser\nreq_999\n{now}\n{}",
            sha256_hex(body)
        );
        assert_eq!(ctx.canonical_string().unwrap(), expected_canonical);

        let sig = signer.sign(&ctx).unwrap();
        // Exact timestamp, +30s, and -30s must pass.
        signer.verify(&ctx, body, &sig, now).unwrap();
        signer.verify(&ctx, body, &sig, now + 30).unwrap();
        signer.verify(&ctx, body, &sig, now - 30).unwrap();

        // Expired (+31s) and too far in future (-31s) must fail.
        assert!(matches!(
            signer.verify(&ctx, body, &sig, now + 31),
            Err(CryptoError::TimestampSkew { .. })
        ));
        assert!(matches!(
            signer.verify(&ctx, body, &sig, now - 31),
            Err(CryptoError::TimestampSkew { .. })
        ));

        // Tampered body must fail with BodyDigestMismatch.
        assert!(matches!(
            signer.verify(&ctx, br#"{"name":"Tampered"}"#, &sig, now),
            Err(CryptoError::BodyDigestMismatch)
        ));

        // Tampered role/tenant/path/method in context must fail signature verification.
        let mut escalated = ctx.clone();
        escalated.role = "owner".to_owned();
        assert!(matches!(
            signer.verify(&escalated, body, &sig, now),
            Err(CryptoError::InvalidSignature)
        ));

        let mut wrong_tenant = ctx.clone();
        wrong_tenant.tenant_id = "ten_02".to_owned();
        assert!(matches!(
            signer.verify(&wrong_tenant, body, &sig, now),
            Err(CryptoError::InvalidSignature)
        ));

        // Uppercase hex signature must be rejected.
        assert!(matches!(
            signer.verify(&ctx, body, &sig.to_ascii_uppercase(), now),
            Err(CryptoError::InvalidSignature)
        ));

        // Newline injection in any canonical field must be rejected.
        let mut injected = ctx.clone();
        injected.query = "a=1\nforged".to_owned();
        assert!(matches!(
            signer.sign(&injected),
            Err(CryptoError::InvalidCanonicalField("query"))
        ));

        // Unknown kid must fail closed.
        let mut unknown_kid = ctx;
        unknown_kid.kid = "kid-unknown".to_owned();
        assert!(matches!(
            signer.verify(&unknown_kid, body, &sig, now),
            Err(CryptoError::UnknownKeyId(_))
        ));
    }

    #[test]
    fn hmac_sha256_matches_rfc4231_vectors_short_and_long_keys() {
        // RFC 4231 Test Case 2: Key = "Jefe", Data = "what do ya want for nothing?"
        let mac2 = hmac_sha256_chunks(b"Jefe", &[b"what do ya want for nothing?"]);
        assert_eq!(
            hex::encode(mac2),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );

        // RFC 4231 Test Case 6: 131-byte key (0xaa repeated 131 times) tests key > 64-byte hashing branch.
        let long_key = [0xaa_u8; 131];
        let mac6 = hmac_sha256_chunks(
            &long_key,
            &[b"Test Using Larger Than Block-Size Key - Hash Key First"],
        );
        assert_eq!(
            hex::encode(mac6),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn cal_and_slack_webhook_signature_verification() {
        let secret = b"cal_webhook_signing_secret_xyz";
        let body = br#"{"triggerEvent":"BOOKING_CREATED","payload":{"uid":"bk_123"}}"#;
        let valid_cal_hex = hex::encode(hmac_sha256_chunks(secret, &[body]));

        assert!(verify_cal_signature(secret, body, &valid_cal_hex));
        // Must reject sha256= prefix!
        assert!(!verify_cal_signature(
            secret,
            body,
            &format!("sha256={valid_cal_hex}")
        ));
        // Must reject uppercase hex!
        assert!(!verify_cal_signature(
            secret,
            body,
            &valid_cal_hex.to_ascii_uppercase()
        ));
        // Must reject tampered body and empty secret.
        assert!(!verify_cal_signature(secret, b"{}", &valid_cal_hex));
        assert!(!verify_cal_signature(b"", body, &valid_cal_hex));

        // Slack verification (v0=<hex> over v0:{ts}:{raw_body}, <= 300s window)
        let slack_secret = b"8f742231b10e8888abcd99yyyzzz85a5";
        let ts = 1_531_420_618_i64;
        let slack_body = b"token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&command=%2Fgtm";
        let ts_str = ts.to_string();
        let slack_sig = format!(
            "v0={}",
            hex::encode(hmac_sha256_chunks(
                slack_secret,
                &[b"v0:", ts_str.as_bytes(), b":", slack_body]
            ))
        );

        assert!(verify_slack_signature(
            slack_secret,
            ts,
            ts + 120,
            slack_body,
            &slack_sig
        ));
        assert!(verify_slack_signature(
            slack_secret,
            ts,
            ts + 300,
            slack_body,
            &slack_sig
        ));
        // Outside 300s replay window fails!
        assert!(!verify_slack_signature(
            slack_secret,
            ts,
            ts + 301,
            slack_body,
            &slack_sig
        ));
        assert!(!verify_slack_signature(
            slack_secret,
            ts,
            ts - 301,
            slack_body,
            &slack_sig
        ));
        // Missing v0= prefix fails!
        assert!(!verify_slack_signature(
            slack_secret,
            ts,
            ts,
            slack_body,
            slack_sig.trim_start_matches("v0=")
        ));
        // Tampered body fails!
        assert!(!verify_slack_signature(
            slack_secret,
            ts,
            ts,
            b"tampered",
            &slack_sig
        ));
    }

    #[test]
    fn unsubscribe_token_and_gdpr_tombstone() {
        let (tok1, hash1) = generate_unsubscribe_token();
        let (tok2, hash2) = generate_unsubscribe_token();

        assert_eq!(tok1.len(), 43); // 32 bytes base64url without padding
        assert_eq!(hash1.len(), 64);
        assert_ne!(tok1, tok2);
        assert_ne!(hash1, hash2);
        assert_eq!(hash_unsubscribe_token(&tok1), hash1);

        let pepper = b"tenant-erasure-pepper-256bit-key!";
        let t_email = keyed_suppression_tombstone(pepper, "email", "Alice@Example.com");
        let t_email_norm = keyed_suppression_tombstone(pepper, "EMAIL", "  alice@example.com ");
        let t_domain = keyed_suppression_tombstone(pepper, "domain", "alice@example.com");
        let t_other_pepper = keyed_suppression_tombstone(b"other-pepper", "email", "alice@example.com");

        assert_eq!(t_email.len(), 64);
        assert_eq!(t_email, t_email_norm);
        assert_ne!(t_email, t_domain);
        assert_ne!(t_email, t_other_pepper);
    }

    #[test]
    fn ed25519_manifest_signing_rejects_tampered_bytes() {
        let (sk, vk) = generate_ed25519_keypair();
        let manifest = br#"{"skill_id":"rain.objection.pricing","version":"1.2.0","sha256":"abc"}"#;

        let sig = sign_ed25519(&sk, manifest);
        verify_ed25519(&vk, manifest, &sig).unwrap();

        let sig_hex = sign_ed25519_hex(&sk, manifest);
        verify_ed25519_hex(&vk, manifest, &sig_hex).unwrap();

        // Tampered manifest bytes MUST fail.
        let mut tampered_manifest = manifest.to_vec();
        tampered_manifest[10] ^= 0x01;
        assert!(matches!(
            verify_ed25519(&vk, &tampered_manifest, &sig),
            Err(CryptoError::InvalidSignature)
        ));

        // Tampered signature byte MUST fail.
        let mut tampered_sig = sig;
        tampered_sig[0] ^= 0x80;
        assert!(matches!(
            verify_ed25519(&vk, manifest, &tampered_sig),
            Err(CryptoError::InvalidSignature)
        ));

        // Wrong verifying key MUST fail.
        let (_, other_vk) = generate_ed25519_keypair();
        assert!(matches!(
            verify_ed25519(&other_vk, manifest, &sig),
            Err(CryptoError::InvalidSignature)
        ));
    }

    #[test]
    fn audit_chain_detects_tampering_and_canonicalizes_json() {
        let m1 = canonicalize_json(&serde_json::json!({"b": 2, "a": 1})).unwrap();
        let m1_reordered = canonicalize_json(&serde_json::json!({"a": 1, "b": 2})).unwrap();
        assert_eq!(m1, m1_reordered);
        assert_eq!(m1, r#"{"a":1,"b":2}"#);

        let h1 = compute_audit_entry_hash(
            AUDIT_GENESIS_PREV_HASH,
            "ten_1",
            1,
            "usr_1",
            "user",
            "campaign.created",
            "campaign",
            "cmp_1",
            &m1,
        );
        let h2 = compute_audit_entry_hash(
            &h1,
            "ten_1",
            2,
            "usr_1",
            "user",
            "outbox.approved",
            "outbox_message",
            "msg_1",
            r#"{"dwell_ms":4200}"#,
        );

        let mut chain = vec![
            AuditChainEntry {
                tenant_id: "ten_1".to_owned(),
                seq: 1,
                actor_id: "usr_1".to_owned(),
                principal_kind: "user".to_owned(),
                action: "campaign.created".to_owned(),
                target_type: "campaign".to_owned(),
                target_id: "cmp_1".to_owned(),
                canonical_meta_json: m1,
                prev_hash: AUDIT_GENESIS_PREV_HASH.to_owned(),
                entry_hash: h1,
            },
            AuditChainEntry {
                tenant_id: "ten_1".to_owned(),
                seq: 2,
                actor_id: "usr_1".to_owned(),
                principal_kind: "user".to_owned(),
                action: "outbox.approved".to_owned(),
                target_type: "outbox_message".to_owned(),
                target_id: "msg_1".to_owned(),
                canonical_meta_json: r#"{"dwell_ms":4200}"#.to_owned(),
                prev_hash: String::new(),
                entry_hash: h2,
            },
        ];
        chain[1].prev_hash = chain[0].entry_hash.clone();

        verify_audit_chain(&chain, AUDIT_GENESIS_PREV_HASH).unwrap();

        // Tampering with entry 1 metadata breaks verification at index 0.
        let mut tampered_meta = chain.clone();
        tampered_meta[0].canonical_meta_json = r#"{"a":9,"b":2}"#.to_owned();
        assert!(matches!(
            verify_audit_chain(&tampered_meta, AUDIT_GENESIS_PREV_HASH),
            Err(CryptoError::AuditChainBroken { index: 0, .. })
        ));

        // Replacing entry 1 hash without updating entry 2 prev_hash breaks at index 1.
        let mut broken_link = chain.clone();
        broken_link[1].prev_hash = "deadbeef".to_owned();
        assert!(matches!(
            verify_audit_chain(&broken_link, AUDIT_GENESIS_PREV_HASH),
            Err(CryptoError::AuditChainBroken { index: 1, .. })
        ));

        // Length-prefixing prevents field-boundary collisions.
        let c1 = compute_audit_entry_hash("p", "t", 1, "a", "user", "foo", "bar", "baz", "{}");
        let c2 = compute_audit_entry_hash("p", "t", 1, "a", "user", "fo", "obar", "baz", "{}");
        assert_ne!(c1, c2);
    }

    #[test]
    fn scrub_secrets_strips_all_token_classes_without_false_positives() {
        let log_line = concat!(
            "google=ya29.a0AfH6SMBx-123_abc.def ",
            "slack_bot=xoxb-1111111111-2222222222-AbCdEfGhIjKl ",
            "slack_user=xoxp-999-888-secret ",
            "slack_app=xoxa-2-abcdef ",
            "openai=sk-proj-AbCd1234567890 ",
            "rain=rain_live_99aabbccdd ",
            "elephant=elk_live_77889900 ",
            "jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfMSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c ",
            "auth=\"Authorization: Bearer my.secret-token_123/==\""
        );

        let scrubbed = scrub_secrets(log_line);

        for leaked in [
            "ya29.",
            "a0AfH6SMBx",
            "xoxb-",
            "xoxp-",
            "xoxa-",
            "sk-proj-",
            "rain_live_",
            "elk_live_",
            "eyJhbGci",
            "SflKxwRJSMe",
            "my.secret-token_123",
        ] {
            assert!(
                !scrubbed.contains(leaked),
                "scrubbed log still contained sensitive fragment {leaked}: {scrubbed}"
            );
        }

        assert!(scrubbed.contains("Bearer [REDACTED]"));
        assert!(scrubbed.contains("google=[REDACTED]"));
        assert!(scrubbed.contains("slack_bot=[REDACTED]"));
        assert!(scrubbed.contains("slack_user=[REDACTED]"));
        assert!(scrubbed.contains("slack_app=[REDACTED]"));
        assert!(scrubbed.contains("openai=[REDACTED]"));
        assert!(scrubbed.contains("rain=[REDACTED]"));
        assert!(scrubbed.contains("elephant=[REDACTED]"));
        assert!(scrubbed.contains("jwt=[REDACTED]"));

        // Non-secret text with similar substrings (word-boundary check) and UTF-8 must stay intact.
        let safe = "disk-usage task-runner heyJoe café 🚀 status=200";
        assert_eq!(scrub_secrets(safe), safe);
    }
}

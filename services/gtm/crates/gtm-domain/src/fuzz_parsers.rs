// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

//! `proptest` fuzz suite exercising all 6 untrusted external parser paths
//! plus core domain invariants to guarantee zero panics on arbitrary random UTF-8
//! and adversarial inputs.

use proptest::prelude::*;

use crate::classifier::{
    classify_reply_deterministic, detect_prompt_injection, fence_untrusted_text,
    strip_quoted_reply,
};
use crate::pacing::{evaluate_linkedin_response, midpoint_key};
use crate::types::{
    CustomPropKey, normalize_domain, normalize_email, normalize_linkedin_slug,
    parse_and_validate_view_query, parse_cal_webhook_payload, parse_skill_frontmatter,
    parse_slack_payload,
};

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    // 1. MIME / quoted-reply stripper + deterministic reply classifier + fencing
    #[test]
    fn fuzz_mime_quoted_reply_and_classifier_never_panics(
        raw in "\\PC{0,2048}",
        label in "\\PC{0,64}",
        nonce in "\\PC{0,64}",
    ) {
        let stripped = strip_quoted_reply(&raw);
        let _ = detect_prompt_injection(&raw);
        let cls = classify_reply_deterministic(&raw);
        prop_assert!((0.0..=1.0).contains(&cls.confidence));

        let fenced = fence_untrusted_text(&label, &nonce, &stripped);
        // Must contain exactly one closing `</untrusted_` tag (the authentic trailer).
        prop_assert_eq!(fenced.matches("</untrusted_").count(), 1);
    }

    // 2. Cal.diy webhook JSON parser
    #[test]
    fn fuzz_cal_webhook_parser_never_panics(raw in "\\PC{0,2048}") {
        let _ = parse_cal_webhook_payload(&raw);
    }

    // 3. Slack Events API & interactive form-encoded payload parser
    #[test]
    fn fuzz_slack_payload_parser_never_panics(raw in "\\PC{0,2048}") {
        let _ = parse_slack_payload(&raw);
        let form_wrapped = format!("payload={raw}");
        let _ = parse_slack_payload(&form_wrapped);
    }

    // 4. LinkedIn HTTP status + body restriction classifier
    #[test]
    fn fuzz_linkedin_response_classifier_never_panics(
        status in any::<u16>(),
        body in "\\PC{0,2048}",
    ) {
        let action = evaluate_linkedin_response(status, &body);
        if matches!(status, 429 | 999 | 403) {
            prop_assert!(action.quarantine);
            prop_assert_eq!(action.quarantine_hours, 72);
            prop_assert_eq!(action.step_back_cap_pct, 50);
        }
    }

    // 5. SKILL.md YAML-subset frontmatter parser
    #[test]
    fn fuzz_skill_frontmatter_parser_never_panics(raw in "\\PC{0,2048}") {
        let _ = parse_skill_frontmatter(&raw);
        let fenced_doc = format!("---\n{raw}\n---\nBody");
        let _ = parse_skill_frontmatter(&fenced_doc);
    }

    // 6. ViewQuery JSON parser + CustomPropKey SQL-injection guard
    #[test]
    fn fuzz_view_query_and_custom_prop_key_never_panics(raw in "\\PC{0,2048}") {
        let _ = parse_and_validate_view_query(&raw);
        if let Ok(valid_key) = CustomPropKey::new(raw) {
            let s = valid_key.as_str();
            prop_assert!(!s.is_empty() && s.len() <= 64);
            prop_assert!(s.as_bytes()[0].is_ascii_lowercase());
            prop_assert!(s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'));
        }
    }

    // Bonus invariant: Canonical normalizers never panic and are strictly idempotent
    #[test]
    fn fuzz_normalizers_idempotent_and_panic_free(raw in "\\PC{0,512}") {
        if let Some(email) = normalize_email(&raw) {
            prop_assert_eq!(normalize_email(&email), Some(email));
        }
        if let Some(domain) = normalize_domain(&raw) {
            prop_assert_eq!(normalize_domain(&domain), Some(domain));
        }
        if let Some(slug) = normalize_linkedin_slug(&raw) {
            prop_assert!(slug.starts_with("linkedin.com/in/"));
            prop_assert_eq!(normalize_linkedin_slug(&slug), Some(slug));
        }
    }

    // Bonus invariant: Kanban fractional indexing maintains strict byte ordering
    #[test]
    fn fuzz_midpoint_key_ordering(
        choices in prop::collection::vec(0u8..3u8, 1..40),
    ) {
        let mut keys = vec![midpoint_key(None, None)];
        for choice in choices {
            match choice {
                0 => {
                    let first = keys[0].clone();
                    let next = midpoint_key(None, Some(&first));
                    if first != "0" {
                        prop_assert!(next < first, "expected {next} < {first}");
                        keys.insert(0, next);
                    }
                }
                1 => {
                    let last = keys[keys.len() - 1].clone();
                    let next = midpoint_key(Some(&last), None);
                    prop_assert!(last < next, "expected {last} < {next}");
                    keys.push(next);
                }
                _ => {
                    if keys.len() >= 2 {
                        let mid_idx = keys.len() / 2;
                        let left = keys[mid_idx - 1].clone();
                        let right = keys[mid_idx].clone();
                        let inserted = midpoint_key(Some(&left), Some(&right));
                        prop_assert!(left < inserted && inserted < right,
                            "expected {left} < {inserted} < {right}");
                        keys.insert(mid_idx, inserted);
                    }
                }
            }
        }
        for pair in keys.windows(2) {
            prop_assert!(pair[0] < pair[1], "keys not strictly sorted: {:?}", keys);
        }
    }
}

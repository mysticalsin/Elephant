// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Bounded 48 KiB redacted run handoff brief builder for Elephant GTM.
//!
//! Produces deterministic, secret-scrubbed Markdown handoff briefs capped to
//! at most 30 recent steps, 1,200 characters per step summary, and a hard
//! `48 KiB` UTF-8 byte ceiling cleanly truncated on valid character boundaries.

use std::fmt::Write as _;
use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::ToSchema;

/// Hard maximum UTF-8 byte ceiling for a rendered handoff brief (`48 KiB`).
pub const MAX_HANDOFF_BYTES: usize = 48 * 1024;

/// Maximum number of most-recent steps retained in a handoff brief.
pub const MAX_HANDOFF_STEPS: usize = 30;

/// Maximum Unicode character length per individual step summary.
pub const MAX_STEP_CHARS: usize = 1_200;

const TRUNCATION_NOTICE: &str = "\n\n...[truncated to 48 KiB ceiling]\n";

/// Single execution step captured during an Elephant GTM agent run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HandoffStep {
    pub event_id: String,
    pub occurred_at: String,
    pub surface: String,
    pub action: String,
    pub summary: String,
}

/// Input parameters used to construct a redacted [`HandoffBrief`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HandoffBriefRequest {
    pub run_id: String,
    pub campaign_name: String,
    pub offer_summary: String,
    #[serde(default)]
    pub active_skills: Vec<String>,
    pub pending_approvals: usize,
    pub open_findings: usize,
    #[serde(default)]
    pub steps: Vec<HandoffStep>,
}

/// Deterministic, secret-redacted Markdown handoff brief strictly bounded to
/// [`MAX_HANDOFF_BYTES`] UTF-8 bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HandoffBrief {
    pub markdown: String,
    pub byte_len: usize,
    pub truncated: bool,
    pub included_steps: usize,
    pub omitted_steps: usize,
    pub trace_event_ids: Vec<String>,
    pub sha256: String,
}

struct RedactionPatterns {
    pem_block: Regex,
    basic_auth_url: Regex,
    bearer_token: Regex,
    api_keys_and_jwts: Regex,
    password_or_secret_kv: Regex,
}

impl RedactionPatterns {
    fn compile() -> Result<Self, regex::Error> {
        Ok(Self {
            pem_block: Regex::new(
                r"(?s)-----BEGIN [A-Z0-9 ]{2,40}-----.*?-----END [A-Z0-9 ]{2,40}-----",
            )?,
            basic_auth_url: Regex::new(r"(?i)(https?://)[^/\s:@]+:[^/\s:@]+@")?,
            bearer_token: Regex::new(
                r"(?i)(?:authorization\s*:\s*)?bearer\s+[A-Za-z0-9._~+/=-]{8,}",
            )?,
            api_keys_and_jwts: Regex::new(
                r"\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b",
            )?,
            password_or_secret_kv: Regex::new(
                r#"(?i)\b(?:password|passwd|pwd|api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|db[_-]?password|smtp[_-]?password|auth[_-]?token)\s*[:=]\s*['"]?[^\s'",;)}\]]{4,}['"]?"#,
            )?,
        })
    }
}

static REDACTION_PATTERNS: OnceLock<Option<RedactionPatterns>> = OnceLock::new();

fn redaction_patterns() -> Option<&'static RedactionPatterns> {
    REDACTION_PATTERNS
        .get_or_init(|| RedactionPatterns::compile().ok())
        .as_ref()
}

fn redact_secrets(raw: &str) -> String {
    let Some(patterns) = redaction_patterns() else {
        return "[REDACTED_UNAVAILABLE]".to_string();
    };
    let step1 = patterns
        .pem_block
        .replace_all(raw, "[REDACTED_PEM]");
    let step2 = patterns
        .basic_auth_url
        .replace_all(&step1, "${1}[REDACTED_CREDENTIALS]@");
    let step3 = patterns
        .bearer_token
        .replace_all(&step2, "[REDACTED_BEARER_TOKEN]");
    let step4 = patterns
        .api_keys_and_jwts
        .replace_all(&step3, "[REDACTED_API_KEY]");
    patterns
        .password_or_secret_kv
        .replace_all(&step4, "[REDACTED_SECRET]")
        .into_owned()
}

fn cap_chars(input: &str, max_chars: usize) -> (String, bool) {
    let mut chars = input.chars();
    let prefix: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        let mut capped: String = prefix
            .chars()
            .take(max_chars.saturating_sub(1))
            .collect();
        capped.push('…');
        (capped, true)
    } else {
        (prefix, false)
    }
}

fn truncate_utf8_bytes(input: &str, max_bytes: usize) -> &str {
    if input.len() <= max_bytes {
        return input;
    }
    let mut idx = max_bytes;
    while idx > 0 && !input.is_char_boundary(idx) {
        idx -= 1;
    }
    &input[..idx]
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn format_step_block(step_number: usize, step: &HandoffStep) -> (String, bool) {
    let redacted_surface = redact_secrets(step.surface.trim());
    let redacted_action = redact_secrets(step.action.trim());
    let redacted_summary = redact_secrets(step.summary.trim());
    let (capped_summary, step_truncated) = cap_chars(&redacted_summary, MAX_STEP_CHARS);

    let mut block = String::with_capacity(128 + capped_summary.len());
    let _ = writeln!(block, "### Step {step_number} (`{}`)", step.event_id.trim());
    let _ = writeln!(block, "- **Time:** {}", step.occurred_at.trim());
    let _ = writeln!(block, "- **Surface:** {redacted_surface}");
    let _ = writeln!(block, "- **Action:** {redacted_action}");
    let _ = writeln!(block, "- **Summary:** {capped_summary}\n");

    (block, step_truncated)
}

/// Builds a deterministic, secret-redacted Markdown handoff brief strictly
/// enforcing:
/// - At most the last [`MAX_HANDOFF_STEPS`] (30) steps
/// - At most [`MAX_STEP_CHARS`] (1,200) characters per step summary
/// - Secret redaction (bearer tokens, API keys/JWTs, PEM blocks, passwords,
///   basic-auth credentials)
/// - Hard `<= MAX_HANDOFF_BYTES` (48 KiB) UTF-8 byte ceiling with clean
///   character-boundary truncation
/// - Deterministic lowercase hex `SHA-256` digest over the final Markdown bytes.
pub fn build_redacted_handoff_brief(req: &HandoffBriefRequest) -> HandoffBrief {
    let total_steps = req.steps.len();
    let initial_omit = total_steps.saturating_sub(MAX_HANDOFF_STEPS);
    let candidate_steps = &req.steps[initial_omit..];

    let mut truncated = initial_omit > 0;

    let campaign_name = redact_secrets(req.campaign_name.trim());
    let offer_summary = redact_secrets(req.offer_summary.trim());
    let active_skills: Vec<String> = req
        .active_skills
        .iter()
        .map(|s| redact_secrets(s.trim()))
        .filter(|s| !s.is_empty())
        .collect();

    let skills_display = if active_skills.is_empty() {
        "none".to_string()
    } else {
        active_skills.join(", ")
    };

    let mut header = String::with_capacity(512 + campaign_name.len() + offer_summary.len());
    header.push_str("# Elephant GTM Run Handoff Brief\n\n");
    let _ = writeln!(header, "- **Run ID:** `{}`", req.run_id.trim());
    let _ = writeln!(header, "- **Campaign:** {campaign_name}");
    let _ = writeln!(header, "- **Pending Approvals:** {}", req.pending_approvals);
    let _ = writeln!(header, "- **Open Security Findings:** {}", req.open_findings);
    let _ = writeln!(header, "- **Active Skills:** {skills_display}\n");
    header.push_str("## Offer Summary\n\n");
    header.push_str(&offer_summary);
    header.push_str("\n\n## Recent Steps\n\n");

    // Pre-format the retained candidate steps so we can select the most recent
    // suffix that fits within the 48 KiB ceiling without splitting mid-step when
    // the header itself fits.
    let mut formatted_steps: Vec<(String, String)> = Vec::with_capacity(candidate_steps.len());
    for (offset, step) in candidate_steps.iter().enumerate() {
        let step_num = initial_omit + offset + 1;
        let (block, step_capped) = format_step_block(step_num, step);
        if step_capped {
            truncated = true;
        }
        formatted_steps.push((step.event_id.trim().to_string(), block));
    }

    let mut markdown = String::with_capacity(MAX_HANDOFF_BYTES.min(header.len() + 4096));
    let mut trace_event_ids = Vec::new();
    let mut included_steps = 0usize;

    if header.len() >= MAX_HANDOFF_BYTES {
        truncated = true;
        let budget = MAX_HANDOFF_BYTES.saturating_sub(TRUNCATION_NOTICE.len());
        markdown.push_str(truncate_utf8_bytes(&header, budget));
        markdown.push_str(TRUNCATION_NOTICE);
    } else {
        // Determine how many of the most-recent formatted steps fit cleanly
        // inside the remaining byte budget.
        let mut selected_rev: Vec<&(String, String)> = Vec::with_capacity(formatted_steps.len());
        let reserve_if_truncated = TRUNCATION_NOTICE.len();
        let mut used_bytes = header.len();

        for item in formatted_steps.iter().rev() {
            let candidate_bytes = used_bytes.saturating_add(item.1.len());
            // Keep enough room for the truncation notice if earlier steps will be omitted.
            let more_steps_remain = selected_rev.len() + 1 < total_steps;
            let effective_limit = if more_steps_remain {
                MAX_HANDOFF_BYTES.saturating_sub(reserve_if_truncated)
            } else {
                MAX_HANDOFF_BYTES
            };
            if candidate_bytes <= effective_limit {
                used_bytes = candidate_bytes;
                selected_rev.push(item);
            } else {
                truncated = true;
                break;
            }
        }

        selected_rev.reverse();
        markdown.push_str(&header);

        if selected_rev.is_empty() && !formatted_steps.is_empty() {
            // Even a single step exceeded the remaining budget: include a
            // cleanly UTF-8-truncated slice of the latest step so the brief
            // stays useful and strictly <= 48 KiB.
            if let Some((event_id, block)) = formatted_steps.last() {
                truncated = true;
                let remaining = MAX_HANDOFF_BYTES
                    .saturating_sub(markdown.len())
                    .saturating_sub(TRUNCATION_NOTICE.len());
                markdown.push_str(truncate_utf8_bytes(block, remaining));
                markdown.push_str(TRUNCATION_NOTICE);
                if !event_id.is_empty() {
                    trace_event_ids.push(event_id.clone());
                }
                included_steps = 1;
            }
        } else {
            for (event_id, block) in selected_rev {
                markdown.push_str(block);
                if !event_id.is_empty() {
                    trace_event_ids.push(event_id.clone());
                }
                included_steps += 1;
            }
            if included_steps < total_steps && markdown.len() + TRUNCATION_NOTICE.len() <= MAX_HANDOFF_BYTES {
                truncated = true;
                markdown.push_str(TRUNCATION_NOTICE);
            }
        }

        // Final defensive hard ceiling guard on UTF-8 char boundary
        if markdown.len() > MAX_HANDOFF_BYTES {
            truncated = true;
            let budget = MAX_HANDOFF_BYTES.saturating_sub(TRUNCATION_NOTICE.len());
            let mut bounded = truncate_utf8_bytes(&markdown, budget).to_string();
            bounded.push_str(TRUNCATION_NOTICE);
            markdown = bounded;
        }
    }

    let byte_len = markdown.len();
    let omitted_steps = total_steps.saturating_sub(included_steps);
    let sha256 = sha256_hex(markdown.as_bytes());

    HandoffBrief {
        markdown,
        byte_len,
        truncated,
        included_steps,
        omitted_steps,
        trace_event_ids,
        sha256,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_step(idx: usize, summary: &str) -> HandoffStep {
        HandoffStep {
            event_id: format!("ev-{idx:03}"),
            occurred_at: format!("2026-12-08T10:{:02}:00Z", idx % 60),
            surface: "elephant_chat".to_string(),
            action: "draft.generated".to_string(),
            summary: summary.to_string(),
        }
    }

    #[test]
    fn redaction_patterns_compile_cleanly() {
        assert!(redaction_patterns().is_some());
    }

    #[test]
    fn enforces_48kib_ceiling_under_huge_ascii_and_multibyte_inputs() {
        // 1. Huge offer summary (> 100 KiB of 4-byte emoji characters)
        let huge_offer = "\u{1F418}".repeat(30_000); // 120,000 bytes
        let req_huge_offer = HandoffBriefRequest {
            run_id: "run-huge-offer".to_string(),
            campaign_name: "Enterprise Q4".to_string(),
            offer_summary: huge_offer,
            active_skills: vec!["rain.elephant.concise-email-framework".to_string()],
            pending_approvals: 4,
            open_findings: 0,
            steps: vec![make_step(1, "Drafted email")],
        };
        let brief = build_redacted_handoff_brief(&req_huge_offer);
        assert!(brief.byte_len <= MAX_HANDOFF_BYTES);
        assert_eq!(brief.byte_len, brief.markdown.len());
        assert!(brief.truncated);

        // 2. 30 steps each containing 1,200 multi-byte characters (~144 KiB raw)
        let multibyte_summary = "日本語テスト🚀".repeat(400);
        let steps: Vec<HandoffStep> = (1..=45)
            .map(|i| make_step(i, &multibyte_summary))
            .collect();
        let req_huge_steps = HandoffBriefRequest {
            run_id: "run-huge-steps".to_string(),
            campaign_name: "APAC Enterprise".to_string(),
            offer_summary: "Concise security automation offer.".to_string(),
            active_skills: vec!["rain.elephant.icp-offer-positioning".to_string()],
            pending_approvals: 2,
            open_findings: 1,
            steps,
        };
        let brief2 = build_redacted_handoff_brief(&req_huge_steps);
        assert!(brief2.byte_len <= MAX_HANDOFF_BYTES);
        assert_eq!(brief2.byte_len, brief2.markdown.len());
        assert!(brief2.truncated);
        assert!(brief2.included_steps <= MAX_HANDOFF_STEPS);
        assert_eq!(brief2.included_steps + brief2.omitted_steps, 45);
    }

    #[test]
    fn caps_steps_to_last_30_and_step_summaries_to_1200_chars() {
        let long_summary = "A".repeat(2_500);
        let steps: Vec<HandoffStep> = (1..=42)
            .map(|i| make_step(i, &long_summary))
            .collect();
        let req = HandoffBriefRequest {
            run_id: "run-step-cap".to_string(),
            campaign_name: "Fintech Outbound".to_string(),
            offer_summary: "Automated vendor security triage.".to_string(),
            active_skills: vec!["rain.elephant.concise-email-framework".to_string()],
            pending_approvals: 3,
            open_findings: 0,
            steps,
        };

        let brief = build_redacted_handoff_brief(&req);
        assert_eq!(brief.included_steps, MAX_HANDOFF_STEPS);
        assert_eq!(brief.omitted_steps, 12);
        assert!(brief.truncated);
        assert!(brief.byte_len <= MAX_HANDOFF_BYTES);
        assert_eq!(brief.trace_event_ids.len(), MAX_HANDOFF_STEPS);
        // Kept the LAST 30 steps: ev-013 ..= ev-042
        assert_eq!(brief.trace_event_ids.first().map(String::as_str), Some("ev-013"));
        assert_eq!(brief.trace_event_ids.last().map(String::as_str), Some("ev-042"));

        // Verify per-step summary did not exceed 1,200 chars
        for line in brief.markdown.lines() {
            if let Some(summary_val) = line.strip_prefix("- **Summary:** ") {
                assert!(
                    summary_val.chars().count() <= MAX_STEP_CHARS,
                    "step summary exceeded {} chars: {}",
                    MAX_STEP_CHARS,
                    summary_val.chars().count()
                );
            }
        }
    }

    #[test]
    fn scrubs_bearer_tokens_api_keys_pem_blocks_and_passwords() {
        let secret_summary = concat!(
            "Called gateway with Authorization: Bearer superSecretToken1234567890.\n",
            "Used key sk-proj-AbCdEf1234567890XyZ and ghp_AbCdEf12345678901234567890.\n",
            "Fallback smtp_password=MySmtpSecret!99 and https://svc:topsecret@mail.internal/send.\n",
            "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF\n-----END PRIVATE KEY-----"
        );
        let req = HandoffBriefRequest {
            run_id: "run-secrets".to_string(),
            campaign_name: "EU Compliance (Bearer topSecretCampaignToken999)".to_string(),
            offer_summary: "Offer with db_password=SuperSecretDbPass42 removed.".to_string(),
            active_skills: vec!["rain.elephant.eu-enterprise-compliance-gtm".to_string()],
            pending_approvals: 1,
            open_findings: 2,
            steps: vec![make_step(1, secret_summary)],
        };

        let brief = build_redacted_handoff_brief(&req);
        assert!(!brief.markdown.contains("superSecretToken1234567890"));
        assert!(!brief.markdown.contains("topSecretCampaignToken999"));
        assert!(!brief.markdown.contains("sk-proj-"));
        assert!(!brief.markdown.contains("ghp_AbCdEf"));
        assert!(!brief.markdown.contains("MySmtpSecret!99"));
        assert!(!brief.markdown.contains("SuperSecretDbPass42"));
        assert!(!brief.markdown.contains("svc:topsecret@"));
        assert!(!brief.markdown.contains("MIIEvQIBADANBgkqhkiG9w0BAQEF"));

        assert!(brief.markdown.contains("[REDACTED_BEARER_TOKEN]"));
        assert!(brief.markdown.contains("[REDACTED_API_KEY]"));
        assert!(brief.markdown.contains("[REDACTED_SECRET]"));
        assert!(brief.markdown.contains("[REDACTED_PEM]"));
        assert!(brief.markdown.contains("[REDACTED_CREDENTIALS]@"));
    }

    #[test]
    fn produces_deterministic_sha256_matching_markdown_bytes() {
        let req = HandoffBriefRequest {
            run_id: "run-det-01".to_string(),
            campaign_name: "DACH CISO Wave 1".to_string(),
            offer_summary: "Cut vendor audit review latency by 60%.".to_string(),
            active_skills: vec![
                "rain.elephant.concise-email-framework".to_string(),
                "rain.elephant.eu-enterprise-compliance-gtm".to_string(),
            ],
            pending_approvals: 5,
            open_findings: 0,
            steps: vec![
                make_step(1, "Researched NordicPay AB public SOC 2 filing."),
                make_step(2, "Drafted 72-word plain-text email awaiting human approval."),
            ],
        };

        let first = build_redacted_handoff_brief(&req);
        let second = build_redacted_handoff_brief(&req);
        assert_eq!(first, second);
        assert!(!first.truncated);
        assert_eq!(first.included_steps, 2);
        assert_eq!(first.omitted_steps, 0);
        assert_eq!(first.sha256.len(), 64);
        assert_eq!(first.sha256, sha256_hex(first.markdown.as_bytes()));
    }
}

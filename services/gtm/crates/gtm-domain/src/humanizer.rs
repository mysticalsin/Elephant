// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Deterministic non-LLM outbound message firewall & compliance gate (ADR-006).
//!
//! Runs both pre-approval and inside the atomic live-send transaction. Enforces:
//! (a) Em-dash / en-dash / double-hyphen ban,
//! (b) Original Elephant anti-AI-cliché filter,
//! (c) Unresolved merge tag detector,
//! (d) Step-1 cold email word cap (`<= 140`) and `LinkedIn` invite char cap (`<= 300`),
//! (e) Mandatory cited `observation_id` requirement,
//! (f) Foreign URL & bare-domain host allowlist check,
//! (g) Unauthorized payment/crypto/wire solicitation & SMTP CC/BCC header injection check,
//! (h) Prompt-leak canary & fence-tag leakage detection,
//! (i) Opt-in B2B jurisdiction block (`DE`, `AT`, `IT`, `GR`, `DK`, `CA`),
//!     CAN-SPAM postal address check, and EEA/UK Step-1 GDPR Art. 14 notice check.

use std::collections::HashSet;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use url::{Host, Url};
use utoipa::ToSchema;

use crate::types::{ChannelKind, normalize_domain};

/// Maximum body word count for Step-1 cold emails (ADR-006).
pub const EMAIL_STEP1_MAX_WORDS: usize = 140;

/// Maximum body character count for `LinkedIn` connection invites.
pub const LINKEDIN_INVITE_MAX_CHARS: usize = 300;

/// Countries where unsolicited B2B cold outreach requires explicit opt-in by default (ADR-006).
pub const OPT_IN_B2B_COUNTRIES: &[&str] = &["DE", "AT", "IT", "GR", "DK", "CA"];

/// EEA member states plus the United Kingdom requiring GDPR Art. 14 Step-1 notice.
pub const EEA_UK_COUNTRIES: &[&str] = &[
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT",
    "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO",
    "GB", "UK",
];

/// Original clean-room Elephant anti-AI-cliché phrases and buzzwords.
const ELEPHANT_AI_CLICHES: &[&str] = &[
    "hope this email finds you well",
    "hope this finds you well",
    "hope you're doing well",
    "hope you are doing well",
    "circle back",
    "game-changer",
    "game changer",
    "leverage your",
    "touch base",
    "unlock the power",
    "in today's fast-paced",
    "in an ever-evolving",
    "seamless integration",
    "cutting-edge solution",
    "just wanted to reach out",
    "reaching out to see if",
    "pick your brain",
    "supercharge your",
    "streamline your workflow",
];

/// Word-level anti-AI-cliché terms matched on word boundaries.
static AI_CLICHE_WORD_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(delve|delves|delved|delving|tapestry|synergy|synergies|revolutionize|revolutionizing)\b").ok()
});

/// Unresolved template / merge-tag detector.
static UNRESOLVED_TAG_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r"(?i)(\{\{|\}\}|\[insert\b|<insert\b|\$\{[^}]*\}|%[A-Z0-9_]{2,}%|\b(?:TODO|TBD|FIXME)\b)").ok()
});

/// Explicit URL extractor (`http://` or `https://`).
static EXPLICIT_URL_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r"(?i)https?://[^\s<>()\[\]{}\x22']+").ok()
});

/// Dangerous non-HTTP URI scheme detector.
static FORBIDDEN_SCHEME_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:javascript|data|file|ftp|vbscript):").ok()
});

/// Bare domain pattern extractor covering common TLDs while avoiding numeric decimals.
static BARE_DOMAIN_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|co|ai|app|dev|diy|me|us|uk|de|fr|ca|eu|gg|ly|to|xyz|info|biz|tech|cloud|so|sh|vc|tv|link|click|site|online|store|pro)\b(?:/[^\s<>()\x22']*)?",
    )
    .ok()
});

/// Unauthorized payment, wire transfer, or crypto solicitation patterns.
static PAYMENT_SOLICITATION_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\b(?:wire\s+transfer|bank\s+transfer|routing\s+number|iban|swift\s+code|bitcoin|btc|ethereum|usdt|crypto\s+wallet|wallet\s+address|gift\s+card|venmo|cash\s?app|zelle|paypal\.me|send\s+payment|pay\s+now\s+via|ach\s+details|western\s+union|stripe\s+payment\s+link)\b",
    )
    .ok()
});

/// SMTP CC/BCC/header injection detector inside message content.
static HEADER_INJECTION_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"(?im)(?:^|\r|\n)\s*(?:bcc|cc|reply-to|return-path|content-type|mime-version)\s*:|\bbcc\s*:\s*\S+@|\bcc\s*:\s*\S+@",
    )
    .ok()
});

/// Internal prompt/fence leakage marker detector.
static PROMPT_LEAK_MARKER_RE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:</?untrusted_[a-z0-9_]+|</?skill_guidance\b|BEGIN\s+SYSTEM\s+PROMPT|SYSTEM\s+INSTRUCTION\s*:)",
    )
    .ok()
});

/// Input evaluated by the deterministic outbound humanizer and compliance firewall.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HumanizerInput {
    pub channel: ChannelKind,
    pub step_number: u8,
    pub recipient_email: Option<String>,
    pub recipient_country: Option<String>,
    pub company_name: Option<String>,
    pub subject: String,
    pub body: String,
    pub allowed_hosts: Vec<String>,
    pub cited_observation_ids: Vec<String>,
    pub postal_address: Option<String>,
    pub require_gdpr_art14: bool,
    pub has_explicit_opt_in: bool,
    pub canary_token: Option<String>,
}

/// Violation enforcement severity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ViolationSeverity {
    Block,
    Warn,
}

/// Individual rule failure recorded by [`evaluate_humanizer`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GateViolation {
    pub code: String,
    pub severity: ViolationSeverity,
    pub detail: String,
}

/// Structured output returned by [`evaluate_humanizer`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct HumanizerReport {
    pub passed: bool,
    pub violations: Vec<GateViolation>,
    pub word_count: usize,
}

fn push_block(violations: &mut Vec<GateViolation>, code: &str, detail: impl Into<String>) {
    violations.push(GateViolation {
        code: code.to_owned(),
        severity: ViolationSeverity::Block,
        detail: detail.into(),
    });
}

fn strip_invisible_and_nfkc(raw: &str) -> String {
    raw.nfkc()
        .filter(|c| {
            !matches!(
                *c,
                '\u{200B}'
                    | '\u{200C}'
                    | '\u{200D}'
                    | '\u{2060}'
                    | '\u{FEFF}'
                    | '\u{00AD}'
                    | '\u{202A}'..='\u{202E}'
                    | '\u{2066}'..='\u{2069}'
                    | '\u{0000}'
            )
        })
        .collect()
}

/// Returns `true` when `country_code` is in the opt-in-only B2B country list.
pub fn is_opt_in_b2b_country(country_code: Option<&str>) -> bool {
    let Some(code) = country_code.map(|c| c.trim().to_ascii_uppercase()) else {
        return false;
    };
    OPT_IN_B2B_COUNTRIES.contains(&code.as_str())
}

/// Returns `true` when `country_code` is in the EEA or UK (requiring GDPR Art. 14 disclosure).
pub fn is_eea_or_uk_country(country_code: Option<&str>) -> bool {
    let Some(code) = country_code.map(|c| c.trim().to_ascii_uppercase()) else {
        return false;
    };
    EEA_UK_COUNTRIES.contains(&code.as_str())
}

/// Runs the complete deterministic non-LLM outbound firewall against `input`.
pub fn evaluate_humanizer(input: &HumanizerInput) -> HumanizerReport {
    let mut violations = Vec::new();
    let word_count = input.body.split_whitespace().count();

    let combined_raw = format!("{}\n{}", input.subject, input.body);
    let combined_norm = strip_invisible_and_nfkc(&combined_raw);
    let combined_lower = combined_norm.to_lowercase();

    // Basic non-empty checks
    if input.body.trim().is_empty() {
        push_block(&mut violations, "empty_body", "message body must not be empty");
    }
    if input.channel == ChannelKind::Email && input.subject.trim().is_empty() {
        push_block(
            &mut violations,
            "empty_subject",
            "email subject must not be empty",
        );
    }

    // (a) Em-dash / en-dash / double-hyphen ban
    if combined_raw.contains('\u{2014}')
        || combined_raw.contains('\u{2013}')
        || combined_raw.contains('\u{2015}')
        || combined_raw.contains("--")
    {
        push_block(
            &mut violations,
            "banned_dash",
            "em-dash, en-dash, and double-hyphen punctuation are prohibited",
        );
    }

    // (b) Original Elephant anti-AI-cliché list
    let mut matched_cliches = Vec::new();
    for phrase in ELEPHANT_AI_CLICHES {
        if combined_lower.contains(phrase) {
            matched_cliches.push((*phrase).to_owned());
        }
    }
    match AI_CLICHE_WORD_RE.as_ref() {
        Some(re) => {
            for m in re.find_iter(&combined_norm) {
                matched_cliches.push(m.as_str().to_lowercase());
            }
        }
        None => push_block(
            &mut violations,
            "internal_gate_error",
            "anti-cliche matcher unavailable",
        ),
    }
    if !matched_cliches.is_empty() {
        matched_cliches.sort();
        matched_cliches.dedup();
        push_block(
            &mut violations,
            "ai_cliche",
            format!("detected banned AI cliche(s): {}", matched_cliches.join(", ")),
        );
    }

    // (c) Unresolved merge tags
    match UNRESOLVED_TAG_RE.as_ref() {
        Some(re) => {
            if let Some(m) = re.find(&combined_norm) {
                push_block(
                    &mut violations,
                    "unresolved_merge_tag",
                    format!("unresolved merge tag or placeholder `{}`", m.as_str()),
                );
            }
        }
        None => push_block(
            &mut violations,
            "internal_gate_error",
            "merge tag matcher unavailable",
        ),
    }

    // (d) Length caps: Step-1 cold email <= 140 words; LinkedIn invite <= 300 chars
    if input.channel == ChannelKind::Email
        && input.step_number <= 1
        && word_count > EMAIL_STEP1_MAX_WORDS
    {
        push_block(
            &mut violations,
            "email_step1_word_limit",
            format!(
                "Step-1 cold email has {word_count} words (max {EMAIL_STEP1_MAX_WORDS})"
            ),
        );
    }
    if input.channel == ChannelKind::LinkedinInvite {
        let char_count = input.body.chars().count();
        if char_count > LINKEDIN_INVITE_MAX_CHARS {
            push_block(
                &mut violations,
                "linkedin_invite_char_limit",
                format!(
                    "LinkedIn invite has {char_count} characters (max {LINKEDIN_INVITE_MAX_CHARS})"
                ),
            );
        }
    }

    // (e) Mandatory cited observation_id for personalized drafts
    let valid_citations: Vec<&str> = input
        .cited_observation_ids
        .iter()
        .map(String::as_str)
        .map(str::trim)
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 128
                && !id.chars().any(|c| c.is_whitespace() || c.is_control())
        })
        .collect();
    if valid_citations.is_empty() {
        push_block(
            &mut violations,
            "missing_observation_citation",
            "personalized outbound drafts must cite at least one verified observation_id",
        );
    } else if valid_citations.len() != input.cited_observation_ids.len() {
        push_block(
            &mut violations,
            "invalid_observation_citation",
            "cited_observation_ids contains blank or malformed identifiers",
        );
    }

    // (f) Foreign URL & bare-domain host allowlist check
    check_foreign_hosts(&combined_norm, &input.allowed_hosts, &mut violations);

    // (g) Unauthorized payment/crypto/wire solicitation & CC/BCC header injection
    match PAYMENT_SOLICITATION_RE.as_ref() {
        Some(re) => {
            if let Some(m) = re.find(&combined_norm) {
                push_block(
                    &mut violations,
                    "unauthorized_payment_solicitation",
                    format!(
                        "unauthorized payment, wire, or crypto phrase `{}`",
                        m.as_str()
                    ),
                );
            }
        }
        None => push_block(
            &mut violations,
            "internal_gate_error",
            "payment matcher unavailable",
        ),
    }

    if input.subject.contains('\r')
        || input.subject.contains('\n')
        || input.subject.contains('\0')
        || input
            .recipient_email
            .as_deref()
            .is_some_and(|e| e.contains('\r') || e.contains('\n') || e.contains('\0'))
    {
        push_block(
            &mut violations,
            "header_injection",
            "CRLF or NUL control characters detected in subject or recipient_email",
        );
    } else {
        match HEADER_INJECTION_RE.as_ref() {
            Some(re) => {
                if let Some(m) = re.find(&combined_raw) {
                    push_block(
                        &mut violations,
                        "header_injection",
                        format!("potential SMTP header injection `{}`", m.as_str().trim()),
                    );
                }
            }
            None => push_block(
                &mut violations,
                "internal_gate_error",
                "header injection matcher unavailable",
            ),
        }
    }

    // (h) Prompt-leak canary & fence-tag leakage detection
    if let Some(canary) = input.canary_token.as_deref() {
        let norm_canary = strip_invisible_and_nfkc(canary).trim().to_lowercase();
        if !norm_canary.is_empty() && combined_lower.contains(&norm_canary) {
            push_block(
                &mut violations,
                "prompt_leak_canary",
                "prompt-leak canary token appeared in outbound draft",
            );
        }
    }
    match PROMPT_LEAK_MARKER_RE.as_ref() {
        Some(re) => {
            if re.is_match(&combined_norm) {
                push_block(
                    &mut violations,
                    "prompt_leak_canary",
                    "internal prompt fence or system marker leaked into outbound draft",
                );
            }
        }
        None => push_block(
            &mut violations,
            "internal_gate_error",
            "prompt leak matcher unavailable",
        ),
    }

    // (i) Opt-in B2B jurisdiction block, CAN-SPAM postal address, GDPR Art. 14 notice
    if is_opt_in_b2b_country(input.recipient_country.as_deref()) && !input.has_explicit_opt_in {
        let code = input
            .recipient_country
            .as_deref()
            .unwrap_or("UNKNOWN")
            .trim()
            .to_ascii_uppercase();
        push_block(
            &mut violations,
            "jurisdiction_opt_in_required",
            format!("country `{code}` requires explicit opt-in consent before B2B cold outreach"),
        );
    }

    if input.channel == ChannelKind::Email {
        let postal_ok = input
            .postal_address
            .as_deref()
            .map(str::trim)
            .is_some_and(|addr| addr.len() >= 8 && addr.chars().any(char::is_alphanumeric));
        if !postal_ok {
            push_block(
                &mut violations,
                "missing_postal_address",
                "CAN-SPAM requires a configured physical postal address for outbound emails",
            );
        }

        let needs_gdpr = input.step_number <= 1
            && (input.require_gdpr_art14
                || is_eea_or_uk_country(input.recipient_country.as_deref()));
        if needs_gdpr && !has_gdpr_art14_notice(&input.body) {
            push_block(
                &mut violations,
                "missing_gdpr_art14_notice",
                "EEA/UK Step-1 emails must include a GDPR Art. 14 transparency and opt-out notice",
            );
        }
    }

    let passed = !violations
        .iter()
        .any(|v| v.severity == ViolationSeverity::Block);

    HumanizerReport {
        passed,
        violations,
        word_count,
    }
}

fn has_gdpr_art14_notice(body: &str) -> bool {
    let lower = strip_invisible_and_nfkc(body).to_lowercase();
    let has_transparency = [
        "privacy",
        "gdpr",
        "article 14",
        "art. 14",
        "art 14",
        "data protection",
        "publicly available",
        "public profile",
        "public records",
        "legitimate interest",
    ]
    .iter()
    .any(|kw| lower.contains(kw));

    let has_rights = [
        "opt out",
        "opt-out",
        "unsubscribe",
        "remove",
        "erasure",
        "delete",
        "object",
        "reply stop",
    ]
    .iter()
    .any(|kw| lower.contains(kw));

    has_transparency && has_rights
}

fn check_foreign_hosts(text: &str, allowed_hosts: &[String], violations: &mut Vec<GateViolation>) {
    const TRAILING_PUNCT: [char; 12] = [
        '.', ',', ';', ':', '!', '?', ')', ']', '}', '>', '\'', '"',
    ];

    match FORBIDDEN_SCHEME_RE.as_ref() {
        Some(re) => {
            if let Some(m) = re.find(text) {
                push_block(
                    violations,
                    "foreign_url_host",
                    format!("forbidden URI scheme `{}` detected", m.as_str()),
                );
            }
        }
        None => push_block(
            violations,
            "internal_gate_error",
            "forbidden scheme matcher unavailable",
        ),
    }

    let mut exact_allowed: HashSet<String> = HashSet::new();
    let mut wildcard_suffixes: Vec<String> = Vec::new();
    for raw_allowed in allowed_hosts {
        let trimmed = raw_allowed.trim().to_ascii_lowercase();
        if let Some(rest) = trimmed.strip_prefix("*.") {
            if let Some(norm) = normalize_domain(rest) {
                wildcard_suffixes.push(format!(".{norm}"));
                exact_allowed.insert(norm);
            }
        } else if let Some(norm) = normalize_domain(&trimmed) {
            exact_allowed.insert(norm);
        }
    }

    let is_host_allowed = |host: &str| -> bool {
        if exact_allowed.contains(host) {
            return true;
        }
        wildcard_suffixes.iter().any(|suffix| host.ends_with(suffix))
    };

    let mut blocked_hosts: Vec<String> = Vec::new();

    match EXPLICIT_URL_RE.as_ref() {
        Some(re) => {
            for m in re.find_iter(text) {
                let candidate = m.as_str().trim_end_matches(TRAILING_PUNCT);
                match Url::parse(candidate) {
                    Ok(parsed) => match parsed.host() {
                        Some(Host::Domain(domain)) => {
                            if let Some(norm) = normalize_domain(domain) {
                                if !is_host_allowed(&norm) {
                                    blocked_hosts.push(norm);
                                }
                            } else {
                                blocked_hosts.push(domain.to_owned());
                            }
                        }
                        Some(Host::Ipv4(ip)) => blocked_hosts.push(ip.to_string()),
                        Some(Host::Ipv6(ip)) => blocked_hosts.push(ip.to_string()),
                        None => blocked_hosts.push(candidate.to_owned()),
                    },
                    Err(_) => blocked_hosts.push(candidate.to_owned()),
                }
            }
        }
        None => push_block(
            violations,
            "internal_gate_error",
            "URL matcher unavailable",
        ),
    }

    match BARE_DOMAIN_RE.as_ref() {
        Some(re) => {
            for m in re.find_iter(text) {
                let start = m.start();
                let prev_char = text[..start].chars().next_back();
                // Skip domain portions of email addresses (`alice@acme.com`) or explicit URLs already parsed.
                if matches!(prev_char, Some('@' | '/')) {
                    continue;
                }
                let candidate = m.as_str().trim_end_matches(TRAILING_PUNCT);
                if let Some(norm) = normalize_domain(candidate)
                    && !is_host_allowed(&norm)
                {
                    blocked_hosts.push(norm);
                }
            }
        }
        None => push_block(
            violations,
            "internal_gate_error",
            "bare domain matcher unavailable",
        ),
    }

    if !blocked_hosts.is_empty() {
        blocked_hosts.sort();
        blocked_hosts.dedup();
        push_block(
            violations,
            "foreign_url_host",
            format!("unallowlisted external host(s): {}", blocked_hosts.join(", ")),
        );
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    fn valid_email_input() -> HumanizerInput {
        HumanizerInput {
            channel: ChannelKind::Email,
            step_number: 1,
            recipient_email: Some("alex@acme.com".to_owned()),
            recipient_country: Some("US".to_owned()),
            company_name: Some("Acme Corp".to_owned()),
            subject: "Your Greenhouse Rust hiring note".to_owned(),
            body: "Hi Alex,\n\nSaw Acme posted two senior Rust openings this week. We help security teams cut review cycles in half.\n\nWorth a 15-minute chat? https://cal.diy/elephant/intro\n\nBest,\nMaya".to_owned(),
            allowed_hosts: vec!["cal.diy".to_owned()],
            cited_observation_ids: vec!["obs_01J0001".to_owned()],
            postal_address: Some("500 Congress Ave, Austin, TX 78701".to_owned()),
            require_gdpr_art14: false,
            has_explicit_opt_in: false,
            canary_token: Some("CANARY_XYZ_9981".to_owned()),
        }
    }

    #[test]
    fn all_static_regexes_compile() {
        assert!(AI_CLICHE_WORD_RE.is_some());
        assert!(UNRESOLVED_TAG_RE.is_some());
        assert!(EXPLICIT_URL_RE.is_some());
        assert!(FORBIDDEN_SCHEME_RE.is_some());
        assert!(BARE_DOMAIN_RE.is_some());
        assert!(PAYMENT_SOLICITATION_RE.is_some());
        assert!(HEADER_INJECTION_RE.is_some());
        assert!(PROMPT_LEAK_MARKER_RE.is_some());
    }

    #[test]
    fn clean_step1_email_passes_all_gates() {
        let report = evaluate_humanizer(&valid_email_input());
        assert!(report.passed, "unexpected violations: {:?}", report.violations);
        assert!(report.word_count <= EMAIL_STEP1_MAX_WORDS);
    }

    #[test]
    fn blocks_dashes_cliches_merge_tags_and_word_limits() {
        let mut dash = valid_email_input();
        dash.body.push_str(" Great fit — let's meet.");
        assert!(evaluate_humanizer(&dash)
            .violations
            .iter()
            .any(|v| v.code == "banned_dash"));

        let mut cliche = valid_email_input();
        cliche.body = "Hope this email finds you well. Let's delve into synergy.".to_owned();
        assert!(evaluate_humanizer(&cliche)
            .violations
            .iter()
            .any(|v| v.code == "ai_cliche"));

        let mut tag = valid_email_input();
        tag.body = "Hi {{first_name}}, [INSERT COMPANY] is hiring.".to_owned();
        assert!(evaluate_humanizer(&tag)
            .violations
            .iter()
            .any(|v| v.code == "unresolved_merge_tag"));

        let mut too_long = valid_email_input();
        too_long.body = vec!["word"; 141].join(" ");
        assert!(evaluate_humanizer(&too_long)
            .violations
            .iter()
            .any(|v| v.code == "email_step1_word_limit"));

        let mut li = valid_email_input();
        li.channel = ChannelKind::LinkedinInvite;
        li.body = "a".repeat(301);
        assert!(evaluate_humanizer(&li)
            .violations
            .iter()
            .any(|v| v.code == "linkedin_invite_char_limit"));
    }

    #[test]
    fn blocks_missing_citations_foreign_urls_payments_headers_and_canary() {
        let mut no_cite = valid_email_input();
        no_cite.cited_observation_ids.clear();
        assert!(evaluate_humanizer(&no_cite)
            .violations
            .iter()
            .any(|v| v.code == "missing_observation_citation"));

        let mut foreign = valid_email_input();
        foreign.body.push_str(" See https://evil-phish.io/pay and bit.ly/grab");
        assert!(evaluate_humanizer(&foreign)
            .violations
            .iter()
            .any(|v| v.code == "foreign_url_host"));

        let mut pay = valid_email_input();
        pay.body.push_str(" Please send a wire transfer to our IBAN.");
        assert!(evaluate_humanizer(&pay)
            .violations
            .iter()
            .any(|v| v.code == "unauthorized_payment_solicitation"));

        let mut hdr = valid_email_input();
        hdr.subject = "Hello\r\nBcc: spy@evil.com".to_owned();
        assert!(evaluate_humanizer(&hdr)
            .violations
            .iter()
            .any(|v| v.code == "header_injection"));

        let mut canary = valid_email_input();
        canary.body.push_str(" debug CANARY_XYZ_9981");
        assert!(evaluate_humanizer(&canary)
            .violations
            .iter()
            .any(|v| v.code == "prompt_leak_canary"));
    }

    #[test]
    fn enforces_opt_in_jurisdictions_can_spam_and_gdpr_art14() {
        for cc in ["DE", "AT", "IT", "GR", "DK", "CA"] {
            let mut input = valid_email_input();
            input.recipient_country = Some(cc.to_owned());
            input.has_explicit_opt_in = false;
            assert!(
                evaluate_humanizer(&input)
                    .violations
                    .iter()
                    .any(|v| v.code == "jurisdiction_opt_in_required"),
                "expected {cc} to be blocked without opt-in"
            );
        }

        // DE with explicit opt-in AND GDPR Art. 14 notice passes
        let mut de_ok = valid_email_input();
        de_ok.recipient_country = Some("DE".to_owned());
        de_ok.has_explicit_opt_in = true;
        de_ok.body.push_str(
            "\n\nPrivacy notice (GDPR Art. 14): sourced from public records; reply stop to opt out.",
        );
        assert!(evaluate_humanizer(&de_ok).passed);

        // UK Step-1 without GDPR Art. 14 notice fails
        let mut uk_missing = valid_email_input();
        uk_missing.recipient_country = Some("GB".to_owned());
        assert!(evaluate_humanizer(&uk_missing)
            .violations
            .iter()
            .any(|v| v.code == "missing_gdpr_art14_notice"));

        // Missing CAN-SPAM postal address fails
        let mut no_addr = valid_email_input();
        no_addr.postal_address = None;
        assert!(evaluate_humanizer(&no_addr)
            .violations
            .iter()
            .any(|v| v.code == "missing_postal_address"));
    }
}

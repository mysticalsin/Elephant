// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Pure deterministic email deliverability health evaluator (`MX`, `SPF`, `DMARC`, `DKIM`, `RDAP`, `RBL`).

use std::net::Ipv4Addr;

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// RFC 7208 maximum permitted DNS-querying mechanisms/modifiers in an SPF record.
pub const MAX_SPF_DNS_LOOKUPS: u32 = 10;

/// Minimum recommended domain registration age in days for cold outbound sending.
pub const MIN_RDAP_AGE_DAYS: u32 = 30;

/// A DKIM selector and its resolved TXT record payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DkimRecord {
    /// DKIM selector label (e.g., `"google"`, `"s1"`).
    pub selector: String,
    /// Raw TXT record contents at `<selector>._domainkey.<domain>`.
    pub txt_value: String,
}

/// Result of querying a single DNSBL / RBL zone for a sending domain or IP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RblQueryResult {
    /// RBL zone name (e.g., `"zen.spamhaus.org"`, `"dbl.spamhaus.org"`).
    pub list_name: String,
    /// Returned A-record IPv4 addresses as strings (empty when not listed).
    pub returned_ips: Vec<String>,
}

/// Pure snapshot of DNS, RDAP, and RBL observations for a sending domain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DnsHealthInput {
    /// Sending domain under evaluation (e.g., `"acme.com"`).
    pub domain: String,
    /// MX target hostnames (RFC 7505 null MX `"."` is treated as non-mail-accepting).
    pub mx_records: Vec<String>,
    /// TXT records published at the domain apex (`domain`).
    pub txt_records: Vec<String>,
    /// TXT records published at `_dmarc.<domain>`.
    pub dmarc_records: Vec<String>,
    /// DKIM records observed across probed selectors.
    pub dkim_records: Vec<DkimRecord>,
    /// Additional nested DNS lookups discovered by recursively expanding `include:`/`redirect=` terms.
    #[serde(default)]
    pub extra_spf_lookups: u32,
    /// Domain registration age in whole days from RDAP (`None` if RDAP data is unavailable).
    pub rdap_domain_age_days: Option<u32>,
    /// RBL / DNSBL query responses.
    pub rbl_results: Vec<RblQueryResult>,
}

/// Per-check severity level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum HealthSeverity {
    /// Check passed cleanly.
    Pass,
    /// Informational note (does not penalize score or block sending, e.g., RBL resolver refusal).
    Info,
    /// Deliverability risk warning (reduces score; sending should be cautious or warmed).
    Warn,
    /// Hard deliverability or authentication failure (blocks `send_ready`).
    Fail,
}

/// Overall aggregated health verdict for a sending domain.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OverallHealthStatus {
    /// No warnings or failures.
    Healthy,
    /// No failures, but one or more warnings exist (e.g., DMARC `p=none` or domain age `< 30d`).
    Warning,
    /// One or more hard failures exist (e.g., missing MX/SPF/DKIM/DMARC, SPF `+all`, confirmed RBL).
    Unhealthy,
}

/// Individual evaluated deliverability check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DnsHealthCheck {
    /// Machine-readable check key (e.g., `"mx"`, `"spf"`, `"dmarc"`, `"dkim"`, `"rdap_age"`, `"rbl:zen.spamhaus.org"`).
    pub check: String,
    /// Outcome severity.
    pub severity: HealthSeverity,
    /// Human-readable one-line summary.
    pub summary: String,
    /// Optional diagnostic detail or remediation guidance.
    pub detail: Option<String>,
}

/// Complete deterministic deliverability health evaluation report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct DnsHealthReport {
    /// Normalized domain name evaluated.
    pub domain: String,
    /// Aggregated health verdict.
    pub overall_status: OverallHealthStatus,
    /// Deterministic health score in `0..=100`.
    pub score: u8,
    /// Whether the domain passes all hard send-readiness gates (no `Fail` checks).
    pub send_ready: bool,
    /// Computed SPF DNS lookup count (top-level + `extra_spf_lookups`).
    pub spf_dns_lookups: u32,
    /// Ordered list of evaluated deliverability checks.
    pub checks: Vec<DnsHealthCheck>,
}

/// Returns `true` if `ip` is in the `127.255.255.0/24` DNSBL resolver-refusal sentinel block.
///
/// Public/open DNS resolvers querying Spamhaus and similar DNSBLs receive error codes such as
/// `127.255.255.252`, `127.255.255.254`, or `127.255.255.255`, which indicate query refusal
/// rather than an actual blacklist hit.
pub const fn is_rbl_resolver_refusal_sentinel(ip: Ipv4Addr) -> bool {
    let [a, b, c, _d] = ip.octets();
    a == 127 && b == 255 && c == 255
}

/// Counts RFC 7208 DNS-querying mechanisms and modifiers in a single SPF TXT record.
///
/// Counts `include:`, `a`, `mx`, `ptr`, `exists:`, and `redirect=`. Does not count `ip4:`, `ip6:`, `all`, or `exp=`.
pub fn count_spf_dns_lookups(spf_record: &str) -> u32 {
    let mut lookups: u32 = 0;
    for raw_term in spf_record.split_whitespace().skip(1) {
        let lower = raw_term.to_ascii_lowercase();
        if lower.starts_with("redirect=") {
            lookups = lookups.saturating_add(1);
            continue;
        }
        let mechanism = lower
            .strip_prefix(['+', '-', '~', '?'])
            .unwrap_or(lower.as_str());
        let consumes_lookup = mechanism.starts_with("include:")
            || mechanism.starts_with("exists:")
            || mechanism == "a"
            || mechanism.starts_with("a:")
            || mechanism.starts_with("a/")
            || mechanism == "mx"
            || mechanism.starts_with("mx:")
            || mechanism.starts_with("mx/")
            || mechanism == "ptr"
            || mechanism.starts_with("ptr:");
        if consumes_lookup {
            lookups = lookups.saturating_add(1);
        }
    }
    lookups
}

/// Deterministically evaluates a sending domain's email deliverability posture from DNS/RDAP/RBL records.
pub fn evaluate_dns_health(input: &DnsHealthInput) -> DnsHealthReport {
    let mut checks = Vec::with_capacity(5 + input.rbl_results.len());
    let mut score: u8 = 100;

    // 1. MX presence
    let mx_check = evaluate_mx(&input.mx_records);
    if mx_check.severity == HealthSeverity::Fail {
        score = score.saturating_sub(25);
    }
    checks.push(mx_check);

    // 2. SPF single record + <= 10 lookup count + no +all
    let (spf_check, spf_dns_lookups) = evaluate_spf(&input.txt_records, input.extra_spf_lookups);
    match spf_check.severity {
        HealthSeverity::Fail => score = score.saturating_sub(25),
        HealthSeverity::Warn => score = score.saturating_sub(10),
        HealthSeverity::Pass | HealthSeverity::Info => {}
    }
    checks.push(spf_check);

    // 3. DMARC p=quarantine|reject vs p=none
    let dmarc_check = evaluate_dmarc(&input.dmarc_records);
    match dmarc_check.severity {
        HealthSeverity::Fail => score = score.saturating_sub(15),
        HealthSeverity::Warn => score = score.saturating_sub(10),
        HealthSeverity::Pass | HealthSeverity::Info => {}
    }
    checks.push(dmarc_check);

    // 4. DKIM presence
    let dkim_check = evaluate_dkim(&input.dkim_records);
    if dkim_check.severity == HealthSeverity::Fail {
        score = score.saturating_sub(20);
    }
    checks.push(dkim_check);

    // 5. RDAP domain age >= 30d
    let rdap_check = evaluate_rdap_age(input.rdap_domain_age_days);
    if rdap_check.severity == HealthSeverity::Warn {
        score = score.saturating_sub(15);
    }
    checks.push(rdap_check);

    // 6. RBL / DNSBL results with explicit 127.255.255.* sentinel detection
    let mut rbl_penalty_applied = false;
    for rbl in &input.rbl_results {
        let rbl_check = evaluate_rbl(rbl);
        if rbl_check.severity == HealthSeverity::Fail && !rbl_penalty_applied {
            score = score.saturating_sub(35);
            rbl_penalty_applied = true;
        }
        checks.push(rbl_check);
    }

    let has_fail = checks.iter().any(|c| c.severity == HealthSeverity::Fail);
    let has_warn = checks.iter().any(|c| c.severity == HealthSeverity::Warn);

    let overall_status = if has_fail {
        OverallHealthStatus::Unhealthy
    } else if has_warn {
        OverallHealthStatus::Warning
    } else {
        OverallHealthStatus::Healthy
    };

    DnsHealthReport {
        domain: input.domain.trim().trim_end_matches('.').to_ascii_lowercase(),
        overall_status,
        score,
        send_ready: !has_fail,
        spf_dns_lookups,
        checks,
    }
}

fn evaluate_mx(mx_records: &[String]) -> DnsHealthCheck {
    let valid_mx: Vec<&str> = mx_records
        .iter()
        .map(String::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty() && *m != ".")
        .collect();

    if valid_mx.is_empty() {
        DnsHealthCheck {
            check: "mx".to_owned(),
            severity: HealthSeverity::Fail,
            summary: "No valid MX records found".to_owned(),
            detail: Some(
                "Configure at least one non-null MX record so recipient servers can verify return-path reachability."
                    .to_owned(),
            ),
        }
    } else {
        DnsHealthCheck {
            check: "mx".to_owned(),
            severity: HealthSeverity::Pass,
            summary: format!("{} MX record(s) present", valid_mx.len()),
            detail: Some(valid_mx.join(", ")),
        }
    }
}

fn is_spf_record(txt: &str) -> bool {
    let trimmed = txt.trim();
    if trimmed.eq_ignore_ascii_case("v=spf1") {
        return true;
    }
    if trimmed.len() > 6 && trimmed[..6].eq_ignore_ascii_case("v=spf1") {
        matches!(trimmed.as_bytes()[6], b' ' | b'\t')
    } else {
        false
    }
}

fn evaluate_spf(txt_records: &[String], extra_spf_lookups: u32) -> (DnsHealthCheck, u32) {
    let spf_records: Vec<&str> = txt_records
        .iter()
        .map(String::as_str)
        .filter(|txt| is_spf_record(txt))
        .collect();

    if spf_records.is_empty() {
        return (
            DnsHealthCheck {
                check: "spf".to_owned(),
                severity: HealthSeverity::Fail,
                summary: "Missing SPF record".to_owned(),
                detail: Some("Publish a single v=spf1 TXT record at the domain apex.".to_owned()),
            },
            0,
        );
    }

    if spf_records.len() > 1 {
        return (
            DnsHealthCheck {
                check: "spf".to_owned(),
                severity: HealthSeverity::Fail,
                summary: format!(
                    "Multiple SPF records detected ({} found; RFC 7208 PermError)",
                    spf_records.len()
                ),
                detail: Some(
                    "Consolidate all authorized senders into exactly one v=spf1 TXT record."
                        .to_owned(),
                ),
            },
            0,
        );
    }

    let record = spf_records[0];
    let direct_lookups = count_spf_dns_lookups(record);
    let total_lookups = direct_lookups.saturating_add(extra_spf_lookups);

    let mut has_plus_all = false;
    let mut has_restrictive_all = false;
    let mut has_neutral_all = false;
    let mut has_redirect = false;

    for raw_term in record.split_whitespace().skip(1) {
        let lower = raw_term.to_ascii_lowercase();
        if lower == "+all" || lower == "all" {
            has_plus_all = true;
        } else if lower == "-all" || lower == "~all" {
            has_restrictive_all = true;
        } else if lower == "?all" {
            has_neutral_all = true;
        } else if lower.starts_with("redirect=") {
            has_redirect = true;
        }
    }

    if has_plus_all {
        return (
            DnsHealthCheck {
                check: "spf".to_owned(),
                severity: HealthSeverity::Fail,
                summary: "SPF permits all senders (+all)".to_owned(),
                detail: Some(
                    "Replace +all (or unqualified all) with ~all or -all to prevent spoofing."
                        .to_owned(),
                ),
            },
            total_lookups,
        );
    }

    if total_lookups > MAX_SPF_DNS_LOOKUPS {
        return (
            DnsHealthCheck {
                check: "spf".to_owned(),
                severity: HealthSeverity::Fail,
                summary: format!(
                    "SPF exceeds RFC 7208 10 DNS lookup limit ({total_lookups} lookups)"
                ),
                detail: Some(
                    "Flatten includes or remove unused senders to stay at or below 10 DNS lookups."
                        .to_owned(),
                ),
            },
            total_lookups,
        );
    }

    if !has_restrictive_all && !has_redirect {
        let summary = if has_neutral_all {
            format!("SPF uses neutral policy (?all) ({total_lookups}/10 DNS lookups)")
        } else {
            format!("SPF missing terminal ~all/-all mechanism ({total_lookups}/10 DNS lookups)")
        };
        return (
            DnsHealthCheck {
                check: "spf".to_owned(),
                severity: HealthSeverity::Warn,
                summary,
                detail: Some("Terminate the SPF record with ~all or -all.".to_owned()),
            },
            total_lookups,
        );
    }

    (
        DnsHealthCheck {
            check: "spf".to_owned(),
            severity: HealthSeverity::Pass,
            summary: format!("Valid single SPF record ({total_lookups}/10 DNS lookups)"),
            detail: Some(record.trim().to_owned()),
        },
        total_lookups,
    )
}

fn is_dmarc_record(txt: &str) -> bool {
    let trimmed = txt.trim();
    if trimmed.eq_ignore_ascii_case("v=dmarc1") {
        return true;
    }
    if trimmed.len() > 8 && trimmed[..8].eq_ignore_ascii_case("v=dmarc1") {
        matches!(trimmed.as_bytes()[8], b';' | b' ' | b'\t')
    } else {
        false
    }
}

fn evaluate_dmarc(dmarc_records: &[String]) -> DnsHealthCheck {
    let matching: Vec<&str> = dmarc_records
        .iter()
        .map(String::as_str)
        .filter(|txt| is_dmarc_record(txt))
        .collect();

    if matching.is_empty() {
        return DnsHealthCheck {
            check: "dmarc".to_owned(),
            severity: HealthSeverity::Fail,
            summary: "Missing DMARC record".to_owned(),
            detail: Some(
                "Publish a v=DMARC1 TXT record at _dmarc.<domain> with p=quarantine or p=reject."
                    .to_owned(),
            ),
        };
    }

    if matching.len() > 1 {
        return DnsHealthCheck {
            check: "dmarc".to_owned(),
            severity: HealthSeverity::Fail,
            summary: format!("Multiple DMARC records found ({})", matching.len()),
            detail: Some("Publish exactly one v=DMARC1 record at _dmarc.<domain>.".to_owned()),
        };
    }

    let record = matching[0];
    let mut policy: Option<String> = None;
    for part in record.split(';') {
        if let Some((tag, val)) = part.split_once('=')
            && tag.trim().eq_ignore_ascii_case("p")
        {
            policy = Some(val.trim().to_ascii_lowercase());
            break;
        }
    }

    match policy.as_deref() {
        Some("reject" | "quarantine") => DnsHealthCheck {
            check: "dmarc".to_owned(),
            severity: HealthSeverity::Pass,
            summary: format!(
                "DMARC enforcing policy p={}",
                policy.as_deref().unwrap_or_default()
            ),
            detail: Some(record.trim().to_owned()),
        },
        Some("none") => DnsHealthCheck {
            check: "dmarc".to_owned(),
            severity: HealthSeverity::Warn,
            summary: "DMARC policy is p=none (monitoring only)".to_owned(),
            detail: Some(
                "Upgrade _dmarc policy to p=quarantine or p=reject once alignment is verified."
                    .to_owned(),
            ),
        },
        _ => DnsHealthCheck {
            check: "dmarc".to_owned(),
            severity: HealthSeverity::Fail,
            summary: "DMARC record missing valid p= policy".to_owned(),
            detail: Some(record.trim().to_owned()),
        },
    }
}

fn evaluate_dkim(dkim_records: &[DkimRecord]) -> DnsHealthCheck {
    if dkim_records.is_empty() {
        return DnsHealthCheck {
            check: "dkim".to_owned(),
            severity: HealthSeverity::Fail,
            summary: "No DKIM record found".to_owned(),
            detail: Some(
                "Publish at least one active DKIM public key at <selector>._domainkey.<domain>."
                    .to_owned(),
            ),
        };
    }

    let mut active_selectors = Vec::new();
    let mut saw_revoked = false;

    for rec in dkim_records {
        let selector = rec.selector.trim();
        if selector.is_empty() {
            continue;
        }
        let mut version_ok = true;
        let mut pubkey_tag: Option<&str> = None;

        for part in rec.txt_value.split(';') {
            if let Some((tag, val)) = part.split_once('=') {
                let tag_trim = tag.trim();
                let val_trim = val.trim();
                if tag_trim.eq_ignore_ascii_case("v") && !val_trim.eq_ignore_ascii_case("DKIM1") {
                    version_ok = false;
                } else if tag_trim.eq_ignore_ascii_case("p") {
                    pubkey_tag = Some(val_trim);
                }
            }
        }

        if version_ok {
            match pubkey_tag {
                Some(pk) if !pk.is_empty() => active_selectors.push(selector),
                Some(_) => saw_revoked = true,
                None => {}
            }
        }
    }

    if !active_selectors.is_empty() {
        DnsHealthCheck {
            check: "dkim".to_owned(),
            severity: HealthSeverity::Pass,
            summary: format!("{} active DKIM selector(s) verified", active_selectors.len()),
            detail: Some(active_selectors.join(", ")),
        }
    } else if saw_revoked {
        DnsHealthCheck {
            check: "dkim".to_owned(),
            severity: HealthSeverity::Fail,
            summary: "DKIM key is revoked (empty p= tag)".to_owned(),
            detail: Some(
                "Provision a new DKIM selector with a non-empty public key (p=...).".to_owned(),
            ),
        }
    } else {
        DnsHealthCheck {
            check: "dkim".to_owned(),
            severity: HealthSeverity::Fail,
            summary: "DKIM TXT records are malformed (missing valid p= key)".to_owned(),
            detail: Some(
                "Ensure the DKIM TXT record contains v=DKIM1; k=rsa; p=<base64-pubkey>.".to_owned(),
            ),
        }
    }
}

fn evaluate_rdap_age(rdap_domain_age_days: Option<u32>) -> DnsHealthCheck {
    match rdap_domain_age_days {
        Some(days) if days >= MIN_RDAP_AGE_DAYS => DnsHealthCheck {
            check: "rdap_age".to_owned(),
            severity: HealthSeverity::Pass,
            summary: format!("Domain age is {days} days (>= {MIN_RDAP_AGE_DAYS}d minimum)"),
            detail: None,
        },
        Some(days) => DnsHealthCheck {
            check: "rdap_age".to_owned(),
            severity: HealthSeverity::Warn,
            summary: format!("Domain age is {days} days (< {MIN_RDAP_AGE_DAYS}d minimum)"),
            detail: Some(
                "Newly registered domains under 30 days face elevated spam filtering; keep in low-volume warmup."
                    .to_owned(),
            ),
        },
        None => DnsHealthCheck {
            check: "rdap_age".to_owned(),
            severity: HealthSeverity::Info,
            summary: "RDAP domain age unavailable".to_owned(),
            detail: Some(
                "Registry RDAP did not return a registration timestamp; verify domain age manually."
                    .to_owned(),
            ),
        },
    }
}

fn evaluate_rbl(rbl: &RblQueryResult) -> DnsHealthCheck {
    let check_name = format!("rbl:{}", rbl.list_name.trim());

    if rbl.returned_ips.is_empty() {
        return DnsHealthCheck {
            check: check_name,
            severity: HealthSeverity::Pass,
            summary: format!("Not listed on {}", rbl.list_name),
            detail: None,
        };
    }

    let mut confirmed_listings = Vec::new();
    let mut refusal_sentinels = Vec::new();
    let mut unexpected_responses = Vec::new();

    for raw_ip in &rbl.returned_ips {
        let trimmed = raw_ip.trim();
        match trimmed.parse::<Ipv4Addr>() {
            Ok(ip) if is_rbl_resolver_refusal_sentinel(ip) => {
                refusal_sentinels.push(ip.to_string());
            }
            Ok(ip) if ip.octets()[0] == 127 => {
                confirmed_listings.push(ip.to_string());
            }
            _ => {
                unexpected_responses.push(trimmed.to_owned());
            }
        }
    }

    if !confirmed_listings.is_empty() {
        return DnsHealthCheck {
            check: check_name,
            severity: HealthSeverity::Fail,
            summary: format!(
                "Listed on {} ({})",
                rbl.list_name,
                confirmed_listings.join(", ")
            ),
            detail: Some(
                "Pause outbound sends on this domain/IP and initiate delisting before resuming."
                    .to_owned(),
            ),
        };
    }

    if !refusal_sentinels.is_empty() {
        return DnsHealthCheck {
            check: check_name,
            severity: HealthSeverity::Info,
            summary: format!(
                "RBL query to {} refused by DNS resolver ({}; not a blacklist hit)",
                rbl.list_name,
                refusal_sentinels.join(", ")
            ),
            detail: Some(
                "Detected 127.255.255.* resolver-refusal sentinel (e.g., public/open resolver blocked by DNSBL); use a dedicated recursive resolver or authenticated DQS key."
                    .to_owned(),
            ),
        };
    }

    DnsHealthCheck {
        check: check_name,
        severity: HealthSeverity::Info,
        summary: format!(
            "Non-standard RBL response from {} ({})",
            rbl.list_name,
            unexpected_responses.join(", ")
        ),
        detail: Some(
            "Response fell outside the 127.0.0.0/8 DNSBL return range and was not treated as a confirmed listing."
                .to_owned(),
        ),
    }
}

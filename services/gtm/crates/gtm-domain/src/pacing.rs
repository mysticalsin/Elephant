// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Email 14-day warmup & dual hourly/daily pacing with bounce/complaint auto-pause
//! (ADR-006), server-side `chrono-tz` send windows, `LinkedIn` 22-day warmup & 72h
//! restriction quarantine circuit breaker (ADR-005), and `COLLATE "C"` fractional
//! indexing for Kanban Board ordering.

use chrono::{DateTime, Datelike, Timelike, Utc, Weekday};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use utoipa::ToSchema;

/// Hard rolling 7-day bounce rate auto-pause threshold (`3.0%`, ADR-006).
pub const MAX_BOUNCE_RATE_7D: f64 = 0.03;

/// Hard rolling 7-day spam complaint rate auto-pause threshold (`0.1%`, ADR-006).
pub const MAX_COMPLAINT_RATE_7D: f64 = 0.001;

/// Non-overridable `LinkedIn` rolling 7-day invite ceiling (ADR-005).
pub const LINKEDIN_MAX_ROLLING_7D_INVITES: u32 = 80;

/// Mandatory `LinkedIn` restriction quarantine duration in hours (ADR-005).
pub const LINKEDIN_QUARANTINE_HOURS: u32 = 72;

/// Cap step-back percentage applied when resuming a `LinkedIn` seat after quarantine.
pub const LINKEDIN_RESUME_STEP_BACK_PCT: u8 = 50;

/// Effective email pacing ceilings for a given mailbox warmup day.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EmailCaps {
    pub daily_cap: u32,
    pub hourly_cap: u32,
    pub is_warmup: bool,
}

/// Computes the ADR-006 14-day email warmup ramp:
/// - Days 0..=3: `5/day`, `6/hr`
/// - Days 4..=6: `12/day`, `6/hr`
/// - Days 7..=10: `25/day`, `6/hr`
/// - Days 11..=14: `35/day`, `6/hr`
/// - Days 15+: `45/day`, `10/hr` (steady-state ceiling)
pub const fn email_warmup_caps(warmup_day: u16) -> EmailCaps {
    match warmup_day {
        0..=3 => EmailCaps {
            daily_cap: 5,
            hourly_cap: 6,
            is_warmup: true,
        },
        4..=6 => EmailCaps {
            daily_cap: 12,
            hourly_cap: 6,
            is_warmup: true,
        },
        7..=10 => EmailCaps {
            daily_cap: 25,
            hourly_cap: 6,
            is_warmup: true,
        },
        11..=14 => EmailCaps {
            daily_cap: 35,
            hourly_cap: 6,
            is_warmup: true,
        },
        _ => EmailCaps {
            daily_cap: 45,
            hourly_cap: 10,
            is_warmup: false,
        },
    }
}

/// Mailbox runtime state evaluated by [`can_send_email_slot`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct EmailSlotInput {
    pub warmup_day: u16,
    pub configured_daily_cap: u32,
    pub configured_hourly_cap: u32,
    pub sent_today: u32,
    pub sent_this_hour: u32,
    pub bounce_rate_7d: f64,
    pub complaint_rate_7d: f64,
}

/// Result of evaluating whether a mailbox may claim an outbound email slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EmailSlotDecision {
    pub allowed: bool,
    pub auto_pause: bool,
    pub effective_daily_cap: u32,
    pub effective_hourly_cap: u32,
    pub reason: Option<String>,
}

/// Enforces non-overridable email warmup caps, BOTH daily and hourly limits,
/// and rolling 7-day bounce (`> 3%`) / complaint (`> 0.1%`) auto-pause kill switches.
pub fn can_send_email_slot(input: &EmailSlotInput) -> EmailSlotDecision {
    let warmup = email_warmup_caps(input.warmup_day);
    let effective_daily_cap = input.configured_daily_cap.min(warmup.daily_cap);
    let effective_hourly_cap = input.configured_hourly_cap.min(warmup.hourly_cap);

    if !input.bounce_rate_7d.is_finite() || input.bounce_rate_7d > MAX_BOUNCE_RATE_7D {
        return EmailSlotDecision {
            allowed: false,
            auto_pause: true,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("bounce_rate_exceeds_3pct".to_owned()),
        };
    }

    if !input.complaint_rate_7d.is_finite() || input.complaint_rate_7d > MAX_COMPLAINT_RATE_7D {
        return EmailSlotDecision {
            allowed: false,
            auto_pause: true,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("complaint_rate_exceeds_0_1pct".to_owned()),
        };
    }

    if input.sent_this_hour >= effective_hourly_cap {
        return EmailSlotDecision {
            allowed: false,
            auto_pause: false,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("hourly_cap_reached".to_owned()),
        };
    }

    if input.sent_today >= effective_daily_cap {
        return EmailSlotDecision {
            allowed: false,
            auto_pause: false,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("daily_cap_reached".to_owned()),
        };
    }

    EmailSlotDecision {
        allowed: true,
        auto_pause: false,
        effective_daily_cap,
        effective_hourly_cap,
        reason: None,
    }
}

/// Evaluates whether `utc_now` falls inside the prospect's local send window
/// `[start_hour, end_hour)` in IANA timezone `iana_tz` (handling DST automatically).
///
/// Fails closed (`false`) on unknown timezone strings or invalid hour bounds.
pub fn is_within_send_window(
    utc_now: DateTime<Utc>,
    iana_tz: &str,
    weekdays_only: bool,
    start_hour: u8,
    end_hour: u8,
) -> bool {
    if start_hour >= end_hour || end_hour > 24 {
        return false;
    }
    let Ok(tz) = iana_tz.trim().parse::<Tz>() else {
        return false;
    };
    let local = utc_now.with_timezone(&tz);
    if weekdays_only && matches!(local.weekday(), Weekday::Sat | Weekday::Sun) {
        return false;
    }
    let hour = local.hour() as u8;
    hour >= start_hour && hour < end_hour
}

/// Effective `LinkedIn` seat caps for a given warmup day (ADR-005).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LinkedinCaps {
    pub daily_invites: u32,
    pub daily_dms: u32,
    pub rolling_7d_invites: u32,
    pub daily_profile_views: u32,
}

/// Computes the ADR-005 non-overridable 22-day `LinkedIn` warmup ramp:
/// - Days 0..=7: `5` invites/day, `10` DMs/day, `20` profile views/day
/// - Days 8..=14: `10` invites/day, `20` DMs/day, `40` profile views/day
/// - Days 15..=21: `15` invites/day, `30` DMs/day, `60` profile views/day
/// - Days 22+: `20` invites/day, `35` DMs/day, `80` rolling 7d invites, `100` profile views/day
pub const fn linkedin_warmup_caps(warmup_day: u16) -> LinkedinCaps {
    match warmup_day {
        0..=7 => LinkedinCaps {
            daily_invites: 5,
            daily_dms: 10,
            rolling_7d_invites: 35,
            daily_profile_views: 20,
        },
        8..=14 => LinkedinCaps {
            daily_invites: 10,
            daily_dms: 20,
            rolling_7d_invites: 70,
            daily_profile_views: 40,
        },
        15..=21 => LinkedinCaps {
            daily_invites: 15,
            daily_dms: 30,
            rolling_7d_invites: LINKEDIN_MAX_ROLLING_7D_INVITES,
            daily_profile_views: 60,
        },
        _ => LinkedinCaps {
            daily_invites: 20,
            daily_dms: 35,
            rolling_7d_invites: LINKEDIN_MAX_ROLLING_7D_INVITES,
            daily_profile_views: 100,
        },
    }
}

/// `LinkedIn` action type checked against per-seat pacing caps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LinkedinActionKind {
    Invite,
    Dm,
}

/// Seat runtime state evaluated by [`can_send_linkedin_slot`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct LinkedinSlotInput {
    pub warmup_day: u16,
    pub action: LinkedinActionKind,
    pub invites_today: u32,
    pub invites_7d: u32,
    pub dms_today: u32,
    pub pending_invites: u32,
    pub acceptance_rate_30d: Option<f64>,
    pub is_quarantined: bool,
}

/// Result of evaluating a `LinkedIn` seat pacing slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LinkedinSlotDecision {
    pub allowed: bool,
    pub auto_pause: bool,
    pub caps: LinkedinCaps,
    pub reason: Option<String>,
}

/// Checks `LinkedIn` seat warmup caps, rolling 7-day `<= 80` invite cap,
/// quarantine status, pending invites (`> 500`), and low acceptance rate (`< 15%`).
pub fn can_send_linkedin_slot(input: &LinkedinSlotInput) -> LinkedinSlotDecision {
    let caps = linkedin_warmup_caps(input.warmup_day);

    if input.is_quarantined {
        return LinkedinSlotDecision {
            allowed: false,
            auto_pause: true,
            caps,
            reason: Some("seat_quarantined".to_owned()),
        };
    }

    match input.action {
        LinkedinActionKind::Invite => {
            if input.pending_invites > 500 {
                return LinkedinSlotDecision {
                    allowed: false,
                    auto_pause: true,
                    caps,
                    reason: Some("pending_invites_exceed_500".to_owned()),
                };
            }
            if let Some(rate) = input.acceptance_rate_30d
                && (!rate.is_finite() || rate < 0.15)
            {
                return LinkedinSlotDecision {
                    allowed: false,
                    auto_pause: true,
                    caps,
                    reason: Some("acceptance_rate_below_15pct".to_owned()),
                };
            }
            if input.invites_7d >= caps.rolling_7d_invites.min(LINKEDIN_MAX_ROLLING_7D_INVITES) {
                return LinkedinSlotDecision {
                    allowed: false,
                    auto_pause: false,
                    caps,
                    reason: Some("rolling_7d_invite_cap_reached".to_owned()),
                };
            }
            if input.invites_today >= caps.daily_invites {
                return LinkedinSlotDecision {
                    allowed: false,
                    auto_pause: false,
                    caps,
                    reason: Some("daily_invite_cap_reached".to_owned()),
                };
            }
        }
        LinkedinActionKind::Dm => {
            if input.dms_today >= caps.daily_dms {
                return LinkedinSlotDecision {
                    allowed: false,
                    auto_pause: false,
                    caps,
                    reason: Some("daily_dm_cap_reached".to_owned()),
                };
            }
        }
    }

    LinkedinSlotDecision {
        allowed: true,
        auto_pause: false,
        caps,
        reason: None,
    }
}

/// Circuit-breaker action returned by [`evaluate_linkedin_response`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LinkedinResponseAction {
    pub quarantine: bool,
    pub quarantine_hours: u32,
    pub step_back_cap_pct: u8,
    pub reason: Option<String>,
}

/// Evaluates an untrusted `LinkedIn` vendor/bridge HTTP status and response snippet.
///
/// Triggers mandatory 72-hour quarantine (`step_back_cap_pct = 50`) on HTTP `429`,
/// `999`, `403`, or body indicators (`checkpoint`, `challenge`, `restricted`,
/// `captcha`, `verify your identity`, `session_invalid`). Never panics on arbitrary input.
pub fn evaluate_linkedin_response(http_status: u16, body_hint: &str) -> LinkedinResponseAction {
    if matches!(http_status, 429 | 999 | 403) {
        return LinkedinResponseAction {
            quarantine: true,
            quarantine_hours: LINKEDIN_QUARANTINE_HOURS,
            step_back_cap_pct: LINKEDIN_RESUME_STEP_BACK_PCT,
            reason: Some(format!("http_status_{http_status}")),
        };
    }

    // Bound scanning length to keep execution strictly O(1) on huge adversarial payloads.
    let bounded: String = body_hint.chars().take(4096).collect();
    let lower: String = bounded.nfkc().collect::<String>().to_lowercase();

    let restriction_markers = [
        ("checkpoint", "body_checkpoint"),
        ("challenge", "body_challenge"),
        ("account_restricted", "body_restricted"),
        ("restricted", "body_restricted"),
        ("captcha", "body_captcha"),
        ("verify your identity", "body_identity_verification"),
        ("security verification", "body_security_verification"),
        ("session_invalid", "body_session_invalid"),
    ];

    for (needle, reason) in restriction_markers {
        if lower.contains(needle) {
            return LinkedinResponseAction {
                quarantine: true,
                quarantine_hours: LINKEDIN_QUARANTINE_HOURS,
                step_back_cap_pct: LINKEDIN_RESUME_STEP_BACK_PCT,
                reason: Some(reason.to_owned()),
            };
        }
    }

    LinkedinResponseAction {
        quarantine: false,
        quarantine_hours: 0,
        step_back_cap_pct: 100,
        reason: None,
    }
}

// ============================================================================
// Fractional Indexing (`COLLATE "C"` Lexicographic Kanban Board Keys)
// ============================================================================

/// Strictly ascending ASCII base-62 alphabet (`0`..`9` < `A`..`Z` < `a`..`z`).
const FRAC_ALPHABET: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const FRAC_RADIX: usize = 62;
const FRAC_MID: usize = 31; // 'V'

fn frac_digit_index(b: u8) -> Option<usize> {
    match b {
        b'0'..=b'9' => Some(usize::from(b - b'0')),
        b'A'..=b'Z' => Some(usize::from(b - b'A') + 10),
        b'a'..=b'z' => Some(usize::from(b - b'a') + 36),
        _ => None,
    }
}

fn is_valid_frac_key(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| frac_digit_index(b).is_some())
}

/// Computes a deterministic `COLLATE "C"` lexicographic fractional-index midpoint key
/// strictly between `prev` and `next` for Kanban Board deal lane ordering.
///
/// Guarantees:
/// - `midpoint_key(None, None) == "a0"` (matches SQL default `'a0'`).
/// - Whenever `prev < next` over valid base-62 keys (not ending in trailing `'0'` collision),
///   the returned key `k` satisfies `prev < k < next` under ASCII byte order.
/// - Never panics on empty, reversed, or non-alphabet inputs.
pub fn midpoint_key(prev: Option<&str>, next: Option<&str>) -> String {
    match (prev, next) {
        (None, None) => "a0".to_owned(),
        (Some(p), None) => key_after(p),
        (None, Some(n)) => key_before(n),
        (Some(p), Some(n)) => {
            if p >= n || !is_valid_frac_key(p) || !is_valid_frac_key(n) {
                return key_after(p);
            }
            key_between(p, n)
        }
    }
}

fn key_after(p: &str) -> String {
    if p.is_empty() {
        return "a0".to_owned();
    }
    if !is_valid_frac_key(p) {
        return format!("{p}V");
    }
    let bytes = p.as_bytes();
    let last_idx = frac_digit_index(bytes[bytes.len() - 1]).unwrap_or(FRAC_RADIX - 1);
    if last_idx + 1 < FRAC_RADIX {
        let mut out = bytes.to_vec();
        out[bytes.len() - 1] = FRAC_ALPHABET[last_idx + 1];
        return String::from_utf8(out).unwrap_or_else(|_| format!("{p}V"));
    }
    format!("{p}V")
}

fn key_before(n: &str) -> String {
    if n.is_empty() || !is_valid_frac_key(n) {
        return "0V".to_owned();
    }
    let bytes = n.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        let idx = frac_digit_index(b).unwrap_or(0);
        if idx >= 2 {
            let mut out = Vec::with_capacity(i + 1);
            out.extend_from_slice(&bytes[..i]);
            out.push(FRAC_ALPHABET[idx / 2]);
            return String::from_utf8(out).unwrap_or_else(|_| "0V".to_owned());
        }
        if idx == 1 {
            let mut out = Vec::with_capacity(i + 2);
            out.extend_from_slice(&bytes[..i]);
            out.push(FRAC_ALPHABET[0]);
            out.push(FRAC_ALPHABET[FRAC_MID]);
            return String::from_utf8(out).unwrap_or_else(|_| "0V".to_owned());
        }
    }
    // `n` consists solely of `'0'`s; cannot produce base-62 key strictly smaller than `"0"`.
    "0".to_owned()
}

fn key_between(p: &str, n: &str) -> String {
    let pb = p.as_bytes();
    let nb = n.as_bytes();
    let max_len = pb.len().max(nb.len());

    let mut out: Vec<u8> = Vec::with_capacity(max_len + 2);
    let mut i = 0;
    while i < max_len {
        let p_idx = pb.get(i).and_then(|&b| frac_digit_index(b)).unwrap_or(0);
        let n_idx = nb
            .get(i)
            .and_then(|&b| frac_digit_index(b))
            .unwrap_or(FRAC_RADIX);

        if p_idx == n_idx {
            out.push(FRAC_ALPHABET[p_idx]);
            i += 1;
            continue;
        }

        if n_idx > p_idx + 1 {
            let mid = usize::midpoint(p_idx, n_idx);
            out.push(FRAC_ALPHABET[mid]);
            return String::from_utf8(out).unwrap_or_else(|_| format!("{p}V"));
        }

        // Adjacent digits (`n_idx == p_idx + 1`): emit `p_idx` and extend past `p`'s suffix.
        out.push(FRAC_ALPHABET[p_idx]);
        let mut j = i + 1;
        while j < pb.len() {
            let pj = frac_digit_index(pb[j]).unwrap_or(0);
            if pj == FRAC_RADIX - 1 {
                out.push(FRAC_ALPHABET[FRAC_RADIX - 1]);
                j += 1;
            } else {
                let mid = usize::midpoint(pj, FRAC_RADIX);
                out.push(FRAC_ALPHABET[mid]);
                return String::from_utf8(out).unwrap_or_else(|_| format!("{p}V"));
            }
        }
        out.push(FRAC_ALPHABET[FRAC_MID]);
        return String::from_utf8(out).unwrap_or_else(|_| format!("{p}V"));
    }

    // Fallback when `p` is a prefix of `n` and `n` only added `'0'`s (e.g. `"a0"` vs `"a00"`).
    format!("{p}V")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use chrono::TimeZone;

    use super::*;

    #[test]
    fn email_warmup_and_slot_gate_enforces_caps_and_auto_pause() {
        assert_eq!(email_warmup_caps(1).daily_cap, 5);
        assert_eq!(email_warmup_caps(1).hourly_cap, 6);
        assert_eq!(email_warmup_caps(5).daily_cap, 12);
        assert_eq!(email_warmup_caps(8).daily_cap, 25);
        assert_eq!(email_warmup_caps(12).daily_cap, 35);
        assert_eq!(email_warmup_caps(15).daily_cap, 45);
        assert_eq!(email_warmup_caps(15).hourly_cap, 10);

        let ok = can_send_email_slot(&EmailSlotInput {
            warmup_day: 20,
            configured_daily_cap: 100, // clamped to non-overridable 45
            configured_hourly_cap: 20, // clamped to 10
            sent_today: 10,
            sent_this_hour: 5,
            bounce_rate_7d: 0.01,
            complaint_rate_7d: 0.0002,
        });
        assert!(ok.allowed);
        assert_eq!(ok.effective_daily_cap, 45);
        assert_eq!(ok.effective_hourly_cap, 10);

        let hourly_blocked = can_send_email_slot(&EmailSlotInput {
            warmup_day: 10,
            configured_daily_cap: 40,
            configured_hourly_cap: 10,
            sent_today: 6,
            sent_this_hour: 6,
            bounce_rate_7d: 0.0,
            complaint_rate_7d: 0.0,
        });
        assert!(!hourly_blocked.allowed);
        assert!(!hourly_blocked.auto_pause);
        assert_eq!(
            hourly_blocked.reason.as_deref(),
            Some("hourly_cap_reached")
        );

        let bounce_pause = can_send_email_slot(&EmailSlotInput {
            warmup_day: 20,
            configured_daily_cap: 45,
            configured_hourly_cap: 10,
            sent_today: 1,
            sent_this_hour: 1,
            bounce_rate_7d: 0.035,
            complaint_rate_7d: 0.0,
        });
        assert!(!bounce_pause.allowed);
        assert!(bounce_pause.auto_pause);

        let complaint_pause = can_send_email_slot(&EmailSlotInput {
            warmup_day: 20,
            configured_daily_cap: 45,
            configured_hourly_cap: 10,
            sent_today: 1,
            sent_this_hour: 1,
            bounce_rate_7d: 0.0,
            complaint_rate_7d: 0.002,
        });
        assert!(!complaint_pause.allowed);
        assert!(complaint_pause.auto_pause);
    }

    #[test]
    fn send_window_respects_iana_timezone_and_weekends() {
        // Monday 2026-12-07 15:00 UTC == 10:00 EST (America/New_York)
        let monday_utc = Utc.with_ymd_and_hms(2026, 12, 7, 15, 0, 0).unwrap();
        assert!(is_within_send_window(
            monday_utc,
            "America/New_York",
            true,
            8,
            17
        ));
        // 07:00 PST (America/Los_Angeles) -> before 08:00
        assert!(!is_within_send_window(
            monday_utc,
            "America/Los_Angeles",
            true,
            8,
            17
        ));

        // Sunday 2026-12-06 15:00 UTC
        let sunday_utc = Utc.with_ymd_and_hms(2026, 12, 6, 15, 0, 0).unwrap();
        assert!(!is_within_send_window(
            sunday_utc,
            "America/New_York",
            true,
            8,
            17
        ));
        assert!(is_within_send_window(
            sunday_utc,
            "America/New_York",
            false,
            8,
            17
        ));

        // Invalid timezone fails closed
        assert!(!is_within_send_window(
            monday_utc,
            "Mars/Olympus_Mons",
            false,
            0,
            24
        ));
    }

    #[test]
    fn linkedin_warmup_caps_and_quarantine_circuit_breaker() {
        assert_eq!(linkedin_warmup_caps(3).daily_invites, 5);
        assert_eq!(linkedin_warmup_caps(3).daily_dms, 10);
        assert_eq!(linkedin_warmup_caps(10).daily_invites, 10);
        assert_eq!(linkedin_warmup_caps(10).daily_dms, 20);
        assert_eq!(linkedin_warmup_caps(18).daily_invites, 15);
        assert_eq!(linkedin_warmup_caps(18).daily_dms, 30);
        assert_eq!(linkedin_warmup_caps(25).daily_invites, 20);
        assert_eq!(linkedin_warmup_caps(25).daily_dms, 35);
        assert_eq!(linkedin_warmup_caps(25).rolling_7d_invites, 80);

        for status in [429, 999, 403] {
            let act = evaluate_linkedin_response(status, "ok");
            assert!(act.quarantine);
            assert_eq!(act.quarantine_hours, 72);
            assert_eq!(act.step_back_cap_pct, 50);
        }
        for hint in [
            "redirected to /checkpoint/challenge",
            "Account temporarily restricted",
            "Please complete security challenge",
        ] {
            let act = evaluate_linkedin_response(200, hint);
            assert!(act.quarantine);
            assert_eq!(act.quarantine_hours, 72);
        }
        let ok = evaluate_linkedin_response(200, r#"{"status":"sent"}"#);
        assert!(!ok.quarantine);
    }

    #[test]
    fn midpoint_key_maintains_strict_lexicographic_order() {
        let k0 = midpoint_key(None, None);
        assert_eq!(k0, "a0");
        let k1 = midpoint_key(Some(&k0), None);
        assert!(k0 < k1);
        let k_before = midpoint_key(None, Some(&k0));
        assert!(k_before < k0);

        let mut left = k0;
        let right = k1;
        for _ in 0..30 {
            let mid = midpoint_key(Some(&left), Some(&right));
            assert!(left < mid, "expected {left} < {mid}");
            assert!(mid < right, "expected {mid} < {right}");
            left = mid;
        }
    }
}

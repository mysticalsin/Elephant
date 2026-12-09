// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Linear-time, ReDoS-free log secret redaction scrubber.

/// Replacement placeholder written in place of redacted secret values.
pub const REDACTED_MARKER: &str = "[REDACTED]";

/// Redacts credentials, tokens, and JWTs from log lines and diagnostic text.
///
/// Redacts:
/// - `Bearer <token>` (case-insensitive `Bearer` prefix, preserving `"Bearer [REDACTED]"`)
/// - Google OAuth access tokens (`ya29.*`)
/// - Slack tokens (`xoxb-*`, `xoxp-*`, `xoxa-*`)
/// - API keys (`sk-*`, `rain_live_*`, `elk_*`)
/// - JSON Web Tokens (`eyJ*`)
///
/// Runs in guaranteed `O(n)` linear time with zero regex backtracking.
pub fn scrub_secrets(input: &str) -> String {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        let at_boundary = i == 0 || !is_word_char(bytes[i - 1]);

        if at_boundary {
            if let Some(next_idx) = match_bearer_token(bytes, i) {
                // Preserve original casing of "Bearer" (6 ASCII bytes) plus a single space.
                out.push_str(&input[i..i + 6]);
                out.push(' ');
                out.push_str(REDACTED_MARKER);
                i = next_idx;
                continue;
            }

            if let Some(next_idx) = match_prefixed_secret(bytes, i) {
                out.push_str(REDACTED_MARKER);
                i = next_idx;
                continue;
            }

            if let Some(next_idx) = match_jwt(bytes, i) {
                out.push_str(REDACTED_MARKER);
                i = next_idx;
                continue;
            }
        }

        // Advance safely by one full UTF-8 scalar value.
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }

    out
}

fn is_word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn is_standard_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')
}

fn is_bearer_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'+' | b'/' | b'=' | b'-')
}

fn is_google_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'+' | b'/' | b'-')
}

fn is_base64url_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')
}

/// Matches `Bearer <token>` (case-insensitive `Bearer`, 1+ spaces/tabs, 1+ token chars).
fn match_bearer_token(bytes: &[u8], start: usize) -> Option<usize> {
    let rest = bytes.get(start..)?;
    if rest.len() < 8 {
        return None;
    }
    if !rest[..6].eq_ignore_ascii_case(b"bearer") {
        return None;
    }

    let mut idx = start + 6;
    let ws_start = idx;
    while idx < bytes.len() && (bytes[idx] == b' ' || bytes[idx] == b'\t') {
        idx += 1;
    }
    if idx == ws_start {
        return None;
    }

    let tok_start = idx;
    while idx < bytes.len() && is_bearer_token_char(bytes[idx]) {
        idx += 1;
    }

    // Avoid eating a sentence-ending period after a non-JWT token unless token has internal dots.
    let mut end = idx;
    if end > tok_start && bytes[end - 1] == b'.' && !bytes[tok_start..end - 1].contains(&b'.') {
        end -= 1;
    }

    if end > tok_start { Some(end) } else { None }
}

/// Matches `ya29.*`, `xox[bpa]-*`, `sk-*`, `rain_live_*`, and `elk_*`.
fn match_prefixed_secret(bytes: &[u8], start: usize) -> Option<usize> {
    let rest = bytes.get(start..)?;

    if rest.starts_with(b"ya29.") {
        let tok_start = start + 5;
        let mut idx = tok_start;
        while idx < bytes.len() && is_google_token_char(bytes[idx]) {
            idx += 1;
        }
        // Preserve a trailing sentence period if it follows a token character.
        while idx > tok_start && bytes[idx - 1] == b'.' {
            idx -= 1;
        }
        return if idx > tok_start { Some(idx) } else { None };
    }

    let prefix_len = if rest.starts_with(b"rain_live_") {
        Some(10)
    } else if rest.starts_with(b"xoxb-") || rest.starts_with(b"xoxp-") || rest.starts_with(b"xoxa-")
    {
        Some(5)
    } else if rest.starts_with(b"elk_") {
        Some(4)
    } else if rest.starts_with(b"sk-") {
        Some(3)
    } else {
        None
    }?;

    let tok_start = start + prefix_len;
    let mut idx = tok_start;
    while idx < bytes.len() && is_standard_token_char(bytes[idx]) {
        idx += 1;
    }
    if idx > tok_start { Some(idx) } else { None }
}

/// Matches JWTs starting with `eyJ` (base64url of `{"`).
///
/// Matches both full multi-segment `eyJ<hdr>.<payload>[.<sig>]` JWTs and truncated
/// `eyJ<base64url>` headers of at least 10 total characters.
fn match_jwt(bytes: &[u8], start: usize) -> Option<usize> {
    let rest = bytes.get(start..)?;
    if !rest.starts_with(b"eyJ") {
        return None;
    }

    let mut idx = start + 3;
    while idx < bytes.len() && is_base64url_char(bytes[idx]) {
        idx += 1;
    }
    let header_end = idx;
    if header_end == start + 3 {
        return None;
    }

    // Check for `.payload` (and optional `.signature`) segments.
    if idx < bytes.len() && bytes[idx] == b'.' {
        let after_dot1 = idx + 1;
        let mut p_idx = after_dot1;
        while p_idx < bytes.len() && is_base64url_char(bytes[p_idx]) {
            p_idx += 1;
        }
        if p_idx > after_dot1 {
            let mut end = p_idx;
            if end < bytes.len() && bytes[end] == b'.' {
                let after_dot2 = end + 1;
                let mut s_idx = after_dot2;
                while s_idx < bytes.len() && is_base64url_char(bytes[s_idx]) {
                    s_idx += 1;
                }
                // Consume third segment (and the second dot for unsigned `alg:none` JWTs or signed JWTs).
                if s_idx > after_dot2 {
                    end = s_idx;
                }
            }
            return Some(end);
        }
    }

    // Fallback for truncated JWT header strings in logs (e.g., `eyJhbGciOiJIUzI1NiJ9`).
    if header_end - start >= 10 {
        Some(header_end)
    } else {
        None
    }
}

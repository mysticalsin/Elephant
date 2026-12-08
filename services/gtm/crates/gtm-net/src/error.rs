// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Error types for SSRF protection and outbound networking in `gtm-net`.

use std::net::IpAddr;

use thiserror::Error;

/// Errors returned by SSRF validation and [`crate::PinnedHttpClient`].
#[derive(Debug, Error)]
pub enum NetError {
    /// Raw URL could not be parsed or contained forbidden control characters.
    #[error("invalid URL: {0}")]
    InvalidUrl(String),

    /// URL scheme was not `https` (or `http` on loopback in explicit dev mode).
    #[error("disallowed URL scheme: {0}")]
    DisallowedScheme(String),

    /// URL contained userinfo (`user@host`) or authority backslash confusion.
    #[error("URL userinfo is not allowed")]
    UserinfoNotAllowed,

    /// URL targeted a disallowed port (only port 443 is permitted for HTTPS egress).
    #[error("disallowed port: {0}")]
    DisallowedPort(u16),

    /// URL used a raw IPv4 or IPv6 literal instead of a DNS hostname.
    #[error("raw IP literal host is not allowed: {0}")]
    IpLiteralNotAllowed(String),

    /// URL hostname was missing, local-only, or malformed.
    #[error("disallowed hostname: {0}")]
    DisallowedHost(String),

    /// URL hostname did not match the configured host allowlist.
    #[error("host is not in allowed_hosts: {0}")]
    HostNotAllowed(String),

    /// Pre-connect DNS resolution failed.
    #[error("DNS resolution failed for host {host}: {source}")]
    DnsResolutionFailed {
        host: String,
        #[source]
        source: std::io::Error,
    },

    /// Pre-connect DNS resolution returned zero socket addresses.
    #[error("DNS resolution returned no addresses for host {0}")]
    DnsResolutionEmpty(String),

    /// One or more resolved IP addresses failed the global public IP check.
    #[error("resolved IP {ip} for host {host} is not a public global IP")]
    NonGlobalIp { host: String, ip: IpAddr },

    /// Failed to build the pinned `reqwest::Client`.
    #[error("failed to construct pinned HTTP client: {0}")]
    HttpClientBuild(#[source] reqwest::Error),

    /// Outbound HTTP request failed.
    #[error("outbound HTTP request failed: {0}")]
    HttpRequest(#[source] reqwest::Error),
}

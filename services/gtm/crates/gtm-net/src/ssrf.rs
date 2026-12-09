// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! SSRF IP validation, strict HTTPS egress URL validation, and DNS-pinned HTTP client.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use reqwest::header::HeaderMap;
use reqwest::{Client, Method, Response, redirect};
use serde::Serialize;
use url::{Host, Url};

use crate::error::NetError;

/// Default TCP/TLS connect timeout for outbound requests.
pub const DEFAULT_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

/// Default total request timeout for outbound requests.
pub const DEFAULT_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// Returns `true` if and only if `ip` is a globally routable public unicast IP address.
///
/// Rejects all non-global IPv4 ranges:
/// - `0.0.0.0/8` (this network / unspecified)
/// - `10.0.0.0/8` (RFC 1918 private)
/// - `100.64.0.0/10` (RFC 6598 CGNAT / shared space)
/// - `127.0.0.0/8` (loopback)
/// - `169.254.0.0/16` (link-local & cloud IMDS `169.254.169.254`)
/// - `172.16.0.0/12` (RFC 1918 private)
/// - `192.0.0.0/24` (IETF protocol assignments)
/// - `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` (TEST-NET documentation)
/// - `192.168.0.0/16` (RFC 1918 private)
/// - `198.18.0.0/15` (benchmarking)
/// - `224.0.0.0/4` (multicast)
/// - `240.0.0.0/4` (reserved & limited broadcast `255.255.255.255`)
///
/// Rejects all non-global IPv6 ranges:
/// - `::`, `::1`, `::/96` (unspecified, loopback, deprecated IPv4-compatible)
/// - `::ffff:0:0/96` (IPv4-mapped IPv6 addresses — unconditionally rejected!)
/// - `::ffff:0:0:0/96` (IPv4-translated)
/// - `64:ff9b::/96`, `64:ff9b:1::/48` (NAT64 translation)
/// - `100::/64` (discard-only)
/// - `2001::/32` (Teredo), `2001:2::/48` (benchmarking), `2001:10::/28` (ORCHID), `2001:db8::/32` (docs)
/// - `2002::/16` (6to4 tunneling)
/// - `fc00::/7` (Unique Local Addresses)
/// - `fe80::/10` (link-local), `fec0::/10` (deprecated site-local)
/// - `ff00::/8` (multicast)
/// - Everything outside IANA Global Unicast `2000::/3`
pub const fn is_public_global_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_global_ipv4(v4),
        IpAddr::V6(v6) => is_public_global_ipv6(v6),
    }
}

const fn is_public_global_ipv4(v4: Ipv4Addr) -> bool {
    let [a, b, c, _d] = v4.octets();

    // 0.0.0.0/8 (unspecified / this network)
    if a == 0 {
        return false;
    }
    // 10.0.0.0/8 (RFC 1918)
    if a == 10 {
        return false;
    }
    // 100.64.0.0/10 (RFC 6598 CGNAT)
    if a == 100 && (b & 0b1100_0000) == 64 {
        return false;
    }
    // 127.0.0.0/8 (loopback)
    if a == 127 {
        return false;
    }
    // 169.254.0.0/16 (link-local / cloud metadata)
    if a == 169 && b == 254 {
        return false;
    }
    // 172.16.0.0/12 (RFC 1918)
    if a == 172 && (b & 0b1111_0000) == 16 {
        return false;
    }
    // 192.0.0.0/24 (IETF protocol assignments) & 192.0.2.0/24 (TEST-NET-1)
    if a == 192 && b == 0 && (c == 0 || c == 2) {
        return false;
    }
    // 192.168.0.0/16 (RFC 1918)
    if a == 192 && b == 168 {
        return false;
    }
    // 198.18.0.0/15 (benchmarking)
    if a == 198 && (b == 18 || b == 19) {
        return false;
    }
    // 198.51.100.0/24 (TEST-NET-2)
    if a == 198 && b == 51 && c == 100 {
        return false;
    }
    // 203.0.113.0/24 (TEST-NET-3)
    if a == 203 && b == 0 && c == 113 {
        return false;
    }
    // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved + 255.255.255.255 broadcast)
    if a >= 224 {
        return false;
    }

    true
}

const fn is_public_global_ipv6(v6: Ipv6Addr) -> bool {
    let [s0, s1, s2, s3, s4, s5, _s6, _s7] = v6.segments();

    // ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible)
    if s0 == 0 && s1 == 0 && s2 == 0 && s3 == 0 && s4 == 0 && s5 == 0 {
        return false;
    }
    // ::ffff:0:0/96 (IPv4-mapped IPv6 — unconditionally rejected)
    if s0 == 0 && s1 == 0 && s2 == 0 && s3 == 0 && s4 == 0 && s5 == 0xffff {
        return false;
    }
    // ::ffff:0:0:0/96 (IPv4-translated)
    if s0 == 0 && s1 == 0 && s2 == 0 && s3 == 0 && s4 == 0xffff && s5 == 0 {
        return false;
    }
    // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
    if s0 == 0x0064 && s1 == 0xff9b {
        return false;
    }
    // 100::/64 (discard-only)
    if s0 == 0x0100 && s1 == 0 && s2 == 0 && s3 == 0 {
        return false;
    }
    // fc00::/7 (Unique Local Address)
    if (s0 & 0xfe00) == 0xfc00 {
        return false;
    }
    // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
    if (s0 & 0xffc0) == 0xfe80 || (s0 & 0xffc0) == 0xfec0 {
        return false;
    }
    // ff00::/8 (multicast)
    if (s0 & 0xff00) == 0xff00 {
        return false;
    }
    // Only IANA Global Unicast 2000::/3 is publicly routable.
    if (s0 & 0xe000) != 0x2000 {
        return false;
    }
    // Exclude special-purpose sub-blocks inside 2000::/3:
    // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:db8::/32 (documentation), 2001:10::/28 (ORCHID)
    if s0 == 0x2001
        && (s1 == 0x0000
            || (s1 == 0x0002 && s2 == 0x0000)
            || s1 == 0x0db8
            || (s1 & 0xfff0) == 0x0010)
    {
        return false;
    }
    // 2002::/16 (6to4 tunneling, embeds arbitrary IPv4)
    if s0 == 0x2002 {
        return false;
    }

    true
}

/// Validates an outbound egress URL under strict production SSRF policy.
///
/// Enforces:
/// - `https://` scheme only
/// - port 443 only
/// - no userinfo (`user@host`) or authority backslash confusion
/// - DNS hostname only (rejects raw IPv4/IPv6 literals, `localhost`, `.local`, `.internal`, single-label hosts)
/// - optional host allowlist matching (exact host or strict `*.domain.tld` wildcard)
pub fn validate_egress_url(
    raw_url: &str,
    allowed_hosts_opt: Option<&[&str]>,
) -> Result<Url, NetError> {
    validate_egress_url_internal(raw_url, allowed_hosts_opt, false)
}

/// Validates an outbound URL while permitting local loopback targets (`http://127.0.0.1:<port>`,
/// `http://[::1]:<port>`, `http://localhost:<port>`) for local stub integration tests only.
///
/// Non-loopback URLs still undergo full strict HTTPS-443, non-IP-literal, and host validation.
pub fn validate_egress_url_allow_loopback_for_dev(
    raw_url: &str,
    allowed_hosts_opt: Option<&[&str]>,
) -> Result<Url, NetError> {
    validate_egress_url_internal(raw_url, allowed_hosts_opt, true)
}

fn validate_egress_url_internal(
    raw_url: &str,
    allowed_hosts_opt: Option<&[&str]>,
    allow_loopback_for_dev: bool,
) -> Result<Url, NetError> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err(NetError::InvalidUrl(
            "URL is empty or contains control characters".to_owned(),
        ));
    }

    if raw_authority_has_userinfo_or_backslash(trimmed) {
        return Err(NetError::UserinfoNotAllowed);
    }

    let parsed = Url::parse(trimmed).map_err(|e| NetError::InvalidUrl(e.to_string()))?;

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(NetError::UserinfoNotAllowed);
    }

    if allow_loopback_for_dev && is_loopback_dev_url(&parsed) {
        if let Some(allowed) = allowed_hosts_opt {
            let host_str = parsed
                .host_str()
                .ok_or_else(|| NetError::DisallowedHost("missing host".to_owned()))?;
            enforce_allowed_hosts(host_str, allowed)?;
        }
        return Ok(parsed);
    }

    if parsed.scheme() != "https" {
        return Err(NetError::DisallowedScheme(parsed.scheme().to_owned()));
    }

    let port = parsed
        .port_or_known_default()
        .ok_or(NetError::DisallowedPort(0))?;
    if port != 443 {
        return Err(NetError::DisallowedPort(port));
    }

    let domain = match parsed.host() {
        Some(Host::Domain(domain)) => domain,
        Some(Host::Ipv4(ip)) => return Err(NetError::IpLiteralNotAllowed(ip.to_string())),
        Some(Host::Ipv6(ip)) => return Err(NetError::IpLiteralNotAllowed(ip.to_string())),
        None => return Err(NetError::DisallowedHost("missing host".to_owned())),
    };

    let canonical_host = domain.trim_end_matches('.').to_ascii_lowercase();
    let is_disallowed_tld = canonical_host
        .rsplit('.')
        .next()
        .is_some_and(|tld| matches!(tld, "localhost" | "local" | "internal"));
    if canonical_host.is_empty()
        || !canonical_host.contains('.')
        || canonical_host.parse::<IpAddr>().is_ok()
        || canonical_host == "localhost"
        || is_disallowed_tld
        || canonical_host.split('.').any(str::is_empty)
    {
        return Err(NetError::DisallowedHost(domain.to_owned()));
    }

    if let Some(allowed) = allowed_hosts_opt {
        enforce_allowed_hosts(&canonical_host, allowed)?;
    }

    Ok(parsed)
}

fn raw_authority_has_userinfo_or_backslash(raw_url: &str) -> bool {
    let Some((_, after_scheme)) = raw_url.split_once("://") else {
        return false;
    };
    let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    authority.contains('@') || authority.contains('\\')
}

fn is_loopback_dev_url(parsed: &Url) -> bool {
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    match parsed.host() {
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        Some(Host::Domain(domain)) => {
            let norm = domain.trim_end_matches('.').to_ascii_lowercase();
            norm == "localhost"
        }
        None => false,
    }
}

fn enforce_allowed_hosts(canonical_host: &str, allowed_hosts: &[&str]) -> Result<(), NetError> {
    let host_norm = canonical_host.trim_end_matches('.').to_ascii_lowercase();
    for entry in allowed_hosts {
        let pattern = entry.trim().trim_end_matches('.').to_ascii_lowercase();
        if pattern.is_empty() {
            continue;
        }
        if let Some(suffix) = pattern.strip_prefix("*.") {
            // Strict subdomain match: `api.example.com` matches `*.example.com`,
            // while `evil-example.com` and bare `example.com` do NOT.
            if let Some(prefix) = host_norm.strip_suffix(suffix)
                && prefix.len() >= 2
                && prefix.ends_with('.')
            {
                return Ok(());
            }
        } else if host_norm == pattern {
            return Ok(());
        }
    }
    Err(NetError::HostNotAllowed(canonical_host.to_owned()))
}

/// Verifies that every resolved socket address satisfies the egress IP policy.
///
/// Fails closed if `addrs` is empty or if **any** resolved IP fails validation.
pub fn validate_resolved_addrs(
    host: &str,
    addrs: &[SocketAddr],
    allow_loopback_only: bool,
) -> Result<(), NetError> {
    if addrs.is_empty() {
        return Err(NetError::DnsResolutionEmpty(host.to_owned()));
    }
    for addr in addrs {
        let ip = addr.ip();
        let allowed = if allow_loopback_only {
            ip.is_loopback()
        } else {
            is_public_global_ip(ip)
        };
        if !allowed {
            return Err(NetError::NonGlobalIp {
                host: host.to_owned(),
                ip,
            });
        }
    }
    Ok(())
}

/// SSRF-hardened HTTP client that pre-resolves DNS, validates every resolved IP via
/// [`is_public_global_ip`], pins those exact addresses via `reqwest::ClientBuilder::resolve_to_addrs`,
/// and disables automatic HTTP redirects (`redirect::Policy::none()`).
#[derive(Debug, Clone)]
pub struct PinnedHttpClient {
    allowed_hosts: Option<Vec<String>>,
    connect_timeout: Duration,
    request_timeout: Duration,
    allow_loopback_for_dev: bool,
}

impl Default for PinnedHttpClient {
    fn default() -> Self {
        Self::new()
    }
}

impl PinnedHttpClient {
    /// Creates a strict production [`PinnedHttpClient`] allowing HTTPS on port 443 to public global IPs.
    pub const fn new() -> Self {
        Self {
            allowed_hosts: None,
            connect_timeout: DEFAULT_CONNECT_TIMEOUT,
            request_timeout: DEFAULT_REQUEST_TIMEOUT,
            allow_loopback_for_dev: false,
        }
    }

    /// Creates a strict production [`PinnedHttpClient`] restricted to an explicit host allowlist.
    pub fn with_allowed_hosts<I, S>(hosts: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self {
            allowed_hosts: Some(hosts.into_iter().map(Into::into).collect()),
            connect_timeout: DEFAULT_CONNECT_TIMEOUT,
            request_timeout: DEFAULT_REQUEST_TIMEOUT,
            allow_loopback_for_dev: false,
        }
    }

    /// Creates a dev/test [`PinnedHttpClient`] that additionally permits local loopback stub servers
    /// (`127.0.0.1`, `[::1]`, `localhost`) while keeping all non-loopback targets strictly guarded.
    pub const fn allow_loopback_for_dev() -> Self {
        Self {
            allowed_hosts: None,
            connect_timeout: DEFAULT_CONNECT_TIMEOUT,
            request_timeout: DEFAULT_REQUEST_TIMEOUT,
            allow_loopback_for_dev: true,
        }
    }

    /// Configures connect and overall request timeouts.
    #[must_use]
    pub const fn with_timeouts(
        mut self,
        connect_timeout: Duration,
        request_timeout: Duration,
    ) -> Self {
        self.connect_timeout = connect_timeout;
        self.request_timeout = request_timeout;
        self
    }

    /// Validates `raw_url`, performs pre-connect `tokio::net::lookup_host`, verifies every resolved IP,
    /// and constructs a single-target DNS-pinned `reqwest::Client` with redirects disabled.
    pub async fn resolve_and_build_client(
        &self,
        raw_url: &str,
    ) -> Result<(Client, Url, Vec<SocketAddr>), NetError> {
        let allowed_refs: Option<Vec<&str>> = self
            .allowed_hosts
            .as_ref()
            .map(|list| list.iter().map(String::as_str).collect());

        let url = validate_egress_url_internal(
            raw_url,
            allowed_refs.as_deref(),
            self.allow_loopback_for_dev,
        )?;

        let host = url
            .host_str()
            .ok_or_else(|| NetError::DisallowedHost("missing host".to_owned()))?;
        let port = url
            .port_or_known_default()
            .ok_or(NetError::DisallowedPort(0))?;
        let is_dev_loopback_target = self.allow_loopback_for_dev && is_loopback_dev_url(&url);

        let addrs: Vec<SocketAddr> = match url.host() {
            Some(Host::Ipv4(ip)) => vec![SocketAddr::new(IpAddr::V4(ip), port)],
            Some(Host::Ipv6(ip)) => vec![SocketAddr::new(IpAddr::V6(ip), port)],
            Some(Host::Domain(domain)) => tokio::net::lookup_host((domain, port))
                .await
                .map_err(|source| NetError::DnsResolutionFailed {
                    host: domain.to_owned(),
                    source,
                })?
                .collect(),
            None => return Err(NetError::DisallowedHost("missing host".to_owned())),
        };

        validate_resolved_addrs(host, &addrs, is_dev_loopback_target)?;

        let mut builder = Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(self.connect_timeout)
            .timeout(self.request_timeout);

        if let Some(Host::Domain(domain)) = url.host() {
            builder = builder.resolve_to_addrs(domain, &addrs);
        }

        let client = builder.build().map_err(NetError::HttpClientBuild)?;
        Ok((client, url, addrs))
    }

    /// Executes an HTTP `GET` request through the DNS-pinned client.
    pub async fn get(&self, raw_url: &str) -> Result<Response, NetError> {
        self.execute(Method::GET, raw_url, None, None).await
    }

    /// Executes an HTTP `POST` request with a JSON payload through the DNS-pinned client.
    pub async fn post_json<T: Serialize + ?Sized>(
        &self,
        raw_url: &str,
        body: &T,
    ) -> Result<Response, NetError> {
        let (client, url, _addrs) = self.resolve_and_build_client(raw_url).await?;
        client
            .post(url)
            .json(body)
            .send()
            .await
            .map_err(NetError::HttpRequest)
    }

    /// Executes an arbitrary HTTP request through the DNS-pinned client.
    pub async fn execute(
        &self,
        method: Method,
        raw_url: &str,
        headers: Option<HeaderMap>,
        body: Option<Vec<u8>>,
    ) -> Result<Response, NetError> {
        let (client, url, _addrs) = self.resolve_and_build_client(raw_url).await?;
        let mut req = client.request(method, url);
        if let Some(hdrs) = headers {
            req = req.headers(hdrs);
        }
        if let Some(bytes) = body {
            req = req.body(bytes);
        }
        req.send().await.map_err(NetError::HttpRequest)
    }
}

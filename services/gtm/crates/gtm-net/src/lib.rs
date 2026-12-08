// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room
#![forbid(unsafe_code)]

//! Clean-room SSRF protection, DNS-pinned outbound HTTP client, and deterministic
//! email deliverability health evaluation for Elephant GTM core.

pub mod dns_health;
pub mod error;
pub mod ssrf;

pub use dns_health::{
    DkimRecord, DnsHealthCheck, DnsHealthInput, DnsHealthReport, HealthSeverity,
    MAX_SPF_DNS_LOOKUPS, MIN_RDAP_AGE_DAYS, OverallHealthStatus, RblQueryResult,
    count_spf_dns_lookups, evaluate_dns_health, is_rbl_resolver_refusal_sentinel,
};
pub use error::NetError;
pub use ssrf::{
    DEFAULT_CONNECT_TIMEOUT, DEFAULT_REQUEST_TIMEOUT, PinnedHttpClient, is_public_global_ip,
    validate_egress_url, validate_egress_url_allow_loopback_for_dev, validate_resolved_addrs,
};

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
    use tokio::net::TcpListener;

    use crate::{
        DkimRecord, DnsHealthInput, HealthSeverity, NetError, OverallHealthStatus,
        PinnedHttpClient, RblQueryResult, count_spf_dns_lookups, evaluate_dns_health,
        is_public_global_ip, is_rbl_resolver_refusal_sentinel, validate_egress_url,
        validate_egress_url_allow_loopback_for_dev, validate_resolved_addrs,
    };

    #[test]
    fn public_global_ip_blocks_all_private_special_and_mapped_ranges() {
        let blocked: &[&str] = &[
            // IPv4 non-global ranges
            "0.0.0.0",
            "0.1.2.3",
            "10.0.0.1",
            "10.255.255.255",
            "100.64.0.1",
            "100.127.255.254",
            "127.0.0.1",
            "127.255.255.254",
            "169.254.169.254",
            "169.254.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.0.0.1",
            "192.0.2.1",
            "192.168.0.1",
            "192.168.255.255",
            "198.18.0.1",
            "198.19.255.254",
            "198.51.100.1",
            "203.0.113.1",
            "224.0.0.1",
            "239.255.255.255",
            "240.0.0.1",
            "255.255.255.255",
            // IPv6 non-global ranges
            "::",
            "::1",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.1",
            "::ffff:8.8.8.8", // ALL ::ffff:0:0/96 IPv4-mapped rejected unconditionally
            "64:ff9b::169.254.169.254",
            "fc00::1",
            "fd12:3456:789a::1",
            "fe80::1",
            "febf::1",
            "ff02::1",
            "2001:db8::1",
            "2001::1",
            "2002:7f00:0001::1",
        ];

        for ip_str in blocked {
            let ip: IpAddr = ip_str.parse().unwrap();
            assert!(
                !is_public_global_ip(ip),
                "expected {ip_str} to be rejected as non-global"
            );
        }

        let allowed: &[&str] = &[
            "1.1.1.1",
            "8.8.8.8",
            "93.184.216.34",
            "100.63.255.255",
            "100.128.0.1",
            "172.15.255.255",
            "172.32.0.1",
            "198.17.255.255",
            "198.20.0.1",
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
        ];

        for ip_str in allowed {
            let ip: IpAddr = ip_str.parse().unwrap();
            assert!(
                is_public_global_ip(ip),
                "expected {ip_str} to be accepted as public global"
            );
        }
    }

    #[test]
    fn egress_url_validator_blocks_ssrf_bypasses() {
        // Cloud metadata over HTTP
        assert!(matches!(
            validate_egress_url("http://169.254.169.254/latest/meta-data/", None),
            Err(NetError::DisallowedScheme(_))
        ));
        // Cloud metadata over HTTPS (raw IP literal)
        assert!(matches!(
            validate_egress_url("https://169.254.169.254/latest/meta-data/", None),
            Err(NetError::IpLiteralNotAllowed(_))
        ));
        // IPv4-mapped IPv6 loopback and metadata literals
        assert!(matches!(
            validate_egress_url("https://[::ffff:127.0.0.1]/admin", None),
            Err(NetError::IpLiteralNotAllowed(_))
        ));
        assert!(matches!(
            validate_egress_url("https://[::ffff:169.254.169.254]/latest/meta-data/", None),
            Err(NetError::IpLiteralNotAllowed(_))
        ));
        // RFC 1918 literal & obfuscated decimal/hex IPv4 literals
        assert!(matches!(
            validate_egress_url("https://10.0.0.1/internal", None),
            Err(NetError::IpLiteralNotAllowed(_))
        ));
        assert!(matches!(
            validate_egress_url("https://2130706433/", None),
            Err(NetError::IpLiteralNotAllowed(_))
        ));
        assert!(matches!(
            validate_egress_url("https://0x7f000001/", None),
            Err(NetError::IpLiteralNotAllowed(_))
        ));
        // Userinfo bypass attempts
        assert!(matches!(
            validate_egress_url("https://user@example.com/hook", None),
            Err(NetError::UserinfoNotAllowed)
        ));
        assert!(matches!(
            validate_egress_url("https://user:pass@example.com/hook", None),
            Err(NetError::UserinfoNotAllowed)
        ));
        assert!(matches!(
            validate_egress_url("https://@example.com/hook", None),
            Err(NetError::UserinfoNotAllowed)
        ));
        assert!(matches!(
            validate_egress_url("https://evil.com\\@example.com/hook", None),
            Err(NetError::UserinfoNotAllowed)
        ));
        // Non-443 port rejected
        assert!(matches!(
            validate_egress_url("https://api.example.com:8443/v1", None),
            Err(NetError::DisallowedPort(8443))
        ));
        // Local/internal hostnames rejected
        assert!(matches!(
            validate_egress_url("https://localhost/api", None),
            Err(NetError::DisallowedHost(_))
        ));
        assert!(matches!(
            validate_egress_url("https://metadata.google.internal/computeMetadata/v1/", None),
            Err(NetError::DisallowedHost(_))
        ));
        assert!(matches!(
            validate_egress_url("https://redis/0", None),
            Err(NetError::DisallowedHost(_))
        ));

        // Valid HTTPS 443 URL (including @ inside path/query, NOT authority)
        let ok = validate_egress_url(
            "https://api.cal.diy/v2/bookings?email=alice@acme.com",
            Some(&["*.cal.diy"]),
        )
        .unwrap();
        assert_eq!(ok.host_str(), Some("api.cal.diy"));

        // Wildcard allowlist must not match suffix spoof or bare apex
        assert!(matches!(
            validate_egress_url("https://evil-cal.diy/v2", Some(&["*.cal.diy"])),
            Err(NetError::HostNotAllowed(_))
        ));
        assert!(matches!(
            validate_egress_url("https://cal.diy/v2", Some(&["*.cal.diy"])),
            Err(NetError::HostNotAllowed(_))
        ));

        // Explicit dev loopback helper permits loopback stub but still blocks metadata & userinfo!
        validate_egress_url_allow_loopback_for_dev("http://127.0.0.1:18080/health", None).unwrap();
        assert!(matches!(
            validate_egress_url_allow_loopback_for_dev("http://169.254.169.254/latest", None),
            Err(NetError::DisallowedScheme(_))
        ));
        assert!(matches!(
            validate_egress_url_allow_loopback_for_dev("http://user@127.0.0.1:18080/", None),
            Err(NetError::UserinfoNotAllowed)
        ));
    }

    #[test]
    fn mixed_dns_resolution_fails_closed_if_any_ip_is_non_global() {
        let public = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34)), 443);
        let imds = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254)), 443);
        let mapped_imds = SocketAddr::new(
            IpAddr::V6("::ffff:169.254.169.254".parse::<Ipv6Addr>().unwrap()),
            443,
        );

        validate_resolved_addrs("example.com", &[public], false).unwrap();

        assert!(matches!(
            validate_resolved_addrs("rebind.example.com", &[public, imds], false),
            Err(NetError::NonGlobalIp { .. })
        ));
        assert!(matches!(
            validate_resolved_addrs("mapped.example.com", &[public, mapped_imds], false),
            Err(NetError::NonGlobalIp { .. })
        ));
        assert!(matches!(
            validate_resolved_addrs("empty.example.com", &[], false),
            Err(NetError::DnsResolutionEmpty(_))
        ));
    }

    #[tokio::test]
    async fn pinned_http_client_loopback_dev_stub_disables_redirects_and_strict_blocks_loopback() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = sock.read(&mut buf).await;
            // Respond with 302 redirect to AWS IMDS — PinnedHttpClient MUST NOT follow redirects!
            let resp = concat!(
                "HTTP/1.1 302 Found\r\n",
                "Location: http://169.254.169.254/latest/meta-data/\r\n",
                "Content-Length: 0\r\n",
                "Connection: close\r\n\r\n"
            );
            sock.write_all(resp.as_bytes()).await.unwrap();
        });

        let url = format!("http://127.0.0.1:{}/redirect-test", addr.port());

        // Strict production client MUST reject loopback URL before connecting.
        let strict = PinnedHttpClient::new();
        assert!(matches!(
            strict.get(&url).await,
            Err(NetError::DisallowedScheme(_))
        ));

        // Dev loopback client connects to local stub and returns the 302 directly (no redirect follow).
        let dev_client = PinnedHttpClient::allow_loopback_for_dev();
        let resp = dev_client.get(&url).await.unwrap();
        assert_eq!(resp.status().as_u16(), 302);
        server.await.unwrap();
    }

    fn healthy_baseline_input() -> DnsHealthInput {
        DnsHealthInput {
            domain: "acme.com".to_owned(),
            mx_records: vec!["aspmx.l.google.com".to_owned()],
            txt_records: vec![
                "v=spf1 include:_spf.google.com include:sendgrid.net ip4:203.0.113.5 -all"
                    .to_owned(),
            ],
            dmarc_records: vec![
                "v=DMARC1; p=reject; rua=mailto:dmarc@acme.com; adkim=s; aspf=s".to_owned(),
            ],
            dkim_records: vec![DkimRecord {
                selector: "google".to_owned(),
                txt_value: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A".to_owned(),
            }],
            extra_spf_lookups: 0,
            rdap_domain_age_days: Some(365),
            rbl_results: vec![RblQueryResult {
                list_name: "zen.spamhaus.org".to_owned(),
                returned_ips: vec![],
            }],
        }
    }

    #[test]
    fn deliverability_healthy_domain_scores_100_and_send_ready() {
        let report = evaluate_dns_health(&healthy_baseline_input());
        assert_eq!(report.overall_status, OverallHealthStatus::Healthy);
        assert_eq!(report.score, 100);
        assert!(report.send_ready);
        assert_eq!(report.spf_dns_lookups, 2);
        assert!(
            report
                .checks
                .iter()
                .all(|c| c.severity == HealthSeverity::Pass)
        );
    }

    #[test]
    fn deliverability_spf_edge_cases_lookups_plus_all_and_multiple_records() {
        assert_eq!(
            count_spf_dns_lookups(
                "v=spf1 include:a.com a a:mail.a.com/24 mx mx:a.com ptr exists:x.a.com ip4:1.2.3.4 ip6:2001:db8::/32 redirect=b.com"
            ),
            8
        );

        // Multiple SPF records -> Fail (PermError)
        let mut multi_spf = healthy_baseline_input();
        multi_spf
            .txt_records
            .push("v=spf1 include:mailgun.org ~all".to_owned());
        let r_multi = evaluate_dns_health(&multi_spf);
        assert_eq!(r_multi.overall_status, OverallHealthStatus::Unhealthy);
        assert!(!r_multi.send_ready);
        assert_eq!(
            r_multi.checks.iter().find(|c| c.check == "spf").unwrap().severity,
            HealthSeverity::Fail
        );

        // > 10 lookups -> Fail
        let mut too_many = healthy_baseline_input();
        too_many.txt_records = vec![
            "v=spf1 include:1.a include:2.a include:3.a include:4.a include:5.a include:6.a include:7.a include:8.a include:9.a include:10.a include:11.a -all".to_owned(),
        ];
        let r_11 = evaluate_dns_health(&too_many);
        assert_eq!(r_11.spf_dns_lookups, 11);
        assert!(!r_11.send_ready);
        assert_eq!(
            r_11.checks.iter().find(|c| c.check == "spf").unwrap().severity,
            HealthSeverity::Fail
        );

        // Exactly 10 lookups -> Pass
        let mut exact_10 = healthy_baseline_input();
        exact_10.txt_records = vec![
            "v=spf1 include:1.a include:2.a include:3.a include:4.a include:5.a include:6.a include:7.a include:8.a include:9.a mx ~all".to_owned(),
        ];
        let r_10 = evaluate_dns_health(&exact_10);
        assert_eq!(r_10.spf_dns_lookups, 10);
        assert!(r_10.send_ready);
        assert_eq!(
            r_10.checks.iter().find(|c| c.check == "spf").unwrap().severity,
            HealthSeverity::Pass
        );

        // +all and bare unqualified `all` -> Fail
        for bad_spf in ["v=spf1 ip4:1.2.3.4 +all", "v=spf1 ip4:1.2.3.4 all"] {
            let mut plus_all = healthy_baseline_input();
            plus_all.txt_records = vec![bad_spf.to_owned()];
            let r = evaluate_dns_health(&plus_all);
            assert!(!r.send_ready);
            assert_eq!(
                r.checks.iter().find(|c| c.check == "spf").unwrap().severity,
                HealthSeverity::Fail
            );
        }
    }

    #[test]
    fn deliverability_dmarc_dkim_mx_rdap_and_rbl_sentinel_behavior() {
        // DMARC p=none and RDAP < 30d downgrade to Warning (not Fail)
        let mut warn_input = healthy_baseline_input();
        warn_input.dmarc_records = vec!["v=DMARC1; p=none; rua=mailto:dmarc@acme.com".to_owned()];
        warn_input.rdap_domain_age_days = Some(14);
        let r_warn = evaluate_dns_health(&warn_input);
        assert_eq!(r_warn.overall_status, OverallHealthStatus::Warning);
        assert!(r_warn.send_ready);
        assert_eq!(
            r_warn.checks.iter().find(|c| c.check == "dmarc").unwrap().severity,
            HealthSeverity::Warn
        );
        assert_eq!(
            r_warn
                .checks
                .iter()
                .find(|c| c.check == "rdap_age")
                .unwrap()
                .severity,
            HealthSeverity::Warn
        );
        assert_eq!(r_warn.score, 75);

        // RBL resolver refusal sentinel 127.255.255.254 MUST downgrade to Info (NOT false-positive blacklist!)
        assert!(is_rbl_resolver_refusal_sentinel(Ipv4Addr::new(
            127, 255, 255, 254
        )));
        assert!(is_rbl_resolver_refusal_sentinel(Ipv4Addr::new(
            127, 255, 255, 255
        )));
        assert!(!is_rbl_resolver_refusal_sentinel(Ipv4Addr::new(
            127, 0, 0, 2
        )));

        let mut sentinel_input = healthy_baseline_input();
        sentinel_input.rbl_results = vec![RblQueryResult {
            list_name: "zen.spamhaus.org".to_owned(),
            returned_ips: vec!["127.255.255.254".to_owned()],
        }];
        let r_sentinel = evaluate_dns_health(&sentinel_input);
        assert_eq!(r_sentinel.overall_status, OverallHealthStatus::Healthy);
        assert!(r_sentinel.send_ready);
        assert_eq!(r_sentinel.score, 100);
        assert_eq!(
            r_sentinel
                .checks
                .iter()
                .find(|c| c.check == "rbl:zen.spamhaus.org")
                .unwrap()
                .severity,
            HealthSeverity::Info
        );

        // Real RBL listing 127.0.0.2 MUST Fail even if accompanied by sentinel
        let mut listed_input = healthy_baseline_input();
        listed_input.rbl_results = vec![RblQueryResult {
            list_name: "zen.spamhaus.org".to_owned(),
            returned_ips: vec!["127.255.255.254".to_owned(), "127.0.0.2".to_owned()],
        }];
        let r_listed = evaluate_dns_health(&listed_input);
        assert_eq!(r_listed.overall_status, OverallHealthStatus::Unhealthy);
        assert!(!r_listed.send_ready);
        assert_eq!(
            r_listed
                .checks
                .iter()
                .find(|c| c.check == "rbl:zen.spamhaus.org")
                .unwrap()
                .severity,
            HealthSeverity::Fail
        );

        // Revoked DKIM (empty p=) and null MX "." both Fail
        let mut broken = healthy_baseline_input();
        broken.mx_records = vec![".".to_owned()];
        broken.dkim_records = vec![DkimRecord {
            selector: "google".to_owned(),
            txt_value: "v=DKIM1; p=".to_owned(),
        }];
        let r_broken = evaluate_dns_health(&broken);
        assert_eq!(r_broken.overall_status, OverallHealthStatus::Unhealthy);
        assert_eq!(
            r_broken.checks.iter().find(|c| c.check == "mx").unwrap().severity,
            HealthSeverity::Fail
        );
        assert_eq!(
            r_broken
                .checks
                .iter()
                .find(|c| c.check == "dkim")
                .unwrap()
                .severity,
            HealthSeverity::Fail
        );

        // DMARC p=quarantine passes, RDAP None is Info, and extra_spf_lookups counts toward 10-lookup cap
        let mut quarantine_input = healthy_baseline_input();
        quarantine_input.dmarc_records = vec!["v=DMARC1; p=quarantine".to_owned()];
        quarantine_input.rdap_domain_age_days = None;
        quarantine_input.extra_spf_lookups = 9; // 2 direct + 9 nested = 11 -> Fail
        let r_nested = evaluate_dns_health(&quarantine_input);
        assert_eq!(
            r_nested.checks.iter().find(|c| c.check == "dmarc").unwrap().severity,
            HealthSeverity::Pass
        );
        assert_eq!(
            r_nested
                .checks
                .iter()
                .find(|c| c.check == "rdap_age")
                .unwrap()
                .severity,
            HealthSeverity::Info
        );
        assert_eq!(r_nested.spf_dns_lookups, 11);
        assert_eq!(
            r_nested.checks.iter().find(|c| c.check == "spf").unwrap().severity,
            HealthSeverity::Fail
        );

        // Ensure OpenAPI schema generation works cleanly for DnsHealthReport.
        let _schema = <crate::DnsHealthReport as utoipa::PartialSchema>::schema();
    }
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Edge-to-Rust 13-line HMAC-SHA256 authentication middleware and Axum extractor.

use axum::body::{Body, to_bytes};
use axum::extract::{FromRequestParts, OriginalUri, Request, State};
use axum::http::HeaderMap;
use axum::http::request::Parts;
use axum::middleware::Next;
use axum::response::Response;
use chrono::Utc;
use gtm_crypto::{EdgeContext, EdgeHmacSigner, sha256_hex};
use gtm_domain::{CallerContext, PrincipalType};

use crate::error::ApiError;
use crate::state::AppState;

/// Maximum buffered request body size verified by the Edge HMAC middleware (4 MiB).
pub const MAX_AUTH_BODY_BYTES: usize = 4 * 1024 * 1024;

pub const HDR_CTX_VERSION: &str = "x-elephant-ctx-version";
pub const HDR_KID: &str = "x-elephant-kid";
pub const HDR_TENANT_ID: &str = "x-elephant-tenant-id";
pub const HDR_USER_ID: &str = "x-elephant-user-id";
pub const HDR_ROLE: &str = "x-elephant-role";
pub const HDR_SECTIONS: &str = "x-elephant-sections";
pub const HDR_PRINCIPAL_TYPE: &str = "x-elephant-principal-type";
pub const HDR_REQUEST_ID: &str = "x-elephant-request-id";
pub const HDR_TIMESTAMP: &str = "x-elephant-timestamp";
pub const HDR_BODY_SHA256: &str = "x-elephant-body-sha256";
pub const HDR_SIGNATURE: &str = "x-elephant-signature";

/// Verified caller identity extracted from signed Edge-to-Rust HMAC-SHA256 headers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthenticatedContext {
    pub tenant_id: String,
    pub user_id: String,
    pub role: String,
    pub sections: Vec<String>,
    pub principal_type: PrincipalType,
    pub request_id: String,
    pub kid: String,
    pub ctx_version: String,
}

impl AuthenticatedContext {
    /// Returns the database/audit string representation of `principal_type`.
    pub const fn principal_kind(&self) -> &'static str {
        self.principal_type.as_str()
    }

    /// Converts into the canonical domain [`CallerContext`].
    pub fn to_caller_context(&self) -> CallerContext {
        CallerContext {
            tenant_id: self.tenant_id.clone(),
            user_id: self.user_id.clone(),
            role: self.role.clone(),
            sections: self.sections.clone(),
            principal_type: self.principal_type,
        }
    }
}

impl<S> FromRequestParts<S> for AuthenticatedContext
where
    S: Send + Sync,
{
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl std::future::Future<Output = Result<Self, Self::Rejection>> + Send {
        let res = parts
            .extensions
            .get::<Self>()
            .cloned()
            .ok_or_else(|| ApiError::unauthorized("missing verified edge authentication context"));
        std::future::ready(res)
    }
}

fn required_header(headers: &HeaderMap, name: &'static str) -> Result<String, ApiError> {
    let raw = headers
        .get(name)
        .ok_or_else(|| ApiError::unauthorized(format!("missing required header `{name}`")))?;
    let val = raw
        .to_str()
        .map_err(|_| ApiError::unauthorized(format!("invalid UTF-8 in header `{name}`")))?;
    if val.is_empty() {
        return Err(ApiError::unauthorized(format!(
            "empty required header `{name}`"
        )));
    }
    Ok(val.to_owned())
}

fn optional_header(headers: &HeaderMap, name: &'static str) -> Result<String, ApiError> {
    match headers.get(name) {
        None => Ok(String::new()),
        Some(raw) => raw
            .to_str()
            .map(ToOwned::to_owned)
            .map_err(|_| ApiError::unauthorized(format!("invalid UTF-8 in header `{name}`"))),
    }
}

fn parse_principal_type(raw: &str) -> Result<PrincipalType, ApiError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "user" => Ok(PrincipalType::User),
        "agent" => Ok(PrincipalType::Agent),
        "system" => Ok(PrincipalType::System),
        "webhook" => Ok(PrincipalType::Webhook),
        other => Err(ApiError::unauthorized(format!(
            "unsupported principal_type `{other}`"
        ))),
    }
}

/// Maps an authenticated `/v1/gtm/<segment>` request path to its required Vision RBAC section.
pub fn required_section_for_path(path: &str) -> Option<&'static str> {
    let rest = path.strip_prefix("/v1/gtm/")?;
    let segment = rest.split('/').next().unwrap_or("");
    match segment {
        "crm" => Some("gtm.crm"),
        "connections" | "scheduling" => Some("gtm.connections"),
        "skills" | "rain" => Some("gtm.skills"),
        "prospecting" | "campaigns" | "outreach" | "outbox" | "mailboxes" | "linkedin" => {
            Some("gtm.outreach")
        }
        "inbox" => Some("gtm.inbox"),
        "agent" | "memory" | "security" => Some("gtm.agent"),
        "analytics" | "audit" => Some("gtm.analytics"),
        _ => None,
    }
}

/// Axum middleware that buffers the raw HTTP body, verifies all 13 lines of
/// [`EdgeContext`] with [`EdgeHmacSigner::verify`] (30-second replay window +
/// constant-time SHA-256 body digest + constant-time HMAC-SHA256), enforces
/// defense-in-depth GTM section RBAC, and injects [`AuthenticatedContext`]
/// into request extensions.
pub async fn verify_edge_hmac_middleware(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let (mut parts, body) = req.into_parts();

    let ctx_version = required_header(&parts.headers, HDR_CTX_VERSION)?;
    let kid = required_header(&parts.headers, HDR_KID)?;
    let tenant_id = required_header(&parts.headers, HDR_TENANT_ID)?;
    let user_id = required_header(&parts.headers, HDR_USER_ID)?;
    let role = required_header(&parts.headers, HDR_ROLE)?;
    let sections_csv = optional_header(&parts.headers, HDR_SECTIONS)?;
    let principal_type_str = required_header(&parts.headers, HDR_PRINCIPAL_TYPE)?;
    let request_id = required_header(&parts.headers, HDR_REQUEST_ID)?;
    let timestamp_str = required_header(&parts.headers, HDR_TIMESTAMP)?;
    let body_sha256 = required_header(&parts.headers, HDR_BODY_SHA256)?;
    let signature = required_header(&parts.headers, HDR_SIGNATURE)?;

    let timestamp = timestamp_str
        .trim()
        .parse::<i64>()
        .map_err(|_| ApiError::unauthorized("invalid X-Elephant-Timestamp").with_request_id(&request_id))?;

    let principal_type =
        parse_principal_type(&principal_type_str).map_err(|e| e.with_request_id(&request_id))?;

    let body_bytes = to_bytes(body, MAX_AUTH_BODY_BYTES).await.map_err(|_| {
        ApiError::bad_request("request body exceeds maximum allowed size")
            .with_request_id(&request_id)
    })?;

    let (path, query) = parts
        .extensions
        .get::<OriginalUri>()
        .map_or_else(
            || {
                (
                    parts.uri.path().to_owned(),
                    parts.uri.query().unwrap_or("").to_owned(),
                )
            },
            |orig| {
                (
                    orig.0.path().to_owned(),
                    orig.0.query().unwrap_or("").to_owned(),
                )
            },
        );

    let edge_ctx = EdgeContext {
        method: parts.method.as_str().to_ascii_uppercase(),
        path,
        query,
        ctx_version: ctx_version.clone(),
        kid: kid.clone(),
        tenant_id: tenant_id.clone(),
        user_id: user_id.clone(),
        role: role.clone(),
        sections_csv: sections_csv.clone(),
        principal_type: principal_type.as_str().to_owned(),
        request_id: request_id.clone(),
        timestamp,
        body_sha256,
    };

    let now_secs = Utc::now().timestamp();
    state
        .edge_signer
        .verify(&edge_ctx, &body_bytes, &signature, now_secs)
        .map_err(|_| {
            ApiError::unauthorized("invalid, expired, or tampered edge HMAC signature")
                .with_request_id(&request_id)
        })?;

    let sections: Vec<String> = sections_csv
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .collect();

    let caller = CallerContext {
        tenant_id: tenant_id.clone(),
        user_id: user_id.clone(),
        role: role.clone(),
        sections: sections.clone(),
        principal_type,
    };
    caller
        .validate()
        .map_err(|e| ApiError::unauthorized(e.to_string()).with_request_id(&request_id))?;

    // Defense-in-depth Rust-side section RBAC (never solely trust Edge proxy enforcement)
    if let Some(required_section) = required_section_for_path(&edge_ctx.path) {
        let is_authorized = role == "admin"
            || sections
                .iter()
                .any(|s| s == required_section || s == "platform.admin");
        if !is_authorized {
            return Err(ApiError::forbidden(format!(
                "missing required section `{required_section}` for path `{}`",
                edge_ctx.path
            ))
            .with_request_id(&request_id));
        }
    } else if role != "admin" {
        return Err(ApiError::forbidden(format!(
            "unmapped GTM RBAC path `{}`",
            edge_ctx.path
        ))
        .with_request_id(&request_id));
    }

    parts.extensions.insert(AuthenticatedContext {
        tenant_id,
        user_id,
        role,
        sections,
        principal_type,
        request_id,
        kid,
        ctx_version,
    });

    let reconstructed = Request::from_parts(parts, Body::from(body_bytes));
    Ok(next.run(reconstructed).await)
}

/// Parameters for generating signed Edge-to-Rust HMAC headers (used by callers and tests).
#[derive(Debug, Clone)]
pub struct EdgeSignParams<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub query: &'a str,
    pub tenant_id: &'a str,
    pub user_id: &'a str,
    pub role: &'a str,
    pub sections_csv: &'a str,
    pub principal_type: &'a str,
    pub request_id: &'a str,
    pub timestamp: i64,
}

/// Produces the full set of 11 signed `X-Elephant-*` HTTP headers for a request body.
pub fn build_signed_edge_headers(
    signer: &EdgeHmacSigner,
    params: &EdgeSignParams<'_>,
    raw_body: &[u8],
) -> Result<Vec<(&'static str, String)>, gtm_crypto::CryptoError> {
    let body_sha256 = sha256_hex(raw_body);
    let kid = signer.active_kid().to_owned();
    let ctx = EdgeContext {
        method: params.method.to_ascii_uppercase(),
        path: params.path.to_owned(),
        query: params.query.to_owned(),
        ctx_version: "v1".to_owned(),
        kid: kid.clone(),
        tenant_id: params.tenant_id.to_owned(),
        user_id: params.user_id.to_owned(),
        role: params.role.to_owned(),
        sections_csv: params.sections_csv.to_owned(),
        principal_type: params.principal_type.to_owned(),
        request_id: params.request_id.to_owned(),
        timestamp: params.timestamp,
        body_sha256: body_sha256.clone(),
    };
    let sig = signer.sign(&ctx)?;
    Ok(vec![
        (HDR_CTX_VERSION, "v1".to_owned()),
        (HDR_KID, kid),
        (HDR_TENANT_ID, params.tenant_id.to_owned()),
        (HDR_USER_ID, params.user_id.to_owned()),
        (HDR_ROLE, params.role.to_owned()),
        (HDR_SECTIONS, params.sections_csv.to_owned()),
        (HDR_PRINCIPAL_TYPE, params.principal_type.to_owned()),
        (HDR_REQUEST_ID, params.request_id.to_owned()),
        (HDR_TIMESTAMP, params.timestamp.to_string()),
        (HDR_BODY_SHA256, body_sha256),
        (HDR_SIGNATURE, sig),
    ])
}

#[cfg(test)]
mod tests {
    use super::required_section_for_path;

    #[test]
    fn required_section_maps_every_gtm_segment() {
        assert_eq!(required_section_for_path("/v1/gtm/crm/companies"), Some("gtm.crm"));
        assert_eq!(required_section_for_path("/v1/gtm/connections"), Some("gtm.connections"));
        assert_eq!(
            required_section_for_path("/v1/gtm/scheduling/pools"),
            Some("gtm.connections")
        );
        assert_eq!(required_section_for_path("/v1/gtm/skills/route"), Some("gtm.skills"));
        assert_eq!(required_section_for_path("/v1/gtm/rain/catalog"), Some("gtm.skills"));
        for seg in [
            "prospecting",
            "campaigns",
            "outreach",
            "outbox",
            "mailboxes",
            "linkedin",
        ] {
            let path = format!("/v1/gtm/{seg}/items");
            assert_eq!(required_section_for_path(&path), Some("gtm.outreach"));
        }
        assert_eq!(required_section_for_path("/v1/gtm/inbox/threads"), Some("gtm.inbox"));
        for seg in ["agent", "memory", "security"] {
            let path = format!("/v1/gtm/{seg}/runs");
            assert_eq!(required_section_for_path(&path), Some("gtm.agent"));
        }
        assert_eq!(
            required_section_for_path("/v1/gtm/analytics/overview"),
            Some("gtm.analytics")
        );
        assert_eq!(required_section_for_path("/v1/gtm/audit/verify"), Some("gtm.analytics"));
        assert_eq!(required_section_for_path("/v1/gtm/unknown"), None);
        assert_eq!(required_section_for_path("/healthz"), None);
    }
}

// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M1 CRM repository: companies, domains, contacts, pipelines, Kanban deals (CAS),
//! custom property definitions, timeline activities, bidirectional `@links`,
//! two-phase dedupe & flat O(1) merge aliases, and the public domain directory.

use std::collections::BTreeSet;

use chrono::{DateTime, Utc};
use gtm_domain::{
    CustomPropKey, new_prefixed_id, normalize_domain, normalize_email, normalize_linkedin_slug,
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, QueryBuilder};
use utoipa::ToSchema;

use crate::error::DbError;
use crate::pool::{EnrichmentWriterDb, TenantTx};

const MAX_LIST_LIMIT: i64 = 200;
const DEFAULT_LIST_LIMIT: i64 = 50;

const VALID_CONTACT_STAGES: &[&str] = &[
    "new",
    "contacted",
    "replied",
    "interested",
    "meeting_booked",
    "sql",
    "proposal",
    "won",
    "lost",
    "suppressed",
];

const VALID_EMAIL_STATUSES: &[&str] = &["verified", "risky", "guess", "invalid", "unknown"];

const VALID_ENTITY_TYPES: &[&str] = &["company", "contact", "deal"];

const VALID_PROP_VALUE_TYPES: &[&str] = &[
    "text",
    "number",
    "boolean",
    "date",
    "select",
    "multi_select",
    "url",
    "entity_ref",
];

fn clamp_limit(limit: Option<i64>) -> i64 {
    limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT)
}

fn clamp_offset(offset: Option<i64>) -> i64 {
    offset.unwrap_or(0).max(0)
}

fn escape_like_pattern(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push('%');
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            other => out.push(other),
        }
    }
    out.push('%');
    out
}

fn resolve_company_sort_column(raw: Option<&str>) -> Result<&'static str, DbError> {
    match raw.map(str::trim) {
        None | Some("" | "created_at") => Ok("created_at"),
        Some("updated_at") => Ok("updated_at"),
        Some("name") => Ok("name"),
        Some("fit_score") => Ok("fit_score"),
        Some("primary_domain") => Ok("primary_domain"),
        Some("industry") => Ok("industry"),
        Some("country_code") => Ok("country_code"),
        Some(other) => Err(DbError::Validation(format!(
            "invalid company sort column `{other}`"
        ))),
    }
}

fn resolve_contact_sort_column(raw: Option<&str>) -> Result<&'static str, DbError> {
    match raw.map(str::trim) {
        None | Some("" | "created_at") => Ok("created_at"),
        Some("updated_at") => Ok("updated_at"),
        Some("full_name") => Ok("full_name"),
        Some("fit_score") => Ok("fit_score"),
        Some("stage") => Ok("stage"),
        Some("last_contacted_at") => Ok("last_contacted_at"),
        Some("last_replied_at") => Ok("last_replied_at"),
        Some(other) => Err(DbError::Validation(format!(
            "invalid contact sort column `{other}`"
        ))),
    }
}

fn resolve_sort_direction(raw: Option<&str>) -> Result<&'static str, DbError> {
    match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        None | Some("" | "desc") => Ok("DESC"),
        Some("asc") => Ok("ASC"),
        Some(other) => Err(DbError::Validation(format!(
            "invalid sort direction `{other}` (expected `asc` or `desc`)"
        ))),
    }
}

// ============================================================================
// Companies & Domains
// ============================================================================

/// Stored CRM company record (`gtm.crm_companies`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct CompanyRecord {
    pub tenant_id: String,
    pub id: String,
    pub name: String,
    pub custom_name: Option<String>,
    pub primary_domain: Option<String>,
    pub industry: String,
    pub country_code: String,
    pub employee_band: String,
    pub custom_props: serde_json::Value,
    pub email_sync_enabled: bool,
    pub hidden: bool,
    pub fit_score: i16,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input payload for creating a CRM company.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateCompanyInput {
    pub name: String,
    pub custom_name: Option<String>,
    pub primary_domain: Option<String>,
    #[serde(default)]
    pub industry: String,
    #[serde(default)]
    pub country_code: String,
    #[serde(default)]
    pub employee_band: String,
    #[serde(default = "default_json_object")]
    pub custom_props: serde_json::Value,
    #[serde(default = "default_true")]
    pub email_sync_enabled: bool,
    #[serde(default)]
    pub fit_score: i16,
}

/// Input payload for updating a CRM company.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct UpdateCompanyInput {
    pub name: Option<String>,
    pub custom_name: Option<Option<String>>,
    pub primary_domain: Option<Option<String>>,
    pub industry: Option<String>,
    pub country_code: Option<String>,
    pub employee_band: Option<String>,
    pub custom_props: Option<serde_json::Value>,
    pub email_sync_enabled: Option<bool>,
    pub hidden: Option<bool>,
    pub fit_score: Option<i16>,
}

/// Safe allow-listed filter and sort parameters for listing companies.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct CompanyQuery {
    pub search: Option<String>,
    pub industry: Option<String>,
    pub country_code: Option<String>,
    pub primary_domain: Option<String>,
    pub min_fit_score: Option<i16>,
    #[serde(default)]
    pub include_hidden: bool,
    pub custom_prop_key: Option<String>,
    pub custom_prop_value: Option<String>,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Domain-to-company mapping record (`gtm.crm_domains`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct CompanyDomainRecord {
    pub tenant_id: String,
    pub domain: String,
    pub company_id: String,
    pub created_at: DateTime<Utc>,
}

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

fn default_json_array() -> serde_json::Value {
    serde_json::json!([])
}

const fn default_true() -> bool {
    true
}

fn default_timezone() -> String {
    "UTC".to_owned()
}

fn default_currency() -> String {
    "USD".to_owned()
}

fn default_stage_new() -> String {
    "new".to_owned()
}

fn default_email_status() -> String {
    "unknown".to_owned()
}

/// Creates a new CRM company and registers its normalized `primary_domain` in `gtm.crm_domains`.
pub async fn create_company(
    tx: &mut TenantTx<'_>,
    input: &CreateCompanyInput,
) -> Result<CompanyRecord, DbError> {
    let name = input.name.trim();
    if name.is_empty() || name.len() > 256 {
        return Err(DbError::Validation(
            "company name must be 1..=256 characters".to_owned(),
        ));
    }
    if !(0..=100).contains(&input.fit_score) {
        return Err(DbError::Validation(
            "fit_score must be in 0..=100".to_owned(),
        ));
    }

    let normalized_domain = match input.primary_domain.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(raw) => Some(normalize_domain(raw).ok_or_else(|| {
            DbError::Validation(format!("invalid company domain `{raw}`"))
        })?),
    };

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("cmp");

    let company: CompanyRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_companies (\
            tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
            employee_band, custom_props, email_sync_enabled, fit_score\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
        RETURNING tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
                  employee_band, custom_props, email_sync_enabled, hidden, fit_score, \
                  created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(name)
    .bind(input.custom_name.as_deref().map(str::trim))
    .bind(normalized_domain.as_deref())
    .bind(input.industry.trim())
    .bind(input.country_code.trim())
    .bind(input.employee_band.trim())
    .bind(&input.custom_props)
    .bind(input.email_sync_enabled)
    .bind(input.fit_score)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    if let Some(ref domain) = normalized_domain {
        sqlx::query(
            "INSERT INTO gtm.crm_domains (tenant_id, domain, company_id) \
             VALUES ($1, $2, $3) \
             ON CONFLICT (tenant_id, domain) DO UPDATE SET company_id = EXCLUDED.company_id",
        )
        .bind(&tenant_id)
        .bind(domain)
        .bind(&company.id)
        .execute(tx.conn())
        .await
        .map_err(DbError::from_sqlx_mapped)?;
    }

    Ok(company)
}

/// Fetches a company by ID, transparently resolving flat O(1) `gtm.crm_company_aliases`.
pub async fn get_company(tx: &mut TenantTx<'_>, company_id: &str) -> Result<CompanyRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<CompanyRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
                employee_band, custom_props, email_sync_enabled, hidden, fit_score, \
                created_at, updated_at \
         FROM gtm.crm_companies \
         WHERE tenant_id = $1 \
           AND id = COALESCE(\
               (SELECT survivor_id FROM gtm.crm_company_aliases WHERE tenant_id = $1 AND retired_id = $2), \
               $2\
           )",
    )
    .bind(&tenant_id)
    .bind(company_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("company `{company_id}` not found")))
}

/// Lists companies using strictly parameterized filters and closed allow-listed sort fields.
pub async fn list_companies(
    tx: &mut TenantTx<'_>,
    query: &CompanyQuery,
) -> Result<Vec<CompanyRecord>, DbError> {
    let sort_col = resolve_company_sort_column(query.sort_by.as_deref())?;
    let sort_dir = resolve_sort_direction(query.sort_dir.as_deref())?;
    let limit = clamp_limit(query.limit);
    let offset = clamp_offset(query.offset);

    let validated_prop_key = match query.custom_prop_key.as_deref() {
        Some(raw) if !raw.is_empty() => Some(CustomPropKey::new(raw)?),
        _ => None,
    };

    let tenant_id = tx.tenant_id().to_owned();
    let mut qb: QueryBuilder<'_, Postgres> = QueryBuilder::new(
        "SELECT tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
                employee_band, custom_props, email_sync_enabled, hidden, fit_score, \
                created_at, updated_at \
         FROM gtm.crm_companies WHERE tenant_id = ",
    );
    qb.push_bind(tenant_id);

    if !query.include_hidden {
        qb.push(" AND hidden = FALSE");
    }

    if let Some(ref search) = query.search
        && !search.trim().is_empty()
    {
        let pattern = escape_like_pattern(search.trim());
        qb.push(" AND (name ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" ESCAPE '\\' OR COALESCE(primary_domain, '') ILIKE ");
        qb.push_bind(pattern);
        qb.push(" ESCAPE '\\')");
    }

    if let Some(ref industry) = query.industry
        && !industry.trim().is_empty()
    {
        qb.push(" AND industry = ");
        qb.push_bind(industry.trim().to_owned());
    }

    if let Some(ref country) = query.country_code
        && !country.trim().is_empty()
    {
        qb.push(" AND country_code = ");
        qb.push_bind(country.trim().to_owned());
    }

    if let Some(ref domain) = query.primary_domain
        && !domain.trim().is_empty()
    {
        qb.push(" AND primary_domain = ");
        qb.push_bind(domain.trim().to_ascii_lowercase());
    }

    if let Some(min_fit) = query.min_fit_score {
        qb.push(" AND fit_score >= ");
        qb.push_bind(min_fit);
    }

    if let Some(prop_key) = validated_prop_key {
        if let Some(ref prop_val) = query.custom_prop_value {
            qb.push(" AND (custom_props ->> ");
            qb.push_bind(prop_key.as_str().to_owned());
            qb.push(") = ");
            qb.push_bind(prop_val.clone());
        } else {
            qb.push(" AND (custom_props ? ");
            qb.push_bind(prop_key.as_str().to_owned());
            qb.push(")");
        }
    }

    qb.push(" ORDER BY ");
    qb.push(sort_col);
    qb.push(" ");
    qb.push(sort_dir);
    qb.push(", id ASC LIMIT ");
    qb.push_bind(limit);
    qb.push(" OFFSET ");
    qb.push_bind(offset);

    let rows = qb.build_query_as::<CompanyRecord>().fetch_all(tx.conn()).await?;
    Ok(rows)
}

/// Updates a company (resolving aliases transparently).
pub async fn update_company(
    tx: &mut TenantTx<'_>,
    company_id: &str,
    input: &UpdateCompanyInput,
) -> Result<CompanyRecord, DbError> {
    let existing = get_company(tx, company_id).await?;
    let name = match input.name.as_deref() {
        Some(n) => {
            let t = n.trim();
            if t.is_empty() || t.len() > 256 {
                return Err(DbError::Validation(
                    "company name must be 1..=256 characters".to_owned(),
                ));
            }
            t.to_owned()
        }
        None => existing.name,
    };

    let custom_name = match &input.custom_name {
        Some(v) => v.as_deref().map(|s| s.trim().to_owned()),
        None => existing.custom_name,
    };

    let primary_domain = match &input.primary_domain {
        Some(Some(raw)) if !raw.trim().is_empty() => Some(
            normalize_domain(raw)
                .ok_or_else(|| DbError::Validation(format!("invalid company domain `{raw}`")))?,
        ),
        Some(_) => None,
        None => existing.primary_domain,
    };

    let fit_score = input.fit_score.unwrap_or(existing.fit_score);
    if !(0..=100).contains(&fit_score) {
        return Err(DbError::Validation(
            "fit_score must be in 0..=100".to_owned(),
        ));
    }

    let industry = input
        .industry
        .as_deref()
        .map_or(existing.industry, |s| s.trim().to_owned());
    let country_code = input
        .country_code
        .as_deref()
        .map_or(existing.country_code, |s| s.trim().to_owned());
    let employee_band = input
        .employee_band
        .as_deref()
        .map_or(existing.employee_band, |s| s.trim().to_owned());
    let custom_props = input
        .custom_props
        .clone()
        .unwrap_or(existing.custom_props);
    let email_sync_enabled = input
        .email_sync_enabled
        .unwrap_or(existing.email_sync_enabled);
    let hidden = input.hidden.unwrap_or(existing.hidden);

    let tenant_id = tx.tenant_id().to_owned();
    let updated: CompanyRecord = sqlx::query_as(
        "UPDATE gtm.crm_companies \
         SET name = $3, custom_name = $4, primary_domain = $5, industry = $6, \
             country_code = $7, employee_band = $8, custom_props = $9, \
             email_sync_enabled = $10, hidden = $11, fit_score = $12, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
                   employee_band, custom_props, email_sync_enabled, hidden, fit_score, \
                   created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&existing.id)
    .bind(&name)
    .bind(custom_name.as_deref())
    .bind(primary_domain.as_deref())
    .bind(&industry)
    .bind(&country_code)
    .bind(&employee_band)
    .bind(&custom_props)
    .bind(email_sync_enabled)
    .bind(hidden)
    .bind(fit_score)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    if let Some(ref domain) = primary_domain {
        sqlx::query(
            "INSERT INTO gtm.crm_domains (tenant_id, domain, company_id) \
             VALUES ($1, $2, $3) \
             ON CONFLICT (tenant_id, domain) DO UPDATE SET company_id = EXCLUDED.company_id",
        )
        .bind(&tenant_id)
        .bind(domain)
        .bind(&updated.id)
        .execute(tx.conn())
        .await
        .map_err(DbError::from_sqlx_mapped)?;
    }

    Ok(updated)
}

/// Associates a normalized domain with a company in `gtm.crm_domains`.
pub async fn upsert_company_domain(
    tx: &mut TenantTx<'_>,
    company_id: &str,
    raw_domain: &str,
) -> Result<CompanyDomainRecord, DbError> {
    let domain = normalize_domain(raw_domain)
        .ok_or_else(|| DbError::Validation(format!("invalid domain `{raw_domain}`")))?;
    let company = get_company(tx, company_id).await?;
    let tenant_id = tx.tenant_id().to_owned();

    let rec: CompanyDomainRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_domains (tenant_id, domain, company_id) \
         VALUES ($1, $2, $3) \
         ON CONFLICT (tenant_id, domain) DO UPDATE SET company_id = EXCLUDED.company_id \
         RETURNING tenant_id, domain, company_id, created_at",
    )
    .bind(&tenant_id)
    .bind(&domain)
    .bind(&company.id)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Looks up a company by normalized domain via `gtm.crm_domains` or `primary_domain`.
pub async fn find_company_by_domain(
    tx: &mut TenantTx<'_>,
    raw_domain: &str,
) -> Result<Option<CompanyRecord>, DbError> {
    let Some(domain) = normalize_domain(raw_domain) else {
        return Ok(None);
    };
    let tenant_id = tx.tenant_id().to_owned();

    let rec: Option<CompanyRecord> = sqlx::query_as(
        "SELECT c.tenant_id, c.id, c.name, c.custom_name, c.primary_domain, c.industry, \
                c.country_code, c.employee_band, c.custom_props, c.email_sync_enabled, \
                c.hidden, c.fit_score, c.created_at, c.updated_at \
         FROM gtm.crm_companies c \
         LEFT JOIN gtm.crm_domains d \
           ON d.tenant_id = c.tenant_id AND d.company_id = c.id AND d.domain = $2 \
         WHERE c.tenant_id = $1 \
           AND (d.domain IS NOT NULL OR lower(c.primary_domain) = $2) \
         ORDER BY (d.domain IS NOT NULL) DESC, c.created_at ASC \
         LIMIT 1",
    )
    .bind(&tenant_id)
    .bind(&domain)
    .fetch_optional(tx.conn())
    .await?;

    Ok(rec)
}

// ============================================================================
// Contacts
// ============================================================================

/// Stored CRM contact record (`gtm.crm_contacts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct ContactRecord {
    pub tenant_id: String,
    pub id: String,
    pub company_id: Option<String>,
    pub full_name: String,
    pub title: String,
    pub primary_email: Option<String>,
    pub email_status: String,
    pub linkedin_url: Option<String>,
    pub linkedin_slug: Option<String>,
    pub timezone: String,
    pub country_code: String,
    pub stage: String,
    pub fit_score: i16,
    pub fit_breakdown_json: serde_json::Value,
    pub custom_props: serde_json::Value,
    pub hidden: bool,
    pub last_contacted_at: Option<DateTime<Utc>>,
    pub last_replied_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input payload for creating a CRM contact.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateContactInput {
    pub company_id: Option<String>,
    pub full_name: String,
    #[serde(default)]
    pub title: String,
    pub primary_email: Option<String>,
    #[serde(default = "default_email_status")]
    pub email_status: String,
    pub linkedin_url: Option<String>,
    #[serde(default = "default_timezone")]
    pub timezone: String,
    #[serde(default)]
    pub country_code: String,
    #[serde(default = "default_stage_new")]
    pub stage: String,
    #[serde(default)]
    pub fit_score: i16,
    #[serde(default = "default_json_array")]
    pub fit_breakdown_json: serde_json::Value,
    #[serde(default = "default_json_object")]
    pub custom_props: serde_json::Value,
}

/// Safe allow-listed filter and sort parameters for listing contacts.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct ContactQuery {
    pub company_id: Option<String>,
    pub stage: Option<String>,
    pub search: Option<String>,
    pub min_fit_score: Option<i16>,
    #[serde(default)]
    pub include_hidden: bool,
    pub sort_by: Option<String>,
    pub sort_dir: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Creates a CRM contact and registers its canonical email in `gtm.crm_contact_emails`.
pub async fn create_contact(
    tx: &mut TenantTx<'_>,
    input: &CreateContactInput,
) -> Result<ContactRecord, DbError> {
    let full_name = input.full_name.trim();
    if full_name.is_empty() || full_name.len() > 256 {
        return Err(DbError::Validation(
            "contact full_name must be 1..=256 characters".to_owned(),
        ));
    }
    if !VALID_EMAIL_STATUSES.contains(&input.email_status.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid email_status `{}`",
            input.email_status
        )));
    }
    if !VALID_CONTACT_STAGES.contains(&input.stage.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid contact stage `{}`",
            input.stage
        )));
    }
    if !(0..=100).contains(&input.fit_score) {
        return Err(DbError::Validation(
            "fit_score must be in 0..=100".to_owned(),
        ));
    }

    let primary_email = match input.primary_email.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(raw) => Some(normalize_email(raw).ok_or_else(|| {
            DbError::Validation(format!("invalid contact email `{raw}`"))
        })?),
    };

    let (linkedin_url, linkedin_slug) = match input.linkedin_url.as_deref().map(str::trim) {
        None | Some("") => (None, None),
        Some(raw) => {
            let slug = normalize_linkedin_slug(raw).ok_or_else(|| {
                DbError::Validation(format!("invalid LinkedIn profile URL `{raw}`"))
            })?;
            (Some(raw.to_owned()), Some(slug))
        }
    };

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("con");

    let contact: ContactRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_contacts (\
            tenant_id, id, company_id, full_name, title, primary_email, email_status, \
            linkedin_url, linkedin_slug, timezone, country_code, stage, fit_score, \
            fit_breakdown_json, custom_props\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) \
        RETURNING tenant_id, id, company_id, full_name, title, primary_email, email_status, \
                  linkedin_url, linkedin_slug, timezone, country_code, stage, fit_score, \
                  fit_breakdown_json, custom_props, hidden, last_contacted_at, last_replied_at, \
                  created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.company_id.as_deref())
    .bind(full_name)
    .bind(input.title.trim())
    .bind(primary_email.as_deref())
    .bind(&input.email_status)
    .bind(linkedin_url.as_deref())
    .bind(linkedin_slug.as_deref())
    .bind(input.timezone.trim())
    .bind(input.country_code.trim())
    .bind(&input.stage)
    .bind(input.fit_score)
    .bind(&input.fit_breakdown_json)
    .bind(&input.custom_props)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    if let Some(ref email) = primary_email {
        sqlx::query(
            "INSERT INTO gtm.crm_contact_emails (tenant_id, email_lower, contact_id, is_primary) \
             VALUES ($1, $2, $3, TRUE) \
             ON CONFLICT (tenant_id, email_lower) DO UPDATE \
             SET contact_id = EXCLUDED.contact_id, is_primary = TRUE",
        )
        .bind(&tenant_id)
        .bind(email)
        .bind(&contact.id)
        .execute(tx.conn())
        .await
        .map_err(DbError::from_sqlx_mapped)?;
    }

    Ok(contact)
}

/// Fetches a contact by ID, transparently resolving flat O(1) `gtm.crm_contact_aliases`.
pub async fn get_contact(tx: &mut TenantTx<'_>, contact_id: &str) -> Result<ContactRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<ContactRecord> = sqlx::query_as(
        "SELECT tenant_id, id, company_id, full_name, title, primary_email, email_status, \
                linkedin_url, linkedin_slug, timezone, country_code, stage, fit_score, \
                fit_breakdown_json, custom_props, hidden, last_contacted_at, last_replied_at, \
                created_at, updated_at \
         FROM gtm.crm_contacts \
         WHERE tenant_id = $1 \
           AND id = COALESCE(\
               (SELECT survivor_id FROM gtm.crm_contact_aliases WHERE tenant_id = $1 AND retired_id = $2), \
               $2\
           )",
    )
    .bind(&tenant_id)
    .bind(contact_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("contact `{contact_id}` not found")))
}

/// Lists contacts using safe parameterized filters and allow-listed sort columns.
pub async fn list_contacts(
    tx: &mut TenantTx<'_>,
    query: &ContactQuery,
) -> Result<Vec<ContactRecord>, DbError> {
    let sort_col = resolve_contact_sort_column(query.sort_by.as_deref())?;
    let sort_dir = resolve_sort_direction(query.sort_dir.as_deref())?;
    let limit = clamp_limit(query.limit);
    let offset = clamp_offset(query.offset);

    if let Some(ref stage) = query.stage
        && !VALID_CONTACT_STAGES.contains(&stage.as_str())
    {
        return Err(DbError::Validation(format!(
            "invalid contact stage filter `{stage}`"
        )));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let mut qb: QueryBuilder<'_, Postgres> = QueryBuilder::new(
        "SELECT tenant_id, id, company_id, full_name, title, primary_email, email_status, \
                linkedin_url, linkedin_slug, timezone, country_code, stage, fit_score, \
                fit_breakdown_json, custom_props, hidden, last_contacted_at, last_replied_at, \
                created_at, updated_at \
         FROM gtm.crm_contacts WHERE tenant_id = ",
    );
    qb.push_bind(tenant_id);

    if !query.include_hidden {
        qb.push(" AND hidden = FALSE");
    }

    if let Some(ref company_id) = query.company_id {
        qb.push(" AND company_id = ");
        qb.push_bind(company_id.clone());
    }

    if let Some(ref stage) = query.stage {
        qb.push(" AND stage = ");
        qb.push_bind(stage.clone());
    }

    if let Some(min_fit) = query.min_fit_score {
        qb.push(" AND fit_score >= ");
        qb.push_bind(min_fit);
    }

    if let Some(ref search) = query.search
        && !search.trim().is_empty()
    {
        let pattern = escape_like_pattern(search.trim());
        qb.push(" AND (full_name ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" ESCAPE '\\' OR COALESCE(primary_email, '') ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" ESCAPE '\\' OR title ILIKE ");
        qb.push_bind(pattern);
        qb.push(" ESCAPE '\\')");
    }

    qb.push(" ORDER BY ");
    qb.push(sort_col);
    qb.push(" ");
    qb.push(sort_dir);
    qb.push(", id ASC LIMIT ");
    qb.push_bind(limit);
    qb.push(" OFFSET ");
    qb.push_bind(offset);

    let rows = qb.build_query_as::<ContactRecord>().fetch_all(tx.conn()).await?;
    Ok(rows)
}

/// Finds a contact by normalized email address across `crm_contact_emails` and `crm_contacts`.
pub async fn find_contact_by_email(
    tx: &mut TenantTx<'_>,
    raw_email: &str,
) -> Result<Option<ContactRecord>, DbError> {
    let Some(email) = normalize_email(raw_email) else {
        return Ok(None);
    };
    let tenant_id = tx.tenant_id().to_owned();

    let rec: Option<ContactRecord> = sqlx::query_as(
        "SELECT c.tenant_id, c.id, c.company_id, c.full_name, c.title, c.primary_email, \
                c.email_status, c.linkedin_url, c.linkedin_slug, c.timezone, c.country_code, \
                c.stage, c.fit_score, c.fit_breakdown_json, c.custom_props, c.hidden, \
                c.last_contacted_at, c.last_replied_at, c.created_at, c.updated_at \
         FROM gtm.crm_contacts c \
         LEFT JOIN gtm.crm_contact_emails e \
           ON e.tenant_id = c.tenant_id AND e.contact_id = c.id AND e.email_lower = $2 \
         WHERE c.tenant_id = $1 \
           AND (e.email_lower IS NOT NULL OR lower(c.primary_email) = $2) \
         ORDER BY (e.email_lower IS NOT NULL) DESC, c.created_at ASC \
         LIMIT 1",
    )
    .bind(&tenant_id)
    .bind(&email)
    .fetch_optional(tx.conn())
    .await?;

    Ok(rec)
}

/// Updates a contact's lifecycle stage.
pub async fn update_contact_stage(
    tx: &mut TenantTx<'_>,
    contact_id: &str,
    stage: &str,
) -> Result<ContactRecord, DbError> {
    if !VALID_CONTACT_STAGES.contains(&stage) {
        return Err(DbError::Validation(format!(
            "invalid contact stage `{stage}`"
        )));
    }
    let existing = get_contact(tx, contact_id).await?;
    let tenant_id = tx.tenant_id().to_owned();

    let updated: ContactRecord = sqlx::query_as(
        "UPDATE gtm.crm_contacts \
         SET stage = $3, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, company_id, full_name, title, primary_email, email_status, \
                   linkedin_url, linkedin_slug, timezone, country_code, stage, fit_score, \
                   fit_breakdown_json, custom_props, hidden, last_contacted_at, last_replied_at, \
                   created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&existing.id)
    .bind(stage)
    .fetch_one(tx.conn())
    .await?;

    Ok(updated)
}

/// Updates a contact's explainable fit score (`0..=100`) and breakdown JSON.
pub async fn update_contact_fit(
    tx: &mut TenantTx<'_>,
    contact_id: &str,
    fit_score: i16,
    fit_breakdown_json: serde_json::Value,
) -> Result<ContactRecord, DbError> {
    if !(0..=100).contains(&fit_score) {
        return Err(DbError::Validation(
            "fit_score must be in 0..=100".to_owned(),
        ));
    }
    let existing = get_contact(tx, contact_id).await?;
    let tenant_id = tx.tenant_id().to_owned();

    let updated: ContactRecord = sqlx::query_as(
        "UPDATE gtm.crm_contacts \
         SET fit_score = $3, fit_breakdown_json = $4, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, company_id, full_name, title, primary_email, email_status, \
                   linkedin_url, linkedin_slug, timezone, country_code, stage, fit_score, \
                   fit_breakdown_json, custom_props, hidden, last_contacted_at, last_replied_at, \
                   created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&existing.id)
    .bind(fit_score)
    .bind(&fit_breakdown_json)
    .fetch_one(tx.conn())
    .await?;

    Ok(updated)
}

// ============================================================================
// Pipelines & Deals (Kanban CAS + Aggregate View)
// ============================================================================

/// CRM pipeline record (`gtm.crm_pipelines`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PipelineRecord {
    pub tenant_id: String,
    pub id: String,
    pub name: String,
    pub stages_json: serde_json::Value,
    pub created_at: DateTime<Utc>,
}

/// Input for creating a CRM pipeline.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreatePipelineInput {
    pub name: String,
    pub stages: Option<Vec<String>>,
}

/// CRM deal record (`gtm.crm_deals`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct DealRecord {
    pub tenant_id: String,
    pub id: String,
    pub pipeline_id: String,
    pub company_id: Option<String>,
    pub primary_contact_id: Option<String>,
    pub title: String,
    pub stage: String,
    pub amount_minor: i64,
    pub currency: String,
    pub lane_position: String,
    pub owner_user_id: String,
    pub vision_deal_room_id: Option<String>,
    pub custom_props: serde_json::Value,
    pub revision: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input for creating a CRM deal.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateDealInput {
    pub pipeline_id: String,
    pub company_id: Option<String>,
    pub primary_contact_id: Option<String>,
    pub title: String,
    #[serde(default = "default_stage_new")]
    pub stage: String,
    #[serde(default)]
    pub amount_minor: i64,
    #[serde(default = "default_currency")]
    pub currency: String,
    pub lane_position: Option<String>,
    pub owner_user_id: String,
    pub vision_deal_room_id: Option<String>,
    #[serde(default = "default_json_object")]
    pub custom_props: serde_json::Value,
}

/// Optimistic CAS move payload for dragging a deal across Kanban lanes/positions.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct MoveDealCasInput {
    pub deal_id: String,
    pub target_stage: String,
    pub target_lane_position: String,
    pub expected_revision: i64,
}

/// Aggregated pipeline totals read from `gtm.v_pipeline_aggregates` (`security_invoker = true`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PipelineAggregateRecord {
    pub tenant_id: String,
    pub pipeline_id: String,
    pub stage: String,
    pub currency: String,
    pub deal_count: i64,
    pub total_amount_minor: i64,
}

/// Creates a new CRM pipeline.
pub async fn create_pipeline(
    tx: &mut TenantTx<'_>,
    input: &CreatePipelineInput,
) -> Result<PipelineRecord, DbError> {
    let name = input.name.trim();
    if name.is_empty() || name.len() > 128 {
        return Err(DbError::Validation(
            "pipeline name must be 1..=128 characters".to_owned(),
        ));
    }

    let stages_json = match &input.stages {
        Some(list) if !list.is_empty() => serde_json::to_value(list)?,
        _ => serde_json::json!(["new", "talking", "meeting_booked", "sql", "proposal", "won", "lost"]),
    };

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("pip");

    let rec: PipelineRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_pipelines (tenant_id, id, name, stages_json) \
         VALUES ($1, $2, $3, $4) \
         RETURNING tenant_id, id, name, stages_json, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(name)
    .bind(&stages_json)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists all CRM pipelines for the current tenant.
pub async fn list_pipelines(tx: &mut TenantTx<'_>) -> Result<Vec<PipelineRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<PipelineRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, stages_json, created_at \
         FROM gtm.crm_pipelines \
         WHERE tenant_id = $1 \
         ORDER BY created_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Creates a new CRM deal in a pipeline.
pub async fn create_deal(
    tx: &mut TenantTx<'_>,
    input: &CreateDealInput,
) -> Result<DealRecord, DbError> {
    let title = input.title.trim();
    if title.is_empty() || title.len() > 256 {
        return Err(DbError::Validation(
            "deal title must be 1..=256 characters".to_owned(),
        ));
    }
    if input.owner_user_id.trim().is_empty() {
        return Err(DbError::Validation(
            "deal owner_user_id must not be empty".to_owned(),
        ));
    }

    let lane_position = input
        .lane_position
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("a0");

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("dl");

    let rec: DealRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_deals (\
            tenant_id, id, pipeline_id, company_id, primary_contact_id, title, stage, \
            amount_minor, currency, lane_position, owner_user_id, vision_deal_room_id, custom_props\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) \
        RETURNING tenant_id, id, pipeline_id, company_id, primary_contact_id, title, stage, \
                  amount_minor, currency, lane_position, owner_user_id, vision_deal_room_id, \
                  custom_props, revision, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.pipeline_id)
    .bind(input.company_id.as_deref())
    .bind(input.primary_contact_id.as_deref())
    .bind(title)
    .bind(input.stage.trim())
    .bind(input.amount_minor)
    .bind(input.currency.trim())
    .bind(lane_position)
    .bind(input.owner_user_id.trim())
    .bind(input.vision_deal_room_id.as_deref())
    .bind(&input.custom_props)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists deals for a Kanban board ordered deterministically by `stage, lane_position COLLATE "C"`.
pub async fn list_deals_board(
    tx: &mut TenantTx<'_>,
    pipeline_id: &str,
) -> Result<Vec<DealRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<DealRecord> = sqlx::query_as(
        "SELECT tenant_id, id, pipeline_id, company_id, primary_contact_id, title, stage, \
                amount_minor, currency, lane_position, owner_user_id, vision_deal_room_id, \
                custom_props, revision, created_at, updated_at \
         FROM gtm.crm_deals \
         WHERE tenant_id = $1 AND pipeline_id = $2 \
         ORDER BY stage ASC, lane_position COLLATE \"C\" ASC, id ASC",
    )
    .bind(&tenant_id)
    .bind(pipeline_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Atomically moves a deal to a new stage & `lane_position` using optimistic CAS on `revision`.
///
/// Returns [`DbError::Conflict`] on revision mismatch and [`DbError::NotFound`] if the deal
/// does not exist within the current tenant.
pub async fn move_deal_cas(
    tx: &mut TenantTx<'_>,
    input: &MoveDealCasInput,
) -> Result<DealRecord, DbError> {
    if input.target_stage.trim().is_empty() || input.target_lane_position.trim().is_empty() {
        return Err(DbError::Validation(
            "target_stage and target_lane_position must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let updated: Option<DealRecord> = sqlx::query_as(
        "UPDATE gtm.crm_deals \
         SET stage = $3, lane_position = $4, revision = revision + 1, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 AND revision = $5 \
         RETURNING tenant_id, id, pipeline_id, company_id, primary_contact_id, title, stage, \
                   amount_minor, currency, lane_position, owner_user_id, vision_deal_room_id, \
                   custom_props, revision, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&input.deal_id)
    .bind(input.target_stage.trim())
    .bind(input.target_lane_position.trim())
    .bind(input.expected_revision)
    .fetch_optional(tx.conn())
    .await?;

    if let Some(deal) = updated {
        return Ok(deal);
    }

    let current_rev: Option<i64> = sqlx::query_scalar(
        "SELECT revision FROM gtm.crm_deals WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(&input.deal_id)
    .fetch_optional(tx.conn())
    .await?;

    match current_rev {
        Some(actual) => Err(DbError::Conflict(format!(
            "deal `{}` revision conflict: expected {}, actual {actual}",
            input.deal_id, input.expected_revision
        ))),
        None => Err(DbError::NotFound(format!(
            "deal `{}` not found",
            input.deal_id
        ))),
    }
}

/// Reads stage-level deal counts and monetary totals from `gtm.v_pipeline_aggregates`.
pub async fn get_pipeline_aggregates(
    tx: &mut TenantTx<'_>,
    pipeline_id: Option<&str>,
) -> Result<Vec<PipelineAggregateRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<PipelineAggregateRecord> = if let Some(pid) = pipeline_id {
        sqlx::query_as(
            "SELECT tenant_id, pipeline_id, stage, currency, deal_count, total_amount_minor \
             FROM gtm.v_pipeline_aggregates \
             WHERE tenant_id = $1 AND pipeline_id = $2 \
             ORDER BY stage ASC, currency ASC",
        )
        .bind(&tenant_id)
        .bind(pid)
        .fetch_all(tx.conn())
        .await?
    } else {
        sqlx::query_as(
            "SELECT tenant_id, pipeline_id, stage, currency, deal_count, total_amount_minor \
             FROM gtm.v_pipeline_aggregates \
             WHERE tenant_id = $1 \
             ORDER BY pipeline_id ASC, stage ASC, currency ASC",
        )
        .bind(&tenant_id)
        .fetch_all(tx.conn())
        .await?
    };

    Ok(rows)
}

// ============================================================================
// Custom Property Definitions
// ============================================================================

/// Custom property schema definition (`gtm.crm_property_definitions`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PropertyDefinitionRecord {
    pub tenant_id: String,
    pub id: String,
    pub entity_type: String,
    pub key: String,
    pub label: String,
    pub value_type: String,
    pub options_json: serde_json::Value,
    pub created_at: DateTime<Utc>,
}

/// Input for creating a custom property definition.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreatePropertyDefinitionInput {
    pub entity_type: String,
    pub key: String,
    pub label: String,
    pub value_type: String,
    #[serde(default = "default_json_array")]
    pub options_json: serde_json::Value,
}

/// Creates a custom property definition after strictly validating key grammar and types.
pub async fn create_property_definition(
    tx: &mut TenantTx<'_>,
    input: &CreatePropertyDefinitionInput,
) -> Result<PropertyDefinitionRecord, DbError> {
    if !VALID_ENTITY_TYPES.contains(&input.entity_type.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid entity_type `{}`",
            input.entity_type
        )));
    }
    if !VALID_PROP_VALUE_TYPES.contains(&input.value_type.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid value_type `{}`",
            input.value_type
        )));
    }
    let validated_key = CustomPropKey::new(&input.key)?;
    let label = input.label.trim();
    if label.is_empty() || label.len() > 128 {
        return Err(DbError::Validation(
            "property label must be 1..=128 characters".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("prp");

    let rec: PropertyDefinitionRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_property_definitions (\
            tenant_id, id, entity_type, key, label, value_type, options_json\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7) \
        RETURNING tenant_id, id, entity_type, key, label, value_type, options_json, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.entity_type)
    .bind(validated_key.as_str())
    .bind(label)
    .bind(&input.value_type)
    .bind(&input.options_json)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists custom property definitions, optionally filtered by `entity_type`.
pub async fn list_property_definitions(
    tx: &mut TenantTx<'_>,
    entity_type: Option<&str>,
) -> Result<Vec<PropertyDefinitionRecord>, DbError> {
    if let Some(et) = entity_type
        && !VALID_ENTITY_TYPES.contains(&et)
    {
        return Err(DbError::Validation(format!("invalid entity_type `{et}`")));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<PropertyDefinitionRecord> = if let Some(et) = entity_type {
        sqlx::query_as(
            "SELECT tenant_id, id, entity_type, key, label, value_type, options_json, created_at \
             FROM gtm.crm_property_definitions \
             WHERE tenant_id = $1 AND entity_type = $2 \
             ORDER BY key ASC",
        )
        .bind(&tenant_id)
        .bind(et)
        .fetch_all(tx.conn())
        .await?
    } else {
        sqlx::query_as(
            "SELECT tenant_id, id, entity_type, key, label, value_type, options_json, created_at \
             FROM gtm.crm_property_definitions \
             WHERE tenant_id = $1 \
             ORDER BY entity_type ASC, key ASC",
        )
        .bind(&tenant_id)
        .fetch_all(tx.conn())
        .await?
    };

    Ok(rows)
}

// ============================================================================
// Timeline Activities
// ============================================================================

/// CRM timeline activity record (`gtm.crm_activities`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct ActivityRecord {
    pub tenant_id: String,
    pub id: String,
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub deal_id: Option<String>,
    pub kind: String,
    pub channel: String,
    pub summary: String,
    pub metadata_json: serde_json::Value,
    pub actor_id: String,
    pub occurred_at: DateTime<Utc>,
}

/// Input for recording a CRM timeline activity.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordActivityInput {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub deal_id: Option<String>,
    pub kind: String,
    pub channel: String,
    pub summary: String,
    #[serde(default = "default_json_object")]
    pub metadata_json: serde_json::Value,
    pub actor_id: String,
    pub occurred_at: Option<DateTime<Utc>>,
}

/// Filter options for querying CRM activities.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct ActivityFilter {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub deal_id: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Records an activity on the CRM entity timeline.
pub async fn record_activity(
    tx: &mut TenantTx<'_>,
    input: &RecordActivityInput,
) -> Result<ActivityRecord, DbError> {
    if input.kind.trim().is_empty() || input.summary.trim().is_empty() {
        return Err(DbError::Validation(
            "activity kind and summary must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("act");
    let occurred_at = input.occurred_at.unwrap_or_else(Utc::now);

    let rec: ActivityRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_activities (\
            tenant_id, id, company_id, contact_id, deal_id, kind, channel, \
            summary, metadata_json, actor_id, occurred_at\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) \
        RETURNING tenant_id, id, company_id, contact_id, deal_id, kind, channel, \
                  summary, metadata_json, actor_id, occurred_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.company_id.as_deref())
    .bind(input.contact_id.as_deref())
    .bind(input.deal_id.as_deref())
    .bind(input.kind.trim())
    .bind(if input.channel.trim().is_empty() {
        "system"
    } else {
        input.channel.trim()
    })
    .bind(input.summary.trim())
    .bind(&input.metadata_json)
    .bind(input.actor_id.trim())
    .bind(occurred_at)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists timeline activities filtered by `company_id`, `contact_id`, and/or `deal_id`.
pub async fn list_activities(
    tx: &mut TenantTx<'_>,
    filter: &ActivityFilter,
) -> Result<Vec<ActivityRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let limit = clamp_limit(filter.limit);
    let offset = clamp_offset(filter.offset);

    let mut qb: QueryBuilder<'_, Postgres> = QueryBuilder::new(
        "SELECT tenant_id, id, company_id, contact_id, deal_id, kind, channel, \
                summary, metadata_json, actor_id, occurred_at \
         FROM gtm.crm_activities WHERE tenant_id = ",
    );
    qb.push_bind(tenant_id);

    if let Some(ref cid) = filter.company_id {
        qb.push(" AND company_id = ");
        qb.push_bind(cid.clone());
    }
    if let Some(ref cid) = filter.contact_id {
        qb.push(" AND contact_id = ");
        qb.push_bind(cid.clone());
    }
    if let Some(ref did) = filter.deal_id {
        qb.push(" AND deal_id = ");
        qb.push_bind(did.clone());
    }

    qb.push(" ORDER BY occurred_at DESC, id DESC LIMIT ");
    qb.push_bind(limit);
    qb.push(" OFFSET ");
    qb.push_bind(offset);

    let rows = qb.build_query_as::<ActivityRecord>().fetch_all(tx.conn()).await?;
    Ok(rows)
}

// ============================================================================
// Bidirectional @Links / Backlinks
// ============================================================================

/// Directed `@link` edge between two CRM/agent entities (`gtm.crm_entity_mentions`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct MentionRecord {
    pub tenant_id: String,
    pub id: String,
    pub source_type: String,
    pub source_id: String,
    pub target_type: String,
    pub target_id: String,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
}

/// Input for creating a bidirectional `@link` mention edge.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateMentionInput {
    pub source_type: String,
    pub source_id: String,
    pub target_type: String,
    pub target_id: String,
    pub created_by: String,
}

/// Outbound references and inbound backlinks for a given entity.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct EntityMentionsView {
    pub outbound: Vec<MentionRecord>,
    pub inbound: Vec<MentionRecord>,
}

/// Records an entity `@link` mention edge.
pub async fn create_mention(
    tx: &mut TenantTx<'_>,
    input: &CreateMentionInput,
) -> Result<MentionRecord, DbError> {
    if input.source_type.trim().is_empty()
        || input.source_id.trim().is_empty()
        || input.target_type.trim().is_empty()
        || input.target_id.trim().is_empty()
    {
        return Err(DbError::Validation(
            "mention source and target fields must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("mnt");

    let rec: MentionRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_entity_mentions (\
            tenant_id, id, source_type, source_id, target_type, target_id, created_by\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7) \
        RETURNING tenant_id, id, source_type, source_id, target_type, target_id, \
                  created_by, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.source_type.trim())
    .bind(input.source_id.trim())
    .bind(input.target_type.trim())
    .bind(input.target_id.trim())
    .bind(input.created_by.trim())
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Returns both outbound `@links` and inbound backlinks for `(entity_type, entity_id)`.
pub async fn list_mentions_for_entity(
    tx: &mut TenantTx<'_>,
    entity_type: &str,
    entity_id: &str,
) -> Result<EntityMentionsView, DbError> {
    let tenant_id = tx.tenant_id().to_owned();

    let outbound: Vec<MentionRecord> = sqlx::query_as(
        "SELECT tenant_id, id, source_type, source_id, target_type, target_id, \
                created_by, created_at \
         FROM gtm.crm_entity_mentions \
         WHERE tenant_id = $1 AND source_type = $2 AND source_id = $3 \
         ORDER BY created_at DESC, id DESC",
    )
    .bind(&tenant_id)
    .bind(entity_type)
    .bind(entity_id)
    .fetch_all(tx.conn())
    .await?;

    let inbound: Vec<MentionRecord> = sqlx::query_as(
        "SELECT tenant_id, id, source_type, source_id, target_type, target_id, \
                created_by, created_at \
         FROM gtm.crm_entity_mentions \
         WHERE tenant_id = $1 AND target_type = $2 AND target_id = $3 \
         ORDER BY created_at DESC, id DESC",
    )
    .bind(&tenant_id)
    .bind(entity_type)
    .bind(entity_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(EntityMentionsView { outbound, inbound })
}

// ============================================================================
// Two-Phase Company Dedupe & Flat O(1) Merge Aliases
// ============================================================================

/// Phase-1 preview of the impact of merging retired companies into a survivor company.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct MergeCompaniesPreview {
    pub survivor: CompanyRecord,
    pub retired: Vec<CompanyRecord>,
    pub contacts_to_move: i64,
    pub deals_to_move: i64,
    pub domains_to_move: i64,
    pub activities_to_move: i64,
    pub mentions_to_move: i64,
    pub observations_to_move: i64,
}

/// Phase-2 execution input for idempotent company merge.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ExecuteMergeCompaniesInput {
    pub survivor_id: String,
    pub retired_ids: Vec<String>,
    pub request_key: String,
    pub merged_by: String,
}

/// Recorded company/contact merge audit snapshot (`gtm.crm_merges`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct MergeRecord {
    pub tenant_id: String,
    pub id: String,
    pub entity_type: String,
    pub survivor_id: String,
    pub retired_ids_json: serde_json::Value,
    pub request_key: String,
    pub merged_by: String,
    pub before_snapshot_json: serde_json::Value,
    pub merged_at: DateTime<Utc>,
}

fn validate_merge_ids(survivor_id: &str, retired_ids: &[String]) -> Result<Vec<String>, DbError> {
    let survivor = survivor_id.trim();
    if survivor.is_empty() {
        return Err(DbError::Validation(
            "survivor_id must not be empty".to_owned(),
        ));
    }
    let mut unique_retired = BTreeSet::new();
    for raw in retired_ids {
        let id = raw.trim();
        if id.is_empty() {
            continue;
        }
        if id == survivor {
            return Err(DbError::Validation(
                "survivor_id cannot also appear in retired_ids".to_owned(),
            ));
        }
        unique_retired.insert(id.to_owned());
    }
    if unique_retired.is_empty() {
        return Err(DbError::Validation(
            "retired_ids must contain at least one distinct company ID".to_owned(),
        ));
    }
    Ok(unique_retired.into_iter().collect())
}

/// Phase 1: computes an exact read-only preview of merging `retired_ids` into `survivor_id`.
pub async fn preview_merge_companies(
    tx: &mut TenantTx<'_>,
    survivor_id: &str,
    retired_ids: &[String],
) -> Result<MergeCompaniesPreview, DbError> {
    let clean_retired = validate_merge_ids(survivor_id, retired_ids)?;
    let survivor = get_company(tx, survivor_id).await?;

    let tenant_id = tx.tenant_id().to_owned();
    let mut retired = Vec::with_capacity(clean_retired.len());
    for rid in &clean_retired {
        let row: Option<CompanyRecord> = sqlx::query_as(
            "SELECT tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
                    employee_band, custom_props, email_sync_enabled, hidden, fit_score, \
                    created_at, updated_at \
             FROM gtm.crm_companies WHERE tenant_id = $1 AND id = $2",
        )
        .bind(&tenant_id)
        .bind(rid)
        .fetch_optional(tx.conn())
        .await?;
        let comp = row.ok_or_else(|| {
            DbError::NotFound(format!("retired company `{rid}` not found"))
        })?;
        retired.push(comp);
    }
    let contacts_to_move: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM gtm.crm_contacts WHERE tenant_id = $1 AND company_id = ANY($2)",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .fetch_one(tx.conn())
    .await?;

    let deals_to_move: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM gtm.crm_deals WHERE tenant_id = $1 AND company_id = ANY($2)",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .fetch_one(tx.conn())
    .await?;

    let domains_to_move: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM gtm.crm_domains WHERE tenant_id = $1 AND company_id = ANY($2)",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .fetch_one(tx.conn())
    .await?;

    let activities_to_move: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM gtm.crm_activities WHERE tenant_id = $1 AND company_id = ANY($2)",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .fetch_one(tx.conn())
    .await?;

    let mentions_to_move: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM gtm.crm_entity_mentions \
         WHERE tenant_id = $1 \
           AND ((source_type = 'company' AND source_id = ANY($2)) \
             OR (target_type = 'company' AND target_id = ANY($2)))",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .fetch_one(tx.conn())
    .await?;

    let observations_to_move: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM gtm.observations WHERE tenant_id = $1 AND company_id = ANY($2)",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .fetch_one(tx.conn())
    .await?;

    Ok(MergeCompaniesPreview {
        survivor,
        retired,
        contacts_to_move,
        deals_to_move,
        domains_to_move,
        activities_to_move,
        mentions_to_move,
        observations_to_move,
    })
}

/// Phase 2: idempotently merges `retired_ids` into `survivor_id`, re-parenting all child
/// entities, flattening pre-existing aliases so alias depth stays strictly 1, deleting retired
/// company rows, and persisting a `before_snapshot_json` in `gtm.crm_merges`.
pub async fn execute_merge_companies(
    tx: &mut TenantTx<'_>,
    input: &ExecuteMergeCompaniesInput,
) -> Result<MergeRecord, DbError> {
    let request_key = input.request_key.trim();
    if request_key.is_empty() || request_key.len() > 128 {
        return Err(DbError::Validation(
            "request_key must be 1..=128 characters".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();

    // Idempotent replay check via UNIQUE (tenant_id, request_key).
    let existing_merge: Option<MergeRecord> = sqlx::query_as(
        "SELECT tenant_id, id, entity_type, survivor_id, retired_ids_json, request_key, \
                merged_by, before_snapshot_json, merged_at \
         FROM gtm.crm_merges \
         WHERE tenant_id = $1 AND request_key = $2",
    )
    .bind(&tenant_id)
    .bind(request_key)
    .fetch_optional(tx.conn())
    .await?;

    if let Some(existing) = existing_merge {
        return Ok(existing);
    }

    let clean_retired = validate_merge_ids(&input.survivor_id, &input.retired_ids)?;
    let survivor = get_company(tx, &input.survivor_id).await?;
    if clean_retired.contains(&survivor.id) {
        return Err(DbError::Validation(
            "resolved survivor_id cannot be in retired_ids".to_owned(),
        ));
    }

    let mut retired_companies = Vec::with_capacity(clean_retired.len());
    for rid in &clean_retired {
        let row: Option<CompanyRecord> = sqlx::query_as(
            "SELECT tenant_id, id, name, custom_name, primary_domain, industry, country_code, \
                    employee_band, custom_props, email_sync_enabled, hidden, fit_score, \
                    created_at, updated_at \
             FROM gtm.crm_companies WHERE tenant_id = $1 AND id = $2 FOR UPDATE",
        )
        .bind(&tenant_id)
        .bind(rid)
        .fetch_optional(tx.conn())
        .await?;
        let comp = row.ok_or_else(|| {
            DbError::NotFound(format!("retired company `{rid}` not found"))
        })?;
        retired_companies.push(comp);
    }

    let merge_id = new_prefixed_id("mrg");
    let before_snapshot_json = serde_json::json!({
        "survivor": &survivor,
        "retired": &retired_companies,
    });

    // Re-parent all tenant-scoped child records onto survivor.id.
    sqlx::query(
        "UPDATE gtm.crm_contacts SET company_id = $2, updated_at = NOW() \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_deals SET company_id = $2, updated_at = NOW() \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_domains SET company_id = $2 \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_activities SET company_id = $2 \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.observations SET company_id = $2 \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.scheduling_bookings SET company_id = $2, updated_at = NOW() \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.outbox_messages SET company_id = $2 \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.inbox_threads SET company_id = $2 \
         WHERE tenant_id = $1 AND company_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_entity_mentions SET source_id = $2 \
         WHERE tenant_id = $1 AND source_type = 'company' AND source_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_entity_mentions SET target_id = $2 \
         WHERE tenant_id = $1 AND target_type = 'company' AND target_id = ANY($3)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    // Flatten ANY pre-existing aliases pointing at a newly retired ID so alias depth is ALWAYS 1.
    sqlx::query(
        "UPDATE gtm.crm_company_aliases \
         SET survivor_id = $2, merge_id = $3 \
         WHERE tenant_id = $1 AND survivor_id = ANY($4)",
    )
    .bind(&tenant_id)
    .bind(&survivor.id)
    .bind(&merge_id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    // Write flat O(1) redirect aliases for every retired company ID.
    for rid in &clean_retired {
        sqlx::query(
            "INSERT INTO gtm.crm_company_aliases (tenant_id, retired_id, survivor_id, merge_id) \
             VALUES ($1, $2, $3, $4) \
             ON CONFLICT (tenant_id, retired_id) DO UPDATE \
             SET survivor_id = EXCLUDED.survivor_id, merge_id = EXCLUDED.merge_id",
        )
        .bind(&tenant_id)
        .bind(rid)
        .bind(&survivor.id)
        .bind(&merge_id)
        .execute(tx.conn())
        .await?;
    }

    // Delete retired rows now that all children and aliases point to survivor.id.
    sqlx::query(
        "DELETE FROM gtm.crm_companies WHERE tenant_id = $1 AND id = ANY($2)",
    )
    .bind(&tenant_id)
    .bind(&clean_retired)
    .execute(tx.conn())
    .await?;

    let retired_ids_json = serde_json::to_value(&clean_retired)?;
    let record: MergeRecord = sqlx::query_as(
        "INSERT INTO gtm.crm_merges (\
            tenant_id, id, entity_type, survivor_id, retired_ids_json, \
            request_key, merged_by, before_snapshot_json\
        ) VALUES ($1, $2, 'company', $3, $4, $5, $6, $7) \
        RETURNING tenant_id, id, entity_type, survivor_id, retired_ids_json, \
                  request_key, merged_by, before_snapshot_json, merged_at",
    )
    .bind(&tenant_id)
    .bind(&merge_id)
    .bind(&survivor.id)
    .bind(&retired_ids_json)
    .bind(request_key)
    .bind(input.merged_by.trim())
    .bind(&before_snapshot_json)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(record)
}

// ============================================================================
// Public Domain Directory (gtm_global.domain_directory)
// ============================================================================

/// Strictly public firmographic domain cache record (`gtm_global.domain_directory`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct PublicDomainRecord {
    pub domain: String,
    pub public_name: String,
    pub industry: String,
    pub website_url: String,
    pub ats_provider: String,
    pub mx_provider: String,
    pub public_signals_json: serde_json::Value,
    pub negative_cache: bool,
    pub enriched_at: DateTime<Utc>,
}

/// Input payload for upserting strictly public facts into `gtm_global.domain_directory`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertPublicDomainInput {
    pub domain: String,
    #[serde(default)]
    pub public_name: String,
    #[serde(default)]
    pub industry: String,
    #[serde(default)]
    pub website_url: String,
    #[serde(default)]
    pub ats_provider: String,
    #[serde(default)]
    pub mx_provider: String,
    #[serde(default = "default_json_array")]
    pub public_signals_json: serde_json::Value,
    #[serde(default)]
    pub negative_cache: bool,
}

/// Read-only lookup against `gtm_global.domain_directory` via `TenantTx` (`elephant_app` has SELECT-only).
pub async fn lookup_public_domain(
    tx: &mut TenantTx<'_>,
    raw_domain: &str,
) -> Result<Option<PublicDomainRecord>, DbError> {
    let Some(domain) = normalize_domain(raw_domain) else {
        return Ok(None);
    };

    let row: Option<PublicDomainRecord> = sqlx::query_as(
        "SELECT domain, public_name, industry, website_url, ats_provider, mx_provider, \
                public_signals_json, negative_cache, enriched_at \
         FROM gtm_global.domain_directory \
         WHERE domain = $1",
    )
    .bind(&domain)
    .fetch_optional(tx.conn())
    .await?;

    Ok(row)
}

/// Writes strictly public firmographic facts into `gtm_global.domain_directory` using the
/// dedicated `elephant_enrichment_writer` role ([`EnrichmentWriterDb`]).
pub async fn upsert_public_domain(
    writer: &EnrichmentWriterDb,
    input: &UpsertPublicDomainInput,
) -> Result<PublicDomainRecord, DbError> {
    let domain = normalize_domain(&input.domain)
        .ok_or_else(|| DbError::Validation(format!("invalid public domain `{}`", input.domain)))?;

    let row: PublicDomainRecord = sqlx::query_as(
        "INSERT INTO gtm_global.domain_directory (\
            domain, public_name, industry, website_url, ats_provider, mx_provider, \
            public_signals_json, negative_cache, enriched_at\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW()) \
        ON CONFLICT (domain) DO UPDATE SET \
            public_name = EXCLUDED.public_name, \
            industry = EXCLUDED.industry, \
            website_url = EXCLUDED.website_url, \
            ats_provider = EXCLUDED.ats_provider, \
            mx_provider = EXCLUDED.mx_provider, \
            public_signals_json = EXCLUDED.public_signals_json, \
            negative_cache = EXCLUDED.negative_cache, \
            enriched_at = NOW() \
        RETURNING domain, public_name, industry, website_url, ats_provider, mx_provider, \
                  public_signals_json, negative_cache, enriched_at",
    )
    .bind(&domain)
    .bind(input.public_name.trim())
    .bind(input.industry.trim())
    .bind(input.website_url.trim())
    .bind(input.ats_provider.trim())
    .bind(input.mx_provider.trim())
    .bind(&input.public_signals_json)
    .bind(input.negative_cache)
    .fetch_one(writer.pool())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(row)
}

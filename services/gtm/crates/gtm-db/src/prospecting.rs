// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M5 Prospecting repository: governed signal taxonomy, verbatim-cited observations,
//! suppression lists, GDPR Art. 17 keyed-HMAC erasure tombstones, and fail-closed
//! monthly enrichment spend budgets.

use chrono::{DateTime, Utc};
use gtm_crypto::keyed_suppression_tombstone;
use gtm_domain::{
    new_prefixed_id, normalize_domain, normalize_email, normalize_linkedin_slug,
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::crm::get_contact;
use crate::error::DbError;
use crate::pool::TenantTx;

const VALID_SIGNAL_STATUSES: &[&str] = &["proposed", "confirmed", "disabled"];
const VALID_SUPPRESSION_KINDS: &[&str] = &["email", "domain", "phone", "linkedin"];

fn default_signal_status() -> String {
    "proposed".to_owned()
}

fn default_suppression_source() -> String {
    "manual".to_owned()
}

const fn default_confidence() -> f32 {
    0.85
}

/// Governed signal code record (`gtm.signal_codes`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct SignalCodeRecord {
    pub tenant_id: String,
    pub code: String,
    pub category: String,
    pub description: String,
    pub status: String,
}

/// Input for upserting a signal code.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertSignalCodeInput {
    pub code: String,
    pub category: String,
    pub description: String,
    #[serde(default = "default_signal_status")]
    pub status: String,
}

/// Verbatim-cited research observation record (`gtm.observations`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct ObservationRecord {
    pub tenant_id: String,
    pub id: String,
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub signal_code: String,
    pub source_provider: String,
    pub evidence_url: String,
    pub verbatim_quote: String,
    pub confidence: f32,
    pub observed_at: DateTime<Utc>,
}

/// Input for recording a verbatim-cited observation.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct RecordObservationInput {
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub signal_code: String,
    pub source_provider: String,
    pub evidence_url: String,
    pub verbatim_quote: String,
    #[serde(default = "default_confidence")]
    pub confidence: f32,
}

/// Suppression list entry (`gtm.suppressions`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct SuppressionRecord {
    pub tenant_id: String,
    pub id: String,
    pub kind: String,
    pub value_normalized: String,
    pub reason: String,
    pub source: String,
    pub created_at: DateTime<Utc>,
}

/// Input for adding an entry to `gtm.suppressions`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct AddSuppressionInput {
    pub kind: String,
    pub value: String,
    #[serde(default)]
    pub reason: String,
    #[serde(default = "default_suppression_source")]
    pub source: String,
}

/// Candidate identifiers to check against `gtm.suppressions` and `gtm.suppression_tombstones`.
#[derive(Debug, Clone, Default)]
pub struct SuppressionCheck<'a> {
    pub email: Option<&'a str>,
    pub domain: Option<&'a str>,
    pub phone: Option<&'a str>,
    pub linkedin: Option<&'a str>,
}

/// Summary returned by [`erase_contact_gdpr`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct GdprErasureResult {
    pub contact_id: String,
    pub tombstones_written: usize,
    pub cancelled_outbox_count: u64,
}

/// Monthly enrichment spend budget record (`gtm.enrichment_budgets`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct EnrichmentBudgetRecord {
    pub tenant_id: String,
    pub id: String,
    pub monthly_cap_microcents: i64,
    pub spent_microcents: i64,
    pub updated_at: DateTime<Utc>,
}

fn normalize_phone(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_digit() || *c == '+')
        .collect();
    if cleaned.len() < 7 || cleaned.len() > 24 {
        return None;
    }
    Some(cleaned)
}

pub(crate) fn normalize_suppression_value(kind: &str, raw: &str) -> Result<String, DbError> {
    match kind {
        "email" => normalize_email(raw)
            .ok_or_else(|| DbError::Validation(format!("invalid suppression email `{raw}`"))),
        "domain" => normalize_domain(raw)
            .ok_or_else(|| DbError::Validation(format!("invalid suppression domain `{raw}`"))),
        "linkedin" => normalize_linkedin_slug(raw)
            .ok_or_else(|| DbError::Validation(format!("invalid suppression linkedin `{raw}`"))),
        "phone" => normalize_phone(raw)
            .ok_or_else(|| DbError::Validation(format!("invalid suppression phone `{raw}`"))),
        other => Err(DbError::Validation(format!(
            "invalid suppression kind `{other}`"
        ))),
    }
}

/// Upserts a governed signal code definition.
pub async fn upsert_signal_code(
    tx: &mut TenantTx<'_>,
    input: &UpsertSignalCodeInput,
) -> Result<SignalCodeRecord, DbError> {
    if !VALID_SIGNAL_STATUSES.contains(&input.status.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid signal code status `{}`",
            input.status
        )));
    }
    if input.code.trim().is_empty() || input.category.trim().is_empty() {
        return Err(DbError::Validation(
            "signal code and category must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let rec: SignalCodeRecord = sqlx::query_as(
        "INSERT INTO gtm.signal_codes (tenant_id, code, category, description, status) \
         VALUES ($1, $2, $3, $4, $5) \
         ON CONFLICT (tenant_id, code) DO UPDATE SET \
            category = EXCLUDED.category, \
            description = EXCLUDED.description, \
            status = EXCLUDED.status \
         RETURNING tenant_id, code, category, description, status",
    )
    .bind(&tenant_id)
    .bind(input.code.trim())
    .bind(input.category.trim())
    .bind(input.description.trim())
    .bind(&input.status)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists governed signal codes for the current tenant.
pub async fn list_signal_codes(
    tx: &mut TenantTx<'_>,
    status: Option<&str>,
) -> Result<Vec<SignalCodeRecord>, DbError> {
    if let Some(st) = status
        && !VALID_SIGNAL_STATUSES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid signal code status `{st}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<SignalCodeRecord> = sqlx::query_as(
        "SELECT tenant_id, code, category, description, status \
         FROM gtm.signal_codes \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR status = $2) \
         ORDER BY category ASC, code ASC",
    )
    .bind(&tenant_id)
    .bind(status)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Records a verbatim-cited research observation.
pub async fn record_observation(
    tx: &mut TenantTx<'_>,
    input: &RecordObservationInput,
) -> Result<ObservationRecord, DbError> {
    if input.signal_code.trim().is_empty()
        || input.source_provider.trim().is_empty()
        || input.evidence_url.trim().is_empty()
        || input.verbatim_quote.trim().is_empty()
    {
        return Err(DbError::Validation(
            "observation requires non-empty signal_code, source_provider, evidence_url, and verbatim_quote"
                .to_owned(),
        ));
    }
    if !input.confidence.is_finite() || !(0.0..=1.0).contains(&input.confidence) {
        return Err(DbError::Validation(
            "observation confidence must be finite in 0.0..=1.0".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("obs");

    let rec: ObservationRecord = sqlx::query_as(
        "INSERT INTO gtm.observations (\
            tenant_id, id, company_id, contact_id, signal_code, source_provider, \
            evidence_url, verbatim_quote, confidence\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
        RETURNING tenant_id, id, company_id, contact_id, signal_code, source_provider, \
                  evidence_url, verbatim_quote, confidence, observed_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.company_id.as_deref())
    .bind(input.contact_id.as_deref())
    .bind(input.signal_code.trim())
    .bind(input.source_provider.trim())
    .bind(input.evidence_url.trim())
    .bind(input.verbatim_quote.trim())
    .bind(input.confidence)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists research observations, optionally filtered by `company_id` and/or `contact_id`.
pub async fn list_observations(
    tx: &mut TenantTx<'_>,
    company_id: Option<&str>,
    contact_id: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<ObservationRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<ObservationRecord> = sqlx::query_as(
        "SELECT tenant_id, id, company_id, contact_id, signal_code, source_provider, \
                evidence_url, verbatim_quote, confidence, observed_at \
         FROM gtm.observations \
         WHERE tenant_id = $1 \
           AND ($2::TEXT IS NULL OR company_id = $2) \
           AND ($3::TEXT IS NULL OR contact_id = $3) \
         ORDER BY observed_at DESC, id DESC \
         LIMIT $4",
    )
    .bind(&tenant_id)
    .bind(company_id)
    .bind(contact_id)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Adds or updates a canonical suppression entry in `gtm.suppressions`.
pub async fn add_suppression(
    tx: &mut TenantTx<'_>,
    input: &AddSuppressionInput,
) -> Result<SuppressionRecord, DbError> {
    if !VALID_SUPPRESSION_KINDS.contains(&input.kind.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid suppression kind `{}`",
            input.kind
        )));
    }
    let normalized = normalize_suppression_value(&input.kind, &input.value)?;
    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("sup");

    let rec: SuppressionRecord = sqlx::query_as(
        "INSERT INTO gtm.suppressions (\
            tenant_id, id, kind, value_normalized, reason, source\
        ) VALUES ($1, $2, $3, $4, $5, $6) \
        ON CONFLICT (tenant_id, kind, value_normalized) DO UPDATE SET \
            reason = EXCLUDED.reason, \
            source = EXCLUDED.source \
        RETURNING tenant_id, id, kind, value_normalized, reason, source, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.kind)
    .bind(&normalized)
    .bind(input.reason.trim())
    .bind(if input.source.trim().is_empty() {
        "manual"
    } else {
        input.source.trim()
    })
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists suppression entries for the current tenant.
pub async fn list_suppressions(
    tx: &mut TenantTx<'_>,
    kind: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<SuppressionRecord>, DbError> {
    if let Some(k) = kind
        && !VALID_SUPPRESSION_KINDS.contains(&k)
    {
        return Err(DbError::Validation(format!(
            "invalid suppression kind `{k}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(100).clamp(1, 500);

    let rows: Vec<SuppressionRecord> = sqlx::query_as(
        "SELECT tenant_id, id, kind, value_normalized, reason, source, created_at \
         FROM gtm.suppressions \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR kind = $2) \
         ORDER BY created_at DESC, id DESC \
         LIMIT $3",
    )
    .bind(&tenant_id)
    .bind(kind)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Checks whether ANY identifier in `check` (`email`, derived email `domain`, explicit `domain`,
/// `phone`, or `linkedin`) is suppressed in EITHER `gtm.suppressions` OR GDPR Art. 17
/// `gtm.suppression_tombstones` (via keyed HMAC-SHA256).
pub async fn is_suppressed(
    tx: &mut TenantTx<'_>,
    pepper: &[u8],
    check: &SuppressionCheck<'_>,
) -> Result<bool, DbError> {
    let mut pairs: Vec<(&'static str, String)> = Vec::new();

    if let Some(raw_email) = check.email
        && let Some(email) = normalize_email(raw_email)
    {
        if let Some((_, dom)) = email.split_once('@')
            && let Some(norm_dom) = normalize_domain(dom)
        {
            pairs.push(("domain", norm_dom));
        }
        pairs.push(("email", email));
    }

    if let Some(raw_domain) = check.domain
        && let Some(dom) = normalize_domain(raw_domain)
    {
        pairs.push(("domain", dom));
    }

    if let Some(raw_phone) = check.phone
        && let Some(phone) = normalize_phone(raw_phone)
    {
        pairs.push(("phone", phone));
    }

    if let Some(raw_li) = check.linkedin
        && let Some(slug) = normalize_linkedin_slug(raw_li)
    {
        pairs.push(("linkedin", slug));
    }

    if pairs.is_empty() {
        return Ok(false);
    }

    let tenant_id = tx.tenant_id().to_owned();
    for (kind, value_norm) in &pairs {
        let direct_hit: bool = sqlx::query_scalar(
            "SELECT EXISTS(\
                SELECT 1 FROM gtm.suppressions \
                WHERE tenant_id = $1 AND kind = $2 AND value_normalized = $3\
            )",
        )
        .bind(&tenant_id)
        .bind(*kind)
        .bind(value_norm)
        .fetch_one(tx.conn())
        .await?;
        if direct_hit {
            return Ok(true);
        }

        if !pepper.is_empty() {
            let hmac_digest = keyed_suppression_tombstone(pepper, kind, value_norm);
            let tombstone_hit: bool = sqlx::query_scalar(
                "SELECT EXISTS(\
                    SELECT 1 FROM gtm.suppression_tombstones \
                    WHERE tenant_id = $1 AND kind = $2 AND hmac_sha256 = $3\
                )",
            )
            .bind(&tenant_id)
            .bind(*kind)
            .bind(&hmac_digest)
            .fetch_one(tx.conn())
            .await?;
            if tombstone_hit {
                return Ok(true);
            }
        }
    }

    Ok(false)
}

/// Executes GDPR Art. 17 right-to-erasure on a contact:
/// 1. Writes keyed-HMAC tombstones to `gtm.suppression_tombstones` for all emails and `LinkedIn` slug
///    so future re-imports are blocked without retaining raw PII.
/// 2. Deletes `gtm.crm_contact_emails` rows for the contact.
/// 3. Cancels any pending `gtm.outbox_messages` for the contact.
/// 4. Scrubs all PII fields on `gtm.crm_contacts` and sets `stage = 'suppressed'`, `hidden = TRUE`.
pub async fn erase_contact_gdpr(
    tx: &mut TenantTx<'_>,
    pepper: &[u8],
    contact_id: &str,
) -> Result<GdprErasureResult, DbError> {
    if pepper.is_empty() {
        return Err(DbError::Validation(
            "suppression tombstone pepper must not be empty".to_owned(),
        ));
    }

    let contact = get_contact(tx, contact_id).await?;
    let tenant_id = tx.tenant_id().to_owned();

    let mut emails: Vec<String> = sqlx::query_scalar(
        "SELECT email_lower FROM gtm.crm_contact_emails \
         WHERE tenant_id = $1 AND contact_id = $2",
    )
    .bind(&tenant_id)
    .bind(&contact.id)
    .fetch_all(tx.conn())
    .await?;

    if let Some(ref primary) = contact.primary_email
        && let Some(norm) = normalize_email(primary)
        && !emails.contains(&norm)
    {
        emails.push(norm);
    }

    let mut tombstones_written = 0usize;
    for email in &emails {
        let digest = keyed_suppression_tombstone(pepper, "email", email);
        let res = sqlx::query(
            "INSERT INTO gtm.suppression_tombstones (tenant_id, kind, hmac_sha256) \
             VALUES ($1, 'email', $2) \
             ON CONFLICT (tenant_id, kind, hmac_sha256) DO NOTHING",
        )
        .bind(&tenant_id)
        .bind(&digest)
        .execute(tx.conn())
        .await?;
        if res.rows_affected() > 0 {
            tombstones_written += 1;
        }
    }

    if let Some(ref slug) = contact.linkedin_slug {
        let digest = keyed_suppression_tombstone(pepper, "linkedin", slug);
        let res = sqlx::query(
            "INSERT INTO gtm.suppression_tombstones (tenant_id, kind, hmac_sha256) \
             VALUES ($1, 'linkedin', $2) \
             ON CONFLICT (tenant_id, kind, hmac_sha256) DO NOTHING",
        )
        .bind(&tenant_id)
        .bind(&digest)
        .execute(tx.conn())
        .await?;
        if res.rows_affected() > 0 {
            tombstones_written += 1;
        }
    }

    sqlx::query(
        "DELETE FROM gtm.crm_contact_emails WHERE tenant_id = $1 AND contact_id = $2",
    )
    .bind(&tenant_id)
    .bind(&contact.id)
    .execute(tx.conn())
    .await?;

    let cancelled = sqlx::query(
        "UPDATE gtm.outbox_messages \
         SET status = 'cancelled', error_detail = 'gdpr_erasure' \
         WHERE tenant_id = $1 AND contact_id = $2 \
           AND status IN ('needs_approval', 'approved', 'queued')",
    )
    .bind(&tenant_id)
    .bind(&contact.id)
    .execute(tx.conn())
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_contacts \
         SET full_name = '[ERASED]', \
             title = '', \
             primary_email = NULL, \
             email_status = 'invalid', \
             linkedin_url = NULL, \
             linkedin_slug = NULL, \
             custom_props = '{}'::jsonb, \
             fit_breakdown_json = '[]'::jsonb, \
             stage = 'suppressed', \
             hidden = TRUE, \
             updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(&contact.id)
    .execute(tx.conn())
    .await?;

    Ok(GdprErasureResult {
        contact_id: contact.id,
        tombstones_written,
        cancelled_outbox_count: cancelled.rows_affected(),
    })
}

/// Fetches an enrichment spend budget row, lazily initializing it with
/// `default_monthly_cap_microcents` if absent.
pub async fn get_or_init_budget(
    tx: &mut TenantTx<'_>,
    budget_id: &str,
    default_monthly_cap_microcents: i64,
) -> Result<EnrichmentBudgetRecord, DbError> {
    if budget_id.trim().is_empty() {
        return Err(DbError::Validation(
            "budget_id must not be empty".to_owned(),
        ));
    }
    if default_monthly_cap_microcents < 0 {
        return Err(DbError::Validation(
            "monthly_cap_microcents must be non-negative".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    sqlx::query(
        "INSERT INTO gtm.enrichment_budgets (\
            tenant_id, id, monthly_cap_microcents, spent_microcents\
        ) VALUES ($1, $2, $3, 0) \
        ON CONFLICT (tenant_id, id) DO NOTHING",
    )
    .bind(&tenant_id)
    .bind(budget_id.trim())
    .bind(default_monthly_cap_microcents)
    .execute(tx.conn())
    .await?;

    let rec: EnrichmentBudgetRecord = sqlx::query_as(
        "SELECT tenant_id, id, monthly_cap_microcents, spent_microcents, updated_at \
         FROM gtm.enrichment_budgets \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(budget_id.trim())
    .fetch_one(tx.conn())
    .await?;

    Ok(rec)
}

/// Atomically reserves enrichment spend (`spent_microcents + delta <= monthly_cap_microcents`).
///
/// Fails closed with [`DbError::Forbidden`] if reserving `delta_microcents` would exceed
/// the tenant's monthly cap.
pub async fn reserve_enrichment_spend(
    tx: &mut TenantTx<'_>,
    budget_id: &str,
    delta_microcents: i64,
) -> Result<EnrichmentBudgetRecord, DbError> {
    if delta_microcents < 0 {
        return Err(DbError::Validation(
            "delta_microcents must be non-negative".to_owned(),
        ));
    }
    let tenant_id = tx.tenant_id().to_owned();

    let updated: Option<EnrichmentBudgetRecord> = sqlx::query_as(
        "UPDATE gtm.enrichment_budgets \
         SET spent_microcents = spent_microcents + $3, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
           AND spent_microcents + $3 <= monthly_cap_microcents \
         RETURNING tenant_id, id, monthly_cap_microcents, spent_microcents, updated_at",
    )
    .bind(&tenant_id)
    .bind(budget_id)
    .bind(delta_microcents)
    .fetch_optional(tx.conn())
    .await?;

    if let Some(rec) = updated {
        return Ok(rec);
    }

    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM gtm.enrichment_budgets WHERE tenant_id = $1 AND id = $2)",
    )
    .bind(&tenant_id)
    .bind(budget_id)
    .fetch_one(tx.conn())
    .await?;

    if exists {
        Err(DbError::Forbidden(format!(
            "enrichment budget `{budget_id}` monthly cap exceeded"
        )))
    } else {
        Err(DbError::NotFound(format!(
            "enrichment budget `{budget_id}` not found"
        )))
    }
}

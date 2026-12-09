// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M6 & M7 Outreach repository: campaigns, mailbox warmup/pacing with bounce/complaint
//! auto-pause, `LinkedIn` seat warmup & 72h restriction quarantine, cryptographic approval-bound
//! outbox dispatch (`FOR UPDATE` re-verification + suppression + lethal-trifecta gate),
//! and CSPRNG SHA-256 unsubscribe tokens.

use chrono::{DateTime, Utc};
use gtm_crypto::{generate_unsubscribe_token, hash_unsubscribe_token};
use gtm_domain::{
    ApprovalPayload, ChannelKind, LinkedinActionKind, LinkedinSlotInput, MAX_BOUNCE_RATE_7D,
    MAX_COMPLAINT_RATE_7D, can_send_linkedin_slot, compute_approval_hash, compute_scope_hash,
    email_warmup_caps, new_prefixed_id, normalize_domain, normalize_email, normalize_linkedin_slug,
    sanitize_subject, verify_approval_binding,
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, QueryBuilder};
use utoipa::ToSchema;

use crate::agent::has_active_lethal_trifecta;
use crate::error::DbError;
use crate::pool::TenantTx;
use crate::prospecting::{AddSuppressionInput, SuppressionCheck, add_suppression, is_suppressed};

const VALID_CAMPAIGN_STATUSES: &[&str] = &["draft", "active", "paused", "completed"];
const VALID_MAILBOX_STATUSES: &[&str] = &["warming", "active", "paused", "quarantined"];
const VALID_LINKEDIN_MODES: &[&str] = &[
    "dry_run",
    "assisted_manual",
    "vendor_api",
    "browser_bridge",
];
const VALID_LINKEDIN_STATUSES: &[&str] = &["active", "paused", "quarantined"];
const VALID_OUTBOX_STATUSES: &[&str] = &[
    "needs_approval",
    "approved",
    "queued",
    "sending",
    "sent",
    "ambiguous",
    "rejected",
    "cancelled",
    "failed",
];

fn default_json_object() -> serde_json::Value {
    serde_json::json!({})
}

fn default_json_array() -> serde_json::Value {
    serde_json::json!([])
}

fn default_channels() -> serde_json::Value {
    serde_json::json!(["email", "linkedin"])
}

const fn default_daily_cap() -> i32 {
    40
}

const fn default_hourly_cap() -> i32 {
    10
}

const fn default_warmup_day() -> i32 {
    1
}

const fn default_step_number() -> i32 {
    1
}

fn default_mailbox_status() -> String {
    "warming".to_owned()
}

fn default_linkedin_mode() -> String {
    "assisted_manual".to_owned()
}

fn parse_channel_kind(raw: &str) -> Result<ChannelKind, DbError> {
    match raw {
        "email" => Ok(ChannelKind::Email),
        "linkedin_invite" => Ok(ChannelKind::LinkedinInvite),
        "linkedin_dm" => Ok(ChannelKind::LinkedinDm),
        other => Err(DbError::Validation(format!(
            "invalid outbox channel `{other}`"
        ))),
    }
}

// ============================================================================
// Campaigns
// ============================================================================

/// Campaign record (`gtm.campaigns`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct CampaignRecord {
    pub tenant_id: String,
    pub id: String,
    pub name: String,
    pub offer_summary: String,
    pub icp_json: serde_json::Value,
    pub channels_json: serde_json::Value,
    pub pinned_skills_json: serde_json::Value,
    pub booking_pool_id: Option<String>,
    pub status: String,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input for creating an outreach campaign.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateCampaignInput {
    pub name: String,
    pub offer_summary: String,
    #[serde(default = "default_json_object")]
    pub icp_json: serde_json::Value,
    #[serde(default = "default_channels")]
    pub channels_json: serde_json::Value,
    #[serde(default = "default_json_array")]
    pub pinned_skills_json: serde_json::Value,
    pub booking_pool_id: Option<String>,
    pub created_by: String,
}

/// Creates a new outreach campaign in `draft` status.
pub async fn create_campaign(
    tx: &mut TenantTx<'_>,
    input: &CreateCampaignInput,
) -> Result<CampaignRecord, DbError> {
    if input.name.trim().is_empty()
        || input.offer_summary.trim().is_empty()
        || input.created_by.trim().is_empty()
    {
        return Err(DbError::Validation(
            "campaign name, offer_summary, and created_by must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("cmpg");

    let rec: CampaignRecord = sqlx::query_as(
        "INSERT INTO gtm.campaigns (\
            tenant_id, id, name, offer_summary, icp_json, channels_json, \
            pinned_skills_json, booking_pool_id, created_by\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) \
        RETURNING tenant_id, id, name, offer_summary, icp_json, channels_json, \
                  pinned_skills_json, booking_pool_id, status, created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.name.trim())
    .bind(input.offer_summary.trim())
    .bind(&input.icp_json)
    .bind(&input.channels_json)
    .bind(&input.pinned_skills_json)
    .bind(input.booking_pool_id.as_deref())
    .bind(input.created_by.trim())
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists campaigns for the current tenant.
pub async fn list_campaigns(
    tx: &mut TenantTx<'_>,
    status: Option<&str>,
) -> Result<Vec<CampaignRecord>, DbError> {
    if let Some(st) = status
        && !VALID_CAMPAIGN_STATUSES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid campaign status `{st}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<CampaignRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, offer_summary, icp_json, channels_json, \
                pinned_skills_json, booking_pool_id, status, created_by, created_at, updated_at \
         FROM gtm.campaigns \
         WHERE tenant_id = $1 AND ($2::TEXT IS NULL OR status = $2) \
         ORDER BY created_at DESC, id DESC",
    )
    .bind(&tenant_id)
    .bind(status)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Fetches a single campaign by ID.
pub async fn get_campaign(
    tx: &mut TenantTx<'_>,
    campaign_id: &str,
) -> Result<CampaignRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<CampaignRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, offer_summary, icp_json, channels_json, \
                pinned_skills_json, booking_pool_id, status, created_by, created_at, updated_at \
         FROM gtm.campaigns \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(campaign_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("campaign `{campaign_id}` not found")))
}

/// Updates a campaign's lifecycle status.
pub async fn update_campaign_status(
    tx: &mut TenantTx<'_>,
    campaign_id: &str,
    status: &str,
) -> Result<CampaignRecord, DbError> {
    if !VALID_CAMPAIGN_STATUSES.contains(&status) {
        return Err(DbError::Validation(format!(
            "invalid campaign status `{status}`"
        )));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<CampaignRecord> = sqlx::query_as(
        "UPDATE gtm.campaigns \
         SET status = $3, updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, name, offer_summary, icp_json, channels_json, \
                   pinned_skills_json, booking_pool_id, status, created_by, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(campaign_id)
    .bind(status)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("campaign `{campaign_id}` not found")))
}

// ============================================================================
// Mailboxes (Advisory-Locked Warmup/Hourly/Daily Pacing + Auto-Pause)
// ============================================================================

/// Outbound email mailbox record (`gtm.mailboxes`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct MailboxRecord {
    pub tenant_id: String,
    pub id: String,
    pub connection_id: Option<String>,
    pub email_address: String,
    pub domain: String,
    pub daily_cap: i32,
    pub hourly_cap: i32,
    pub warmup_day: i32,
    pub sent_today: i32,
    pub sent_this_hour: i32,
    pub bounce_rate_7d: f32,
    pub complaint_rate_7d: f32,
    pub dns_health_json: serde_json::Value,
    pub status: String,
    pub created_at: DateTime<Utc>,
}

/// Input for upserting an outbound mailbox.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertMailboxInput {
    pub connection_id: Option<String>,
    pub email_address: String,
    #[serde(default = "default_daily_cap")]
    pub daily_cap: i32,
    #[serde(default = "default_hourly_cap")]
    pub hourly_cap: i32,
    #[serde(default = "default_warmup_day")]
    pub warmup_day: i32,
    #[serde(default)]
    pub bounce_rate_7d: f32,
    #[serde(default)]
    pub complaint_rate_7d: f32,
    #[serde(default = "default_json_object")]
    pub dns_health_json: serde_json::Value,
    #[serde(default = "default_mailbox_status")]
    pub status: String,
}

/// Outcome of attempting to claim an outbound send slot on a mailbox.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct MailboxSlotClaim {
    pub claimed: bool,
    pub auto_paused: bool,
    pub effective_daily_cap: i32,
    pub effective_hourly_cap: i32,
    pub reason: Option<String>,
    pub mailbox: MailboxRecord,
}

/// Upserts an outbound sending mailbox.
pub async fn upsert_mailbox(
    tx: &mut TenantTx<'_>,
    input: &UpsertMailboxInput,
) -> Result<MailboxRecord, DbError> {
    if !VALID_MAILBOX_STATUSES.contains(&input.status.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid mailbox status `{}`",
            input.status
        )));
    }
    let email = normalize_email(&input.email_address).ok_or_else(|| {
        DbError::Validation(format!("invalid mailbox email `{}`", input.email_address))
    })?;
    let domain = email
        .split_once('@')
        .and_then(|(_, d)| normalize_domain(d))
        .ok_or_else(|| DbError::Validation("invalid mailbox domain".to_owned()))?;

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("mbx");

    let rec: MailboxRecord = sqlx::query_as(
        "INSERT INTO gtm.mailboxes (\
            tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
            warmup_day, bounce_rate_7d, complaint_rate_7d, dns_health_json, status\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) \
        ON CONFLICT (tenant_id, email_address) DO UPDATE SET \
            connection_id = COALESCE(EXCLUDED.connection_id, gtm.mailboxes.connection_id), \
            daily_cap = EXCLUDED.daily_cap, \
            hourly_cap = EXCLUDED.hourly_cap, \
            warmup_day = EXCLUDED.warmup_day, \
            bounce_rate_7d = EXCLUDED.bounce_rate_7d, \
            complaint_rate_7d = EXCLUDED.complaint_rate_7d, \
            dns_health_json = EXCLUDED.dns_health_json, \
            status = EXCLUDED.status \
        RETURNING tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
                  warmup_day, sent_today, sent_this_hour, bounce_rate_7d, complaint_rate_7d, \
                  dns_health_json, status, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.connection_id.as_deref())
    .bind(&email)
    .bind(&domain)
    .bind(input.daily_cap.max(1))
    .bind(input.hourly_cap.max(1))
    .bind(input.warmup_day.max(0))
    .bind(input.bounce_rate_7d)
    .bind(input.complaint_rate_7d)
    .bind(&input.dns_health_json)
    .bind(&input.status)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists all mailboxes for the current tenant.
pub async fn list_mailboxes(tx: &mut TenantTx<'_>) -> Result<Vec<MailboxRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<MailboxRecord> = sqlx::query_as(
        "SELECT tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
                warmup_day, sent_today, sent_this_hour, bounce_rate_7d, complaint_rate_7d, \
                dns_health_json, status, created_at \
         FROM gtm.mailboxes \
         WHERE tenant_id = $1 \
         ORDER BY created_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Atomically claims one email send slot on `mailbox_id` using `pg_advisory_xact_lock`,
/// enforcing non-overridable 14-day warmup caps, BOTH `sent_today < effective_daily_cap`
/// AND `sent_this_hour < effective_hourly_cap`, and auto-pausing the mailbox if
/// `bounce_rate_7d >= 0.03` or `complaint_rate_7d >= 0.001`.
pub async fn claim_mailbox_send_slot(
    tx: &mut TenantTx<'_>,
    mailbox_id: &str,
) -> Result<MailboxSlotClaim, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lock_key = format!("mbx:{tenant_id}:{mailbox_id}");
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(tx.conn())
        .await?;

    let row: Option<MailboxRecord> = sqlx::query_as(
        "SELECT tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
                warmup_day, sent_today, sent_this_hour, bounce_rate_7d, complaint_rate_7d, \
                dns_health_json, status, created_at \
         FROM gtm.mailboxes \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(mailbox_id)
    .fetch_optional(tx.conn())
    .await?;

    let mbx = row.ok_or_else(|| DbError::NotFound(format!("mailbox `{mailbox_id}` not found")))?;

    let warmup_day_u16 = u16::try_from(mbx.warmup_day.max(0)).unwrap_or(u16::MAX);
    let warmup = email_warmup_caps(warmup_day_u16);
    let effective_daily_cap = mbx
        .daily_cap
        .max(0)
        .min(i32::try_from(warmup.daily_cap).unwrap_or(i32::MAX));
    let effective_hourly_cap = mbx
        .hourly_cap
        .max(0)
        .min(i32::try_from(warmup.hourly_cap).unwrap_or(i32::MAX));

    if matches!(mbx.status.as_str(), "paused" | "quarantined") {
        return Ok(MailboxSlotClaim {
            claimed: false,
            auto_paused: false,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some(format!("mailbox_status_{}", mbx.status)),
            mailbox: mbx,
        });
    }

    let bounce = f64::from(mbx.bounce_rate_7d);
    let complaint = f64::from(mbx.complaint_rate_7d);
    if !bounce.is_finite() || bounce >= MAX_BOUNCE_RATE_7D {
        let paused: MailboxRecord = sqlx::query_as(
            "UPDATE gtm.mailboxes SET status = 'paused' \
             WHERE tenant_id = $1 AND id = $2 \
             RETURNING tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
                       warmup_day, sent_today, sent_this_hour, bounce_rate_7d, complaint_rate_7d, \
                       dns_health_json, status, created_at",
        )
        .bind(&tenant_id)
        .bind(mailbox_id)
        .fetch_one(tx.conn())
        .await?;
        return Ok(MailboxSlotClaim {
            claimed: false,
            auto_paused: true,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("bounce_rate_auto_paused".to_owned()),
            mailbox: paused,
        });
    }

    if !complaint.is_finite() || complaint >= MAX_COMPLAINT_RATE_7D {
        let paused: MailboxRecord = sqlx::query_as(
            "UPDATE gtm.mailboxes SET status = 'paused' \
             WHERE tenant_id = $1 AND id = $2 \
             RETURNING tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
                       warmup_day, sent_today, sent_this_hour, bounce_rate_7d, complaint_rate_7d, \
                       dns_health_json, status, created_at",
        )
        .bind(&tenant_id)
        .bind(mailbox_id)
        .fetch_one(tx.conn())
        .await?;
        return Ok(MailboxSlotClaim {
            claimed: false,
            auto_paused: true,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("complaint_rate_auto_paused".to_owned()),
            mailbox: paused,
        });
    }

    if mbx.sent_this_hour >= effective_hourly_cap {
        return Ok(MailboxSlotClaim {
            claimed: false,
            auto_paused: false,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("hourly_cap_reached".to_owned()),
            mailbox: mbx,
        });
    }

    if mbx.sent_today >= effective_daily_cap {
        return Ok(MailboxSlotClaim {
            claimed: false,
            auto_paused: false,
            effective_daily_cap,
            effective_hourly_cap,
            reason: Some("daily_cap_reached".to_owned()),
            mailbox: mbx,
        });
    }

    let updated: MailboxRecord = sqlx::query_as(
        "UPDATE gtm.mailboxes \
         SET sent_today = sent_today + 1, sent_this_hour = sent_this_hour + 1 \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, connection_id, email_address, domain, daily_cap, hourly_cap, \
                   warmup_day, sent_today, sent_this_hour, bounce_rate_7d, complaint_rate_7d, \
                   dns_health_json, status, created_at",
    )
    .bind(&tenant_id)
    .bind(mailbox_id)
    .fetch_one(tx.conn())
    .await?;

    Ok(MailboxSlotClaim {
        claimed: true,
        auto_paused: false,
        effective_daily_cap,
        effective_hourly_cap,
        reason: None,
        mailbox: updated,
    })
}

// ============================================================================
// LinkedIn Accounts (Warmup, Rolling 7d Cap, ToS Consent, 72h Quarantine)
// ============================================================================

/// `LinkedIn` seat account record (`gtm.linkedin_accounts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct LinkedinAccountRecord {
    pub tenant_id: String,
    pub id: String,
    pub connection_id: Option<String>,
    pub owner_user_id: String,
    pub profile_slug: String,
    pub adapter_mode: String,
    pub warmup_day: i32,
    pub invites_today: i32,
    pub invites_7d: i32,
    pub dms_today: i32,
    pub tos_consent_signed_by: Option<String>,
    pub tos_consent_signed_at: Option<DateTime<Utc>>,
    pub status: String,
    pub quarantined_until: Option<DateTime<Utc>>,
    pub last_restriction_reason: String,
    pub created_at: DateTime<Utc>,
}

/// Input for upserting a `LinkedIn` seat.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertLinkedinAccountInput {
    pub connection_id: Option<String>,
    pub owner_user_id: String,
    pub profile_slug: String,
    #[serde(default = "default_linkedin_mode")]
    pub adapter_mode: String,
    #[serde(default = "default_warmup_day")]
    pub warmup_day: i32,
    pub status: Option<String>,
}

/// Outcome of claiming a `LinkedIn` invite or DM pacing slot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LinkedinSlotClaim {
    pub claimed: bool,
    pub reason: Option<String>,
    pub account: LinkedinAccountRecord,
}

/// Upserts a `LinkedIn` seat account.
pub async fn upsert_linkedin_account(
    tx: &mut TenantTx<'_>,
    input: &UpsertLinkedinAccountInput,
) -> Result<LinkedinAccountRecord, DbError> {
    if !VALID_LINKEDIN_MODES.contains(&input.adapter_mode.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid LinkedIn adapter_mode `{}`",
            input.adapter_mode
        )));
    }
    let status = input.status.as_deref().unwrap_or("active");
    if !VALID_LINKEDIN_STATUSES.contains(&status) {
        return Err(DbError::Validation(format!(
            "invalid LinkedIn account status `{status}`"
        )));
    }
    if input.owner_user_id.trim().is_empty() {
        return Err(DbError::Validation(
            "owner_user_id must not be empty".to_owned(),
        ));
    }

    let normalized_slug = normalize_linkedin_slug(&input.profile_slug)
        .unwrap_or_else(|| input.profile_slug.trim().to_ascii_lowercase());
    if normalized_slug.is_empty() {
        return Err(DbError::Validation(
            "profile_slug must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("lia");

    let rec: LinkedinAccountRecord = sqlx::query_as(
        "INSERT INTO gtm.linkedin_accounts (\
            tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
            warmup_day, status\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) \
        ON CONFLICT (tenant_id, profile_slug) DO UPDATE SET \
            connection_id = COALESCE(EXCLUDED.connection_id, gtm.linkedin_accounts.connection_id), \
            owner_user_id = EXCLUDED.owner_user_id, \
            adapter_mode = EXCLUDED.adapter_mode, \
            warmup_day = EXCLUDED.warmup_day, \
            status = EXCLUDED.status \
        RETURNING tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                  warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                  tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                  created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(input.connection_id.as_deref())
    .bind(input.owner_user_id.trim())
    .bind(&normalized_slug)
    .bind(&input.adapter_mode)
    .bind(input.warmup_day.max(0))
    .bind(status)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists all `LinkedIn` accounts for the current tenant.
pub async fn list_linkedin_accounts(
    tx: &mut TenantTx<'_>,
) -> Result<Vec<LinkedinAccountRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<LinkedinAccountRecord> = sqlx::query_as(
        "SELECT tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                created_at \
         FROM gtm.linkedin_accounts \
         WHERE tenant_id = $1 \
         ORDER BY created_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Records explicit human-signed `ToS` consent for automated/bridge `LinkedIn` execution.
pub async fn record_linkedin_tos_consent(
    tx: &mut TenantTx<'_>,
    account_id: &str,
    signed_by: &str,
) -> Result<LinkedinAccountRecord, DbError> {
    if signed_by.trim().is_empty() {
        return Err(DbError::Validation("signed_by must not be empty".to_owned()));
    }
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<LinkedinAccountRecord> = sqlx::query_as(
        "UPDATE gtm.linkedin_accounts \
         SET tos_consent_signed_by = $3, tos_consent_signed_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                   warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                   tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(account_id)
    .bind(signed_by.trim())
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("LinkedIn account `{account_id}` not found")))
}

/// Places a `LinkedIn` seat into mandatory 72-hour restriction quarantine (ADR-005).
pub async fn quarantine_linkedin_account(
    tx: &mut TenantTx<'_>,
    account_id: &str,
    reason: &str,
) -> Result<LinkedinAccountRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<LinkedinAccountRecord> = sqlx::query_as(
        "UPDATE gtm.linkedin_accounts \
         SET status = 'quarantined', \
             quarantined_until = NOW() + INTERVAL '72 hours', \
             last_restriction_reason = $3 \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                   warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                   tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(account_id)
    .bind(reason.trim())
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("LinkedIn account `{account_id}` not found")))
}

/// Atomically claims a `LinkedIn` invite or DM pacing slot, enforcing 22-day warmup caps,
/// rolling 7-day `<= 80` invite cap, and blocking any quarantined or paused seat.
pub async fn claim_linkedin_slot(
    tx: &mut TenantTx<'_>,
    account_id: &str,
    action: LinkedinActionKind,
) -> Result<LinkedinSlotClaim, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lock_key = format!("li:{tenant_id}:{account_id}");
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(tx.conn())
        .await?;

    let row: Option<LinkedinAccountRecord> = sqlx::query_as(
        "SELECT tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                created_at \
         FROM gtm.linkedin_accounts \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(account_id)
    .fetch_optional(tx.conn())
    .await?;

    let acct =
        row.ok_or_else(|| DbError::NotFound(format!("LinkedIn account `{account_id}` not found")))?;

    if acct.status == "paused" {
        return Ok(LinkedinSlotClaim {
            claimed: false,
            reason: Some("seat_paused".to_owned()),
            account: acct,
        });
    }

    let is_quarantined = acct.status == "quarantined"
        || acct.quarantined_until.is_some_and(|until| until > Utc::now());

    let decision = can_send_linkedin_slot(&LinkedinSlotInput {
        warmup_day: u16::try_from(acct.warmup_day.max(0)).unwrap_or(u16::MAX),
        action,
        invites_today: u32::try_from(acct.invites_today.max(0)).unwrap_or(u32::MAX),
        invites_7d: u32::try_from(acct.invites_7d.max(0)).unwrap_or(u32::MAX),
        dms_today: u32::try_from(acct.dms_today.max(0)).unwrap_or(u32::MAX),
        pending_invites: 0,
        acceptance_rate_30d: None,
        is_quarantined,
    });

    if !decision.allowed {
        return Ok(LinkedinSlotClaim {
            claimed: false,
            reason: decision.reason,
            account: acct,
        });
    }

    let updated: LinkedinAccountRecord = match action {
        LinkedinActionKind::Invite => {
            sqlx::query_as(
                "UPDATE gtm.linkedin_accounts \
                 SET invites_today = invites_today + 1, invites_7d = invites_7d + 1 \
                 WHERE tenant_id = $1 AND id = $2 \
                 RETURNING tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                           warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                           tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                           created_at",
            )
            .bind(&tenant_id)
            .bind(account_id)
            .fetch_one(tx.conn())
            .await?
        }
        LinkedinActionKind::Dm => {
            sqlx::query_as(
                "UPDATE gtm.linkedin_accounts \
                 SET dms_today = dms_today + 1 \
                 WHERE tenant_id = $1 AND id = $2 \
                 RETURNING tenant_id, id, connection_id, owner_user_id, profile_slug, adapter_mode, \
                           warmup_day, invites_today, invites_7d, dms_today, tos_consent_signed_by, \
                           tos_consent_signed_at, status, quarantined_until, last_restriction_reason, \
                           created_at",
            )
            .bind(&tenant_id)
            .bind(account_id)
            .fetch_one(tx.conn())
            .await?
        }
    };

    Ok(LinkedinSlotClaim {
        claimed: true,
        reason: None,
        account: updated,
    })
}

// ============================================================================
// Outbox Messages (Cryptographic Approval Binding + Send Gate)
// ============================================================================

/// Outbox message record (`gtm.outbox_messages`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct OutboxMessageRecord {
    pub tenant_id: String,
    pub id: String,
    pub campaign_id: String,
    pub contact_id: String,
    pub company_id: Option<String>,
    pub channel: String,
    pub step_number: i32,
    pub sender_account_id: String,
    pub recipient_canonical: String,
    pub subject: String,
    pub body_text: String,
    pub booking_url: String,
    pub skill_pins_json: serde_json::Value,
    pub observation_ids_json: serde_json::Value,
    pub approval_hash: String,
    pub approval_scope_hash: String,
    pub gate_report_json: serde_json::Value,
    pub status: String,
    pub is_real_send_fact: bool,
    pub approved_by: Option<String>,
    pub approved_at: Option<DateTime<Utc>>,
    pub review_dwell_ms: Option<i64>,
    pub scheduled_for: Option<DateTime<Utc>>,
    pub sent_at: Option<DateTime<Utc>>,
    pub provider_message_id: Option<String>,
    pub error_detail: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// Input for creating an approval-bound outbox draft (`status = 'needs_approval'`).
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreateOutboxDraftInput {
    pub campaign_id: String,
    pub contact_id: String,
    pub company_id: Option<String>,
    pub channel: String,
    #[serde(default = "default_step_number")]
    pub step_number: i32,
    #[serde(default)]
    pub sender_account_id: String,
    pub recipient_canonical: String,
    #[serde(default)]
    pub subject: String,
    pub body_text: String,
    #[serde(default)]
    pub booking_url: String,
    #[serde(default)]
    pub skill_pins: Vec<String>,
    #[serde(default)]
    pub observation_ids: Vec<String>,
    #[serde(default = "default_json_object")]
    pub gate_report_json: serde_json::Value,
    pub scheduled_for: Option<DateTime<Utc>>,
}

/// Filter options for listing outbox messages.
#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema)]
pub struct OutboxFilter {
    pub campaign_id: Option<String>,
    pub contact_id: Option<String>,
    pub status: Option<String>,
    pub channel: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

/// Input for human approval of an outbox draft.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct ApproveOutboxInput {
    pub message_id: String,
    pub approved_by: String,
    pub expected_approval_hash: String,
    pub review_dwell_ms: Option<i64>,
    pub scheduled_for: Option<DateTime<Utc>>,
}

fn approval_payload_from_record(rec: &OutboxMessageRecord) -> Result<ApprovalPayload, DbError> {
    let channel = parse_channel_kind(&rec.channel)?;
    let skill_pins: Vec<String> = serde_json::from_value(rec.skill_pins_json.clone())?;
    let observation_ids: Vec<String> = serde_json::from_value(rec.observation_ids_json.clone())?;
    Ok(ApprovalPayload {
        tenant_id: rec.tenant_id.clone(),
        contact_id: rec.contact_id.clone(),
        channel,
        recipient_canonical: rec.recipient_canonical.clone(),
        sender_account_id: rec.sender_account_id.clone(),
        subject: rec.subject.clone(),
        body_text: rec.body_text.clone(),
        booking_url: rec.booking_url.clone(),
        skill_pins,
        observation_ids,
    })
}

/// Creates a new outbox draft in `needs_approval` status, computing its deterministic
/// SHA-256 `approval_hash` and `approval_scope_hash`.
pub async fn create_outbox_draft(
    tx: &mut TenantTx<'_>,
    input: &CreateOutboxDraftInput,
) -> Result<OutboxMessageRecord, DbError> {
    let channel = parse_channel_kind(&input.channel)?;
    if input.body_text.trim().is_empty() {
        return Err(DbError::Validation(
            "outbox body_text must not be empty".to_owned(),
        ));
    }

    let recipient_canonical = match channel {
        ChannelKind::Email => normalize_email(&input.recipient_canonical).ok_or_else(|| {
            DbError::Validation(format!(
                "invalid email recipient `{}`",
                input.recipient_canonical
            ))
        })?,
        ChannelKind::LinkedinInvite | ChannelKind::LinkedinDm => {
            normalize_linkedin_slug(&input.recipient_canonical).ok_or_else(|| {
                DbError::Validation(format!(
                    "invalid LinkedIn recipient `{}`",
                    input.recipient_canonical
                ))
            })?
        }
    };

    let sanitized_subject = sanitize_subject(&input.subject);
    let tenant_id = tx.tenant_id().to_owned();

    let payload = ApprovalPayload {
        tenant_id: tenant_id.clone(),
        contact_id: input.contact_id.trim().to_owned(),
        channel,
        recipient_canonical: recipient_canonical.clone(),
        sender_account_id: input.sender_account_id.trim().to_owned(),
        subject: sanitized_subject.clone(),
        body_text: input.body_text.clone(),
        booking_url: input.booking_url.trim().to_owned(),
        skill_pins: input.skill_pins.clone(),
        observation_ids: input.observation_ids.clone(),
    };

    let approval_hash = compute_approval_hash(&payload);
    let approval_scope_hash = compute_scope_hash(
        &tenant_id,
        &payload.contact_id,
        channel,
        &recipient_canonical,
    );

    let skill_pins_json = serde_json::to_value(&input.skill_pins)?;
    let observation_ids_json = serde_json::to_value(&input.observation_ids)?;
    let id = new_prefixed_id("msg");

    let rec: OutboxMessageRecord = sqlx::query_as(
        "INSERT INTO gtm.outbox_messages (\
            tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
            sender_account_id, recipient_canonical, subject, body_text, booking_url, \
            skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
            gate_report_json, status, is_real_send_fact, scheduled_for\
        ) VALUES (\
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, \
            $17, 'needs_approval', FALSE, $18\
        ) \
        RETURNING tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                  sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                  skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                  gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                  review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                  created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(&input.campaign_id)
    .bind(&payload.contact_id)
    .bind(input.company_id.as_deref())
    .bind(channel.as_str())
    .bind(input.step_number.max(1))
    .bind(&payload.sender_account_id)
    .bind(&recipient_canonical)
    .bind(&sanitized_subject)
    .bind(&input.body_text)
    .bind(&payload.booking_url)
    .bind(&skill_pins_json)
    .bind(&observation_ids_json)
    .bind(&approval_hash)
    .bind(&approval_scope_hash)
    .bind(&input.gate_report_json)
    .bind(input.scheduled_for)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists outbox messages using safe parameterized filters.
pub async fn list_outbox_messages(
    tx: &mut TenantTx<'_>,
    filter: &OutboxFilter,
) -> Result<Vec<OutboxMessageRecord>, DbError> {
    if let Some(ref st) = filter.status
        && !VALID_OUTBOX_STATUSES.contains(&st.as_str())
    {
        return Err(DbError::Validation(format!(
            "invalid outbox status `{st}`"
        )));
    }
    if let Some(ref ch) = filter.channel {
        let _ = parse_channel_kind(ch)?;
    }

    let tenant_id = tx.tenant_id().to_owned();
    let limit = filter.limit.unwrap_or(50).clamp(1, 200);
    let offset = filter.offset.unwrap_or(0).max(0);

    let mut qb: QueryBuilder<'_, Postgres> = QueryBuilder::new(
        "SELECT tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                created_at \
         FROM gtm.outbox_messages WHERE tenant_id = ",
    );
    qb.push_bind(tenant_id);

    if let Some(ref cid) = filter.campaign_id {
        qb.push(" AND campaign_id = ");
        qb.push_bind(cid.clone());
    }
    if let Some(ref cid) = filter.contact_id {
        qb.push(" AND contact_id = ");
        qb.push_bind(cid.clone());
    }
    if let Some(ref st) = filter.status {
        qb.push(" AND status = ");
        qb.push_bind(st.clone());
    }
    if let Some(ref ch) = filter.channel {
        qb.push(" AND channel = ");
        qb.push_bind(ch.clone());
    }

    qb.push(" ORDER BY created_at DESC, id DESC LIMIT ");
    qb.push_bind(limit);
    qb.push(" OFFSET ");
    qb.push_bind(offset);

    let rows = qb
        .build_query_as::<OutboxMessageRecord>()
        .fetch_all(tx.conn())
        .await?;
    Ok(rows)
}

/// Fetches a single outbox message by ID within the current tenant.
pub async fn get_outbox_message(
    tx: &mut TenantTx<'_>,
    message_id: &str,
) -> Result<OutboxMessageRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<OutboxMessageRecord> = sqlx::query_as(
        "SELECT tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                created_at \
         FROM gtm.outbox_messages \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(message_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("outbox message `{message_id}` not found")))
}

/// Approves a `needs_approval` outbox message after verifying its exact SHA-256
/// `approval_hash` and `approval_scope_hash` against the locked database row.
pub async fn approve_outbox_message(
    tx: &mut TenantTx<'_>,
    input: &ApproveOutboxInput,
) -> Result<OutboxMessageRecord, DbError> {
    if input.approved_by.trim().is_empty() {
        return Err(DbError::Validation(
            "approved_by must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let existing: Option<OutboxMessageRecord> = sqlx::query_as(
        "SELECT tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                created_at \
         FROM gtm.outbox_messages \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(&input.message_id)
    .fetch_optional(tx.conn())
    .await?;

    let msg = existing.ok_or_else(|| {
        DbError::NotFound(format!("outbox message `{}` not found", input.message_id))
    })?;

    if msg.status != "needs_approval" {
        return Err(DbError::Conflict(format!(
            "outbox message `{}` is in status `{}` (expected `needs_approval`)",
            msg.id, msg.status
        )));
    }

    let payload = approval_payload_from_record(&msg)?;
    verify_approval_binding(&payload, &input.expected_approval_hash, &msg.approval_scope_hash)
        .map_err(|err| DbError::Conflict(err.to_string()))?;
    verify_approval_binding(&payload, &msg.approval_hash, &msg.approval_scope_hash)
        .map_err(|err| DbError::Conflict(err.to_string()))?;

    let updated: OutboxMessageRecord = sqlx::query_as(
        "UPDATE gtm.outbox_messages \
         SET status = 'approved', \
             approved_by = $3, \
             approved_at = NOW(), \
             review_dwell_ms = $4, \
             scheduled_for = COALESCE($5, scheduled_for, NOW()) \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                   sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                   skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                   gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                   review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(&msg.id)
    .bind(input.approved_by.trim())
    .bind(input.review_dwell_ms)
    .bind(input.scheduled_for)
    .fetch_one(tx.conn())
    .await?;

    Ok(updated)
}

/// Rejects a pending outbox message.
pub async fn reject_outbox_message(
    tx: &mut TenantTx<'_>,
    message_id: &str,
    reason: &str,
) -> Result<OutboxMessageRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let updated: Option<OutboxMessageRecord> = sqlx::query_as(
        "UPDATE gtm.outbox_messages \
         SET status = 'rejected', error_detail = $3 \
         WHERE tenant_id = $1 AND id = $2 \
           AND status IN ('needs_approval', 'approved', 'queued') \
         RETURNING tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                   sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                   skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                   gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                   review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(message_id)
    .bind(reason.trim())
    .fetch_optional(tx.conn())
    .await?;

    if let Some(rec) = updated {
        return Ok(rec);
    }

    let current_status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM gtm.outbox_messages WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(message_id)
    .fetch_optional(tx.conn())
    .await?;

    match current_status {
        Some(st) => Err(DbError::Conflict(format!(
            "cannot reject outbox message `{message_id}` in status `{st}`"
        ))),
        None => Err(DbError::NotFound(format!(
            "outbox message `{message_id}` not found"
        ))),
    }
}

/// Atomically claims an approved outbox message for external delivery (`status -> 'sending'`)
/// inside a `FOR UPDATE` row lock, failing closed if:
/// 1. The message does not exist in the current tenant or is not `approved`/`queued`,
/// 2. Re-computed SHA-256 `approval_hash` or `approval_scope_hash` fails verification,
/// 3. The recipient (or its domain/tombstone) is suppressed, OR
/// 4. An active lethal-trifecta security finding blocks egress on the message or campaign run.
pub async fn claim_approved_outbox_for_send(
    tx: &mut TenantTx<'_>,
    message_id: &str,
    suppression_pepper: &[u8],
) -> Result<OutboxMessageRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let existing: Option<OutboxMessageRecord> = sqlx::query_as(
        "SELECT tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                created_at \
         FROM gtm.outbox_messages \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(message_id)
    .fetch_optional(tx.conn())
    .await?;

    let msg = existing
        .ok_or_else(|| DbError::NotFound(format!("outbox message `{message_id}` not found")))?;

    if !matches!(msg.status.as_str(), "approved" | "queued") {
        return Err(DbError::Conflict(format!(
            "outbox message `{}` cannot be claimed from status `{}`",
            msg.id, msg.status
        )));
    }

    // 1. Cryptographic re-verification of content + scope binding at dispatch boundary.
    let payload = approval_payload_from_record(&msg)?;
    verify_approval_binding(&payload, &msg.approval_hash, &msg.approval_scope_hash)
        .map_err(|err| DbError::Forbidden(format!("approval verification failed: {err}")))?;

    // 2. Real-time suppression + GDPR tombstone check.
    let check = match payload.channel {
        ChannelKind::Email => SuppressionCheck {
            email: Some(&msg.recipient_canonical),
            domain: None,
            phone: None,
            linkedin: None,
        },
        ChannelKind::LinkedinInvite | ChannelKind::LinkedinDm => SuppressionCheck {
            email: None,
            domain: None,
            phone: None,
            linkedin: Some(&msg.recipient_canonical),
        },
    };
    if is_suppressed(tx, suppression_pepper, &check).await? {
        return Err(DbError::Forbidden(format!(
            "recipient `{}` is suppressed",
            msg.recipient_canonical
        )));
    }

    // 3. Active lethal-trifecta security gate check.
    if has_active_lethal_trifecta(tx, None, Some(&msg.id), Some(&msg.campaign_id)).await? {
        return Err(DbError::Forbidden(format!(
            "active lethal-trifecta security finding blocks egress for outbox message `{}`",
            msg.id
        )));
    }

    // 4. Transition to `sending`.
    let claimed: OutboxMessageRecord = sqlx::query_as(
        "UPDATE gtm.outbox_messages \
         SET status = 'sending' \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                   sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                   skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                   gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                   review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(&msg.id)
    .fetch_one(tx.conn())
    .await?;

    Ok(claimed)
}

/// Marks an outbox message as `sent`, recording whether it was a real external send
/// (`is_real_send_fact = true`) or a dry-run simulation (`false`).
pub async fn mark_outbox_sent(
    tx: &mut TenantTx<'_>,
    message_id: &str,
    is_real_send_fact: bool,
    provider_message_id: Option<&str>,
) -> Result<OutboxMessageRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<OutboxMessageRecord> = sqlx::query_as(
        "UPDATE gtm.outbox_messages \
         SET status = 'sent', \
             is_real_send_fact = $3, \
             provider_message_id = $4, \
             sent_at = NOW() \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                   sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                   skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                   gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                   review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(message_id)
    .bind(is_real_send_fact)
    .bind(provider_message_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("outbox message `{message_id}` not found")))
}

/// Marks an outbox message as `ambiguous` (e.g., network timeout after SMTP/API handoff;
/// MUST NOT auto-retry without reconciliation).
pub async fn mark_outbox_ambiguous(
    tx: &mut TenantTx<'_>,
    message_id: &str,
    error_detail: &str,
) -> Result<OutboxMessageRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<OutboxMessageRecord> = sqlx::query_as(
        "UPDATE gtm.outbox_messages \
         SET status = 'ambiguous', error_detail = $3 \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, campaign_id, contact_id, company_id, channel, step_number, \
                   sender_account_id, recipient_canonical, subject, body_text, booking_url, \
                   skill_pins_json, observation_ids_json, approval_hash, approval_scope_hash, \
                   gate_report_json, status, is_real_send_fact, approved_by, approved_at, \
                   review_dwell_ms, scheduled_for, sent_at, provider_message_id, error_detail, \
                   created_at",
    )
    .bind(&tenant_id)
    .bind(message_id)
    .bind(error_detail.trim())
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("outbox message `{message_id}` not found")))
}

/// Cancels all pending (`needs_approval`, `approved`, `queued`) outbox messages targeting
/// a company (either directly via `company_id` or via any contact belonging to that company).
pub async fn cancel_pending_outbox_for_company(
    tx: &mut TenantTx<'_>,
    company_id: &str,
    reason: &str,
) -> Result<u64, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let res = sqlx::query(
        "UPDATE gtm.outbox_messages m \
         SET status = 'cancelled', error_detail = $3 \
         WHERE m.tenant_id = $1 \
           AND m.status IN ('needs_approval', 'approved', 'queued') \
           AND (\
               m.company_id = $2 \
               OR EXISTS(\
                   SELECT 1 FROM gtm.crm_contacts c \
                   WHERE c.tenant_id = m.tenant_id \
                     AND c.id = m.contact_id \
                     AND c.company_id = $2\
               )\
           )",
    )
    .bind(&tenant_id)
    .bind(company_id)
    .bind(reason.trim())
    .execute(tx.conn())
    .await?;

    Ok(res.rows_affected())
}

/// Cancels all pending (`needs_approval`, `approved`, `queued`) outbox messages targeting
/// a specific contact.
pub async fn cancel_pending_outbox_for_contact(
    tx: &mut TenantTx<'_>,
    contact_id: &str,
    reason: &str,
) -> Result<u64, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let res = sqlx::query(
        "UPDATE gtm.outbox_messages \
         SET status = 'cancelled', error_detail = $3 \
         WHERE tenant_id = $1 \
           AND contact_id = $2 \
           AND status IN ('needs_approval', 'approved', 'queued')",
    )
    .bind(&tenant_id)
    .bind(contact_id)
    .bind(reason.trim())
    .execute(tx.conn())
    .await?;

    Ok(res.rows_affected())
}

// ============================================================================
// Unsubscribe Tokens (256-bit CSPRNG, SHA-256 Digest Only at Rest)
// ============================================================================

/// Result returned when issuing a one-click RFC 8058 unsubscribe token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CreatedUnsubscribeToken {
    pub raw_token: String,
    pub token_sha256: String,
    pub contact_id: String,
    pub email_lower: String,
}

/// Result returned when redeeming an unsubscribe token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RedeemedUnsubscribe {
    pub contact_id: String,
    pub email_lower: String,
    pub already_redeemed: bool,
    pub cancelled_outbox_count: u64,
}

/// Generates a 256-bit CSPRNG unsubscribe token and persists ONLY its SHA-256 hash.
pub async fn create_unsubscribe_token(
    tx: &mut TenantTx<'_>,
    contact_id: &str,
    raw_email: &str,
) -> Result<CreatedUnsubscribeToken, DbError> {
    let email_lower = normalize_email(raw_email)
        .ok_or_else(|| DbError::Validation(format!("invalid unsubscribe email `{raw_email}`")))?;
    let (raw_token, token_sha256) = generate_unsubscribe_token();
    let tenant_id = tx.tenant_id().to_owned();

    sqlx::query(
        "INSERT INTO gtm.unsubscribe_tokens (tenant_id, token_sha256, contact_id, email_lower) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(&tenant_id)
    .bind(&token_sha256)
    .bind(contact_id)
    .bind(&email_lower)
    .execute(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(CreatedUnsubscribeToken {
        raw_token,
        token_sha256,
        contact_id: contact_id.to_owned(),
        email_lower,
    })
}

/// Redeems a raw unsubscribe token by SHA-256 lookup, marks it redeemed, inserts a permanent
/// email suppression, updates the contact stage to `suppressed`, and cancels all pending
/// outbox messages for that contact.
pub async fn redeem_unsubscribe_token(
    tx: &mut TenantTx<'_>,
    raw_token: &str,
) -> Result<RedeemedUnsubscribe, DbError> {
    let token_sha256 = hash_unsubscribe_token(raw_token.trim());
    let tenant_id = tx.tenant_id().to_owned();

    let row: Option<(String, String, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT contact_id, email_lower, redeemed_at \
         FROM gtm.unsubscribe_tokens \
         WHERE tenant_id = $1 AND token_sha256 = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(&token_sha256)
    .fetch_optional(tx.conn())
    .await?;

    let (contact_id, email_lower, redeemed_at) = row
        .ok_or_else(|| DbError::NotFound("unsubscribe token not found".to_owned()))?;
    let already_redeemed = redeemed_at.is_some();

    if !already_redeemed {
        sqlx::query(
            "UPDATE gtm.unsubscribe_tokens \
             SET redeemed_at = NOW() \
             WHERE tenant_id = $1 AND token_sha256 = $2",
        )
        .bind(&tenant_id)
        .bind(&token_sha256)
        .execute(tx.conn())
        .await?;
    }

    let _ = add_suppression(
        tx,
        &AddSuppressionInput {
            kind: "email".to_owned(),
            value: email_lower.clone(),
            reason: "one_click_unsubscribe".to_owned(),
            source: "unsubscribe_link".to_owned(),
        },
    )
    .await?;

    sqlx::query(
        "UPDATE gtm.crm_contacts \
         SET stage = 'suppressed', updated_at = NOW() \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(&contact_id)
    .execute(tx.conn())
    .await?;

    let cancelled_outbox_count =
        cancel_pending_outbox_for_contact(tx, &contact_id, "unsubscribed").await?;

    Ok(RedeemedUnsubscribe {
        contact_id,
        email_lower,
        already_redeemed,
        cancelled_outbox_count,
    })
}

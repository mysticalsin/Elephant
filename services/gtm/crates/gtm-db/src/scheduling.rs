// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M3 Centralized Scheduling repository: Cal.diy round-robin pools (with advisory-lock
//! fairness), idempotent webhook ingestion, and atomic booking-to-CRM sync + outbox cancellation.

use chrono::{DateTime, Utc};
use gtm_domain::{new_prefixed_id, normalize_domain, normalize_email};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::crm::{
    CreateCompanyInput, CreateContactInput, RecordActivityInput, create_company, create_contact,
    find_company_by_domain, find_contact_by_email, record_activity, update_contact_stage,
};
use crate::error::DbError;
use crate::pool::TenantTx;

const VALID_BOOKING_STATUSES: &[&str] = &[
    "accepted",
    "rescheduled",
    "cancelled",
    "no_show",
    "completed",
];

fn default_duration_minutes() -> i32 {
    30
}

fn default_booking_status() -> String {
    "accepted".to_owned()
}

/// Scheduling round-robin pool record (`gtm.scheduling_pools`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct SchedulingPoolRecord {
    pub tenant_id: String,
    pub id: String,
    pub name: String,
    pub slug: String,
    pub duration_minutes: i32,
    pub cal_base_url: String,
    pub member_user_ids_json: serde_json::Value,
    pub round_robin_cursor: i32,
    pub created_at: DateTime<Utc>,
}

/// Input for creating a scheduling round-robin pool.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct CreatePoolInput {
    pub name: String,
    pub slug: String,
    #[serde(default = "default_duration_minutes")]
    pub duration_minutes: i32,
    #[serde(default)]
    pub cal_base_url: String,
    pub member_user_ids: Vec<String>,
}

/// Result of claiming the next round-robin host from a scheduling pool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct RoundRobinAssignment {
    pub pool_id: String,
    pub host_user_id: String,
    pub assigned_index: i32,
    pub next_cursor: i32,
}

/// Scheduling booking record (`gtm.scheduling_bookings`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct BookingRecord {
    pub tenant_id: String,
    pub id: String,
    pub external_uid: String,
    pub pool_id: Option<String>,
    pub host_user_id: String,
    pub contact_id: Option<String>,
    pub company_id: Option<String>,
    pub deal_id: Option<String>,
    pub attendee_email: String,
    pub attendee_name: String,
    pub title: String,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    pub video_url: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Input for upserting a booking and atomically syncing CRM + cancelling pending outbox messages.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UpsertBookingInput {
    pub external_uid: String,
    pub pool_id: Option<String>,
    pub host_user_id: String,
    pub deal_id: Option<String>,
    pub attendee_email: String,
    #[serde(default)]
    pub attendee_name: String,
    pub title: String,
    pub start_time: DateTime<Utc>,
    pub end_time: DateTime<Utc>,
    #[serde(default)]
    pub video_url: String,
    #[serde(default = "default_booking_status")]
    pub status: String,
    pub actor_id: Option<String>,
}

/// Composite result returned by [`upsert_booking_and_sync_crm`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct BookingSyncResult {
    pub booking: BookingRecord,
    pub contact_id: String,
    pub company_id: Option<String>,
    pub cancelled_outbox_count: u64,
}

/// Creates a scheduling round-robin pool.
pub async fn create_pool(
    tx: &mut TenantTx<'_>,
    input: &CreatePoolInput,
) -> Result<SchedulingPoolRecord, DbError> {
    let name = input.name.trim();
    let slug = input.slug.trim().to_ascii_lowercase();
    if name.is_empty() || slug.is_empty() {
        return Err(DbError::Validation(
            "pool name and slug must not be empty".to_owned(),
        ));
    }
    if input.duration_minutes <= 0 || input.duration_minutes > 480 {
        return Err(DbError::Validation(
            "duration_minutes must be in 1..=480".to_owned(),
        ));
    }

    let members: Vec<String> = input
        .member_user_ids
        .iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .collect();
    if members.is_empty() {
        return Err(DbError::Validation(
            "member_user_ids must contain at least one host user ID".to_owned(),
        ));
    }

    let members_json = serde_json::to_value(&members)?;
    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("pol");

    let rec: SchedulingPoolRecord = sqlx::query_as(
        "INSERT INTO gtm.scheduling_pools (\
            tenant_id, id, name, slug, duration_minutes, cal_base_url, member_user_ids_json\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7) \
        RETURNING tenant_id, id, name, slug, duration_minutes, cal_base_url, \
                  member_user_ids_json, round_robin_cursor, created_at",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(name)
    .bind(&slug)
    .bind(input.duration_minutes)
    .bind(input.cal_base_url.trim())
    .bind(&members_json)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    Ok(rec)
}

/// Lists all scheduling pools for the current tenant.
pub async fn list_pools(tx: &mut TenantTx<'_>) -> Result<Vec<SchedulingPoolRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<SchedulingPoolRecord> = sqlx::query_as(
        "SELECT tenant_id, id, name, slug, duration_minutes, cal_base_url, \
                member_user_ids_json, round_robin_cursor, created_at \
         FROM gtm.scheduling_pools \
         WHERE tenant_id = $1 \
         ORDER BY created_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Claims the next round-robin host in a scheduling pool using a transaction-scoped
/// advisory lock (`pg_advisory_xact_lock(hashtext(tenant_id || ':' || pool_id))`)
/// to guarantee strict fairness under concurrency.
pub async fn claim_next_round_robin_host(
    tx: &mut TenantTx<'_>,
    pool_id: &str,
) -> Result<RoundRobinAssignment, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lock_key = format!("{tenant_id}:{pool_id}");
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(&lock_key)
        .execute(tx.conn())
        .await?;

    let row: Option<(serde_json::Value, i32)> = sqlx::query_as(
        "SELECT member_user_ids_json, round_robin_cursor \
         FROM gtm.scheduling_pools \
         WHERE tenant_id = $1 AND id = $2 \
         FOR UPDATE",
    )
    .bind(&tenant_id)
    .bind(pool_id)
    .fetch_optional(tx.conn())
    .await?;

    let (members_json, cursor) =
        row.ok_or_else(|| DbError::NotFound(format!("scheduling pool `{pool_id}` not found")))?;

    let members: Vec<String> = serde_json::from_value(members_json)?;
    if members.is_empty() {
        return Err(DbError::Validation(format!(
            "scheduling pool `{pool_id}` has no members"
        )));
    }

    let member_len = i32::try_from(members.len())
        .map_err(|_| DbError::Validation("scheduling pool has too many members".to_owned()))?;
    let assigned_index = cursor.rem_euclid(member_len);
    let idx_usize = usize::try_from(assigned_index).unwrap_or(0);
    let host_user_id = members
        .get(idx_usize)
        .cloned()
        .ok_or_else(|| DbError::Validation("round-robin index out of bounds".to_owned()))?;
    let next_cursor = (assigned_index + 1) % member_len;

    sqlx::query(
        "UPDATE gtm.scheduling_pools \
         SET round_robin_cursor = $3 \
         WHERE tenant_id = $1 AND id = $2",
    )
    .bind(&tenant_id)
    .bind(pool_id)
    .bind(next_cursor)
    .execute(tx.conn())
    .await?;

    Ok(RoundRobinAssignment {
        pool_id: pool_id.to_owned(),
        host_user_id,
        assigned_index,
        next_cursor,
    })
}

/// Idempotently records an inbound webhook delivery in `gtm.webhook_deliveries_in`.
///
/// Returns `Ok(true)` if this is the first time `(source, delivery_key)` has been seen,
/// or `Ok(false)` if it is a duplicate replay.
pub async fn record_webhook_delivery(
    tx: &mut TenantTx<'_>,
    source: &str,
    delivery_key: &str,
    event_type: &str,
) -> Result<bool, DbError> {
    if source.trim().is_empty() || delivery_key.trim().is_empty() {
        return Err(DbError::Validation(
            "webhook source and delivery_key must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let id = new_prefixed_id("whd");

    let res = sqlx::query(
        "INSERT INTO gtm.webhook_deliveries_in (\
            tenant_id, id, source, delivery_key, event_type\
        ) VALUES ($1, $2, $3, $4, $5) \
        ON CONFLICT (tenant_id, source, delivery_key) DO NOTHING",
    )
    .bind(&tenant_id)
    .bind(&id)
    .bind(source.trim())
    .bind(delivery_key.trim())
    .bind(event_type.trim())
    .execute(tx.conn())
    .await?;

    Ok(res.rows_affected() > 0)
}

/// Upserts a booking into `gtm.scheduling_bookings`, finds or creates the attendee's CRM
/// company (by email domain) and contact, advances the contact stage to `meeting_booked`,
/// records a CRM timeline activity, and cancels all pending `gtm.outbox_messages` for that
/// contact and company.
pub async fn upsert_booking_and_sync_crm(
    tx: &mut TenantTx<'_>,
    input: &UpsertBookingInput,
) -> Result<BookingSyncResult, DbError> {
    if input.external_uid.trim().is_empty()
        || input.host_user_id.trim().is_empty()
        || input.title.trim().is_empty()
    {
        return Err(DbError::Validation(
            "external_uid, host_user_id, and title must not be empty".to_owned(),
        ));
    }
    if !VALID_BOOKING_STATUSES.contains(&input.status.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid booking status `{}`",
            input.status
        )));
    }
    if input.end_time < input.start_time {
        return Err(DbError::Validation(
            "booking end_time must not precede start_time".to_owned(),
        ));
    }

    let email = normalize_email(&input.attendee_email).ok_or_else(|| {
        DbError::Validation(format!("invalid attendee_email `{}`", input.attendee_email))
    })?;
    let email_domain = email
        .split_once('@')
        .and_then(|(_, dom)| normalize_domain(dom));

    let tenant_id = tx.tenant_id().to_owned();

    // 1. Find or create CRM company & contact.
    let existing_contact = find_contact_by_email(tx, &email).await?;
    let (contact_id, company_id) = if let Some(contact) = existing_contact {
        let resolved_company_id = if let Some(cid) = contact.company_id.clone() {
            Some(cid)
        } else if let Some(ref dom) = email_domain {
            let comp = match find_company_by_domain(tx, dom).await? {
                Some(c) => c,
                None => {
                    create_company(
                        tx,
                        &CreateCompanyInput {
                            name: dom.clone(),
                            custom_name: None,
                            primary_domain: Some(dom.clone()),
                            industry: String::new(),
                            country_code: String::new(),
                            employee_band: String::new(),
                            custom_props: serde_json::json!({}),
                            email_sync_enabled: true,
                            fit_score: 0,
                        },
                    )
                    .await?
                }
            };
            sqlx::query(
                "UPDATE gtm.crm_contacts SET company_id = $3, updated_at = NOW() \
                 WHERE tenant_id = $1 AND id = $2",
            )
            .bind(&tenant_id)
            .bind(&contact.id)
            .bind(&comp.id)
            .execute(tx.conn())
            .await?;
            Some(comp.id)
        } else {
            None
        };

        if input.status != "cancelled" {
            let _ = update_contact_stage(tx, &contact.id, "meeting_booked").await?;
        }
        (contact.id, resolved_company_id)
    } else {
        let resolved_company_id = if let Some(ref dom) = email_domain {
            let comp = match find_company_by_domain(tx, dom).await? {
                Some(c) => c,
                None => {
                    create_company(
                        tx,
                        &CreateCompanyInput {
                            name: dom.clone(),
                            custom_name: None,
                            primary_domain: Some(dom.clone()),
                            industry: String::new(),
                            country_code: String::new(),
                            employee_band: String::new(),
                            custom_props: serde_json::json!({}),
                            email_sync_enabled: true,
                            fit_score: 0,
                        },
                    )
                    .await?
                }
            };
            Some(comp.id)
        } else {
            None
        };

        let full_name = if input.attendee_name.trim().is_empty() {
            email.clone()
        } else {
            input.attendee_name.trim().to_owned()
        };

        let contact = create_contact(
            tx,
            &CreateContactInput {
                company_id: resolved_company_id.clone(),
                full_name,
                title: String::new(),
                primary_email: Some(email.clone()),
                email_status: "verified".to_owned(),
                linkedin_url: None,
                timezone: "UTC".to_owned(),
                country_code: String::new(),
                stage: "meeting_booked".to_owned(),
                fit_score: 0,
                fit_breakdown_json: serde_json::json!([]),
                custom_props: serde_json::json!({}),
            },
        )
        .await?;
        (contact.id, resolved_company_id)
    };

    // 2. Upsert scheduling booking.
    let booking_id = new_prefixed_id("bkg");
    let booking: BookingRecord = sqlx::query_as(
        "INSERT INTO gtm.scheduling_bookings (\
            tenant_id, id, external_uid, pool_id, host_user_id, contact_id, company_id, \
            deal_id, attendee_email, attendee_name, title, start_time, end_time, video_url, status\
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) \
        ON CONFLICT (tenant_id, external_uid) DO UPDATE SET \
            pool_id = EXCLUDED.pool_id, \
            host_user_id = EXCLUDED.host_user_id, \
            contact_id = EXCLUDED.contact_id, \
            company_id = EXCLUDED.company_id, \
            deal_id = COALESCE(EXCLUDED.deal_id, gtm.scheduling_bookings.deal_id), \
            attendee_email = EXCLUDED.attendee_email, \
            attendee_name = EXCLUDED.attendee_name, \
            title = EXCLUDED.title, \
            start_time = EXCLUDED.start_time, \
            end_time = EXCLUDED.end_time, \
            video_url = EXCLUDED.video_url, \
            status = EXCLUDED.status, \
            updated_at = NOW() \
        RETURNING tenant_id, id, external_uid, pool_id, host_user_id, contact_id, company_id, \
                  deal_id, attendee_email, attendee_name, title, start_time, end_time, \
                  video_url, status, created_at, updated_at",
    )
    .bind(&tenant_id)
    .bind(&booking_id)
    .bind(input.external_uid.trim())
    .bind(input.pool_id.as_deref())
    .bind(input.host_user_id.trim())
    .bind(&contact_id)
    .bind(company_id.as_deref())
    .bind(input.deal_id.as_deref())
    .bind(&email)
    .bind(input.attendee_name.trim())
    .bind(input.title.trim())
    .bind(input.start_time)
    .bind(input.end_time)
    .bind(input.video_url.trim())
    .bind(&input.status)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    // 3. Record CRM activity.
    let actor = input
        .actor_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("system:scheduling");
    let _ = record_activity(
        tx,
        &RecordActivityInput {
            company_id: company_id.clone(),
            contact_id: Some(contact_id.clone()),
            deal_id: input.deal_id.clone(),
            kind: format!("booking_{}", input.status),
            channel: "scheduling".to_owned(),
            summary: format!("Booking `{}` ({}) for {email}", booking.title, booking.status),
            metadata_json: serde_json::json!({
                "booking_id": booking.id,
                "external_uid": booking.external_uid,
                "host_user_id": booking.host_user_id,
                "start_time": booking.start_time,
                "end_time": booking.end_time,
            }),
            actor_id: actor.to_owned(),
            occurred_at: None,
        },
    )
    .await?;

    // 4. Cancel pending outbox messages for this contact AND company.
    let cancelled_res = sqlx::query(
        "UPDATE gtm.outbox_messages \
         SET status = 'cancelled', error_detail = 'meeting_booked_auto_cancel' \
         WHERE tenant_id = $1 \
           AND status IN ('needs_approval', 'approved', 'queued') \
           AND (contact_id = $2 OR ($3::TEXT IS NOT NULL AND company_id = $3))",
    )
    .bind(&tenant_id)
    .bind(&contact_id)
    .bind(company_id.as_deref())
    .execute(tx.conn())
    .await?;

    Ok(BookingSyncResult {
        booking,
        contact_id,
        company_id,
        cancelled_outbox_count: cancelled_res.rows_affected(),
    })
}

/// Lists scheduling bookings for the current tenant, optionally filtered by `contact_id`.
pub async fn list_bookings(
    tx: &mut TenantTx<'_>,
    contact_id: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<BookingRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<BookingRecord> = if let Some(cid) = contact_id {
        sqlx::query_as(
            "SELECT tenant_id, id, external_uid, pool_id, host_user_id, contact_id, company_id, \
                    deal_id, attendee_email, attendee_name, title, start_time, end_time, \
                    video_url, status, created_at, updated_at \
             FROM gtm.scheduling_bookings \
             WHERE tenant_id = $1 AND contact_id = $2 \
             ORDER BY start_time DESC, id DESC \
             LIMIT $3",
        )
        .bind(&tenant_id)
        .bind(cid)
        .bind(lim)
        .fetch_all(tx.conn())
        .await?
    } else {
        sqlx::query_as(
            "SELECT tenant_id, id, external_uid, pool_id, host_user_id, contact_id, company_id, \
                    deal_id, attendee_email, attendee_name, title, start_time, end_time, \
                    video_url, status, created_at, updated_at \
             FROM gtm.scheduling_bookings \
             WHERE tenant_id = $1 \
             ORDER BY start_time DESC, id DESC \
             LIMIT $2",
        )
        .bind(&tenant_id)
        .bind(lim)
        .fetch_all(tx.conn())
        .await?
    };

    Ok(rows)
}

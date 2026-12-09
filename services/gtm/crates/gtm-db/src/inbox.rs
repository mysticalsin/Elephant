// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! M8 Unified Inbox repository: email + `LinkedIn` reply threads, prompt-injection
//! quarantine, automatic company-wide sequence cancellation on any inbound reply,
//! and automatic email suppression on `unsubscribe` intent.

use chrono::{DateTime, Utc};
use gtm_domain::{new_prefixed_id, normalize_email, normalize_linkedin_slug};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use utoipa::ToSchema;

use crate::error::DbError;
use crate::outreach::{cancel_pending_outbox_for_company, cancel_pending_outbox_for_contact};
use crate::pool::TenantTx;
use crate::prospecting::{AddSuppressionInput, add_suppression};

const VALID_INBOX_CHANNELS: &[&str] = &["email", "linkedin"];
const VALID_INBOX_INTENTS: &[&str] = &[
    "interested",
    "not_now",
    "objection",
    "ooo",
    "unsubscribe",
    "referral",
    "unclear",
];
const VALID_THREAD_STATUSES: &[&str] = &["open", "handled", "quarantined"];

fn default_intent() -> String {
    "unclear".to_owned()
}

fn default_json_array() -> serde_json::Value {
    serde_json::json!([])
}

/// Unified inbox thread record (`gtm.inbox_threads`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct InboxThreadRecord {
    pub tenant_id: String,
    pub id: String,
    pub channel: String,
    pub contact_id: Option<String>,
    pub company_id: Option<String>,
    pub campaign_id: Option<String>,
    pub subject: String,
    pub latest_intent: String,
    pub prompt_injection_flagged: bool,
    pub suggested_reply: String,
    pub suggested_skills_json: serde_json::Value,
    pub status: String,
    pub last_message_at: DateTime<Utc>,
}

/// Unified inbox message record (`gtm.inbox_messages`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema, FromRow)]
pub struct InboxMessageRecord {
    pub tenant_id: String,
    pub id: String,
    pub thread_id: String,
    pub direction: String,
    pub sender_address: String,
    pub body_text: String,
    pub intent: String,
    pub confidence: f32,
    pub injection_detected: bool,
    pub occurred_at: DateTime<Utc>,
}

/// Input for ingesting an inbound reply from email or `LinkedIn`.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct IngestInboundMessageInput {
    pub thread_id: Option<String>,
    pub channel: String,
    pub contact_id: Option<String>,
    pub company_id: Option<String>,
    pub campaign_id: Option<String>,
    #[serde(default)]
    pub subject: String,
    pub sender_address: String,
    pub body_text: String,
    #[serde(default = "default_intent")]
    pub intent: String,
    #[serde(default)]
    pub confidence: f32,
    #[serde(default)]
    pub injection_detected: bool,
    #[serde(default)]
    pub suggested_reply: String,
    #[serde(default = "default_json_array")]
    pub suggested_skills_json: serde_json::Value,
    pub occurred_at: Option<DateTime<Utc>>,
}

/// Composite result returned by [`ingest_inbound_message`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct IngestInboundResult {
    pub thread: InboxThreadRecord,
    pub message: InboxMessageRecord,
    pub cancelled_outbox_count: u64,
    pub suppression_added: bool,
}

/// Ingests an inbound reply message:
/// 1. Creates or updates `gtm.inbox_threads` (setting `prompt_injection_flagged = TRUE` and
///    `status = 'quarantined'` when prompt injection is detected).
/// 2. Inserts the inbound message into `gtm.inbox_messages`.
/// 3. Triggers company-wide cancellation of pending `gtm.outbox_messages` (or contact-wide if
///    no company is linked).
/// 4. If `intent == "unsubscribe"`, automatically inserts an email suppression and marks the
///    contact `suppressed`.
pub async fn ingest_inbound_message(
    tx: &mut TenantTx<'_>,
    input: &IngestInboundMessageInput,
) -> Result<IngestInboundResult, DbError> {
    if !VALID_INBOX_CHANNELS.contains(&input.channel.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid inbox channel `{}`",
            input.channel
        )));
    }
    if !VALID_INBOX_INTENTS.contains(&input.intent.as_str()) {
        return Err(DbError::Validation(format!(
            "invalid inbox intent `{}`",
            input.intent
        )));
    }
    if input.sender_address.trim().is_empty() || input.body_text.trim().is_empty() {
        return Err(DbError::Validation(
            "sender_address and body_text must not be empty".to_owned(),
        ));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let occurred_at = input.occurred_at.unwrap_or_else(Utc::now);

    // Resolve company_id, primary_email, and linkedin_slug from linked contact if available.
    let mut resolved_company_id = input.company_id.clone();
    let mut contact_primary_email: Option<String> = None;
    let mut contact_linkedin_slug: Option<String> = None;
    if let Some(ref cid) = input.contact_id {
        let row: Option<(Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
            "SELECT company_id, primary_email, linkedin_slug FROM gtm.crm_contacts \
             WHERE tenant_id = $1 AND id = $2",
        )
        .bind(&tenant_id)
        .bind(cid)
        .fetch_optional(tx.conn())
        .await?;
        if let Some((comp_id, email, li_slug)) = row {
            if resolved_company_id.is_none() {
                resolved_company_id = comp_id;
            }
            contact_primary_email = email;
            contact_linkedin_slug = li_slug;
        }
    }

    // Create or update inbox thread.
    let thread: InboxThreadRecord = if let Some(ref existing_tid) = input.thread_id {
        let updated: Option<InboxThreadRecord> = sqlx::query_as(
            "UPDATE gtm.inbox_threads \
             SET latest_intent = $3, \
                 prompt_injection_flagged = prompt_injection_flagged OR $4, \
                 suggested_reply = CASE WHEN $5 <> '' THEN $5 ELSE suggested_reply END, \
                 suggested_skills_json = $6, \
                 status = CASE WHEN $4 THEN 'quarantined' ELSE 'open' END, \
                 contact_id = COALESCE($7, contact_id), \
                 company_id = COALESCE($8, company_id), \
                 campaign_id = COALESCE($9, campaign_id), \
                 last_message_at = $10 \
             WHERE tenant_id = $1 AND id = $2 \
             RETURNING tenant_id, id, channel, contact_id, company_id, campaign_id, subject, \
                       latest_intent, prompt_injection_flagged, suggested_reply, \
                       suggested_skills_json, status, last_message_at",
        )
        .bind(&tenant_id)
        .bind(existing_tid)
        .bind(&input.intent)
        .bind(input.injection_detected)
        .bind(input.suggested_reply.trim())
        .bind(&input.suggested_skills_json)
        .bind(input.contact_id.as_deref())
        .bind(resolved_company_id.as_deref())
        .bind(input.campaign_id.as_deref())
        .bind(occurred_at)
        .fetch_optional(tx.conn())
        .await?;

        if let Some(t) = updated {
            t
        } else {
            return Err(DbError::NotFound(format!(
                "inbox thread `{existing_tid}` not found"
            )));
        }
    } else {
        let tid = new_prefixed_id("thr");
        let status = if input.injection_detected {
            "quarantined"
        } else {
            "open"
        };
        sqlx::query_as(
            "INSERT INTO gtm.inbox_threads (\
                tenant_id, id, channel, contact_id, company_id, campaign_id, subject, \
                latest_intent, prompt_injection_flagged, suggested_reply, \
                suggested_skills_json, status, last_message_at\
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) \
            RETURNING tenant_id, id, channel, contact_id, company_id, campaign_id, subject, \
                      latest_intent, prompt_injection_flagged, suggested_reply, \
                      suggested_skills_json, status, last_message_at",
        )
        .bind(&tenant_id)
        .bind(&tid)
        .bind(&input.channel)
        .bind(input.contact_id.as_deref())
        .bind(resolved_company_id.as_deref())
        .bind(input.campaign_id.as_deref())
        .bind(input.subject.trim())
        .bind(&input.intent)
        .bind(input.injection_detected)
        .bind(input.suggested_reply.trim())
        .bind(&input.suggested_skills_json)
        .bind(status)
        .bind(occurred_at)
        .fetch_one(tx.conn())
        .await
        .map_err(DbError::from_sqlx_mapped)?
    };

    let msg_id = new_prefixed_id("ibm");
    let message: InboxMessageRecord = sqlx::query_as(
        "INSERT INTO gtm.inbox_messages (\
            tenant_id, id, thread_id, direction, sender_address, body_text, intent, \
            confidence, injection_detected, occurred_at\
        ) VALUES ($1, $2, $3, 'inbound', $4, $5, $6, $7, $8, $9) \
        RETURNING tenant_id, id, thread_id, direction, sender_address, body_text, intent, \
                  confidence, injection_detected, occurred_at",
    )
    .bind(&tenant_id)
    .bind(&msg_id)
    .bind(&thread.id)
    .bind(input.sender_address.trim())
    .bind(&input.body_text)
    .bind(&input.intent)
    .bind(input.confidence)
    .bind(input.injection_detected)
    .bind(occurred_at)
    .fetch_one(tx.conn())
    .await
    .map_err(DbError::from_sqlx_mapped)?;

    // Company-wide (or contact-wide) sequence cancellation on non-OOO inbound replies.
    // Out-of-Office auto-replies must NOT cancel active outreach sequences.
    let cancel_reason = format!("inbound_reply_{}", input.intent);
    let effective_company_id = resolved_company_id.or_else(|| thread.company_id.clone());
    let effective_contact_id = input.contact_id.clone().or_else(|| thread.contact_id.clone());

    let mut cancelled_outbox_count = 0_u64;
    if input.intent != "ooo" {
        if let Some(ref cid) = effective_company_id {
            cancelled_outbox_count +=
                cancel_pending_outbox_for_company(tx, cid, &cancel_reason).await?;
        }
        if let Some(ref con_id) = effective_contact_id {
            cancelled_outbox_count +=
                cancel_pending_outbox_for_contact(tx, con_id, &cancel_reason).await?;
        }
    }

    if let Some(ref con_id) = effective_contact_id {
        if input.contact_id.is_none()
            && input.intent == "unsubscribe"
            && contact_primary_email.is_none()
            && contact_linkedin_slug.is_none()
        {
            let row: Option<(Option<String>, Option<String>)> = sqlx::query_as(
                "SELECT primary_email, linkedin_slug FROM gtm.crm_contacts \
                 WHERE tenant_id = $1 AND id = $2",
            )
            .bind(&tenant_id)
            .bind(con_id)
            .fetch_optional(tx.conn())
            .await?;
            if let Some((email, li_slug)) = row {
                contact_primary_email = email;
                contact_linkedin_slug = li_slug;
            }
        }

        let next_stage = match input.intent.as_str() {
            "unsubscribe" => Some("suppressed"),
            "interested" => Some("interested"),
            "ooo" => None,
            _ => Some("replied"),
        };
        if let Some(st) = next_stage {
            sqlx::query(
                "UPDATE gtm.crm_contacts \
                 SET last_replied_at = $3, \
                     stage = CASE WHEN stage IN ('won','lost','suppressed') AND $4 <> 'suppressed' THEN stage ELSE $4 END, \
                     updated_at = NOW() \
                 WHERE tenant_id = $1 AND id = $2",
            )
            .bind(&tenant_id)
            .bind(con_id)
            .bind(occurred_at)
            .bind(st)
            .execute(tx.conn())
            .await?;
        }
    }

    // Automatic email + LinkedIn suppression on `unsubscribe` intent.
    let mut suppression_added = false;
    if input.intent == "unsubscribe" {
        let candidate_email = normalize_email(&input.sender_address)
            .or_else(|| contact_primary_email.as_deref().and_then(normalize_email));
        if let Some(email) = candidate_email {
            let _ = add_suppression(
                tx,
                &AddSuppressionInput {
                    kind: "email".to_owned(),
                    value: email,
                    reason: "inbound_unsubscribe_reply".to_owned(),
                    source: "inbox_auto".to_owned(),
                },
            )
            .await?;
            suppression_added = true;
        }

        let candidate_linkedin = contact_linkedin_slug
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .and_then(normalize_linkedin_slug)
            .or_else(|| {
                (input.channel == "linkedin")
                    .then(|| normalize_linkedin_slug(&input.sender_address))
                    .flatten()
            });
        if let Some(li_slug) = candidate_linkedin {
            let _ = add_suppression(
                tx,
                &AddSuppressionInput {
                    kind: "linkedin".to_owned(),
                    value: li_slug,
                    reason: "inbound_unsubscribe_reply".to_owned(),
                    source: "inbox_auto".to_owned(),
                },
            )
            .await?;
            suppression_added = true;
        }
    }

    Ok(IngestInboundResult {
        thread,
        message,
        cancelled_outbox_count,
        suppression_added,
    })
}

/// Lists unified inbox threads for the current tenant.
pub async fn list_inbox_threads(
    tx: &mut TenantTx<'_>,
    status: Option<&str>,
    intent: Option<&str>,
    limit: Option<i64>,
) -> Result<Vec<InboxThreadRecord>, DbError> {
    if let Some(st) = status
        && !VALID_THREAD_STATUSES.contains(&st)
    {
        return Err(DbError::Validation(format!(
            "invalid inbox thread status `{st}`"
        )));
    }
    if let Some(int) = intent
        && !VALID_INBOX_INTENTS.contains(&int)
    {
        return Err(DbError::Validation(format!(
            "invalid inbox intent `{int}`"
        )));
    }

    let tenant_id = tx.tenant_id().to_owned();
    let lim = limit.unwrap_or(50).clamp(1, 200);

    let rows: Vec<InboxThreadRecord> = sqlx::query_as(
        "SELECT tenant_id, id, channel, contact_id, company_id, campaign_id, subject, \
                latest_intent, prompt_injection_flagged, suggested_reply, \
                suggested_skills_json, status, last_message_at \
         FROM gtm.inbox_threads \
         WHERE tenant_id = $1 \
           AND ($2::TEXT IS NULL OR status = $2) \
           AND ($3::TEXT IS NULL OR latest_intent = $3) \
         ORDER BY last_message_at DESC, id DESC \
         LIMIT $4",
    )
    .bind(&tenant_id)
    .bind(status)
    .bind(intent)
    .bind(lim)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Lists messages within an inbox thread ordered chronologically.
pub async fn list_thread_messages(
    tx: &mut TenantTx<'_>,
    thread_id: &str,
) -> Result<Vec<InboxMessageRecord>, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let rows: Vec<InboxMessageRecord> = sqlx::query_as(
        "SELECT tenant_id, id, thread_id, direction, sender_address, body_text, intent, \
                confidence, injection_detected, occurred_at \
         FROM gtm.inbox_messages \
         WHERE tenant_id = $1 AND thread_id = $2 \
         ORDER BY occurred_at ASC, id ASC",
    )
    .bind(&tenant_id)
    .bind(thread_id)
    .fetch_all(tx.conn())
    .await?;

    Ok(rows)
}

/// Marks an inbox thread as `handled`.
pub async fn mark_thread_handled(
    tx: &mut TenantTx<'_>,
    thread_id: &str,
) -> Result<InboxThreadRecord, DbError> {
    let tenant_id = tx.tenant_id().to_owned();
    let row: Option<InboxThreadRecord> = sqlx::query_as(
        "UPDATE gtm.inbox_threads \
         SET status = 'handled' \
         WHERE tenant_id = $1 AND id = $2 \
         RETURNING tenant_id, id, channel, contact_id, company_id, campaign_id, subject, \
                   latest_intent, prompt_injection_flagged, suggested_reply, \
                   suggested_skills_json, status, last_message_at",
    )
    .bind(&tenant_id)
    .bind(thread_id)
    .fetch_optional(tx.conn())
    .await?;

    row.ok_or_else(|| DbError::NotFound(format!("inbox thread `{thread_id}` not found")))
}

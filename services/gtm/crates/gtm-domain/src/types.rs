// SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
// Provenance: clean-room

//! Core canonical DTOs, error types, live-send gate, closed `ViewQuery` AST,
//! canonical normalizers, and bounded zero-panic untrusted payload parsers
//! spanning Elephant GTM milestones M1–M10.

use std::collections::BTreeMap;
use std::fmt;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use ulid::Ulid;
use url::{Host, Url};
use utoipa::ToSchema;

/// Maximum JSON byte size accepted for untrusted `ViewQuery` payloads (32 KiB).
pub const MAX_VIEW_QUERY_BYTES: usize = 32 * 1024;

/// Maximum byte size accepted for untrusted webhook or `SKILL.md` payloads (256 KiB).
pub const MAX_UNTRUSTED_PAYLOAD_BYTES: usize = 256 * 1024;

/// Maximum filter clauses permitted in a single `ViewQuery`.
pub const MAX_VIEW_FILTERS: usize = 25;

/// Maximum sort clauses permitted in a single `ViewQuery`.
pub const MAX_VIEW_SORTS: usize = 4;

/// Maximum rows returned by a single `ViewQuery`.
pub const MAX_VIEW_LIMIT: u32 = 200;

/// Maximum pagination offset permitted by `ViewQuery`.
pub const MAX_VIEW_OFFSET: u32 = 100_000;

/// Default row limit for `ViewQuery`.
pub const DEFAULT_VIEW_LIMIT: u32 = 50;

/// Domain-level validation, cryptographic verification, and parsing errors.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum DomainError {
    /// A field or identifier violated canonical format constraints.
    #[error("invalid field `{field}`: {reason}")]
    Validation { field: String, reason: String },

    /// Outbox payload content hash did not match the approved SHA-256 digest.
    #[error("approval hash mismatch: payload mutated after approval")]
    ApprovalHashMismatch,

    /// Outbox target scope (tenant, contact, channel, recipient) changed after approval.
    #[error("approval scope mismatch: target scope changed after approval")]
    ApprovalScopeMismatch,

    /// A `ViewQuery` AST failed structural or semantic validation.
    #[error("invalid view query: {0}")]
    InvalidQuery(String),

    /// An external webhook or machine payload was malformed or exceeded bounds.
    #[error("malformed {source_name} payload: {reason}")]
    MalformedPayload { source_name: String, reason: String },

    /// A `SKILL.md` frontmatter block was missing, malformed, or violated bounds.
    #[error("invalid skill frontmatter: {0}")]
    InvalidFrontmatter(String),
}

// ============================================================================
// Canonical ULID Identifiers
// ============================================================================

/// Generates a new lexicographically sortable ULID string.
pub fn new_ulid() -> String {
    Ulid::new().to_string()
}

/// Generates a prefixed canonical entity identifier (e.g., `cmp_01J...`, `con_01J...`).
pub fn new_prefixed_id(prefix: &str) -> String {
    let clean_prefix: String = prefix
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .take(16)
        .collect();
    if clean_prefix.is_empty() {
        new_ulid()
    } else {
        format!("{clean_prefix}_{}", Ulid::new())
    }
}

/// Returns `true` if `raw` is a valid canonical 26-character Crockford Base32 ULID
/// (optionally preceded by a `<prefix>_` namespace).
pub fn is_valid_ulid(raw: &str) -> bool {
    let candidate = raw.rsplit_once('_').map_or(raw, |(_, tail)| tail);
    Ulid::from_string(candidate).is_ok()
}

// ============================================================================
// Identity, RBAC & Live Send Safety Gate
// ============================================================================

/// Caller principal class propagated across the Edge-to-Rust signed boundary.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PrincipalType {
    User,
    Agent,
    System,
    Webhook,
}

impl PrincipalType {
    /// Canonical lowercase database/wire string representation.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Agent => "agent",
            Self::System => "system",
            Self::Webhook => "webhook",
        }
    }
}

impl fmt::Display for PrincipalType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Authenticated caller context verified by the Rust edge middleware.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CallerContext {
    pub tenant_id: String,
    pub user_id: String,
    pub role: String,
    pub sections: Vec<String>,
    pub principal_type: PrincipalType,
}

impl CallerContext {
    /// Returns `true` if the caller has been granted the requested RBAC section.
    pub fn has_section(&self, section: &str) -> bool {
        self.sections.iter().any(|s| s == section)
    }

    /// Returns `true` only when the request was initiated by an authenticated human user.
    pub fn is_human(&self) -> bool {
        self.principal_type == PrincipalType::User
    }

    /// Validates that required tenant and user identity fields are non-empty and safe.
    pub fn validate(&self) -> Result<(), DomainError> {
        if self.tenant_id.trim().is_empty() || self.tenant_id.len() > 128 {
            return Err(DomainError::Validation {
                field: "tenant_id".to_owned(),
                reason: "must be 1..=128 non-empty characters".to_owned(),
            });
        }
        if self.user_id.trim().is_empty() || self.user_id.len() > 128 {
            return Err(DomainError::Validation {
                field: "user_id".to_owned(),
                reason: "must be 1..=128 non-empty characters".to_owned(),
            });
        }
        if self.role.trim().is_empty() || self.role.len() > 64 {
            return Err(DomainError::Validation {
                field: "role".to_owned(),
                reason: "must be 1..=64 non-empty characters".to_owned(),
            });
        }
        Ok(())
    }
}

/// Global/service outbound delivery mode. Defaults safely to [`OutboundMode::DryRun`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OutboundMode {
    #[default]
    DryRun,
    Live,
}

impl OutboundMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DryRun => "dry_run",
            Self::Live => "live",
        }
    }
}

/// All four fail-closed preconditions required before any real external message is sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct LiveSendGateInput {
    pub environment: String,
    pub outbound_mode: OutboundMode,
    pub tenant_live_enabled: bool,
    pub approval_verified: bool,
}

/// Returns `true` ONLY when ALL 4 fail-closed live-dispatch preconditions hold:
/// 1. `environment == "production"` (exact match),
/// 2. `outbound_mode == OutboundMode::Live`,
/// 3. `tenant_live_enabled == true`,
/// 4. `approval_verified == true`.
pub fn can_dispatch_live(input: &LiveSendGateInput) -> bool {
    input.environment == "production"
        && input.outbound_mode == OutboundMode::Live
        && input.tenant_live_enabled
        && input.approval_verified
}

// ============================================================================
// Core Canonical Enums (M1–M10)
// ============================================================================

/// Outbound delivery channel kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ChannelKind {
    Email,
    LinkedinInvite,
    LinkedinDm,
}

impl ChannelKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::LinkedinInvite => "linkedin_invite",
            Self::LinkedinDm => "linkedin_dm",
        }
    }
}

impl fmt::Display for ChannelKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Email deliverability verification status (ADR-007 5-state enum).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EmailStatus {
    Verified,
    Risky,
    Guess,
    Invalid,
    #[default]
    Unknown,
}

impl EmailStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Verified => "verified",
            Self::Risky => "risky",
            Self::Guess => "guess",
            Self::Invalid => "invalid",
            Self::Unknown => "unknown",
        }
    }
}

/// Entity identifier kind stored in `gtm.suppressions` and erasure tombstones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SuppressionKind {
    Email,
    Domain,
    Phone,
    Linkedin,
}

impl SuppressionKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::Domain => "domain",
            Self::Phone => "phone",
            Self::Linkedin => "linkedin",
        }
    }
}

/// 7-class inbound reply intent classification (M8 Unified Inbox).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ReplyIntent {
    Interested,
    NotNow,
    Objection,
    Ooo,
    Unsubscribe,
    Referral,
    #[default]
    Unclear,
}

impl ReplyIntent {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Interested => "interested",
            Self::NotNow => "not_now",
            Self::Objection => "objection",
            Self::Ooo => "ooo",
            Self::Unsubscribe => "unsubscribe",
            Self::Referral => "referral",
            Self::Unclear => "unclear",
        }
    }
}

/// CRM contact lifecycle stage (M1).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ContactStage {
    #[default]
    New,
    Contacted,
    Replied,
    Interested,
    MeetingBooked,
    Sql,
    Proposal,
    Won,
    Lost,
    Suppressed,
}

/// Outbox message state machine (M6/M7).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OutboxStatus {
    #[default]
    NeedsApproval,
    Approved,
    Queued,
    Sending,
    Sent,
    Ambiguous,
    Rejected,
    Cancelled,
    Failed,
}

/// External connection provider identifier (M2 Connections Hub).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionProvider {
    GoogleWorkspace,
    Microsoft365,
    Zoom,
    AppleCaldav,
    SmtpImap,
    LinkedinVendor,
    LinkedinBridge,
    Slack,
    Rain,
    CustomMcp,
    CalDiy,
}

/// Connection health state (M2).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionStatus {
    #[default]
    Connected,
    Degraded,
    Expired,
    Quarantined,
    Revoked,
}

/// `LinkedIn` seat adapter posture (ADR-005).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LinkedinAdapterMode {
    DryRun,
    #[default]
    AssistedManual,
    VendorApi,
    BrowserBridge,
}

/// Campaign status (M6).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CampaignStatus {
    #[default]
    Draft,
    Active,
    Paused,
    Completed,
}

/// Scheduling booking lifecycle status (M3).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum BookingStatus {
    #[default]
    Accepted,
    Rescheduled,
    Cancelled,
    NoShow,
    Completed,
}

/// Rain marketplace / uploaded skill execution tier (M4 / ADR-008).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SkillKind {
    #[default]
    DeclarativeMarkdown,
    WasmExecutable,
}

/// Skill origin registry (M4).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SkillSource {
    Rain,
    Uploaded,
    #[default]
    Builtin,
    Mcp,
}

/// Long-horizon agent state machine state (M9 / ADR-009).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AgentRunState {
    Briefing,
    Clarifying,
    #[default]
    Planning,
    Executing,
    Verifying,
    AwaitingApproval,
    Running,
    Paused,
    Completed,
}

/// Briefing surface through which an agent run was created (M9).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AgentSurface {
    ElephantChat,
    Slack,
    Mcp,
}

/// Agent memory entry category (M9).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AgentMemoryKind {
    Icp,
    Exclusion,
    WinningAngle,
    FlopAngle,
    VoiceRule,
    ObjectionPlaybook,
}

/// CRM entity class supported by custom properties and `ViewQuery` (M1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum EntityKind {
    Company,
    Contact,
    Deal,
}

/// Custom property schema type (M1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PropertyValueType {
    Text,
    Number,
    Boolean,
    Date,
    Select,
    MultiSelect,
    Url,
    EntityRef,
}

// ============================================================================
// Canonical Domain DTOs (M1–M10)
// ============================================================================

/// Immutable version-pinned Rain or built-in skill reference (M4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillPin {
    pub skill_id: String,
    pub version: String,
    pub sha256: String,
}

impl SkillPin {
    /// Deterministic canonical string representation used in approval hashes.
    pub fn to_canonical_pin(&self) -> String {
        format!(
            "{}@{}#{}",
            self.skill_id.trim(),
            self.version.trim(),
            self.sha256.trim().to_ascii_lowercase()
        )
    }
}

/// Canonical CRM company DTO (M1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CrmCompanyDto {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub custom_name: Option<String>,
    pub primary_domain: Option<String>,
    pub industry: String,
    pub country_code: String,
    pub employee_band: String,
    pub custom_props: serde_json::Value,
    pub email_sync_enabled: bool,
    pub hidden: bool,
    pub fit_score: u8,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Canonical CRM contact DTO (M1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CrmContactDto {
    pub id: String,
    pub tenant_id: String,
    pub company_id: Option<String>,
    pub full_name: String,
    pub title: String,
    pub primary_email: Option<String>,
    pub email_status: EmailStatus,
    pub linkedin_url: Option<String>,
    pub linkedin_slug: Option<String>,
    pub timezone: String,
    pub country_code: String,
    pub stage: ContactStage,
    pub fit_score: u8,
    pub custom_props: serde_json::Value,
    pub hidden: bool,
    pub last_contacted_at: Option<DateTime<Utc>>,
    pub last_replied_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Canonical CRM deal DTO (M1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CrmDealDto {
    pub id: String,
    pub tenant_id: String,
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

/// Verbatim-sourced research observation DTO (M5 / ADR-007).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ObservationDto {
    pub id: String,
    pub tenant_id: String,
    pub company_id: Option<String>,
    pub contact_id: Option<String>,
    pub signal_code: String,
    pub source_provider: String,
    pub evidence_url: String,
    pub verbatim_quote: String,
    pub confidence: f32,
    pub observed_at: DateTime<Utc>,
}

/// Canonical suppression entry DTO (M5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SuppressionDto {
    pub id: String,
    pub tenant_id: String,
    pub kind: SuppressionKind,
    pub value_normalized: String,
    pub reason: String,
    pub source: String,
    pub created_at: DateTime<Utc>,
}

/// Canonical campaign summary DTO (M6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CampaignDto {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub offer_summary: String,
    pub channels: Vec<ChannelKind>,
    pub pinned_skills: Vec<SkillPin>,
    pub booking_pool_id: Option<String>,
    pub status: CampaignStatus,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Canonical outbox draft / approval queue DTO (M6/M7/M9).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct OutboxMessageDto {
    pub id: String,
    pub tenant_id: String,
    pub campaign_id: String,
    pub contact_id: String,
    pub company_id: Option<String>,
    pub channel: ChannelKind,
    pub step_number: u8,
    pub sender_account_id: String,
    pub recipient_canonical: String,
    pub subject: String,
    pub body_text: String,
    pub booking_url: String,
    pub skill_pins: Vec<String>,
    pub observation_ids: Vec<String>,
    pub approval_hash: String,
    pub approval_scope_hash: String,
    pub status: OutboxStatus,
    pub is_real_send_fact: bool,
    pub approved_by: Option<String>,
    pub approved_at: Option<DateTime<Utc>>,
    pub review_dwell_ms: Option<i64>,
    pub scheduled_for: Option<DateTime<Utc>>,
    pub sent_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

/// Canonical unified inbox thread DTO (M8).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct InboxThreadDto {
    pub id: String,
    pub tenant_id: String,
    pub channel: String,
    pub contact_id: Option<String>,
    pub company_id: Option<String>,
    pub campaign_id: Option<String>,
    pub subject: String,
    pub latest_intent: ReplyIntent,
    pub prompt_injection_flagged: bool,
    pub suggested_reply: String,
    pub status: String,
    pub last_message_at: DateTime<Utc>,
}

/// Canonical long-horizon agent run DTO (M9).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AgentRunDto {
    pub id: String,
    pub tenant_id: String,
    pub surface: AgentSurface,
    pub brief_text: String,
    pub state: AgentRunState,
    pub campaign_id: Option<String>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Canonical hash-chained audit log entry DTO (M10).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct AuditLogEntryDto {
    pub id: String,
    pub tenant_id: String,
    pub seq: i64,
    pub actor_id: String,
    pub principal_type: PrincipalType,
    pub action: String,
    pub target_type: String,
    pub target_id: String,
    pub metadata: serde_json::Value,
    pub prev_hash: String,
    pub entry_hash: String,
    pub occurred_at: DateTime<Utc>,
}

// ============================================================================
// Closed ViewQuery AST (Zero Raw SQL Interpolation)
// ============================================================================

/// Closed comparison operator set for safe parameterized SQL query generation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum FilterOp {
    Eq,
    Neq,
    Gt,
    Gte,
    Lt,
    Lte,
    Contains,
    In,
    IsNull,
    IsNotNull,
}

/// Closed sort direction enum.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SortDir {
    Asc,
    Desc,
}

impl SortDir {
    pub const fn sql_keyword(self) -> &'static str {
        match self {
            Self::Asc => "ASC",
            Self::Desc => "DESC",
        }
    }
}

/// Closed allowlist of system table columns — never interpolated from arbitrary user input.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum SystemColumn {
    Id,
    Name,
    FullName,
    Title,
    PrimaryDomain,
    PrimaryEmail,
    EmailStatus,
    Industry,
    CountryCode,
    Stage,
    FitScore,
    AmountMinor,
    Currency,
    LanePosition,
    OwnerUserId,
    CreatedAt,
    UpdatedAt,
    LastContactedAt,
    LastRepliedAt,
}

impl SystemColumn {
    /// Static trusted PostgreSQL identifier for this column.
    pub const fn sql_identifier(self) -> &'static str {
        match self {
            Self::Id => "id",
            Self::Name => "name",
            Self::FullName => "full_name",
            Self::Title => "title",
            Self::PrimaryDomain => "primary_domain",
            Self::PrimaryEmail => "primary_email",
            Self::EmailStatus => "email_status",
            Self::Industry => "industry",
            Self::CountryCode => "country_code",
            Self::Stage => "stage",
            Self::FitScore => "fit_score",
            Self::AmountMinor => "amount_minor",
            Self::Currency => "currency",
            Self::LanePosition => "lane_position",
            Self::OwnerUserId => "owner_user_id",
            Self::CreatedAt => "created_at",
            Self::UpdatedAt => "updated_at",
            Self::LastContactedAt => "last_contacted_at",
            Self::LastRepliedAt => "last_replied_at",
        }
    }

    /// Returns `true` if this system column exists on the given CRM entity table.
    pub const fn is_valid_for(self, entity: EntityKind) -> bool {
        match entity {
            EntityKind::Company => matches!(
                self,
                Self::Id
                    | Self::Name
                    | Self::PrimaryDomain
                    | Self::Industry
                    | Self::CountryCode
                    | Self::FitScore
                    | Self::CreatedAt
                    | Self::UpdatedAt
            ),
            EntityKind::Contact => matches!(
                self,
                Self::Id
                    | Self::FullName
                    | Self::Title
                    | Self::PrimaryEmail
                    | Self::EmailStatus
                    | Self::CountryCode
                    | Self::Stage
                    | Self::FitScore
                    | Self::CreatedAt
                    | Self::UpdatedAt
                    | Self::LastContactedAt
                    | Self::LastRepliedAt
            ),
            EntityKind::Deal => matches!(
                self,
                Self::Id
                    | Self::Title
                    | Self::Stage
                    | Self::AmountMinor
                    | Self::Currency
                    | Self::LanePosition
                    | Self::OwnerUserId
                    | Self::CreatedAt
                    | Self::UpdatedAt
            ),
        }
    }
}

/// Strictly validated JSONB custom property key (`[a-z][a-z0-9_]{0,63}`).
///
/// Always bound as a parameter (`custom_props ->> $N`), never interpolated into SQL.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(transparent)]
pub struct CustomPropKey(String);

impl CustomPropKey {
    /// Constructs and validates a `CustomPropKey`.
    pub fn new(raw: impl Into<String>) -> Result<Self, DomainError> {
        let key = Self(raw.into());
        key.validate()?;
        Ok(key)
    }

    /// Returns the underlying validated key slice.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Validates that the key matches `^[a-z][a-z0-9_]{0,63}$`.
    pub fn validate(&self) -> Result<(), DomainError> {
        let bytes = self.0.as_bytes();
        if bytes.is_empty() || bytes.len() > 64 {
            return Err(DomainError::InvalidQuery(
                "custom property key must be 1..=64 ASCII characters".to_owned(),
            ));
        }
        if !bytes[0].is_ascii_lowercase() {
            return Err(DomainError::InvalidQuery(
                "custom property key must start with an ASCII lowercase letter".to_owned(),
            ));
        }
        if !bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
        {
            return Err(DomainError::InvalidQuery(
                "custom property key may only contain [a-z0-9_]".to_owned(),
            ));
        }
        Ok(())
    }
}

/// Target field inside a `ViewQuery` filter or sort clause.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "kind", content = "key", rename_all = "snake_case")]
pub enum FilterField {
    System(SystemColumn),
    Custom(CustomPropKey),
}

/// Typed value bound to a `FilterCondition`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(untagged)]
pub enum FilterValue {
    Null,
    Bool(bool),
    Integer(i64),
    Float(f64),
    String(String),
    StringList(Vec<String>),
}

/// Single filter predicate inside a [`ViewQuery`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct FilterCondition {
    pub field: FilterField,
    pub op: FilterOp,
    pub value: FilterValue,
}

/// Sort specification inside a [`ViewQuery`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SortSpec {
    pub field: FilterField,
    pub dir: SortDir,
}

const fn default_view_limit() -> u32 {
    DEFAULT_VIEW_LIMIT
}

/// Closed Rust enum AST representing a safe, SQL-injection-proof CRM view query.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct ViewQuery {
    pub entity: EntityKind,
    #[serde(default)]
    pub filters: Vec<FilterCondition>,
    #[serde(default)]
    pub sort: Vec<SortSpec>,
    #[serde(default = "default_view_limit")]
    pub limit: u32,
    #[serde(default)]
    pub offset: u32,
}

impl ViewQuery {
    /// Validates structural bounds, entity-column compatibility, custom key grammar,
    /// and operator-value compatibility.
    pub fn validate(&self) -> Result<(), DomainError> {
        if self.filters.len() > MAX_VIEW_FILTERS {
            return Err(DomainError::InvalidQuery(format!(
                "too many filter conditions (max {MAX_VIEW_FILTERS})"
            )));
        }
        if self.sort.len() > MAX_VIEW_SORTS {
            return Err(DomainError::InvalidQuery(format!(
                "too many sort specifications (max {MAX_VIEW_SORTS})"
            )));
        }
        if self.limit == 0 || self.limit > MAX_VIEW_LIMIT {
            return Err(DomainError::InvalidQuery(format!(
                "limit must be in 1..={MAX_VIEW_LIMIT}"
            )));
        }
        if self.offset > MAX_VIEW_OFFSET {
            return Err(DomainError::InvalidQuery(format!(
                "offset must be <= {MAX_VIEW_OFFSET}"
            )));
        }

        for cond in &self.filters {
            validate_field(&cond.field, self.entity)?;
            validate_condition_value(cond.op, &cond.value)?;
        }
        for spec in &self.sort {
            validate_field(&spec.field, self.entity)?;
        }

        Ok(())
    }
}

fn validate_field(field: &FilterField, entity: EntityKind) -> Result<(), DomainError> {
    match field {
        FilterField::System(col) => {
            if !col.is_valid_for(entity) {
                return Err(DomainError::InvalidQuery(format!(
                    "system column `{}` is not valid for entity `{entity:?}`",
                    col.sql_identifier()
                )));
            }
            Ok(())
        }
        FilterField::Custom(key) => key.validate(),
    }
}

fn validate_condition_value(op: FilterOp, value: &FilterValue) -> Result<(), DomainError> {
    match op {
        FilterOp::IsNull | FilterOp::IsNotNull => {
            if !matches!(value, FilterValue::Null) {
                return Err(DomainError::InvalidQuery(
                    "is_null / is_not_null requires null value".to_owned(),
                ));
            }
        }
        FilterOp::In => match value {
            FilterValue::StringList(items) => {
                if items.is_empty() || items.len() > 100 {
                    return Err(DomainError::InvalidQuery(
                        "`in` operator requires 1..=100 values".to_owned(),
                    ));
                }
                for item in items {
                    if item.len() > 256 || item.contains('\0') {
                        return Err(DomainError::InvalidQuery(
                            "`in` list item exceeds 256 bytes or contains NUL".to_owned(),
                        ));
                    }
                }
            }
            _ => {
                return Err(DomainError::InvalidQuery(
                    "`in` operator requires a list of strings".to_owned(),
                ));
            }
        },
        FilterOp::Contains => match value {
            FilterValue::String(s) => {
                if s.is_empty() || s.len() > 256 || s.contains('\0') {
                    return Err(DomainError::InvalidQuery(
                        "`contains` requires a non-empty string <= 256 bytes without NUL"
                            .to_owned(),
                    ));
                }
            }
            _ => {
                return Err(DomainError::InvalidQuery(
                    "`contains` operator requires a string value".to_owned(),
                ));
            }
        },
        FilterOp::Gt | FilterOp::Gte | FilterOp::Lt | FilterOp::Lte => match value {
            FilterValue::Integer(_) => {}
            FilterValue::Float(v) => {
                if !v.is_finite() {
                    return Err(DomainError::InvalidQuery(
                        "numeric comparison value must be finite".to_owned(),
                    ));
                }
            }
            FilterValue::String(s) => {
                if s.is_empty() || s.len() > 128 || s.contains('\0') {
                    return Err(DomainError::InvalidQuery(
                        "range string value must be 1..=128 bytes without NUL".to_owned(),
                    ));
                }
            }
            _ => {
                return Err(DomainError::InvalidQuery(
                    "ordering operator requires integer, finite float, or date/string value"
                        .to_owned(),
                ));
            }
        },
        FilterOp::Eq | FilterOp::Neq => match value {
            FilterValue::Bool(_) | FilterValue::Integer(_) => {}
            FilterValue::Float(v) => {
                if !v.is_finite() {
                    return Err(DomainError::InvalidQuery(
                        "float filter value must be finite".to_owned(),
                    ));
                }
            }
            FilterValue::String(s) => {
                if s.len() > 512 || s.contains('\0') {
                    return Err(DomainError::InvalidQuery(
                        "string filter value exceeds 512 bytes or contains NUL".to_owned(),
                    ));
                }
            }
            FilterValue::Null | FilterValue::StringList(_) => {
                return Err(DomainError::InvalidQuery(
                    "`eq` / `neq` requires a scalar value (use `is_null` or `in` instead)"
                        .to_owned(),
                ));
            }
        },
    }
    Ok(())
}

/// Parses and validates an untrusted JSON string into a [`ViewQuery`] AST.
pub fn parse_and_validate_view_query(raw_json: &str) -> Result<ViewQuery, DomainError> {
    if raw_json.len() > MAX_VIEW_QUERY_BYTES {
        return Err(DomainError::InvalidQuery(format!(
            "query JSON exceeds maximum {MAX_VIEW_QUERY_BYTES} bytes"
        )));
    }
    let query: ViewQuery = serde_json::from_str(raw_json)
        .map_err(|err| DomainError::InvalidQuery(format!("JSON decode error: {err}")))?;
    query.validate()?;
    Ok(query)
}

// ============================================================================
// Canonical Normalizers (Email, Domain, LinkedIn Slug)
// ============================================================================

/// Normalizes an email address to lowercase canonical form (`local@domain`),
/// rejecting control characters, header injection (`\r`/`\n`), whitespace inside
/// the address, or malformed domains.
pub fn normalize_email(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 254 {
        return None;
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace())
    {
        return None;
    }

    let (local, domain_part) = trimmed.split_once('@')?;
    // Reject multiple `@` signs.
    if domain_part.contains('@') {
        return None;
    }
    if local.is_empty() || local.len() > 64 {
        return None;
    }
    if local.starts_with('.') || local.ends_with('.') || local.contains("..") {
        return None;
    }
    if !local.bytes().all(|b| {
        b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'!' | b'#'
                    | b'$'
                    | b'%'
                    | b'&'
                    | b'\''
                    | b'*'
                    | b'+'
                    | b'-'
                    | b'/'
                    | b'='
                    | b'?'
                    | b'^'
                    | b'_'
                    | b'`'
                    | b'{'
                    | b'|'
                    | b'}'
                    | b'~'
                    | b'.'
            )
    }) {
        return None;
    }

    let domain = validate_and_canonicalize_host(domain_part, false)?;
    Some(format!("{}@{domain}", local.to_ascii_lowercase()))
}

/// Normalizes a domain, URL, or email domain into a canonical lowercase registrable host
/// (strips scheme, path/query/fragment, trailing root dot, and leading `www.`).
pub fn normalize_domain(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return None;
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace())
    {
        return None;
    }

    let host_candidate = if trimmed.contains("://") {
        let parsed = Url::parse(trimmed).ok()?;
        match parsed.host()? {
            Host::Domain(d) => d.to_owned(),
            Host::Ipv4(_) | Host::Ipv6(_) => return None,
        }
    } else if let Some((_, after_at)) = trimmed.split_once('@') {
        if after_at.contains('@') || after_at.contains('/') {
            return None;
        }
        after_at.to_owned()
    } else {
        let with_scheme = format!("https://{trimmed}");
        let parsed = Url::parse(&with_scheme).ok()?;
        match parsed.host()? {
            Host::Domain(d) => d.to_owned(),
            Host::Ipv4(_) | Host::Ipv6(_) => return None,
        }
    };

    validate_and_canonicalize_host(&host_candidate, true)
}

fn validate_and_canonicalize_host(raw_host: &str, strip_www: bool) -> Option<String> {
    let mut host = raw_host.trim().trim_end_matches('.').to_ascii_lowercase();
    if strip_www && host.starts_with("www.") && host[4..].contains('.') {
        host.drain(..4);
    }
    if host.is_empty() || host.len() > 253 || !host.contains('.') {
        return None;
    }

    let labels: Vec<&str> = host.split('.').collect();
    if labels.len() < 2 {
        return None;
    }
    for label in &labels {
        if label.is_empty() || label.len() > 63 {
            return None;
        }
        if label.starts_with('-') || label.ends_with('-') {
            return None;
        }
        if !label
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return None;
        }
    }
    // TLD must be >= 2 chars and either purely alphabetic or valid punycode (`xn--...`).
    let tld = labels.last()?;
    let valid_tld = (tld.len() >= 2 && tld.bytes().all(|b| b.is_ascii_lowercase()))
        || (tld.starts_with("xn--") && tld.len() >= 6);
    if !valid_tld {
        return None;
    }

    Some(host)
}

/// Extracts and canonicalizes a `LinkedIn` personal profile slug to `linkedin.com/in/<slug>`.
///
/// Accepts full URLs (`https://www.linkedin.com/in/Jane-Doe/?trk=1`), regional subdomains
/// (`https://de.linkedin.com/in/jane-doe/details/experience/`), scheme-less URLs
/// (`linkedin.com/in/jane-doe`), or path-only `/in/jane-doe` references.
/// Rejects non-LinkedIn domains, company pages (`/company/...`), path traversal, and invalid slugs.
pub fn normalize_linkedin_slug(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return None;
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace())
    {
        return None;
    }

    let path_str = if trimmed.starts_with("/in/") || trimmed.starts_with("in/") {
        let synthetic = if trimmed.starts_with('/') {
            format!("https://linkedin.com{trimmed}")
        } else {
            format!("https://linkedin.com/{trimmed}")
        };
        let parsed = Url::parse(&synthetic).ok()?;
        parsed.path().to_owned()
    } else {
        let candidate = if trimmed.contains("://") {
            trimmed.to_owned()
        } else {
            format!("https://{trimmed}")
        };
        let parsed = Url::parse(&candidate).ok()?;
        let host = match parsed.host()? {
            Host::Domain(d) => d.trim_end_matches('.').to_ascii_lowercase(),
            Host::Ipv4(_) | Host::Ipv6(_) => return None,
        };
        if host != "linkedin.com" && !host.ends_with(".linkedin.com") {
            return None;
        }
        parsed.path().to_owned()
    };

    let mut segments = path_str.split('/').filter(|s| !s.is_empty());
    let first = segments.next()?;
    if !first.eq_ignore_ascii_case("in") {
        return None;
    }
    let raw_slug = segments.next()?;
    if raw_slug.is_empty() || raw_slug.len() > 120 || raw_slug == "." || raw_slug == ".." {
        return None;
    }

    let decoded_slug = percent_decode_utf8(raw_slug)?;
    let slug = decoded_slug.trim().to_lowercase();
    if slug.is_empty() || slug.len() > 120 {
        return None;
    }
    if !slug
        .chars()
        .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
    {
        return None;
    }

    Some(format!("linkedin.com/in/{slug}"))
}

fn percent_decode_utf8(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = hex_nibble(bytes[i + 1])?;
            let lo = hex_nibble(bytes[i + 2])?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

const fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

// ============================================================================
// Untrusted External Payload Parsers (Cal.diy, Slack, SKILL.md)
// ============================================================================

/// Normalized Cal.diy attendee record extracted from a webhook payload.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CalWebhookAttendee {
    pub email: String,
    pub name: String,
    pub timezone: Option<String>,
}

/// Canonical parsed Cal.diy webhook event (M3 / ADR-004).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct CalWebhookEvent {
    pub trigger_event: String,
    pub created_at: Option<String>,
    pub uid: Option<String>,
    pub title: String,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    pub organizer_email: Option<String>,
    pub attendees: Vec<CalWebhookAttendee>,
    pub video_url: Option<String>,
}

/// Parses an untrusted Cal.diy webhook JSON body safely with strict size and cardinality bounds.
pub fn parse_cal_webhook_payload(raw_json: &str) -> Result<CalWebhookEvent, DomainError> {
    if raw_json.len() > MAX_UNTRUSTED_PAYLOAD_BYTES {
        return Err(DomainError::MalformedPayload {
            source_name: "cal_diy".to_owned(),
            reason: format!("payload exceeds {MAX_UNTRUSTED_PAYLOAD_BYTES} bytes"),
        });
    }
    let root: serde_json::Value =
        serde_json::from_str(raw_json).map_err(|err| DomainError::MalformedPayload {
            source_name: "cal_diy".to_owned(),
            reason: format!("invalid JSON: {err}"),
        })?;
    let obj = root.as_object().ok_or_else(|| DomainError::MalformedPayload {
        source_name: "cal_diy".to_owned(),
        reason: "top-level payload must be a JSON object".to_owned(),
    })?;

    let trigger_event = obj
        .get("triggerEvent")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .ok_or_else(|| DomainError::MalformedPayload {
            source_name: "cal_diy".to_owned(),
            reason: "missing or invalid `triggerEvent`".to_owned(),
        })?
        .to_owned();

    let created_at = obj
        .get("createdAt")
        .and_then(serde_json::Value::as_str)
        .map(|s| s.chars().take(64).collect());

    let payload = obj.get("payload").and_then(serde_json::Value::as_object);

    let uid = payload
        .and_then(|p| p.get("uid").or_else(|| p.get("bookingId")))
        .and_then(|v| match v {
            serde_json::Value::String(s) => Some(s.trim().chars().take(128).collect::<String>()),
            serde_json::Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .filter(|s| !s.is_empty());

    let title = payload
        .and_then(|p| p.get("title"))
        .and_then(serde_json::Value::as_str)
        .map_or_default(|s| s.trim().chars().take(256).collect());

    let start_time = payload
        .and_then(|p| p.get("startTime"))
        .and_then(serde_json::Value::as_str)
        .map(|s| s.trim().chars().take(64).collect());

    let end_time = payload
        .and_then(|p| p.get("endTime"))
        .and_then(serde_json::Value::as_str)
        .map(|s| s.trim().chars().take(64).collect());

    let organizer_email = payload
        .and_then(|p| p.get("organizer"))
        .and_then(serde_json::Value::as_object)
        .and_then(|o| o.get("email"))
        .and_then(serde_json::Value::as_str)
        .and_then(normalize_email);

    let video_url = payload
        .and_then(|p| p.get("videoCallData"))
        .and_then(serde_json::Value::as_object)
        .and_then(|v| v.get("url"))
        .and_then(serde_json::Value::as_str)
        .or_else(|| {
            payload
                .and_then(|p| p.get("metadata"))
                .and_then(serde_json::Value::as_object)
                .and_then(|m| m.get("videoCallUrl"))
                .and_then(serde_json::Value::as_str)
        })
        .map(|s| s.trim().chars().take(512).collect());

    let mut attendees = Vec::new();
    if let Some(arr) = payload
        .and_then(|p| p.get("attendees"))
        .and_then(serde_json::Value::as_array)
    {
        if arr.len() > 100 {
            return Err(DomainError::MalformedPayload {
                source_name: "cal_diy".to_owned(),
                reason: "attendees array exceeds maximum 100 entries".to_owned(),
            });
        }
        for item in arr {
            if let Some(aobj) = item.as_object()
                && let Some(raw_email) = aobj.get("email").and_then(serde_json::Value::as_str)
                && let Some(email) = normalize_email(raw_email)
            {
                let name = aobj
                    .get("name")
                    .and_then(serde_json::Value::as_str)
                    .map_or_default(|s| s.trim().chars().take(128).collect());
                let timezone = aobj
                    .get("timeZone")
                    .and_then(serde_json::Value::as_str)
                    .map(|s| s.trim().chars().take(64).collect());
                attendees.push(CalWebhookAttendee {
                    email,
                    name,
                    timezone,
                });
            }
        }
    }

    Ok(CalWebhookEvent {
        trigger_event,
        created_at,
        uid,
        title,
        start_time,
        end_time,
        organizer_email,
        attendees,
        video_url,
    })
}

/// Canonical parsed Slack webhook or interactive Block Kit payload (M9 / ADR-009).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SlackPayload {
    UrlVerification {
        challenge: String,
    },
    EventCallback {
        team_id: String,
        event_id: String,
        event_type: String,
        user_id: Option<String>,
        channel_id: Option<String>,
        text: String,
        ts: Option<String>,
        thread_ts: Option<String>,
    },
    BlockActions {
        team_id: String,
        user_id: String,
        action_ids: Vec<String>,
    },
}

/// Parses an untrusted Slack Events API JSON body OR form-urlencoded interactive
/// `payload=<json>` body safely with strict size bounds and zero panics.
pub fn parse_slack_payload(raw: &str) -> Result<SlackPayload, DomainError> {
    if raw.len() > MAX_UNTRUSTED_PAYLOAD_BYTES {
        return Err(DomainError::MalformedPayload {
            source_name: "slack".to_owned(),
            reason: format!("payload exceeds {MAX_UNTRUSTED_PAYLOAD_BYTES} bytes"),
        });
    }

    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(DomainError::MalformedPayload {
            source_name: "slack".to_owned(),
            reason: "empty payload".to_owned(),
        });
    }

    let json_owned: String;
    let json_slice = if trimmed.starts_with('{') {
        trimmed
    } else if let Some(decoded) = extract_form_field(trimmed, "payload") {
        json_owned = decoded;
        &json_owned
    } else {
        return Err(DomainError::MalformedPayload {
            source_name: "slack".to_owned(),
            reason: "expected JSON object or form-encoded `payload` field".to_owned(),
        });
    };

    let root: serde_json::Value =
        serde_json::from_str(json_slice).map_err(|err| DomainError::MalformedPayload {
            source_name: "slack".to_owned(),
            reason: format!("invalid JSON: {err}"),
        })?;
    let obj = root.as_object().ok_or_else(|| DomainError::MalformedPayload {
        source_name: "slack".to_owned(),
        reason: "top-level payload must be a JSON object".to_owned(),
    })?;

    let payload_type = obj
        .get("type")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| DomainError::MalformedPayload {
            source_name: "slack".to_owned(),
            reason: "missing `type` field".to_owned(),
        })?;

    match payload_type {
        "url_verification" => {
            let challenge = obj
                .get("challenge")
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 256)
                .ok_or_else(|| DomainError::MalformedPayload {
                    source_name: "slack".to_owned(),
                    reason: "missing or invalid `challenge`".to_owned(),
                })?
                .to_owned();
            Ok(SlackPayload::UrlVerification { challenge })
        }
        "event_callback" => {
            let team_id = obj
                .get("team_id")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .chars()
                .take(64)
                .collect();
            let event_id = obj
                .get("event_id")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .chars()
                .take(128)
                .collect();
            let event = obj
                .get("event")
                .and_then(serde_json::Value::as_object)
                .ok_or_else(|| DomainError::MalformedPayload {
                    source_name: "slack".to_owned(),
                    reason: "missing `event` object".to_owned(),
                })?;
            let event_type = event
                .get("type")
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 64)
                .ok_or_else(|| DomainError::MalformedPayload {
                    source_name: "slack".to_owned(),
                    reason: "missing `event.type`".to_owned(),
                })?
                .to_owned();
            let user_id = event
                .get("user")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.chars().take(64).collect());
            let channel_id = event
                .get("channel")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.chars().take(64).collect());
            let text = event
                .get("text")
                .and_then(serde_json::Value::as_str)
                .map_or_default(|s| s.chars().take(16_384).collect());
            let ts = event
                .get("ts")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.chars().take(64).collect());
            let thread_ts = event
                .get("thread_ts")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.chars().take(64).collect());

            Ok(SlackPayload::EventCallback {
                team_id,
                event_id,
                event_type,
                user_id,
                channel_id,
                text,
                ts,
                thread_ts,
            })
        }
        "block_actions" => {
            let team_id = obj
                .get("team")
                .and_then(serde_json::Value::as_object)
                .and_then(|t| t.get("id"))
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default()
                .chars()
                .take(64)
                .collect();
            let user_id = obj
                .get("user")
                .and_then(serde_json::Value::as_object)
                .and_then(|u| u.get("id"))
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 64)
                .ok_or_else(|| DomainError::MalformedPayload {
                    source_name: "slack".to_owned(),
                    reason: "missing `user.id` in block_actions".to_owned(),
                })?
                .to_owned();
            let mut action_ids = Vec::new();
            if let Some(actions) = obj.get("actions").and_then(serde_json::Value::as_array) {
                for action in actions.iter().take(32) {
                    if let Some(aid) = action
                        .as_object()
                        .and_then(|a| a.get("action_id"))
                        .and_then(serde_json::Value::as_str)
                        .filter(|s| !s.is_empty() && s.len() <= 128)
                    {
                        action_ids.push(aid.to_owned());
                    }
                }
            }
            Ok(SlackPayload::BlockActions {
                team_id,
                user_id,
                action_ids,
            })
        }
        other => Err(DomainError::MalformedPayload {
            source_name: "slack".to_owned(),
            reason: format!("unsupported Slack payload type `{other}`"),
        }),
    }
}

fn extract_form_field(body: &str, target_key: &str) -> Option<String> {
    for pair in body.split('&') {
        let (k, v) = pair.split_once('=')?;
        if k == target_key {
            let replaced = v.replace('+', " ");
            return percent_decode_utf8(&replaced);
        }
    }
    None
}

/// Parsed frontmatter metadata from a declarative `SKILL.md` document (M4 / ADR-008).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct SkillFrontmatter {
    pub skill_id: String,
    pub version: String,
    pub category: String,
    pub name: String,
    pub author: String,
    pub kind: SkillKind,
    pub channels: Vec<String>,
    pub tags: Vec<String>,
    pub extra: BTreeMap<String, String>,
}

/// Full parsed `SKILL.md` document consisting of structured frontmatter + markdown body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
pub struct ParsedSkillDocument {
    pub frontmatter: SkillFrontmatter,
    pub markdown_body: String,
}

/// Parses an untrusted `SKILL.md` file with YAML-subset `--- ... ---` frontmatter
/// safely, enforcing strict size/line limits and validating key identifiers with zero panics.
pub fn parse_skill_frontmatter(raw: &str) -> Result<ParsedSkillDocument, DomainError> {
    if raw.len() > MAX_UNTRUSTED_PAYLOAD_BYTES {
        return Err(DomainError::InvalidFrontmatter(format!(
            "document exceeds maximum {MAX_UNTRUSTED_PAYLOAD_BYTES} bytes"
        )));
    }

    let stripped = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let normalized = stripped.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines = normalized.lines();

    let first_line = lines.next().unwrap_or_default().trim();
    if first_line != "---" {
        return Err(DomainError::InvalidFrontmatter(
            "SKILL.md must begin with `---` frontmatter delimiter".to_owned(),
        ));
    }

    let mut scalars: BTreeMap<String, String> = BTreeMap::new();
    let mut lists: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut current_list_key: Option<String> = None;
    let mut closed = false;
    let mut fm_lines = 0usize;

    let mut body_lines: Vec<&str> = Vec::new();
    for line in lines {
        if closed {
            body_lines.push(line);
            continue;
        }
        fm_lines += 1;
        if fm_lines > 200 {
            return Err(DomainError::InvalidFrontmatter(
                "frontmatter exceeds 200 lines".to_owned(),
            ));
        }

        let trimmed = line.trim();
        if trimmed == "---" {
            closed = true;
            continue;
        }
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        if let Some(item) = trimmed.strip_prefix("- ") {
            if let Some(ref key) = current_list_key {
                let entry = lists.entry(key.clone()).or_default();
                if entry.len() < 64 {
                    entry.push(unquote_yaml_scalar(item));
                }
                continue;
            }
            return Err(DomainError::InvalidFrontmatter(
                "unexpected list item without parent key".to_owned(),
            ));
        }

        current_list_key = None;
        let (raw_key, raw_val) = line.split_once(':').ok_or_else(|| {
            DomainError::InvalidFrontmatter("expected `key: value` inside frontmatter".to_owned())
        })?;
        let key = raw_key.trim().to_ascii_lowercase();
        if key.is_empty()
            || key.len() > 64
            || !key
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
        {
            return Err(DomainError::InvalidFrontmatter(format!(
                "invalid frontmatter key `{key}`"
            )));
        }

        let val_trimmed = raw_val.trim();
        if val_trimmed.is_empty() {
            current_list_key = Some(key);
        } else if val_trimmed.starts_with('[') && val_trimmed.ends_with(']') {
            let inner = &val_trimmed[1..val_trimmed.len() - 1];
            let items: Vec<String> = inner
                .split(',')
                .map(unquote_yaml_scalar)
                .filter(|s| !s.is_empty())
                .take(64)
                .collect();
            lists.insert(key, items);
        } else {
            scalars.insert(key, unquote_yaml_scalar(val_trimmed));
        }
    }

    if !closed {
        return Err(DomainError::InvalidFrontmatter(
            "unterminated frontmatter: missing closing `---`".to_owned(),
        ));
    }

    let skill_id = scalars
        .remove("skill_id")
        .or_else(|| scalars.remove("id"))
        .ok_or_else(|| DomainError::InvalidFrontmatter("missing `skill_id`".to_owned()))?;
    validate_skill_identifier(&skill_id, "skill_id")?;

    let version = scalars
        .remove("version")
        .ok_or_else(|| DomainError::InvalidFrontmatter("missing `version`".to_owned()))?;
    validate_skill_identifier(&version, "version")?;

    let category = scalars
        .remove("category")
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .ok_or_else(|| DomainError::InvalidFrontmatter("missing `category`".to_owned()))?;

    let name = scalars
        .remove("name")
        .unwrap_or_else(|| skill_id.clone());
    let author = scalars.remove("author").unwrap_or_default();

    let kind = match scalars.remove("kind").as_deref() {
        None | Some("declarative_markdown" | "markdown") => SkillKind::DeclarativeMarkdown,
        Some("wasm_executable" | "wasm") => SkillKind::WasmExecutable,
        Some(other) => {
            return Err(DomainError::InvalidFrontmatter(format!(
                "unsupported skill kind `{other}`"
            )));
        }
    };

    let channels = lists.remove("channels").unwrap_or_default();
    let tags = lists.remove("tags").unwrap_or_default();
    let markdown_body = body_lines.join("\n").trim().to_owned();

    Ok(ParsedSkillDocument {
        frontmatter: SkillFrontmatter {
            skill_id,
            version,
            category,
            name,
            author,
            kind,
            channels,
            tags,
            extra: scalars,
        },
        markdown_body,
    })
}

fn unquote_yaml_scalar(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        trimmed[1..trimmed.len() - 1].to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn validate_skill_identifier(val: &str, field: &str) -> Result<(), DomainError> {
    if val.is_empty() || val.len() > 96 || val.contains("..") {
        return Err(DomainError::InvalidFrontmatter(format!(
            "`{field}` must be 1..=96 chars without path traversal"
        )));
    }
    if !val.bytes().all(|b| {
        b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'+' | b'/')
    }) {
        return Err(DomainError::InvalidFrontmatter(format!(
            "`{field}` contains forbidden characters"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    #[test]
    fn live_send_gate_requires_all_four_conditions() {
        let base = LiveSendGateInput {
            environment: "production".to_owned(),
            outbound_mode: OutboundMode::Live,
            tenant_live_enabled: true,
            approval_verified: true,
        };
        assert!(can_dispatch_live(&base));

        assert!(!can_dispatch_live(&LiveSendGateInput {
            environment: "staging".to_owned(),
            ..base.clone()
        }));
        assert!(!can_dispatch_live(&LiveSendGateInput {
            environment: "Production".to_owned(),
            ..base.clone()
        }));
        assert!(!can_dispatch_live(&LiveSendGateInput {
            outbound_mode: OutboundMode::DryRun,
            ..base.clone()
        }));
        assert!(!can_dispatch_live(&LiveSendGateInput {
            tenant_live_enabled: false,
            ..base.clone()
        }));
        assert!(!can_dispatch_live(&LiveSendGateInput {
            approval_verified: false,
            ..base
        }));
    }

    #[test]
    fn normalizers_canonicalize_and_reject_invalid() {
        assert_eq!(
            normalize_email("  Alice.Smith+gtm@Example.COM  "),
            Some("alice.smith+gtm@example.com".to_owned())
        );
        assert_eq!(normalize_email("alice@bad"), None);
        assert_eq!(normalize_email("alice@example.com\r\nbcc:evil@x.com"), None);

        assert_eq!(
            normalize_domain("  HTTPS://WWW.Acme-Corp.COM/pricing?x=1 "),
            Some("acme-corp.com".to_owned())
        );
        assert_eq!(
            normalize_domain("bob@sub.acme.co.uk"),
            Some("sub.acme.co.uk".to_owned())
        );
        assert_eq!(normalize_domain("127.0.0.1"), None);

        assert_eq!(
            normalize_linkedin_slug("https://www.linkedin.com/in/Jane-Doe-123/?utm_source=x"),
            Some("linkedin.com/in/jane-doe-123".to_owned())
        );
        assert_eq!(
            normalize_linkedin_slug("http://de.linkedin.com/in/jane-doe/details/experience/"),
            Some("linkedin.com/in/jane-doe".to_owned())
        );
        assert_eq!(
            normalize_linkedin_slug("linkedin.com/in/Jane_Doe"),
            Some("linkedin.com/in/jane_doe".to_owned())
        );
        assert_eq!(normalize_linkedin_slug("https://evil.com/in/jane-doe"), None);
        assert_eq!(
            normalize_linkedin_slug("https://linkedin.com/company/acme"),
            None
        );
    }

    #[test]
    fn view_query_validation_blocks_sql_injection_keys_and_bad_columns() {
        let valid = ViewQuery {
            entity: EntityKind::Contact,
            filters: vec![
                FilterCondition {
                    field: FilterField::System(SystemColumn::FitScore),
                    op: FilterOp::Gte,
                    value: FilterValue::Integer(70),
                },
                FilterCondition {
                    field: FilterField::Custom(CustomPropKey::new("icp_tier").unwrap()),
                    op: FilterOp::Eq,
                    value: FilterValue::String("enterprise".to_owned()),
                },
            ],
            sort: vec![SortSpec {
                field: FilterField::System(SystemColumn::FitScore),
                dir: SortDir::Desc,
            }],
            limit: 50,
            offset: 0,
        };
        assert!(valid.validate().is_ok());

        // SQL injection attempt inside custom key fails
        assert!(CustomPropKey::new("tier'; DROP TABLE crm_contacts;--").is_err());
        assert!(CustomPropKey::new("1starts_with_digit").is_err());

        // Column belonging to Deal cannot be queried on Company
        let wrong_col = ViewQuery {
            entity: EntityKind::Company,
            filters: vec![FilterCondition {
                field: FilterField::System(SystemColumn::AmountMinor),
                op: FilterOp::Gt,
                value: FilterValue::Integer(100),
            }],
            sort: vec![],
            limit: 20,
            offset: 0,
        };
        assert!(wrong_col.validate().is_err());
    }

    #[test]
    fn cal_slack_and_skill_parsers_handle_valid_inputs() {
        let cal = parse_cal_webhook_payload(
            r#"{"triggerEvent":"BOOKING_CREATED","payload":{"uid":"bk_123","title":"Intro Call","attendees":[{"email":"Alice@Acme.com","name":"Alice"}]}}"#,
        )
        .unwrap();
        assert_eq!(cal.trigger_event, "BOOKING_CREATED");
        assert_eq!(cal.uid.as_deref(), Some("bk_123"));
        assert_eq!(cal.attendees[0].email, "alice@acme.com");

        let slack = parse_slack_payload(
            r#"{"type":"url_verification","challenge":"abc123"}"#,
        )
        .unwrap();
        assert_eq!(
            slack,
            SlackPayload::UrlVerification {
                challenge: "abc123".to_owned()
            }
        );

        let skill_md = "---\nskill_id: outbound/step1-clean\nversion: 1.0.0\ncategory: email_frameworks\nchannels: [email]\ntags:\n  - b2b\n  - saas\n---\n# Playbook\nKeep it concise.\n";
        let doc = parse_skill_frontmatter(skill_md).unwrap();
        assert_eq!(doc.frontmatter.skill_id, "outbound/step1-clean");
        assert_eq!(doc.frontmatter.tags, vec!["b2b", "saas"]);
        assert!(doc.markdown_body.contains("Keep it concise."));
    }

    #[test]
    fn ulid_helpers_generate_and_validate_prefixed_ids() {
        let bare = new_ulid();
        assert!(is_valid_ulid(&bare));
        let prefixed = new_prefixed_id("con");
        assert!(prefixed.starts_with("con_"));
        assert!(is_valid_ulid(&prefixed));
        assert!(!is_valid_ulid("con_not_a_ulid"));
    }
}

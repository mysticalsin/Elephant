import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import {
  QUESTION_STATUSES,
  RIGHTS_AUDIENCES,
  RIGHTS_STATUSES,
  type Citation,
  type Confidentiality,
  type ConnectionStatus,
  type DataSource,
  type FactCompany,
  type FactKind,
  type FieldRule,
  type KnowledgeAdapter,
  type KnowledgeKind,
  type KnowledgeLocator,
  type RightsChannel,
  type RightsFacts,
  type Role,
  type Section,
  type ServerType,
  type StoredUse,
} from '@vision/core';
import {
  ACTOR_TYPES,
  CHUNK_KINDS,
  DETECTION_SOURCES,
  DETECTION_STATUSES,
  OTP_PURPOSES,
  TAXONOMY_KINDS,
  UPLOAD_KINDS,
  VERSION_STATUSES,
  VIDEO_SECTIONS,
  VIDEO_STATUSES,
  VIEW_EVENT_TYPES,
  VIEWER_ORIGINS,
  type AnalysisSuggestions,
  type Chapter,
  type OcrItem,
  type TranscriptSegment,
  type UploadPart,
} from './types.js';

/**
 * Conventions: text ULID primary keys, integer epoch-millisecond timestamps,
 * booleans as integer 0/1, JSON as text. No SQL defaults for time or ids: callers pass them in.
 *
 * `search_fts` and `knowledge_fts` (FTS5) are deliberately NOT declared here; see migrations/0002_fts.sql
 * and migrations/0011_knowledge.sql.
 */

const id = () => text('id').primaryKey();
// nosemgrep: vision-sql-raw-non-literal -- column defaults are written in this file ('[]', '{}'); DDL cannot bind parameters.
const jsonDefault = (literal: string) => sql.raw(`'${literal}'`);

// ---------------------------------------------------------------- identity

export const users = sqliteTable(
  'users',
  {
    id: id(),
    email: text('email').notNull().unique(),
    name: text('name'),
    jobTitle: text('job_title'),
    role: text('role').$type<Role>().notNull().default('member'),
    createdAt: integer('created_at').notNull(),
    lastLoginAt: integer('last_login_at'),
    disabledAt: integer('disabled_at'),
  },
  (t) => [
    index('idx_users_created_at_id').on(t.createdAt, t.id),
    index('idx_users_active_admins')
      .on(t.id)
      .where(sql`${t.role} = 'admin' AND ${t.disabledAt} IS NULL`),
  ],
);

export const allowedDomains = sqliteTable('allowed_domains', {
  domain: text('domain').primaryKey(),
  createdAt: integer('created_at').notNull(),
  createdBy: text('created_by'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    ipPrefix: text('ip_prefix'),
    userAgent: text('user_agent'),
  },
  (t) => [
    index('idx_sessions_user_id').on(t.userId),
    index('idx_sessions_expires_at').on(t.expiresAt),
    index('idx_sessions_last_seen_at').on(t.lastSeenAt),
  ],
);

export const otpChallenges = sqliteTable(
  'otp_challenges',
  {
    id: id(),
    purpose: text('purpose', { enum: OTP_PURPOSES }).notNull(),
    email: text('email').notNull(),
    shareId: text('share_id').references((): AnySQLiteColumn => shares.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: integer('expires_at').notNull(),
    consumedAt: integer('consumed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_otp_challenges_email_purpose').on(t.email, t.purpose, t.createdAt),
    index('idx_otp_challenges_share_id').on(t.shareId),
    index('idx_otp_challenges_expires_at').on(t.expiresAt),
    index('idx_otp_challenges_created_at').on(t.createdAt),
    index('idx_otp_challenges_admin_link_hash')
      .on(t.codeHash)
      .where(sql`${t.purpose} = 'admin_link' AND ${t.consumedAt} IS NULL`),
  ],
);

export const rateLimits = sqliteTable(
  'rate_limits',
  {
    key: text('key').primaryKey(),
    windowStart: integer('window_start').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [index('idx_rate_limits_window_start').on(t.windowStart)],
);

// ---------------------------------------------------------------- taxonomy and customers

export const taxonomyTerms = sqliteTable(
  'taxonomy_terms',
  {
    id: id(),
    kind: text('kind', { enum: TAXONOMY_KINDS }).notNull(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    position: integer('position').notNull().default(0),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_taxonomy_terms_kind_slug').on(t.kind, t.slug)],
);

export const customers = sqliteTable(
  'customers',
  {
    id: id(),
    name: text('name').notNull(),
    aliases: text('aliases', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by'),
  },
  (t) => [index('idx_customers_name').on(t.name)],
);

export const ignoredOrgs = sqliteTable('ignored_orgs', {
  id: id(),
  name: text('name').notNull(),
  normalized: text('normalized').notNull().unique(),
  reason: text('reason'),
  createdAt: integer('created_at').notNull(),
  createdBy: text('created_by'),
});

// ---------------------------------------------------------------- videos

export const videos = sqliteTable(
  'videos',
  {
    id: id(),
    title: text('title').notNull(),
    description: text('description'),
    status: text('status', { enum: VIDEO_STATUSES }).notNull().default('processing'),
    section: text('section', { enum: VIDEO_SECTIONS }),
    serviceLineId: text('service_line_id').references(() => taxonomyTerms.id),
    offerId: text('offer_id').references(() => taxonomyTerms.id),
    language: text('language'),
    ownerUserId: text('owner_user_id').references(() => users.id),
    currentVersionId: text('current_version_id').references(
      (): AnySQLiteColumn => videoVersions.id,
      {
        onDelete: 'set null',
      },
    ),
    publishedVersionId: text('published_version_id').references(
      (): AnySQLiteColumn => videoVersions.id,
      { onDelete: 'set null' },
    ),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    publishedAt: integer('published_at'),
    archivedAt: integer('archived_at'),
    createdBy: text('created_by'),
    /** Server-set. Existing stories stay 0. A client boolean is never written here. */
    synthetic: integer('synthetic', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    index('idx_videos_status_published_at').on(t.status, t.publishedAt),
    index('idx_videos_section_status_published_at').on(t.section, t.status, t.publishedAt),
    index('idx_videos_service_line_id').on(t.serviceLineId),
    index('idx_videos_offer_id').on(t.offerId),
    index('idx_videos_owner_user_id').on(t.ownerUserId),
    check('videos_synthetic_check', sql`${t.synthetic} IN (0, 1)`),
    index('idx_videos_current_version_id').on(t.currentVersionId),
    index('idx_videos_published_version_id').on(t.publishedVersionId),
  ],
);

export const videoCustomers = sqliteTable(
  'video_customers',
  {
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    customerId: text('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.videoId, t.customerId] }),
    index('idx_video_customers_customer_id').on(t.customerId),
  ],
);

export const videoUseCases = sqliteTable(
  'video_use_cases',
  {
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    termId: text('term_id')
      .notNull()
      .references(() => taxonomyTerms.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.videoId, t.termId] }),
    index('idx_video_use_cases_term_id').on(t.termId),
  ],
);

export const videoVersions = sqliteTable(
  'video_versions',
  {
    id: id(),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    number: integer('number').notNull(),
    status: text('status', { enum: VERSION_STATUSES }).notNull().default('uploading'),
    sourceKey: text('source_key'),
    sourceSize: integer('source_size'),
    sourceName: text('source_name'),
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    hlsPrefix: text('hls_prefix'),
    posterKey: text('poster_key'),
    workflowId: text('workflow_id'),
    error: text('error'),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by'),
  },
  // The unique (video_id, number) index also serves video_id lookups.
  (t) => [uniqueIndex('uq_video_versions_video_number').on(t.videoId, t.number)],
);

export const videoAnalysis = sqliteTable('video_analysis', {
  versionId: text('version_id')
    .primaryKey()
    .references(() => videoVersions.id),
  transcript: text('transcript', { mode: 'json' }).$type<TranscriptSegment[]>(),
  ocr: text('ocr', { mode: 'json' }).$type<OcrItem[]>(),
  summary: text('summary'),
  chapters: text('chapters', { mode: 'json' }).$type<Chapter[]>(),
  suggestions: text('suggestions', { mode: 'json' }).$type<AnalysisSuggestions>(),
  languageDetected: text('language_detected'),
  models: text('models', { mode: 'json' }).$type<Record<string, string>>(),
  createdAt: integer('created_at').notNull(),
});

export const detections = sqliteTable(
  'detections',
  {
    id: id(),
    versionId: text('version_id')
      .notNull()
      .references(() => videoVersions.id),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    text: text('text').notNull(),
    normalized: text('normalized').notNull(),
    matchedCustomerId: text('matched_customer_id').references(() => customers.id),
    source: text('source', { enum: DETECTION_SOURCES }).notNull(),
    startMs: integer('start_ms'),
    frameKey: text('frame_key'),
    confidence: real('confidence'),
    status: text('status', { enum: DETECTION_STATUSES }).notNull().default('pending'),
    resolvedBy: text('resolved_by'),
    resolvedAt: integer('resolved_at'),
    resolutionNote: text('resolution_note'),
  },
  (t) => [
    index('idx_detections_version_id').on(t.versionId),
    index('idx_detections_version_start').on(t.versionId, t.startMs, t.id),
    index('idx_detections_video_id_status').on(t.videoId, t.status),
    index('idx_detections_matched_customer_id').on(t.matchedCustomerId),
  ],
);

export const sourceFiles = sqliteTable(
  'source_files',
  {
    id: id(),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    key: text('key').notNull(),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    contentType: text('content_type'),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by'),
  },
  (t) => [index('idx_source_files_video_id').on(t.videoId)],
);

/** Multipart whose upload row is gone and whose abort failed. Retention retries it. */
export const uploadAborts = sqliteTable(
  'upload_aborts',
  {
    id: id(),
    key: text('key').notNull(),
    r2UploadId: text('r2_upload_id').notNull().unique(),
    /** The uploading user's id. Never an email. Null only when that upload had no creator. */
    ownerId: text('owner_id'),
    /** Failed retries so far. The lease that runs the retry adds one. */
    attempts: integer('attempts').notNull().default(0),
    /** Set while a retention run is aborting this row. Null when nobody holds it. */
    claimedAt: integer('claimed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_upload_aborts_created_at').on(t.createdAt),
    index('idx_upload_aborts_owner_id').on(t.ownerId),
  ],
);

export const uploads = sqliteTable(
  'uploads',
  {
    id: id(),
    kind: text('kind', { enum: UPLOAD_KINDS }).notNull(),
    key: text('key').notNull(),
    r2UploadId: text('r2_upload_id'),
    videoId: text('video_id').references(() => videos.id),
    filename: text('filename').notNull(),
    size: integer('size'),
    contentType: text('content_type'),
    partSize: integer('part_size'),
    parts: text('parts', { mode: 'json' }).$type<UploadPart[]>(),
    createdBy: text('created_by'),
    createdAt: integer('created_at').notNull(),
    /** Set while a completion is in progress. Null when the upload is open or the claim was released. */
    claimedAt: integer('claimed_at'),
    completedAt: integer('completed_at'),
    /** Set when this upload creates a story. A new version does not change the story. */
    synthetic: integer('synthetic', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    index('idx_uploads_video_id').on(t.videoId),
    index('idx_uploads_created_at').on(t.createdAt),
  ],
);

// ---------------------------------------------------------------- sharing (Screenings)

export const shares = sqliteTable(
  'shares',
  {
    id: id(),
    tokenHash: text('token_hash').notNull().unique(),
    /** The token sealed with AES-GCM (see core `encryptShareToken`) so its creator can copy the link again. Null on older rows. */
    tokenEnc: text('token_enc'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    title: text('title'),
    message: text('message'),
    expiresAt: integer('expires_at'),
    revokedAt: integer('revoked_at'),
    watermark: integer('watermark', { mode: 'boolean' }).notNull().default(true),
    namedAckAt: integer('named_ack_at'),
    flaggedAt: integer('flagged_at'),
    /** Exact viewer domains (JSON array); null = no organisation lock. Invited recipients are always let in. */
    domainLock: text('domain_lock', { mode: 'json' }).$type<string[]>(),
    /**
     * `email`: watch needs an email code (or Cloudflare Access PIN).
     * `public`: the link itself is enough. Existing rows default to `email`.
     */
    accessMode: text('access_mode', { enum: ['email', 'public'] })
      .notNull()
      .default('email'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_shares_created_by_created_at').on(t.createdBy, t.createdAt),
    index('idx_shares_created_at_id').on(t.createdAt, t.id),
  ],
);

export const shareItems = sqliteTable(
  'share_items',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.videoId] }),
    index('idx_share_items_video_id').on(t.videoId),
  ],
);

export const shareRecipients = sqliteTable(
  'share_recipients',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    invitedAt: integer('invited_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.shareId, t.email] })],
);

// ---------------------------------------------------------------- screening rooms

/** The rights and freshness record an owner keeps per story. No row = `unreviewed`; nothing here is inferred. */
export const videoRights = sqliteTable('video_rights', {
  videoId: text('video_id')
    .primaryKey()
    .references(() => videos.id, { onDelete: 'cascade' }),
  status: text('status', { enum: RIGHTS_STATUSES }).notNull().default('unreviewed'),
  audience: text('audience', { enum: RIGHTS_AUDIENCES }),
  channels: text('channels', { mode: 'json' })
    .$type<RightsChannel[]>()
    .notNull()
    .default(jsonDefault('[]')),
  evidenceSource: text('evidence_source'),
  evidenceDate: integer('evidence_date'),
  caveats: text('caveats'),
  approvedVersionId: text('approved_version_id').references(() => videoVersions.id, {
    onDelete: 'set null',
  }),
  reviewDueAt: integer('review_due_at'),
  expiresAt: integer('expires_at'),
  ownerRole: text('owner_role'),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: text('updated_by'),
});

export const viewers = sqliteTable(
  'viewers',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    domain: text('domain').notNull(),
    origin: text('origin', { enum: VIEWER_ORIGINS }).notNull(),
    firstVerifiedAt: integer('first_verified_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
  },
  // The unique (share_id, email) index also serves "viewers by share_id".
  (t) => [
    uniqueIndex('uq_viewers_share_email').on(t.shareId, t.email),
    index('idx_viewers_first_verified_at').on(t.firstVerifiedAt),
    index('idx_viewers_share_last_seen').on(t.shareId, t.lastSeenAt, t.id),
  ],
);

export const viewerSessions = sqliteTable(
  'viewer_sessions',
  {
    idHash: text('id_hash').primaryKey(),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_viewer_sessions_viewer_id').on(t.viewerId),
    index('idx_viewer_sessions_share_id').on(t.shareId),
    index('idx_viewer_sessions_expires_at').on(t.expiresAt),
  ],
);

export const viewEvents = sqliteTable(
  'view_events',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    type: text('type', { enum: VIEW_EVENT_TYPES }).notNull(),
    positionMs: integer('position_ms').notNull().default(0),
    watchedMs: integer('watched_ms').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_view_events_share_id_created_at').on(t.shareId, t.createdAt),
    index('idx_view_events_viewer_id').on(t.viewerId),
    index('idx_view_events_video_id').on(t.videoId),
    index('idx_view_events_created_at').on(t.createdAt),
  ],
);

/** A buyer's question on one link: private to the asking viewer and the link's staff. */
export const shareQuestions = sqliteTable(
  'share_questions',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    videoId: text('video_id').references(() => videos.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    status: text('status', { enum: QUESTION_STATUSES }).notNull().default('open'),
    answer: text('answer'),
    answeredBy: text('answered_by').references(() => users.id, { onDelete: 'set null' }),
    answeredAt: integer('answered_at'),
    resolvedAt: integer('resolved_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_share_questions_share_id_created_at').on(t.shareId, t.createdAt),
    index('idx_share_questions_viewer_id').on(t.viewerId),
    index('idx_share_questions_created_at_id').on(t.createdAt, t.id),
  ],
);

/** Append-only consent receipts; the latest one for the current policy version is the viewer's choice. */
export const viewerConsents = sqliteTable(
  'viewer_consents',
  {
    id: id(),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    analytics: integer('analytics', { mode: 'boolean' }).notNull(),
    policyVersion: text('policy_version').notNull(),
    decidedAt: integer('decided_at').notNull(),
  },
  (t) => [
    index('idx_viewer_consents_viewer_id_decided_at').on(t.viewerId, t.decidedAt),
    index('idx_viewer_consents_decided').on(t.decidedAt, t.id),
    index('idx_viewer_consents_viewer_policy_decided').on(
      t.viewerId,
      t.policyVersion,
      t.decidedAt,
      t.id,
      t.analytics,
    ),
  ],
);

export const viewStats = sqliteTable(
  'view_stats',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    opens: integer('opens').notNull().default(0),
    plays: integer('plays').notNull().default(0),
    watchedMs: integer('watched_ms').notNull().default(0),
    maxPositionMs: integer('max_position_ms').notNull().default(0),
    completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
    lastAt: integer('last_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.viewerId, t.videoId] }),
    index('idx_view_stats_viewer_id').on(t.viewerId),
    index('idx_view_stats_video_id').on(t.videoId),
  ],
);

// ---------------------------------------------------------------- platform

export const notifications = sqliteTable(
  'notifications',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: integer('created_at').notNull(),
    readAt: integer('read_at'),
  },
  (t) => [
    index('idx_notifications_user_id_read_at').on(t.userId, t.readAt, t.createdAt),
    index('idx_notifications_user_created').on(t.userId, t.createdAt, t.id),
    index('idx_notifications_read_at')
      .on(t.readAt)
      .where(sql`${t.readAt} IS NOT NULL`),
  ],
);

/**
 * One erase per tenant and address. Written before any other change. `email_sha256` holds
 * HMAC-SHA256 under an HKDF-SHA-256 subkey of OTP_PEPPER (info `vision.privacy.erase.v1`),
 * of `privacy.erase:` plus the tenant plus the lowercased, normalised address. It is not a
 * plain SHA-256 of the address and not an HMAC under the raw pepper.
 * `r2_keys` is the object list captured then, so a retry does not have to rediscover it after redaction.
 * `attempts` counts runs; the completion audit is a separate row, written once. A finished row is deleted
 * at 24 hours (`completed_at <= now - 24h`). An open row, or a finished row with no completed time, is
 * deleted at 7 days.
 */
export const privacyEraseJobs = sqliteTable(
  'privacy_erase_jobs',
  {
    tenantId: text('tenant_id').notNull(),
    actorId: text('actor_id').notNull(),
    emailSha256: text('email_sha256').notNull(),
    status: text('status', { enum: ['open', 'complete'] }).notNull(),
    r2Keys: text('r2_keys', { mode: 'json' }).$type<string[]>().notNull(),
    vectorIds: text('vector_ids', { mode: 'json' }).$type<string[]>().notNull(),
    viewers: integer('viewers').notNull(),
    attempts: integer('attempts').notNull(),
    startedAt: integer('started_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.emailSha256] }),
    check('privacy_erase_jobs_status_check', sql`${t.status} IN ('open', 'complete')`),
  ],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: id(),
    actorType: text('actor_type', { enum: ACTOR_TYPES }).notNull(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(),
    ipPrefix: text('ip_prefix'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_audit_log_created_at').on(t.createdAt),
    index('idx_audit_log_target').on(t.targetType, t.targetId),
    index('idx_audit_log_actor').on(t.actorType, t.actorId),
    index('idx_audit_log_action_created').on(t.action, t.createdAt, t.id),
  ],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
});

/** Chunks of searchable text. Mirrored into the `search_fts` FTS5 table by triggers (migration 0002). */
export const searchChunks = sqliteTable(
  'search_chunks',
  {
    id: id(),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id),
    versionId: text('version_id')
      .notNull()
      .references(() => videoVersions.id),
    kind: text('kind', { enum: CHUNK_KINDS }).notNull(),
    startMs: integer('start_ms'),
    endMs: integer('end_ms'),
    text: text('text').notNull(),
  },
  (t) => [
    index('idx_search_chunks_video_id').on(t.videoId),
    index('idx_search_chunks_version_id').on(t.versionId),
  ],
);

// ---------------------------------------------------------------- MCP connections

export const mcpAllowlist = sqliteTable('mcp_allowlist', {
  origin: text('origin').primaryKey(),
  createdAt: integer('created_at').notNull(),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
});

export const mcpConnections = sqliteTable(
  'mcp_connections',
  {
    id: id(),
    name: text('name').notNull().unique(),
    description: text('description').notNull(),
    serverType: text('server_type').$type<ServerType>().notNull(),
    serverUrl: text('server_url').notNull(),
    authMethod: text('auth_method').notNull(),
    status: text('status').$type<ConnectionStatus>().notNull(),
    active: integer('active', { mode: 'boolean' }).notNull(),
    permission: text('permission').notNull(),
    clientFacingAllowed: integer('client_facing_allowed', { mode: 'boolean' })
      .notNull()
      .default(false),
    dataSources: text('data_sources', { mode: 'json' })
      .$type<DataSource[]>()
      .notNull()
      .default(jsonDefault('[]')),
    allowedUses: text('allowed_uses', { mode: 'json' })
      .$type<StoredUse[]>()
      .notNull()
      .default(jsonDefault('[]')),
    responsibleUserId: text('responsible_user_id')
      .notNull()
      .references(() => users.id),
    credentialCiphertext: text('credential_ciphertext'),
    credentialSetAt: integer('credential_set_at'),
    credentialSetBy: text('credential_set_by').references(() => users.id),
    lastSuccessAt: integer('last_success_at'),
    lastRequestAt: integer('last_request_at'),
    lastErrorClass: text('last_error_class'),
    tools: text('tools', { mode: 'json' }).$type<string[]>().notNull().default(jsonDefault('[]')),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: integer('updated_at').notNull(),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    index('idx_mcp_connections_status').on(t.status),
    index('idx_mcp_connections_responsible_user_id').on(t.responsibleUserId),
    check(
      'mcp_connections_status_check',
      sql`${t.status} IN ('not_connected', 'connected', 'connection_error', 'expired_credentials', 'disabled')`,
    ),
    check(
      'mcp_connections_server_type_check',
      sql`${t.serverType} IN ('outline', 'http', 'other')`,
    ),
  ],
);

export const mcpTestResults = sqliteTable(
  'mcp_test_results',
  {
    id: id(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => mcpConnections.id, { onDelete: 'cascade' }),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id),
    startedAt: integer('started_at').notNull(),
    elapsedMs: integer('elapsed_ms').notNull(),
    outcome: text('outcome').notNull(),
    toolCount: integer('tool_count').notNull(),
    toolNames: text('tool_names', { mode: 'json' }).$type<string[]>().notNull(),
    attribution: text('attribution', { mode: 'json' }).$type<unknown>().notNull(),
    errorClass: text('error_class'),
  },
  (t) => [index('idx_mcp_test_results_connection_started').on(t.connectionId, t.startedAt)],
);

/** Development-only mail outbox (the dev Mailer adapter writes here). */
export const devOutbox = sqliteTable(
  'dev_outbox',
  {
    id: id(),
    toEmail: text('to_email').notNull(),
    subject: text('subject').notNull(),
    html: text('html').notNull(),
    text: text('text').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_dev_outbox_created_at').on(t.createdAt),
    index('idx_dev_outbox_to_created').on(t.toEmail, t.createdAt, t.id),
  ],
);

/** One problem template per screening. `synthetic` is set by the server, never by a client field. */
export const problemTemplates = sqliteTable(
  'problem_templates',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    problemStatement: text('problem_statement').notNull(),
    assumptions: text('assumptions').notNull(),
    synthetic: integer('synthetic', { mode: 'boolean' }).notNull(),
    status: text('status', { enum: ['draft', 'approved'] })
      .notNull()
      .default('draft'),
    approvedBy: text('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: integer('approved_at'),
    firstStoredAt: integer('first_stored_at').notNull(),
  },
  (t) => [
    uniqueIndex('problem_templates_share_id_unique').on(t.shareId),
    check('problem_templates_synthetic_check', sql`${t.synthetic} IN (0, 1)`),
    check('problem_templates_status_check', sql`${t.status} IN ('draft', 'approved')`),
  ],
);

export const proofBindings = sqliteTable(
  'proof_bindings',
  {
    id: id(),
    templateId: text('template_id')
      .notNull()
      .references(() => problemTemplates.id, { onDelete: 'cascade' }),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    boundBy: text('bound_by').references(() => users.id, { onDelete: 'set null' }),
    boundAt: integer('bound_at').notNull(),
    firstStoredAt: integer('first_stored_at').notNull(),
  },
  (t) => [uniqueIndex('proof_bindings_template_id_unique').on(t.templateId)],
);

export const assumptionEntries = sqliteTable(
  'assumption_entries',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    assumptionId: text('assumption_id').notNull(),
    value: real('value').notNull(),
    unit: text('unit').notNull(),
    firstStoredAt: integer('first_stored_at').notNull(),
  },
  (t) => [
    uniqueIndex('assumption_entries_buyer_assumption').on(t.shareId, t.viewerId, t.assumptionId),
    index('idx_assumption_entries_viewer_id').on(t.viewerId),
    index('idx_assumption_entries_first_stored').on(t.firstStoredAt, t.id),
  ],
);

export const calculatorOpens = sqliteTable(
  'calculator_opens',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    firstStoredAt: integer('first_stored_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.viewerId] }),
    index('idx_calculator_opens_viewer_id').on(t.viewerId),
    index('idx_calculator_opens_first_stored').on(t.firstStoredAt, t.shareId, t.viewerId),
  ],
);

export const championBriefs = sqliteTable(
  'champion_briefs',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => shares.id, { onDelete: 'cascade' }),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => viewers.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['draft', 'released'] })
      .notNull()
      .default('draft'),
    body: text('body').notNull(),
    firstStoredAt: integer('first_stored_at').notNull(),
    releasedBy: text('released_by').references(() => users.id, { onDelete: 'set null' }),
    releasedAt: integer('released_at'),
  },
  (t) => [
    uniqueIndex('champion_briefs_buyer').on(t.shareId, t.viewerId),
    index('idx_champion_briefs_viewer_id').on(t.viewerId),
    index('idx_champion_briefs_first_stored').on(t.firstStoredAt, t.id),
    check('champion_briefs_status_check', sql`${t.status} IN ('draft', 'released')`),
  ],
);

export const roles = sqliteTable(
  'roles',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    system: integer('system', { mode: 'boolean' }).notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: text('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('roles_name_unique').on(t.name),
    check('roles_system_check', sql`${t.system} IN (0, 1)`),
  ],
);

export const roleSections = sqliteTable(
  'role_sections',
  {
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    section: text('section').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.section] }),
    check(
      'role_sections_section_check',
      sql`${t.section} IN ('videos', 'shares', 'bid', 'bid.qualify', 'bid.solution', 'bid.pricing', 'bid.pricing.approve', 'bid.drafting', 'bid.reviews', 'bid.approve', 'winloss', 'knowledge', 'gtm.crm', 'gtm.outreach', 'gtm.inbox', 'gtm.agent', 'gtm.connections', 'gtm.skills', 'gtm.analytics', 'access.admin', 'platform.admin')`,
    ),
  ],
);

export const userRoles = sqliteTable(
  'user_roles',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    grantedBy: text('granted_by').references(() => users.id, { onDelete: 'set null' }),
    grantedAt: integer('granted_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.roleId] }),
    index('idx_user_roles_role_id').on(t.roleId),
  ],
);

export const accessRegionMap = sqliteTable(
  'access_region_map',
  {
    mappingVersion: integer('mapping_version').notNull(),
    kind: text('kind').notNull(),
    value: text('value').notNull(),
    region: text('region').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.mappingVersion, t.kind, t.value] }),
    check('access_region_map_kind_check', sql`${t.kind} IN ('location', 'team', 'powerbi')`),
  ],
);

export const accessScopes = sqliteTable('access_scopes', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  regions: text('regions', { mode: 'json' }).$type<'all' | string[]>().notNull(),
  director: integer('director', { mode: 'boolean' }).notNull(),
  computedAt: integer('computed_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

export const scopeDecisions = sqliteTable(
  'scope_decisions',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    inputs: text('inputs', { mode: 'json' }).$type<unknown>().notNull(),
    mappingVersion: integer('mapping_version').notNull(),
    result: text('result', { mode: 'json' }).$type<unknown>().notNull(),
    reason: text('reason'),
    computedAt: integer('computed_at').notNull(),
  },
  (t) => [
    index('idx_scope_decisions_user').on(t.userId, t.computedAt),
    index('idx_scope_decisions_computed_at').on(t.computedAt),
  ],
);

export const scopeReviews = sqliteTable(
  'scope_reviews',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    status: text('status', { enum: ['open', 'resolved'] }).notNull(),
    exceptionRegions: text('exception_regions', { mode: 'json' }).$type<string[] | null>(),
    exceptionExpiresAt: integer('exception_expires_at'),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolutionReason: text('resolution_reason'),
    createdAt: integer('created_at').notNull(),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [
    index('idx_scope_reviews_user').on(t.userId, t.status),
    index('idx_scope_reviews_status_created').on(t.status, t.createdAt),
    uniqueIndex('scope_reviews_one_open')
      .on(t.userId, t.reason)
      .where(sql`${t.status} = 'open'`),
    check('scope_reviews_status_check', sql`${t.status} IN ('open', 'resolved')`),
  ],
);

/** Content-free first-seen key. No value, unit, body, or brief text. */
export const buyerContentClock = sqliteTable(
  'buyer_content_clock',
  {
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    firstStoredAt: integer('first_stored_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.key] }),
    index('idx_buyer_content_clock_first_stored').on(t.firstStoredAt, t.kind, t.key),
    check(
      'buyer_content_clock_kind_check',
      sql`${t.kind} IN ('entry', 'open', 'brief', 'question')`,
    ),
  ],
);

// ---------------------------------------------------------------- knowledge
// `knowledge_fts` (FTS5) is deliberately not declared here; see migrations/0011_knowledge.sql.

export const knowledgeSources = sqliteTable(
  'knowledge_sources',
  {
    id: id(),
    tenantId: text('tenant_id').notNull(),
    adapter: text('adapter').$type<KnowledgeAdapter>().notNull(),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('uq_knowledge_sources_tenant_adapter').on(t.tenantId, t.adapter, t.name),
    index('idx_knowledge_sources_tenant').on(t.tenantId),
    check('knowledge_sources_adapter_check', sql`${t.adapter} IN ('upload', 'mcp', 'graph')`),
  ],
);

export const sourceItems = sqliteTable(
  'source_items',
  {
    id: id(),
    tenantId: text('tenant_id').notNull(),
    sourceId: text('source_id')
      .notNull()
      .references(() => knowledgeSources.id),
    adapter: text('adapter').$type<KnowledgeAdapter>().notNull(),
    kind: text('kind').$type<KnowledgeKind>().notNull(),
    label: text('label').$type<DataSource>().notNull(),
    confidentiality: text('confidentiality').$type<Confidentiality>().notNull(),
    region: text('region'),
    client: text('client'),
    sector: text('sector'),
    year: integer('year'),
    locator: text('locator', { mode: 'json' }).$type<KnowledgeLocator>().notNull(),
    title: text('title').notNull(),
    webUrl: text('web_url'),
    author: text('author'),
    sourceModifiedAt: integer('source_modified_at'),
    retrievedAt: integer('retrieved_at').notNull(),
    retrievedBy: text('retrieved_by')
      .notNull()
      .references(() => users.id),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id),
    contentSha256: text('content_sha256').notNull(),
    rights: text('rights', { mode: 'json' }).$type<RightsFacts>().notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_source_items_owner_sha').on(t.tenantId, t.ownerUserId, t.contentSha256),
    index('idx_source_items_source').on(t.sourceId),
    index('idx_source_items_owner').on(t.ownerUserId),
    index('idx_source_items_filters').on(t.tenantId, t.kind, t.label, t.region, t.year),
    index('idx_source_items_tenant_sha').on(t.tenantId, t.contentSha256),
    index('idx_source_items_tenant_retrieved').on(t.tenantId, t.retrievedAt, t.id),
    check('source_items_adapter_check', sql`${t.adapter} IN ('upload', 'mcp', 'graph')`),
    check(
      'source_items_kind_check',
      sql`${t.kind} IN ('proposal', 'success_story', 'rfp', 'company_fact', 'crm_record', 'other')`,
    ),
    check(
      'source_items_label_check',
      sql`${t.label} IN ('sales_knowledge', 'client_references', 'case_studies', 'recruitment', 'internal_processes', 'project_records', 'marketing', 'confidential_customer')`,
    ),
    check(
      'source_items_confidentiality_check',
      sql`${t.confidentiality} IN ('internal', 'named_client', 'external')`,
    ),
    check(
      'source_items_year_check',
      sql`${t.year} IS NULL OR (${t.year} >= 1900 AND ${t.year} <= 2100)`,
    ),
  ],
);

export const itemVersions = sqliteTable(
  'item_versions',
  {
    id: id(),
    tenantId: text('tenant_id').notNull(),
    itemId: text('item_id')
      .notNull()
      .references(() => sourceItems.id, { onDelete: 'cascade' }),
    contentSha256: text('content_sha256').notNull(),
    byteSize: integer('byte_size').notNull(),
    mediaType: text('media_type').notNull(),
    createdAt: integer('created_at').notNull(),
    retrievedAt: integer('retrieved_at').notNull(),
    retrievedBy: text('retrieved_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('uq_item_versions_item_sha').on(t.itemId, t.contentSha256),
    index('idx_item_versions_item').on(t.itemId, t.createdAt),
    check('item_versions_byte_size_check', sql`${t.byteSize} >= 0`),
  ],
);

/** Chunks of one item version. Mirrored into `knowledge_fts` by triggers (migration 0011). */
export const knowledgeChunks = sqliteTable(
  'knowledge_chunks',
  {
    id: id(),
    tenantId: text('tenant_id').notNull(),
    itemId: text('item_id')
      .notNull()
      .references(() => sourceItems.id, { onDelete: 'cascade' }),
    versionId: text('version_id')
      .notNull()
      .references(() => itemVersions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    heading: text('heading'),
    text: text('text').notNull(),
    tokenCount: integer('token_count').notNull(),
  },
  (t) => [
    uniqueIndex('uq_knowledge_chunks_version_ordinal').on(t.versionId, t.ordinal),
    index('idx_knowledge_chunks_item').on(t.itemId),
    index('idx_knowledge_chunks_item_ordinal').on(t.itemId, t.ordinal),
    index('idx_knowledge_chunks_tenant').on(t.tenantId),
  ],
);

// ---------------------------------------------------------------- company facts
// Migration 0015. 0012, 0013 and 0014 are reserved and are not tables here.

export const companyFacts = sqliteTable(
  'company_facts',
  {
    id: id(),
    tenantId: text('tenant_id').notNull(),
    company: text('company').$type<FactCompany>().notNull(),
    kind: text('kind').$type<FactKind>().notNull(),
    subject: text('subject').notNull(),
    value: text('value').notNull(),
    source: text('source').notNull(),
    ownerSection: text('owner_section').$type<Section>().notNull(),
    verifiedAt: integer('verified_at'),
    reviewDueAt: integer('review_due_at').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    updatedAt: integer('updated_at').notNull(),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    uniqueIndex('uq_company_facts_identity').on(
      t.tenantId,
      t.company,
      t.kind,
      t.subject,
      t.ownerSection,
    ),
    index('idx_company_facts_owner_due').on(t.ownerSection, t.reviewDueAt),
    index('idx_company_facts_tenant').on(t.tenantId),
    index('idx_company_facts_tenant_due').on(t.tenantId, t.reviewDueAt, t.subject),
    check('company_facts_company_check', sql`${t.company} IN ('mantu', 'amaris')`),
    check('company_facts_kind_check', sql`${t.kind} IN ('fact', 'rate_card', 'skill')`),
    check(
      'company_facts_owner_section_check',
      sql`${t.ownerSection} IN ('videos', 'shares', 'bid', 'bid.qualify', 'bid.solution', 'bid.pricing', 'bid.pricing.approve', 'bid.drafting', 'bid.reviews', 'bid.approve', 'winloss', 'knowledge', 'access.admin', 'platform.admin')`,
    ),
  ],
);

export const companyFactRevisions = sqliteTable(
  'company_fact_revisions',
  {
    id: id(),
    factId: text('fact_id')
      .notNull()
      .references(() => companyFacts.id, { onDelete: 'cascade' }),
    previousValue: text('previous_value').notNull(),
    changedBy: text('changed_by')
      .notNull()
      .references(() => users.id),
    changedAt: integer('changed_at').notNull(),
  },
  (t) => [index('idx_company_fact_revisions_fact').on(t.factId, t.changedAt)],
);

export const bids = sqliteTable(
  'bids',
  {
    id: id(),
    tenantId: text('tenant_id').notNull(),
    title: text('title').notNull(),
    company: text('company').$type<FactCompany>().notNull(),
    templateId: text('template_id').notNull(),
    templateVersion: integer('template_version').notNull(),
    rfpItemId: text('rfp_item_id').references(() => sourceItems.id, { onDelete: 'set null' }),
    rfpText: text('rfp_text').notNull(),
    context: text('context').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('idx_bids_tenant_updated').on(t.tenantId, t.updatedAt),
    check('bids_company_check', sql`${t.company} IN ('mantu', 'amaris')`),
    check('bids_template_check', sql`${t.templateId} = 'proposal-v1' AND ${t.templateVersion} = 1`),
  ],
);

export const bidFields = sqliteTable(
  'bid_fields',
  {
    bidId: text('bid_id')
      .notNull()
      .references(() => bids.id, { onDelete: 'cascade' }),
    fieldId: text('field_id').notNull(),
    status: text('status').$type<'filled' | 'empty'>().notNull(),
    value: text('value').notNull(),
    reason: text('reason'),
    ownerSection: text('owner_section').$type<Section>().notNull(),
    rule: text('rule').$type<FieldRule>().notNull(),
    citation: text('citation', { mode: 'json' }).$type<Citation | null>(),
    validatedBy: text('validated_by').references(() => users.id),
    validatedAt: integer('validated_at'),
  },
  (t) => [
    primaryKey({ columns: [t.bidId, t.fieldId] }),
    index('idx_bid_fields_bid').on(t.bidId),
    check('bid_fields_status_check', sql`${t.status} IN ('filled', 'empty')`),
  ],
);

export const bidShares = sqliteTable(
  'bid_shares',
  {
    id: id(),
    bidId: text('bid_id')
      .notNull()
      .references(() => bids.id, { onDelete: 'cascade' }),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_bid_shares_bid').on(t.bidId)],
);

/** A picture or a video placed in the answers. Migration 0017. */
export const bidAssets = sqliteTable(
  'bid_assets',
  {
    id: id(),
    bidId: text('bid_id')
      .notNull()
      .references(() => bids.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'image' | 'video'>().notNull(),
    name: text('name').notNull(),
    mediaType: text('media_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_bid_assets_bid').on(t.bidId),
    check('bid_assets_kind_check', sql`${t.kind} IN ('image', 'video')`),
    check(
      'bid_assets_media_type_check',
      sql`${t.mediaType} IN ('image/png', 'image/jpeg', 'video/mp4')`,
    ),
    check('bid_assets_byte_size_check', sql`${t.byteSize} > 0 AND ${t.byteSize} <= 8388608`),
  ],
);

/** Set when someone has reviewed the written answer. Migration 0017. */
export const bidReviews = sqliteTable('bid_reviews', {
  bidId: text('bid_id')
    .primaryKey()
    .references(() => bids.id, { onDelete: 'cascade' }),
  reviewedBy: text('reviewed_by')
    .notNull()
    .references(() => users.id),
  reviewedAt: integer('reviewed_at').notNull(),
});

/**
 * Who opened a landing page after Accept. Append-only.
 * Not screening watch history and not `viewer_consents`. Migration 0018.
 */
export const landingOpens = sqliteTable(
  'landing_opens',
  {
    id: id(),
    pageId: text('page_id').notNull(),
    visitorLabel: text('visitor_label').notNull(),
    openedAt: integer('opened_at').notNull(),
  },
  (t) => [
    index('idx_landing_opens_page').on(t.pageId, t.openedAt),
    index('idx_landing_opens_opened_at_id').on(t.openedAt, t.id),
    check('landing_opens_page_id_check', sql`length(${t.pageId}) BETWEEN 1 AND 64`),
    check('landing_opens_label_check', sql`length(${t.visitorLabel}) BETWEEN 1 AND 80`),
    check('landing_opens_opened_at_check', sql`${t.openedAt} > 0`),
  ],
);

/**
 * A landing page shared as one document link. Migration 0019.
 * The raw token is not stored. Download and watermark start off.
 */
export const landingDocShares = sqliteTable(
  'landing_doc_shares',
  {
    id: id(),
    pageId: text('page_id').notNull(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    tokenEnc: text('token_enc').notNull(),
    expiresAt: integer('expires_at').notNull(),
    passwordHash: text('password_hash'),
    downloadAllowed: integer('download_allowed', { mode: 'boolean' }).notNull().default(false),
    watermarkEnabled: integer('watermark_enabled', { mode: 'boolean' }).notNull().default(false),
    film: text('film'),
    anonymized: integer('anonymized', { mode: 'boolean' }).notNull().default(false),
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('landing_doc_shares_token_hash').on(t.tokenHash),
    index('idx_landing_doc_shares_page').on(t.pageId, t.createdAt),
  ],
);

export const landingDocRecipients = sqliteTable(
  'landing_doc_recipients',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => landingDocShares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
  },
  (t) => [primaryKey({ columns: [t.shareId, t.email] })],
);

export const landingDocOpens = sqliteTable(
  'landing_doc_opens',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => landingDocShares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    forwarded: integer('forwarded', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('landing_doc_opens_share_email').on(t.shareId, t.email),
    index('idx_landing_doc_opens_share_created').on(t.shareId, t.createdAt, t.email),
  ],
);

export const landingDocCodes = sqliteTable(
  'landing_doc_codes',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => landingDocShares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: integer('expires_at').notNull(),
    consumedAt: integer('consumed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_landing_doc_codes_share').on(t.shareId, t.email, t.createdAt)],
);

export const landingDocSessions = sqliteTable(
  'landing_doc_sessions',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => landingDocShares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    tokenHash: text('token_hash').notNull(),
    passwordOk: integer('password_ok', { mode: 'boolean' }).notNull().default(false),
    passwordAttempts: integer('password_attempts').notNull().default(0),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('landing_doc_sessions_token_hash').on(t.tokenHash),
    index('idx_landing_doc_sessions_share').on(t.shareId),
  ],
);

/**
 * Personalized landing pages generated for a customer/recipient. Migration 0021.
 */
export const personalizedLandings = sqliteTable(
  'personalized_landings',
  {
    id: id(),
    slug: text('slug').notNull(),
    customer: text('customer').$type<FactCompany>().notNull(),
    recipientCompany: text('recipient_company').notNull().default(''),
    title: text('title').notNull(),
    status: text('status', { enum: ['draft', 'published', 'archived'] })
      .notNull()
      .default('draft'),
    archetype: text('archetype').notNull().default('cinematic-screening'),
    anonymized: integer('anonymized', { mode: 'boolean' }).notNull().default(false),
    specJson: text('spec_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    packJson: text('pack_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    qualityJson: text('quality_json', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    sourcesJson: text('sources_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    engine: text('engine').notNull().default('deterministic'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    publishedAt: integer('published_at'),
  },
  (t) => [
    uniqueIndex('uq_personalized_landings_slug').on(t.slug),
    index('idx_personalized_landings_updated').on(t.updatedAt),
    index('idx_personalized_landings_status_slug').on(t.status, t.slug),
    index('idx_personalized_landings_customer_status_updated').on(
      t.customer,
      t.status,
      t.updatedAt,
      t.id,
    ),
    index('idx_personalized_landings_status_updated').on(t.status, t.updatedAt, t.id),
    index('idx_personalized_landings_customer_updated').on(t.customer, t.updatedAt, t.id),
    check('personalized_landings_customer_check', sql`${t.customer} IN ('amaris', 'mantu')`),
    check(
      'personalized_landings_status_check',
      sql`${t.status} IN ('draft', 'published', 'archived')`,
    ),
    check('personalized_landings_anonymized_check', sql`${t.anonymized} IN (0, 1)`),
  ],
);

/**
 * Vision videos attached to a personalized landing page. Migration 0021.
 */
export const personalizedLandingVideos = sqliteTable(
  'personalized_landing_videos',
  {
    landingId: text('landing_id')
      .notNull()
      .references(() => personalizedLandings.id, { onDelete: 'cascade' }),
    videoId: text('video_id')
      .notNull()
      .references(() => videos.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
    caption: text('caption'),
    featured: integer('featured', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.landingId, t.videoId] }),
    index('idx_personalized_landing_videos_video').on(t.videoId),
    check('personalized_landing_videos_featured_check', sql`${t.featured} IN (0, 1)`),
  ],
);

// ---------------------------------------------------------------- documents (heavy file shares)

export const documents = sqliteTable(
  'documents',
  {
    id: id(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    r2Key: text('r2_key').notNull(),
    r2UploadId: text('r2_upload_id'),
    partSize: integer('part_size').notNull(),
    parts: text('parts', { mode: 'json' }).$type<UploadPart[]>(),
    status: text('status', { enum: ['uploading', 'ready', 'aborted'] }).notNull(),
    accessMode: text('access_mode', { enum: ['email', 'public'] })
      .notNull()
      .default('email'),
    expiresAt: integer('expires_at'),
    message: text('message'),
    claimedAt: integer('claimed_at'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    index('idx_documents_owner_created').on(t.createdBy, t.createdAt),
    check('documents_status_check', sql`${t.status} IN ('uploading', 'ready', 'aborted')`),
    check('documents_access_mode_check', sql`${t.accessMode} IN ('email', 'public')`),
  ],
);

export const documentShares = sqliteTable(
  'document_shares',
  {
    id: id(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull().unique(),
    tokenEnc: text('token_enc').notNull(),
    accessMode: text('access_mode', { enum: ['email', 'public'] })
      .notNull()
      .default('email'),
    title: text('title'),
    expiresAt: integer('expires_at'),
    revokedAt: integer('revoked_at'),
    message: text('message'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('document_shares_document_id').on(t.documentId),
    index('idx_document_shares_owner_created').on(t.createdBy, t.createdAt),
    check('document_shares_access_mode_check', sql`${t.accessMode} IN ('email', 'public')`),
  ],
);

/** Ordered files attached to one document share link. Migration 0031. */
export const documentShareItems = sqliteTable(
  'document_share_items',
  {
    shareId: text('share_id')
      .notNull()
      .references(() => documentShares.id, { onDelete: 'cascade' }),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.shareId, t.documentId] }),
    uniqueIndex('uq_document_share_items_document').on(t.documentId),
    index('idx_document_share_items_share_position').on(t.shareId, t.position),
  ],
);

export const documentViewers = sqliteTable(
  'document_viewers',
  {
    id: id(),
    shareId: text('share_id')
      .notNull()
      .references(() => documentShares.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    domain: text('domain').notNull(),
    firstVerifiedAt: integer('first_verified_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
  },
  (t) => [uniqueIndex('uq_document_viewers_share_email').on(t.shareId, t.email)],
);

export const documentViewerSessions = sqliteTable(
  'document_viewer_sessions',
  {
    idHash: text('id_hash').primaryKey(),
    viewerId: text('viewer_id')
      .notNull()
      .references(() => documentViewers.id, { onDelete: 'cascade' }),
    shareId: text('share_id')
      .notNull()
      .references(() => documentShares.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_document_viewer_sessions_share').on(t.shareId, t.expiresAt)],
);

export const documentOtpChallenges = sqliteTable(
  'document_otp_challenges',
  {
    id: id(),
    purpose: text('purpose', { enum: OTP_PURPOSES }).notNull(),
    email: text('email').notNull(),
    shareId: text('share_id').references(() => documentShares.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: integer('expires_at').notNull(),
    consumedAt: integer('consumed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_document_otp_share').on(t.shareId, t.email, t.createdAt)],
);

// ---------------------------------------------------------------- elephant gtm & marketing (wave 1)

export const gtmCampaigns = sqliteTable(
  'gtm_campaigns',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    channel: text('channel', {
      enum: ['abm', 'outbound', 'inbound', 'events', 'partner', 'social', 'paid'],
    })
      .notNull()
      .default('abm'),
    status: text('status', { enum: ['draft', 'active', 'paused', 'archived'] })
      .notNull()
      .default('active'),
    utmSource: text('utm_source').notNull().default('elephant'),
    utmMedium: text('utm_medium').notNull().default('campaign'),
    utmCampaign: text('utm_campaign').notNull().default(''),
    shortCode: text('short_code').notNull(),
    targetUrl: text('target_url').notNull(),
    goalConversions: integer('goal_conversions').notNull().default(25),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_gtm_campaigns_slug').on(t.slug),
    uniqueIndex('uq_gtm_campaigns_short_code').on(t.shortCode),
    index('idx_gtm_campaigns_status_updated').on(t.status, t.updatedAt),
  ],
);

export const gtmCampaignEvents = sqliteTable(
  'gtm_campaign_events',
  {
    id: id(),
    campaignId: text('campaign_id')
      .notNull()
      .references(() => gtmCampaigns.id, { onDelete: 'cascade' }),
    eventType: text('event_type', {
      enum: ['click', 'impression', 'otp_verified', 'watched_50', 'download', 'conversion'],
    }).notNull(),
    visitorDomain: text('visitor_domain'),
    utmContent: text('utm_content'),
    utmTerm: text('utm_term'),
    metadataJson: text('metadata_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_gtm_campaign_events_campaign_type').on(t.campaignId, t.eventType, t.createdAt),
  ],
);

export const gtmAbmBatches = sqliteTable(
  'gtm_abm_batches',
  {
    id: id(),
    campaignId: text('campaign_id').references(() => gtmCampaigns.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    customer: text('customer').$type<FactCompany>().notNull().default('mantu'),
    archetype: text('archetype').notNull().default('cinematic-screening'),
    anonymized: integer('anonymized', { mode: 'boolean' }).notNull().default(false),
    totalAccounts: integer('total_accounts').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_gtm_abm_batches_created').on(t.createdAt)],
);

export const gtmAbmAccounts = sqliteTable(
  'gtm_abm_accounts',
  {
    id: id(),
    batchId: text('batch_id')
      .notNull()
      .references(() => gtmAbmBatches.id, { onDelete: 'cascade' }),
    landingId: text('landing_id')
      .notNull()
      .references(() => personalizedLandings.id, { onDelete: 'cascade' }),
    companyName: text('company_name').notNull(),
    domain: text('domain').notNull().default(''),
    industry: text('industry').notNull().default(''),
    persona: text('persona').notNull().default(''),
    painPoint: text('pain_point').notNull().default(''),
    matchedVideoIdsJson: text('matched_video_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    status: text('status', { enum: ['ready', 'published', 'archived'] })
      .notNull()
      .default('published'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('idx_gtm_abm_accounts_batch').on(t.batchId, t.createdAt),
    index('idx_gtm_abm_accounts_domain').on(t.domain),
  ],
);

export const gtmExperiments = sqliteTable(
  'gtm_experiments',
  {
    id: id(),
    campaignId: text('campaign_id').references(() => gtmCampaigns.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    surface: text('surface', { enum: ['landing', 'lead_magnet', 'battlecard', 'cta'] })
      .notNull()
      .default('landing'),
    allocationMode: text('allocation_mode', { enum: ['ab_even', 'bandit_ucb1'] })
      .notNull()
      .default('bandit_ucb1'),
    status: text('status', { enum: ['draft', 'running', 'completed'] })
      .notNull()
      .default('running'),
    winnerVariantId: text('winner_variant_id'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_gtm_experiments_slug').on(t.slug)],
);

export const gtmExperimentVariants = sqliteTable(
  'gtm_experiment_variants',
  {
    id: id(),
    experimentId: text('experiment_id')
      .notNull()
      .references(() => gtmExperiments.id, { onDelete: 'cascade' }),
    variantKey: text('variant_key').notNull(),
    label: text('label').notNull(),
    weight: integer('weight').notNull().default(50),
    configJson: text('config_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    impressions: integer('impressions').notNull().default(0),
    conversions: integer('conversions').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_gtm_experiment_variants_key').on(t.experimentId, t.variantKey)],
);

export const gtmLeadMagnets = sqliteTable(
  'gtm_lead_magnets',
  {
    id: id(),
    campaignId: text('campaign_id').references(() => gtmCampaigns.id, { onDelete: 'set null' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    headline: text('headline').notNull(),
    description: text('description').notNull().default(''),
    documentShareId: text('document_share_id').references(() => documentShares.id, {
      onDelete: 'set null',
    }),
    videoId: text('video_id').references(() => videos.id, { onDelete: 'set null' }),
    requireCorporateEmail: integer('require_corporate_email', { mode: 'boolean' })
      .notNull()
      .default(true),
    status: text('status', { enum: ['draft', 'published', 'archived'] })
      .notNull()
      .default('published'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_gtm_lead_magnets_slug').on(t.slug)],
);

export const gtmLeadCaptures = sqliteTable(
  'gtm_lead_captures',
  {
    id: id(),
    leadMagnetId: text('lead_magnet_id')
      .notNull()
      .references(() => gtmLeadMagnets.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    domain: text('domain').notNull(),
    company: text('company').notNull().default(''),
    codeHash: text('code_hash'),
    codeExpiresAt: integer('code_expires_at'),
    verifiedAt: integer('verified_at'),
    downloadedAt: integer('downloaded_at'),
    utmSource: text('utm_source'),
    utmCampaign: text('utm_campaign'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_gtm_lead_captures_magnet_email').on(t.leadMagnetId, t.email),
    index('idx_gtm_lead_captures_magnet_created').on(t.leadMagnetId, t.createdAt),
  ],
);

export const gtmWidgets = sqliteTable(
  'gtm_widgets',
  {
    id: id(),
    name: text('name').notNull(),
    kind: text('kind', {
      enum: ['proof_carousel', 'chapter_spotlight', 'roi_calculator', 'case_study_badge'],
    })
      .notNull()
      .default('proof_carousel'),
    theme: text('theme', { enum: ['light', 'dark', 'auto'] })
      .notNull()
      .default('auto'),
    accentColor: text('accent_color').notNull().default('#6366f1'),
    videoIdsJson: text('video_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    allowedOriginsJson: text('allowed_origins_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    impressions: integer('impressions').notNull().default(0),
    clicks: integer('clicks').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_gtm_widgets_updated').on(t.updatedAt)],
);

export interface BattlecardDifferentiator {
  dimension: string;
  ours: string;
  theirs: string;
  proofQuote?: string | undefined;
  videoId?: string | undefined;
  timestampSeconds?: number | undefined;
}

export interface BattlecardObjection {
  objection: string;
  response: string;
  factId?: string | undefined;
  videoId?: string | undefined;
  timestampSeconds?: number | undefined;
}

export const gtmBattlecards = sqliteTable(
  'gtm_battlecards',
  {
    id: id(),
    slug: text('slug').notNull(),
    competitorName: text('competitor_name').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    visibility: text('visibility', { enum: ['internal', 'public'] })
      .notNull()
      .default('public'),
    differentiatorsJson: text('differentiators_json', { mode: 'json' })
      .$type<BattlecardDifferentiator[]>()
      .notNull()
      .default(jsonDefault('[]')),
    objectionsJson: text('objections_json', { mode: 'json' })
      .$type<BattlecardObjection[]>()
      .notNull()
      .default(jsonDefault('[]')),
    videoIdsJson: text('video_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    factIdsJson: text('fact_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    views: integer('views').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_gtm_battlecards_slug').on(t.slug),
    index('idx_gtm_battlecards_updated').on(t.updatedAt),
  ],
);

// ---------------------------------------------------------------- elephant deal rooms (wave 2)

export const dealRooms = sqliteTable(
  'deal_rooms',
  {
    id: id(),
    slug: text('slug').notNull(),
    tokenHash: text('token_hash').notNull(),
    tokenEnc: text('token_enc').notNull(),
    title: text('title').notNull(),
    accountName: text('account_name').notNull(),
    accountDomain: text('account_domain').notNull().default(''),
    welcomeMessage: text('welcome_message').notNull().default(''),
    accessMode: text('access_mode', { enum: ['public', 'email'] }).notNull().default('public'),
    requireNda: integer('require_nda', { mode: 'boolean' }).notNull().default(false),
    ndaTitle: text('nda_title').notNull().default('Mutual Confidentiality & Evaluation Agreement'),
    ndaBody: text('nda_body').notNull().default(''),
    ndaVersion: text('nda_version').notNull().default('v1.0'),
    landingId: text('landing_id').references(() => personalizedLandings.id, {
      onDelete: 'set null',
    }),
    bidId: text('bid_id').references(() => bids.id, { onDelete: 'set null' }),
    shareId: text('share_id').references(() => shares.id, { onDelete: 'set null' }),
    documentShareId: text('document_share_id').references(() => documentShares.id, {
      onDelete: 'set null',
    }),
    introVideoKey: text('intro_video_key'),
    introVideoMime: text('intro_video_mime'),
    introCaption: text('intro_caption').notNull().default(''),
    expiresAt: integer('expires_at'),
    revokedAt: integer('revoked_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('uq_deal_rooms_slug').on(t.slug),
    uniqueIndex('uq_deal_rooms_token_hash').on(t.tokenHash),
    index('idx_deal_rooms_owner_updated').on(t.createdBy, t.updatedAt),
  ],
);

export const dealRoomMilestones = sqliteTable(
  'deal_room_milestones',
  {
    id: id(),
    roomId: text('room_id')
      .notNull()
      .references(() => dealRooms.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    ownerSide: text('owner_side', { enum: ['seller', 'buyer', 'joint'] })
      .notNull()
      .default('joint'),
    ownerName: text('owner_name').notNull().default(''),
    dueDate: text('due_date'),
    status: text('status', { enum: ['todo', 'in_progress', 'blocked', 'done'] })
      .notNull()
      .default('todo'),
    linkedArtifactUrl: text('linked_artifact_url'),
    position: integer('position').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_deal_room_milestones_room_pos').on(t.roomId, t.position)],
);

export const dealRoomAgreements = sqliteTable(
  'deal_room_agreements',
  {
    id: id(),
    roomId: text('room_id')
      .notNull()
      .references(() => dealRooms.id, { onDelete: 'cascade' }),
    signerEmail: text('signer_email').notNull(),
    signerName: text('signer_name').notNull(),
    ndaVersion: text('nda_version').notNull(),
    ipPrefix: text('ip_prefix'),
    acceptedAt: integer('accepted_at').notNull(),
  },
  (t) => [uniqueIndex('uq_deal_room_agreements_signer').on(t.roomId, t.signerEmail, t.ndaVersion)],
);

export const dealRoomRoiScenarios = sqliteTable(
  'deal_room_roi_scenarios',
  {
    id: id(),
    roomId: text('room_id')
      .notNull()
      .references(() => dealRooms.id, { onDelete: 'cascade' }),
    authorEmail: text('author_email').notNull().default(''),
    name: text('name').notNull(),
    inputsJson: text('inputs_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    outputsJson: text('outputs_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('idx_deal_room_roi_room').on(t.roomId, t.updatedAt)],
);

export const dealRoomAnnotations = sqliteTable(
  'deal_room_annotations',
  {
    id: id(),
    roomId: text('room_id')
      .notNull()
      .references(() => dealRooms.id, { onDelete: 'cascade' }),
    targetKind: text('target_kind', { enum: ['video', 'document', 'slide', 'milestone'] }).notNull(),
    targetId: text('target_id').notNull().default(''),
    anchorLabel: text('anchor_label').notNull().default(''),
    authorEmail: text('author_email').notNull().default(''),
    authorName: text('author_name').notNull(),
    body: text('body').notNull(),
    resolved: integer('resolved', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_deal_room_annotations_room').on(t.roomId, t.createdAt)],
);

export const dealRoomDwellEvents = sqliteTable(
  'deal_room_dwell_events',
  {
    id: id(),
    roomId: text('room_id')
      .notNull()
      .references(() => dealRooms.id, { onDelete: 'cascade' }),
    viewerEmail: text('viewer_email').notNull().default(''),
    documentId: text('document_id').notNull(),
    pageNumber: integer('page_number').notNull().default(1),
    dwellMs: integer('dwell_ms').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_deal_room_dwell_room_doc').on(t.roomId, t.documentId, t.pageNumber)],
);

export const dealRoomSyncState = sqliteTable('deal_room_sync_state', {
  roomId: text('room_id')
    .primaryKey()
    .references(() => dealRooms.id, { onDelete: 'cascade' }),
  hostEmail: text('host_email').notNull().default(''),
  activeTab: text('active_tab').notNull().default('overview'),
  activeVideoId: text('active_video_id'),
  videoTimeSec: integer('video_time_sec').notNull().default(0),
  videoPlaying: integer('video_playing', { mode: 'boolean' }).notNull().default(false),
  activeDocId: text('active_doc_id'),
  activeDocPage: integer('active_doc_page').notNull().default(1),
  activeRoiScenarioId: text('active_roi_scenario_id'),
  updatedAt: integer('updated_at').notNull(),
});

export const dealRoomConciergeLogs = sqliteTable(
  'deal_room_concierge_logs',
  {
    id: id(),
    roomId: text('room_id')
      .notNull()
      .references(() => dealRooms.id, { onDelete: 'cascade' }),
    viewerEmail: text('viewer_email').notNull().default(''),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    citationsJson: text('citations_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_deal_room_concierge_room').on(t.roomId, t.createdAt)],
);

// ---------------------------------------------------------------- Wave 3: Intent, Signal Intelligence & RevOps (#19-#25)

export const crmConnections = sqliteTable(
  'crm_connections',
  {
    id: id(),
    provider: text('provider', {
      enum: ['salesforce', 'hubspot', 'attio', 'pipedrive', 'twenty'],
    }).notNull(),
    name: text('name').notNull(),
    instanceUrl: text('instance_url').notNull().default(''),
    status: text('status', { enum: ['connected', 'paused', 'error'] })
      .notNull()
      .default('connected'),
    autoCreateRoomStagesJson: text('auto_create_room_stages_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('["Discovery","Proposal"]')),
    fieldMappingsJson: text('field_mappings_json', { mode: 'json' })
      .$type<Record<string, string>>()
      .notNull()
      .default(jsonDefault('{}')),
    lastSyncedAt: integer('last_synced_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
);

export const crmSyncRecords = sqliteTable(
  'crm_sync_records',
  {
    id: id(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => crmConnections.id, { onDelete: 'cascade' }),
    direction: text('direction', { enum: ['inbound', 'outbound', 'bidirectional'] })
      .notNull()
      .default('bidirectional'),
    externalDealId: text('external_deal_id').notNull(),
    accountName: text('account_name').notNull(),
    accountDomain: text('account_domain').notNull().default(''),
    stage: text('stage').notNull().default('Discovery'),
    amountUsd: integer('amount_usd').notNull().default(0),
    dealRoomId: text('deal_room_id').references(() => dealRooms.id, { onDelete: 'set null' }),
    heatScore: integer('heat_score').notNull().default(0),
    lastPushedAt: integer('last_pushed_at').notNull(),
  },
  (t) => [uniqueIndex('uq_crm_sync_conn_external').on(t.connectionId, t.externalDealId)],
);

export const gtmAlertRules = sqliteTable('gtm_alert_rules', {
  id: id(),
  name: text('name').notNull(),
  channel: text('channel', { enum: ['slack', 'teams', 'email', 'webhook'] }).notNull(),
  destination: text('destination').notNull(),
  triggerKind: text('trigger_kind', {
    enum: [
      'buying_committee_spike',
      'deal_heat_threshold',
      'nda_signed',
      'installer_download',
      'cfo_brief_export',
      'access_renewal',
    ],
  }).notNull(),
  minHeatScore: integer('min_heat_score').notNull().default(60),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const gtmSignalEvents = sqliteTable(
  'gtm_signal_events',
  {
    id: id(),
    ruleId: text('rule_id').references(() => gtmAlertRules.id, { onDelete: 'set null' }),
    accountDomain: text('account_domain').notNull(),
    signalKind: text('signal_kind').notNull(),
    summary: text('summary').notNull(),
    heatScore: integer('heat_score').notNull().default(0),
    payloadJson: text('payload_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    dispatchedAt: integer('dispatched_at').notNull(),
  },
  (t) => [index('idx_gtm_signal_events_domain').on(t.accountDomain, t.dispatchedAt)],
);

export const dealOutcomes = sqliteTable(
  'deal_outcomes',
  {
    id: id(),
    accountName: text('account_name').notNull(),
    accountDomain: text('account_domain').notNull().default(''),
    status: text('status', { enum: ['open', 'won', 'lost'] }).notNull().default('open'),
    amountUsd: integer('amount_usd').notNull().default(0),
    cycleDays: integer('cycle_days').notNull().default(30),
    videoIdsJson: text('video_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    documentIdsJson: text('document_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    dealRoomId: text('deal_room_id').references(() => dealRooms.id, { onDelete: 'set null' }),
    landingId: text('landing_id').references(() => personalizedLandings.id, { onDelete: 'set null' }),
    closedAt: integer('closed_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_deal_outcomes_status').on(t.status, t.createdAt)],
);

export const accessRenewalRequests = sqliteTable(
  'access_renewal_requests',
  {
    id: id(),
    targetKind: text('target_kind', { enum: ['screening', 'document', 'deal_room'] }).notNull(),
    targetId: text('target_id').notNull(),
    requesterEmail: text('requester_email').notNull(),
    requesterName: text('requester_name').notNull().default(''),
    note: text('note').notNull().default(''),
    status: text('status', { enum: ['pending', 'approved', 'denied'] }).notNull().default('pending'),
    extendedDays: integer('extended_days'),
    reviewedBy: text('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: integer('reviewed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_access_renewal_status').on(t.status, t.createdAt)],
);

// ---------------------------------------------------------------- Wave 4: Content Factory & Living Proof Graph (#5, #6, #26-#33)

export const videoClips = sqliteTable('video_clips', {
  id: id(),
  videoId: text('video_id').references(() => videos.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  aspectRatio: text('aspect_ratio', { enum: ['9:16', '1:1', '16:9'] }).notNull().default('9:16'),
  startMs: integer('start_ms').notNull().default(0),
  endMs: integer('end_ms').notNull().default(30_000),
  captionsVtt: text('captions_vtt').notNull().default(''),
  captionsSrt: text('captions_srt').notNull().default(''),
  hookFormula: text('hook_formula').notNull().default(''),
  linkedinPost: text('linkedin_post').notNull().default(''),
  adCopy: text('ad_copy').notNull().default(''),
  ffmpegCrop: text('ffmpeg_crop').notNull().default(''),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const pressKits = sqliteTable('press_kits', {
  id: id(),
  title: text('title').notNull(),
  customerName: text('customer_name').notNull(),
  industry: text('industry').notNull().default(''),
  briefMarkdown: text('brief_markdown').notNull(),
  carouselSlidesJson: text('carousel_slides_json', { mode: 'json' })
    .$type<Array<{ slide: number; headline: string; body: string }>>()
    .notNull()
    .default(jsonDefault('[]')),
  coldEmailsJson: text('cold_emails_json', { mode: 'json' })
    .$type<Array<{ step: number; subject: string; body: string }>>()
    .notNull()
    .default(jsonDefault('[]')),
  battlecardMarkdown: text('battlecard_markdown').notNull().default(''),
  sourceVideoIdsJson: text('source_video_ids_json', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(jsonDefault('[]')),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const proofClaims = sqliteTable(
  'proof_claims',
  {
    id: id(),
    claimText: text('claim_text').notNull(),
    metricKey: text('metric_key').notNull(),
    metricValue: text('metric_value').notNull(),
    metricUnit: text('metric_unit').notNull().default(''),
    sourceKind: text('source_kind', { enum: ['video', 'fact', 'knowledge', 'call'] })
      .notNull()
      .default('fact'),
    sourceId: text('source_id').notNull().default(''),
    sourceLocator: text('source_locator').notNull().default(''),
    status: text('status', { enum: ['current', 'stale', 'superseded'] })
      .notNull()
      .default('current'),
    supersededById: text('superseded_by_id'),
    verifiedAt: integer('verified_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_proof_claims_metric').on(t.metricKey, t.status)],
);

export const proofLinks = sqliteTable(
  'proof_links',
  {
    id: id(),
    claimId: text('claim_id')
      .notNull()
      .references(() => proofClaims.id, { onDelete: 'cascade' }),
    targetKind: text('target_kind', {
      enum: ['deal_room', 'landing', 'battlecard', 'press_kit', 'rfp_row'],
    }).notNull(),
    targetId: text('target_id').notNull(),
    needsRefresh: integer('needs_refresh', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_proof_links_claim').on(t.claimId, t.needsRefresh)],
);

export const localizedAssets = sqliteTable(
  'localized_assets',
  {
    id: id(),
    sourceKind: text('source_kind', { enum: ['video', 'deal_room', 'press_kit'] }).notNull(),
    sourceId: text('source_id').notNull(),
    locale: text('locale', { enum: ['en', 'fr', 'de', 'es', 'ja'] }).notNull(),
    translatedTitle: text('translated_title').notNull(),
    translatedSummary: text('translated_summary').notNull().default(''),
    captionsVtt: text('captions_vtt').notNull().default(''),
    dubbingManifestJson: text('dubbing_manifest_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_localized_source_locale').on(t.sourceKind, t.sourceId, t.locale)],
);

export const redactionTracks = sqliteTable('redaction_tracks', {
  id: id(),
  videoId: text('video_id').references(() => videos.id, { onDelete: 'set null' }),
  title: text('title').notNull().default(''),
  status: text('status', { enum: ['draft', 'approved', 'applied'] }).notNull().default('draft'),
  blurBoxesJson: text('blur_boxes_json', { mode: 'json' })
    .$type<unknown[]>()
    .notNull()
    .default(jsonDefault('[]')),
  audioBleepsJson: text('audio_bleeps_json', { mode: 'json' })
    .$type<unknown[]>()
    .notNull()
    .default(jsonDefault('[]')),
  ffmpegFilterGraph: text('ffmpeg_filter_graph').notNull().default(''),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const rfpQuestionnaires = sqliteTable('rfp_questionnaires', {
  id: id(),
  title: text('title').notNull(),
  accountName: text('account_name').notNull(),
  framework: text('framework', { enum: ['bant', 'meddic', 'security', 'rfp'] })
    .notNull()
    .default('rfp'),
  totalRows: integer('total_rows').notNull().default(0),
  answeredRows: integer('answered_rows').notNull().default(0),
  redTeamJson: text('red_team_json', { mode: 'json' })
    .$type<Record<string, unknown>>()
    .notNull()
    .default(jsonDefault('{}')),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const rfpRows = sqliteTable(
  'rfp_rows',
  {
    id: id(),
    questionnaireId: text('questionnaire_id')
      .notNull()
      .references(() => rfpQuestionnaires.id, { onDelete: 'cascade' }),
    rowIndex: integer('row_index').notNull(),
    category: text('category').notNull().default('General'),
    question: text('question').notNull(),
    answer: text('answer').notNull().default(''),
    confidence: text('confidence', { enum: ['high', 'medium', 'low'] }).notNull().default('low'),
    citationsJson: text('citations_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    needsReview: integer('needs_review', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_rfp_rows_q').on(t.questionnaireId, t.rowIndex)],
);

export const callIngestJobs = sqliteTable('call_ingest_jobs', {
  id: id(),
  provider: text('provider', { enum: ['gong', 'zoom', 'teams', 'meet', 'manual'] })
    .notNull()
    .default('manual'),
  title: text('title').notNull(),
  accountName: text('account_name').notNull().default(''),
  transcriptText: text('transcript_text').notNull(),
  quotesJson: text('quotes_json', { mode: 'json' })
    .$type<Array<{ speaker: string; quote: string }>>()
    .notNull()
    .default(jsonDefault('[]')),
  objectionsJson: text('objections_json', { mode: 'json' })
    .$type<Array<{ category: string; text: string }>>()
    .notNull()
    .default(jsonDefault('[]')),
  competitorsJson: text('competitors_json', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(jsonDefault('[]')),
  painPointsJson: text('pain_points_json', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(jsonDefault('[]')),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const knowledgeContradictions = sqliteTable(
  'knowledge_contradictions',
  {
    id: id(),
    metricKey: text('metric_key').notNull(),
    claimAId: text('claim_a_id')
      .notNull()
      .references(() => proofClaims.id, { onDelete: 'cascade' }),
    claimBId: text('claim_b_id')
      .notNull()
      .references(() => proofClaims.id, { onDelete: 'cascade' }),
    summary: text('summary').notNull(),
    severity: text('severity', { enum: ['high', 'medium', 'low'] }).notNull().default('medium'),
    status: text('status', { enum: ['open', 'resolved', 'dismissed'] }).notNull().default('open'),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: integer('resolved_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_contradictions_status').on(t.status, t.createdAt)],
);

export const storyReels = sqliteTable(
  'story_reels',
  {
    id: id(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    persona: text('persona').notNull().default(''),
    introText: text('intro_text').notNull().default(''),
    outroText: text('outro_text').notNull().default(''),
    segmentsJson: text('segments_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    totalDurationMs: integer('total_duration_ms').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_story_reels_slug').on(t.slug)],
);

// ---------------------------------------------------------------- Wave 5: Outbound, Viral PLG, Partners & Events (#34-#40)

export const outboundSequences = sqliteTable('outbound_sequences', {
  id: id(),
  name: text('name').notNull(),
  triggerSignal: text('trigger_signal').notNull().default('abm_visit'),
  stepsJson: text('steps_json', { mode: 'json' })
    .$type<Array<{ step: number; delayDays: number; subject: string; body: string }>>()
    .notNull()
    .default(jsonDefault('[]')),
  status: text('status', { enum: ['active', 'paused', 'archived'] }).notNull().default('active'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const outboundEnrollments = sqliteTable(
  'outbound_enrollments',
  {
    id: id(),
    sequenceId: text('sequence_id')
      .notNull()
      .references(() => outboundSequences.id, { onDelete: 'cascade' }),
    prospectEmail: text('prospect_email').notNull(),
    accountName: text('account_name').notNull().default(''),
    currentStep: integer('current_step').notNull().default(1),
    status: text('status', {
      enum: ['active', 'paused_engaged', 'replied', 'unsubscribed', 'completed'],
    })
      .notNull()
      .default('active'),
    dealRoomId: text('deal_room_id').references(() => dealRooms.id, { onDelete: 'set null' }),
    enrolledAt: integer('enrolled_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_outbound_enrollment_seq_email').on(t.sequenceId, t.prospectEmail)],
);

export const sandboxPreviews = sqliteTable(
  'sandbox_previews',
  {
    id: id(),
    slug: text('slug').notNull(),
    prospectEmail: text('prospect_email').notNull().default(''),
    companyName: text('company_name').notNull(),
    sourceUrl: text('source_url').notNull().default(''),
    generatedSpecJson: text('generated_spec_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    viewsCount: integer('views_count').notNull().default(0),
    convertedAt: integer('converted_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_sandbox_previews_slug').on(t.slug)],
);

export const partnerPortals = sqliteTable(
  'partner_portals',
  {
    id: id(),
    slug: text('slug').notNull(),
    partnerName: text('partner_name').notNull(),
    logoUrl: text('logo_url').notNull().default(''),
    accentColor: text('accent_color').notNull().default('#6366f1'),
    coBrandedHeadline: text('co_branded_headline').notNull(),
    welcomeNote: text('welcome_note').notNull().default(''),
    allowedVideoIdsJson: text('allowed_video_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    allowedDocIdsJson: text('allowed_doc_ids_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    dealsRegistered: integer('deals_registered').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_partner_portals_slug').on(t.slug)],
);

export const customerAdvocates = sqliteTable(
  'customer_advocates',
  {
    id: id(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    company: text('company').notNull(),
    industry: text('industry').notNull().default('Enterprise'),
    title: text('title').notNull().default(''),
    quoteText: text('quote_text').notNull().default(''),
    quoteStatus: text('quote_status', { enum: ['pending', 'approved', 'declined'] })
      .notNull()
      .default('pending'),
    approvalToken: text('approval_token').notNull(),
    maxCallsPerQuarter: integer('max_calls_per_quarter').notNull().default(3),
    callsCompleted: integer('calls_completed').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_customer_advocates_token').on(t.approvalToken)],
);

export const eventBooths = sqliteTable(
  'event_booths',
  {
    id: id(),
    slug: text('slug').notNull(),
    eventName: text('event_name').notNull(),
    boothCode: text('booth_code').notNull().default(''),
    headline: text('headline').notNull(),
    followupRoomId: text('followup_room_id').references(() => dealRooms.id, { onDelete: 'set null' }),
    leadMagnetId: text('lead_magnet_id').references(() => gtmLeadMagnets.id, { onDelete: 'set null' }),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_event_booths_slug').on(t.slug)],
);

export const eventCheckins = sqliteTable(
  'event_checkins',
  {
    id: id(),
    boothId: text('booth_id')
      .notNull()
      .references(() => eventBooths.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    name: text('name').notNull().default(''),
    company: text('company').notNull().default(''),
    topicInterest: text('topic_interest').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_event_checkins_booth').on(t.boothId, t.createdAt)],
);

export const bookingLinks = sqliteTable(
  'booking_links',
  {
    id: id(),
    slug: text('slug').notNull(),
    ownerName: text('owner_name').notNull(),
    ownerEmail: text('owner_email').notNull(),
    provider: text('provider', { enum: ['calcom', 'calendly', 'google'] }).notNull().default('calcom'),
    bookingUrl: text('booking_url').notNull(),
    segmentRulesJson: text('segment_rules_json', { mode: 'json' })
      .$type<Record<string, string>>()
      .notNull()
      .default(jsonDefault('{}')),
    roundRobinWeight: integer('round_robin_weight').notNull().default(1),
    bookingsCount: integer('bookings_count').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_booking_links_slug').on(t.slug)],
);

export const executiveBriefs = sqliteTable(
  'executive_briefs',
  {
    id: id(),
    token: text('token').notNull(),
    roomId: text('room_id').references(() => dealRooms.id, { onDelete: 'set null' }),
    accountName: text('account_name').notNull(),
    championName: text('champion_name').notNull().default(''),
    bossTitle: text('boss_title').notNull().default('CFO / VP'),
    headline: text('headline').notNull(),
    roiSummary: text('roi_summary').notNull().default(''),
    securitySummary: text('security_summary').notNull().default(''),
    timelineSummary: text('timeline_summary').notNull().default(''),
    viewsCount: integer('views_count').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_executive_briefs_token').on(t.token)],
);

// ---------------------------------------------------------------- Wave 6: Sales Velocity, Signed Releases, Live Trust Center & Mobile PWA (#41-#45)

export const pricingQuotes = sqliteTable(
  'pricing_quotes',
  {
    id: id(),
    slug: text('slug').notNull(),
    roomId: text('room_id').references(() => dealRooms.id, { onDelete: 'set null' }),
    accountName: text('account_name').notNull(),
    currency: text('currency').notNull().default('USD'),
    lineItemsJson: text('line_items_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    discountPct: real('discount_pct').notNull().default(0),
    subtotalUsd: integer('subtotal_usd').notNull().default(0),
    totalUsd: integer('total_usd').notNull().default(0),
    marginPct: real('margin_pct').notNull().default(80),
    approvalStatus: text('approval_status', {
      enum: ['draft', 'pending_approval', 'approved', 'rejected', 'accepted'],
    })
      .notNull()
      .default('draft'),
    requiresApproval: integer('requires_approval', { mode: 'boolean' }).notNull().default(false),
    approvedBy: text('approved_by').references(() => users.id, { onDelete: 'set null' }),
    acceptedByEmail: text('accepted_by_email'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_pricing_quotes_slug').on(t.slug)],
);

export const releaseChannels = sqliteTable(
  'release_channels',
  {
    id: id(),
    slug: text('slug').notNull(),
    productName: text('product_name').notNull(),
    description: text('description').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_release_channels_slug').on(t.slug)],
);

export const releaseVersions = sqliteTable(
  'release_versions',
  {
    id: id(),
    channelId: text('channel_id')
      .notNull()
      .references(() => releaseChannels.id, { onDelete: 'cascade' }),
    version: text('version').notNull(),
    osTarget: text('os_target', {
      enum: ['macos_arm64', 'macos_x64', 'windows_x64', 'linux_x64', 'firmware'],
    })
      .notNull()
      .default('macos_arm64'),
    filename: text('filename').notNull(),
    sha256: text('sha256').notNull(),
    signatureStatus: text('signature_status', { enum: ['verified', 'unsigned'] })
      .notNull()
      .default('verified'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    changelogMd: text('changelog_md').notNull().default(''),
    documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
    downloadsCount: integer('downloads_count').notNull().default(0),
    publishedAt: integer('published_at').notNull(),
  },
  (t) => [index('idx_release_versions_channel').on(t.channelId, t.publishedAt)],
);

export const trustArtifacts = sqliteTable('trust_artifacts', {
  id: id(),
  category: text('category', {
    enum: ['soc2', 'iso27001', 'gdpr', 'pentest', 'architecture', 'dpa'],
  })
    .notNull()
    .default('soc2'),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  status: text('status', { enum: ['verified', 'in_progress', 'audited'] })
    .notNull()
    .default('verified'),
  ndaRequired: integer('nda_required', { mode: 'boolean' }).notNull().default(false),
  documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
  updatedAt: integer('updated_at').notNull(),
});

export const trustSubprocessors = sqliteTable('trust_subprocessors', {
  id: id(),
  name: text('name').notNull(),
  purpose: text('purpose').notNull(),
  region: text('region').notNull().default('EU'),
  complianceUrl: text('compliance_url').notNull().default(''),
  updatedAt: integer('updated_at').notNull(),
});

export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    id: id(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull().default(''),
    auth: text('auth').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_push_sub_user_endpoint').on(t.userId, t.endpoint)],
);

// ---------------------------------------------------------------- Wave 7: Platform Moat, Ecosystem & Scale (#46-#50)

export const tenants = sqliteTable(
  'tenants',
  {
    id: id(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    plan: text('plan', { enum: ['free', 'growth', 'enterprise'] }).notNull().default('growth'),
    status: text('status', { enum: ['active', 'suspended'] }).notNull().default('active'),
    primaryDomain: text('primary_domain').notNull().default(''),
    brandKitJson: text('brand_kit_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    pdpRulesJson: text('pdp_rules_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_tenants_slug').on(t.slug)],
);

export const tenantDomains = sqliteTable(
  'tenant_domains',
  {
    id: id(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    hostname: text('hostname').notNull(),
    verificationToken: text('verification_token').notNull(),
    dnsStatus: text('dns_status', { enum: ['pending', 'verified', 'active'] })
      .notNull()
      .default('pending'),
    dkimRecord: text('dkim_record').notNull().default(''),
    spfRecord: text('spf_record').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_tenant_domains_hostname').on(t.hostname)],
);

export const platformWebhooks = sqliteTable('platform_webhooks', {
  id: id(),
  name: text('name').notNull(),
  targetUrl: text('target_url').notNull(),
  secretHex: text('secret_hex').notNull(),
  eventsJson: text('events_json', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(jsonDefault('[]')),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: id(),
    webhookId: text('webhook_id')
      .notNull()
      .references(() => platformWebhooks.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    payloadJson: text('payload_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    signatureHeader: text('signature_header').notNull().default(''),
    attemptCount: integer('attempt_count').notNull().default(1),
    status: text('status', { enum: ['delivered', 'retrying', 'dead_letter'] })
      .notNull()
      .default('delivered'),
    responseStatus: integer('response_status').notNull().default(200),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_webhook_deliveries_hook').on(t.webhookId, t.createdAt)],
);

export const fileScans = sqliteTable(
  'file_scans',
  {
    id: id(),
    documentId: text('document_id').references(() => documents.id, { onDelete: 'set null' }),
    filename: text('filename').notNull(),
    sha256: text('sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    verdict: text('verdict', { enum: ['clean', 'suspicious', 'quarantined'] })
      .notNull()
      .default('clean'),
    yaraMatchesJson: text('yara_matches_json', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(jsonDefault('[]')),
    codeSignature: text('code_signature').notNull().default('unknown'),
    scannerEngine: text('scanner_engine').notNull().default('elephant-yara-v1'),
    scannedAt: integer('scanned_at').notNull(),
  },
  (t) => [index('idx_file_scans_doc').on(t.documentId, t.scannedAt)],
);

export const tenantPlans = sqliteTable(
  'tenant_plans',
  {
    id: id(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    tier: text('tier', { enum: ['free', 'growth', 'enterprise'] }).notNull().default('growth'),
    seatLimit: integer('seat_limit').notNull().default(25),
    storageGbLimit: integer('storage_gb_limit').notNull().default(250),
    roomsLimit: integer('rooms_limit').notNull().default(100),
    stripeCustomerId: text('stripe_customer_id').notNull().default(''),
    stripeStatus: text('stripe_status').notNull().default('active'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('uq_tenant_plans_tenant').on(t.tenantId)],
);

export const lifecyclePolicies = sqliteTable('lifecycle_policies', {
  id: id(),
  name: text('name').notNull(),
  targetKind: text('target_kind', { enum: ['documents', 'deal_rooms', 'videos'] })
    .notNull()
    .default('documents'),
  archiveAfterDays: integer('archive_after_days').notNull().default(90),
  deleteAfterDays: integer('delete_after_days').notNull().default(365),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastRunAt: integer('last_run_at'),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const studioTemplates = sqliteTable(
  'studio_templates',
  {
    id: id(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    category: text('category', {
      enum: ['enterprise_rfp', 'saas_trial', 'executive_qbr', 'abm_microsite'],
    })
      .notNull()
      .default('enterprise_rfp'),
    description: text('description').notNull().default(''),
    blocksJson: text('blocks_json', { mode: 'json' })
      .$type<unknown[]>()
      .notNull()
      .default(jsonDefault('[]')),
    installsCount: integer('installs_count').notNull().default(0),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('uq_studio_templates_slug').on(t.slug)],
);

export const studioComments = sqliteTable(
  'studio_comments',
  {
    id: id(),
    targetKind: text('target_kind').notNull().default('deal_room'),
    targetId: text('target_id').notNull(),
    blockId: text('block_id').notNull().default('hero'),
    authorEmail: text('author_email').notNull(),
    body: text('body').notNull(),
    resolved: integer('resolved', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_studio_comments_target').on(t.targetKind, t.targetId, t.createdAt)],
);

export const studioVersions = sqliteTable(
  'studio_versions',
  {
    id: id(),
    targetKind: text('target_kind').notNull().default('deal_room'),
    targetId: text('target_id').notNull(),
    versionNumber: integer('version_number').notNull().default(1),
    snapshotJson: text('snapshot_json', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull()
      .default(jsonDefault('{}')),
    summary: text('summary').notNull().default(''),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_studio_versions_target').on(t.targetKind, t.targetId, t.versionNumber)],
);


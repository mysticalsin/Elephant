import { AppError, enforceOtpVerifyLimit } from '@vision/core';
import type {
  ActivityRecord,
  BookingRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  OutboxMessageRecord,
  SchedulingPoolRecord,
} from '@vision/gtm-contract';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import { isFeatureEnabled } from '../gtm-embedded/governance.js';
import {
  acquireSlotHold,
  buildCalendarLinks,
  buildIcsInvite,
  checkSlotConflict,
  computeBufferedAvailableSlots,
  loadActiveSlotHolds,
  loadPoolRules,
  mintBookingManageToken,
  releaseSlotHold,
  selectWeightedRoundRobinHost,
  verifyBookingManageToken,
} from '../gtm-embedded/scheduling-engine.js';
import { seedTenantWorkspace, upgradeTenantWorkspaceV1ToV2 } from '../gtm-embedded/seed.js';
import {
  appendAudit,
  ensureInitialized,
  extractD1Client,
  getRecord,
  listRecords,
  listRecordsWithMeta,
  newPrefixedId,
  nowIso,
  putRecord,
  randomChars,
  randomHex,
} from '../gtm-embedded/store.js';
import type { AppEnv } from '../types.js';
import { parseJson } from '../validate.js';

const DEFAULT_TENANT_ID = 'local';
const VIDEO_PROVIDERS = ['google_meet', 'microsoft_teams', 'zoom'] as const;
type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

const MEET_ALPHABET = 'abcdefghijklmnopqrstuvwxyz';
const ZOOM_DIGITS = '0123456789';
const ZOOM_PWD_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

const CONSUMER_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
]);

const IsoTimestampField = z
  .string()
  .trim()
  .refine((val) => Number.isFinite(Date.parse(val)), 'must be a valid ISO timestamp');

const PublicBookingBody = z.object({
  attendee_name: z.string().trim().min(1, 'Name is required').max(160),
  attendee_email: z.string().trim().email('Valid email address is required').max(254),
  start_at: IsoTimestampField,
  timezone: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(1000).optional(),
  video_provider: z.enum(VIDEO_PROVIDERS).optional(),
  hold_token: z.string().trim().min(4).max(128).optional(),
});

const SlotHoldBody = z.object({
  start_at: IsoTimestampField,
  holder_token: z.string().trim().min(4).max(128).optional(),
});

const RescheduleBookingBody = z
  .object({
    manage_token: z.string().trim().min(16, 'Manage token is required').max(2048),
    new_start_at: IsoTimestampField.optional(),
    start_at: IsoTimestampField.optional(),
    timezone: z.string().trim().min(1).max(80).optional(),
    hold_token: z.string().trim().min(4).max(128).optional(),
  })
  .refine((data) => Boolean(data.new_start_at ?? data.start_at), {
    message: 'new_start_at is required',
  });

const CancelBookingBody = z.object({
  manage_token: z.string().trim().min(16, 'Manage token is required').max(2048),
  reason: z.string().trim().max(500).optional(),
});

const KNOWN_PUBLIC_HOST_NAMES: Readonly<Record<string, string>> = {
  'tony.walteur': 'Tony Walteur',
  'vincent.maquis': 'Vincent Maquis',
  yanezsondagur: 'Yanez Sondagur',
  'yanez.sondagur': 'Yanez Sondagur',
};

/** Converts an internal host identifier or email into a public-safe display name (never exposes email or domain). */
export function formatPublicHostDisplayName(raw: string): string {
  const localPart = (raw.trim().split('@')[0] ?? '').trim();
  const canonical = localPart.toLowerCase();
  if (canonical && KNOWN_PUBLIC_HOST_NAMES[canonical]) {
    return KNOWN_PUBLIC_HOST_NAMES[canonical]!;
  }
  const words = localPart
    .split(/[._-]+/)
    .map((w) => w.replace(/[^a-zA-Z]/g, '').trim())
    .filter(Boolean)
    .map((w) => `${w.charAt(0).toUpperCase()}${w.slice(1).toLowerCase()}`);
  return words.length > 0 ? words.join(' ') : 'Elephant Host';
}

function generateVideoConferenceUrl(provider: VideoProvider): string {
  if (provider === 'microsoft_teams') {
    const meetingToken = randomHex(16);
    return `https://teams.microsoft.com/l/meetup-join/19%3ameeting_${meetingToken}%40thread.v2/0?context=%7B%22Tid%22%3A%22elephant-gtm%22%7D`;
  }
  if (provider === 'zoom') {
    const meetingId = randomChars(ZOOM_DIGITS, 11);
    const pwd = randomChars(ZOOM_PWD_ALPHABET, 12);
    return `https://zoom.us/j/${meetingId}?pwd=${pwd}`;
  }
  const p1 = randomChars(MEET_ALPHABET, 3);
  const p2 = randomChars(MEET_ALPHABET, 4);
  const p3 = randomChars(MEET_ALPHABET, 3);
  return `https://meet.google.com/${p1}-${p2}-${p3}`;
}

function buildPublicDetailsText(hostDisplayName: string, videoUrl: string, notes?: string): string {
  return [
    `Hosted by ${hostDisplayName} via Elephant Founders Scheduling.`,
    `Video link: ${videoUrl}`,
    notes ? `Notes: ${notes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildPublicIcsUrl(slug: string, bookingId: string, manageToken: string): string {
  return `/api/public/book/${encodeURIComponent(slug)}/bookings/${encodeURIComponent(bookingId)}/invite.ics?token=${encodeURIComponent(manageToken)}`;
}

/**
 * Public Elephant booking routes backed by ElephantStore SQLite + Booking Engine v2:
 * - `GET /api/public/book/:slug`: public-safe pool details, host display names (zero PII),
 *   supported video providers, and buffered multi-day weekday UTC slots.
 * - `POST /api/public/book/:slug/hold`: acquires a 5-minute temporary slot reservation lock.
 * - `POST /api/public/book/:slug` & `POST /api/public/book/:slug/bookings`: rate-limited booking creation
 *   with IntervalTree conflict/buffer checks, weighted calibrated round-robin host assignment,
 *   video link synthesis, CRM contact/deal sync (`meeting_booked`), audit entry, Web Crypto HMAC
 *   `manage_token`, RFC 5545 `.ics` + `ics_url`, and Google/Outlook `calendar_links`.
 * - `GET /api/public/book/:slug/bookings/:id/invite.ics`: downloads the RFC 5545 `.ics` calendar invite.
 * - `POST /api/public/book/:slug/bookings/:id/reschedule`: self-serve reschedule verified by `manage_token`
 *   with a minimum 2-hour reschedule notice guard.
 * - `POST /api/public/book/:slug/bookings/:id/cancel`: self-serve cancellation verified by `manage_token`.
 */
export function publicBookingRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  async function initEmbeddedStore(): Promise<{
    d1: D1Database;
    tenantId: string;
    nowMs: number;
    nowStr: string;
  }> {
    if (deps.gtmV2Proxy?.embedded !== true) {
      throw new AppError('unavailable', 'gtm_core_unconfigured');
    }
    const d1 = extractD1Client(deps.db);
    const tenantId = deps.gtmV2Proxy.tenantId?.trim() || DEFAULT_TENANT_ID;
    const nowMs = deps.clock.now();
    const nowStr = nowIso(nowMs);
    await ensureInitialized(
      d1,
      tenantId,
      () => seedTenantWorkspace(d1, tenantId, nowMs, deps.config.appOrigin),
      () => upgradeTenantWorkspaceV1ToV2(d1, tenantId, nowMs, deps.config.appOrigin),
    );
    return { d1, tenantId, nowMs, nowStr };
  }

  function bookingSigningSecret(): string {
    return deps.config.secrets.shareLinkKey;
  }

  app.get('/api/public/book/:slug', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const { d1, tenantId, nowMs } = await initEmbeddedStore();
    const slug = (c.req.param('slug') ?? '').trim().toLowerCase();
    if (!slug) throw new AppError('not_found', 'Booking page not found');

    const [pools, bookings] = await Promise.all([
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      listRecords<BookingRecord>(d1, tenantId, 'bookings'),
    ]);

    const pool = pools.find((p) => p.slug.trim().toLowerCase() === slug);
    if (!pool) throw new AppError('not_found', 'Booking page not found');

    const [rules, activeHolds] = await Promise.all([
      loadPoolRules(d1, tenantId, pool.id),
      loadActiveSlotHolds(d1, tenantId, pool.id, nowMs),
    ]);

    const members = Array.isArray(pool.member_user_ids_json)
      ? (pool.member_user_ids_json as unknown[]).filter((m): m is string => typeof m === 'string')
      : [];
    const poolBookings = bookings.filter((b) => b.pool_id === pool.id);
    const durationMinutes = pool.duration_minutes > 0 ? pool.duration_minutes : 30;
    const ignoreHoldToken = c.req.query('hold_token')?.trim() || undefined;
    const slots = computeBufferedAvailableSlots({
      nowMs,
      durationMinutes,
      bookings: poolBookings,
      holds: activeHolds,
      rules,
      maxBusinessDays: 5,
      slotsPerDay: 6,
      ignoreHoldToken,
    });

    return c.json({
      slug: pool.slug,
      name: pool.name,
      duration_minutes: durationMinutes,
      timezone: 'UTC',
      hosts: members.map((m) => {
        const displayName = formatPublicHostDisplayName(m);
        return { display_name: displayName, name: displayName };
      }),
      video_providers: [...VIDEO_PROVIDERS],
      rules: {
        buffer_before_min: rules.buffer_before_min,
        buffer_after_min: rules.buffer_after_min,
        min_notice_min: rules.min_notice_min,
        daily_booking_cap: rules.daily_booking_cap,
        hold_ttl_seconds: Math.round(rules.hold_ttl_ms / 1000),
      },
      slots,
    });
  });

  app.post('/api/public/book/:slug/hold', async (c) => {
    c.header('Cache-Control', 'no-store');
    await enforceOtpVerifyLimit(deps.rateLimiter, {
      scope: 'viewer',
      ip: c.req.header('CF-Connecting-IP'),
    });

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const { d1, tenantId, nowMs } = await initEmbeddedStore();
    if (!(await isFeatureEnabled(d1, tenantId, 'public_booking'))) {
      return c.json(
        {
          code: 'feature_disabled',
          error: 'Public booking is temporarily disabled by an administrator.',
        },
        503,
      );
    }

    const body = await parseJson(c, SlotHoldBody);
    const slug = (c.req.param('slug') ?? '').trim().toLowerCase();
    const [pools, bookings] = await Promise.all([
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      listRecords<BookingRecord>(d1, tenantId, 'bookings'),
    ]);

    const pool = pools.find((p) => p.slug.trim().toLowerCase() === slug);
    if (!pool) throw new AppError('not_found', 'Booking page not found');

    const rules = await loadPoolRules(d1, tenantId, pool.id);
    const durationMinutes = pool.duration_minutes > 0 ? pool.duration_minutes : 30;
    const startMs = Date.parse(body.start_at);
    if (!Number.isFinite(startMs)) {
      throw new AppError('validation', 'start_at must be a valid upcoming ISO timestamp');
    }
    const endMs = startMs + durationMinutes * 60_000;

    const holdRes = await acquireSlotHold({
      d1,
      tenantId,
      pool,
      startMs,
      endMs,
      nowMs,
      bookings,
      rules,
      holderToken: body.holder_token,
    });

    if (!holdRes.ok) {
      if (holdRes.status === 'min_notice') {
        throw new AppError('validation', holdRes.reason);
      }
      throw new AppError('conflict', holdRes.reason);
    }

    return c.json(
      {
        hold_id: holdRes.hold.id,
        hold_token: holdRes.hold.holder_token,
        start_at: holdRes.hold.start_at,
        end_at: holdRes.hold.end_at,
        expires_at: holdRes.hold.expires_at,
        expires_in_seconds: holdRes.expires_in_seconds,
      },
      201,
    );
  });

  async function handleCreateBooking(c: Context<AppEnv>): Promise<Response> {
    c.header('Cache-Control', 'no-store');
    await enforceOtpVerifyLimit(deps.rateLimiter, {
      scope: 'viewer',
      ip: c.req.header('CF-Connecting-IP'),
    });

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const { d1, tenantId, nowMs, nowStr } = await initEmbeddedStore();
    if (!(await isFeatureEnabled(d1, tenantId, 'public_booking'))) {
      return c.json(
        {
          code: 'feature_disabled',
          error: 'Public booking is temporarily disabled by an administrator.',
        },
        503,
      );
    }

    const body = await parseJson(c, PublicBookingBody);

    const slug = (c.req.param('slug') ?? '').trim().toLowerCase();
    const [pools, bookingRows, contacts, companies, deals, outbox] = await Promise.all([
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      listRecordsWithMeta<BookingRecord>(d1, tenantId, 'bookings'),
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<CompanyRecord>(d1, tenantId, 'companies'),
      listRecords<DealRecord>(d1, tenantId, 'deals'),
      listRecords<OutboxMessageRecord>(d1, tenantId, 'outbox'),
    ]);

    const pool = pools.find((p) => p.slug.trim().toLowerCase() === slug);
    if (!pool) throw new AppError('not_found', 'Booking page not found');

    const [rules, activeHolds] = await Promise.all([
      loadPoolRules(d1, tenantId, pool.id),
      loadActiveSlotHolds(d1, tenantId, pool.id, nowMs),
    ]);

    const durationMinutes = pool.duration_minutes > 0 ? pool.duration_minutes : 30;
    const startMs = Date.parse(body.start_at);
    if (!Number.isFinite(startMs) || startMs <= nowMs - 60_000) {
      throw new AppError('validation', 'start_at must be a valid upcoming ISO timestamp');
    }
    const endMs = startMs + durationMinutes * 60_000;
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();

    const allBookings = bookingRows.map((row) => row.data);
    const poolBookings = allBookings.filter((b) => b.pool_id === pool.id);
    const conflict = checkSlotConflict({
      startMs,
      endMs,
      nowMs,
      bookings: poolBookings,
      holds: activeHolds,
      rules,
      ignoreHoldToken: body.hold_token,
    });
    if (!conflict.available) {
      if (conflict.status === 'min_notice') {
        throw new AppError('validation', conflict.reason);
      }
      throw new AppError(
        'conflict',
        conflict.status === 'booked'
          ? 'Selected time slot is already booked. Please choose another.'
          : conflict.reason,
      );
    }

    // Weighted & calibrated 7-day round-robin host selection (non-sample live bookings determine balance)
    const members = Array.isArray(pool.member_user_ids_json)
      ? (pool.member_user_ids_json as unknown[]).filter((m): m is string => typeof m === 'string')
      : [];
    const livePoolBookings = bookingRows
      .filter((row) => !row.isSample && row.data.pool_id === pool.id)
      .map((row) => row.data);

    let hostUserId = 'founders@elephant-gtm.io';
    if (members.length > 0) {
      const selected = selectWeightedRoundRobinHost({
        hosts: members.map((userId) => ({ user_id: userId, weight: 100 })),
        bookings: livePoolBookings,
        nowMs,
        slotStartMs: startMs,
        slotEndMs: endMs,
        fallbackCursor: pool.round_robin_cursor,
        windowDays: 7,
      });
      if (!selected) {
        throw new AppError('conflict', 'All hosts in this pool are currently out of office.');
      }
      hostUserId = selected.hostUserId;
      await putRecord(
        d1,
        tenantId,
        'scheduling_pools',
        pool.id,
        { ...pool, round_robin_cursor: selected.nextCursor },
        { isSample: false, createdAt: pool.created_at, updatedAt: nowStr },
      );
    }

    const attendeeEmail = body.attendee_email.trim().toLowerCase();
    const attendeeName = body.attendee_name.trim();
    const timezone = body.timezone?.trim() || 'UTC';
    const notes = body.notes?.trim() || '';
    const videoProvider: VideoProvider = body.video_provider ?? 'google_meet';
    const videoUrl = generateVideoConferenceUrl(videoProvider);

    // Link or create CRM contact
    let contact = contacts.find(
      (ct) => !ct.hidden && ct.primary_email?.trim().toLowerCase() === attendeeEmail,
    );
    let companyId: string | null = contact?.company_id ?? null;

    if (contact) {
      const nextStage =
        contact.stage === 'new' || contact.stage === 'talking' ? 'meeting_booked' : contact.stage;
      contact = {
        ...contact,
        stage: nextStage,
        timezone: body.timezone ? timezone : contact.timezone,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'contacts', contact.id, contact, {
        createdAt: contact.created_at,
        updatedAt: nowStr,
      });
    } else {
      const emailDomain = attendeeEmail.split('@')[1]?.trim().toLowerCase() ?? '';
      if (emailDomain && !CONSUMER_EMAIL_DOMAINS.has(emailDomain)) {
        const matchedCompany = companies.find(
          (co) => !co.hidden && (co.primary_domain ?? '').trim().toLowerCase() === emailDomain,
        );
        companyId = matchedCompany?.id ?? null;
      }
      const newContact: ContactRecord = {
        id: newPrefixedId('ct'),
        tenant_id: tenantId,
        company_id: companyId,
        full_name: attendeeName,
        title: 'Inbound Prospect',
        primary_email: attendeeEmail,
        email_status: 'verified',
        linkedin_url: null,
        linkedin_slug: null,
        country_code: 'US',
        timezone,
        stage: 'meeting_booked',
        fit_score: 75,
        fit_breakdown_json: null,
        last_contacted_at: null,
        last_replied_at: nowStr,
        hidden: false,
        custom_props: { booking_source: `public_book:${pool.slug}` },
        created_at: nowStr,
        updated_at: nowStr,
      };
      await putRecord(d1, tenantId, 'contacts', newContact.id, newContact, {
        isSample: false,
        createdAt: nowStr,
      });
      contact = newContact;
    }

    // Advance any active deal for this contact (or company) to meeting_booked
    const activeContactDeals = deals.filter(
      (d) =>
        d.stage !== 'won' &&
        d.stage !== 'lost' &&
        (d.primary_contact_id === contact.id || (companyId !== null && d.company_id === companyId)),
    );
    let linkedDealId: string | null = null;
    for (const deal of activeContactDeals) {
      if (!linkedDealId) linkedDealId = deal.id;
      if (deal.stage !== 'meeting_booked') {
        await putRecord(
          d1,
          tenantId,
          'deals',
          deal.id,
          {
            ...deal,
            stage: 'meeting_booked',
            revision: deal.revision + 1,
            updated_at: nowStr,
          },
          { createdAt: deal.created_at, updatedAt: nowStr },
        );
      }
    }

    // Cancel pending automated follow-ups once a meeting is booked
    for (const msg of outbox) {
      if (msg.status !== 'needs_approval' && msg.status !== 'approved' && msg.status !== 'queued') {
        continue;
      }
      if (
        msg.contact_id === contact.id ||
        msg.recipient_canonical.trim().toLowerCase() === attendeeEmail
      ) {
        await putRecord(
          d1,
          tenantId,
          'outbox',
          msg.id,
          { ...msg, status: 'cancelled', error_detail: 'meeting_booked' },
          { createdAt: msg.created_at, updatedAt: nowStr },
        );
      }
    }

    const bookingId = newPrefixedId('bk');
    const title = `${pool.name} with ${attendeeName}`;
    const bookingRecord: BookingRecord = {
      id: bookingId,
      tenant_id: tenantId,
      pool_id: pool.id,
      contact_id: contact.id,
      company_id: companyId,
      deal_id: linkedDealId,
      external_uid: `elephant_pub_${bookingId}`,
      title,
      attendee_name: attendeeName,
      attendee_email: attendeeEmail,
      host_user_id: hostUserId,
      start_time: startIso,
      end_time: endIso,
      status: 'confirmed',
      video_url: videoUrl,
      created_at: nowStr,
      updated_at: nowStr,
    };
    await putRecord(d1, tenantId, 'bookings', bookingId, bookingRecord, {
      isSample: false,
      createdAt: nowStr,
    });

    if (body.hold_token) {
      await releaseSlotHold({
        d1,
        tenantId,
        poolId: pool.id,
        holderToken: body.hold_token,
        nowMs,
      });
    }

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      d1,
      tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: tenantId,
        company_id: companyId,
        contact_id: contact.id,
        deal_id: linkedDealId,
        actor_id: hostUserId,
        kind: 'meeting_booked',
        channel: 'scheduling',
        summary: `Public booking confirmed: "${title}" (${videoProvider}) with ${attendeeName}.`,
        metadata_json: {
          booking_id: bookingId,
          pool_slug: pool.slug,
          video_provider: videoProvider,
          video_url: videoUrl,
          timezone,
          notes,
        },
        occurred_at: nowStr,
      },
      { isSample: false, createdAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'scheduling.public_booking_created',
      actorId: attendeeEmail,
      principalKind: 'public',
      entityType: 'booking',
      entityId: bookingId,
      payload: {
        pool_slug: pool.slug,
        contact_id: contact.id,
        deal_id: linkedDealId,
        video_provider: videoProvider,
      },
      createdAt: nowStr,
    });

    const hostDisplayName = formatPublicHostDisplayName(hostUserId);
    const details = buildPublicDetailsText(hostDisplayName, videoUrl, notes);
    const manageToken = await mintBookingManageToken({
      bookingId,
      poolSlug: pool.slug,
      attendeeEmail,
      nowMs,
      signingSecret: bookingSigningSecret(),
    });
    const icsUrl = buildPublicIcsUrl(pool.slug, bookingId, manageToken);

    const ics = buildIcsInvite({
      uid: bookingId,
      dtStampIso: nowStr,
      startIso,
      endIso,
      summary: title,
      description: details,
      location: videoUrl,
    });
    const calendarLinks = buildCalendarLinks({
      title,
      startIso,
      endIso,
      details,
      location: videoUrl,
    });

    return c.json(
      {
        host_name: hostDisplayName,
        booking: {
          id: bookingRecord.id,
          pool_id: bookingRecord.pool_id,
          contact_id: bookingRecord.contact_id,
          company_id: bookingRecord.company_id,
          deal_id: bookingRecord.deal_id,
          title: bookingRecord.title,
          attendee_name: bookingRecord.attendee_name,
          attendee_email: bookingRecord.attendee_email,
          host_display_name: hostDisplayName,
          start_time: bookingRecord.start_time,
          end_time: bookingRecord.end_time,
          status: bookingRecord.status,
          video_url: bookingRecord.video_url,
          video_provider: videoProvider,
          timezone,
          created_at: bookingRecord.created_at,
          updated_at: bookingRecord.updated_at,
        },
        manage_token: manageToken,
        ics_url: icsUrl,
        ics,
        calendar_links: {
          google: calendarLinks.google,
          outlook: calendarLinks.outlook,
        },
        google_calendar_url: calendarLinks.googleCalendarUrl,
        outlook_calendar_url: calendarLinks.outlookCalendarUrl,
      },
      201,
    );
  }

  app.post('/api/public/book/:slug', handleCreateBooking);
  app.post('/api/public/book/:slug/bookings', handleCreateBooking);

  app.get('/api/public/book/:slug/bookings/:id/invite.ics', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const { d1, tenantId, nowMs, nowStr } = await initEmbeddedStore();
    const slug = (c.req.param('slug') ?? '').trim().toLowerCase();
    const bookingId = (c.req.param('id') ?? '').trim();
    if (!slug || !bookingId) throw new AppError('not_found', 'Booking invite not found');

    const [pools, booking] = await Promise.all([
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      getRecord<BookingRecord>(d1, tenantId, 'bookings', bookingId),
    ]);

    const pool = pools.find((p) => p.slug.trim().toLowerCase() === slug);
    if (!pool || !booking || booking.pool_id !== pool.id) {
      throw new AppError('not_found', 'Booking invite not found');
    }

    const suppliedToken =
      c.req.query('token')?.trim() || c.req.header('X-Booking-Manage-Token')?.trim() || '';
    if (suppliedToken) {
      const verified = await verifyBookingManageToken({
        token: suppliedToken,
        signingSecret: bookingSigningSecret(),
        nowMs,
        expectedBookingId: booking.id,
        expectedPoolSlug: pool.slug,
      });
      if (!verified.valid) {
        throw new AppError('unauthenticated', verified.reason);
      }
    }

    const hostDisplayName = formatPublicHostDisplayName(booking.host_user_id);
    const details = buildPublicDetailsText(hostDisplayName, booking.video_url);
    const isCancelled = booking.status === 'cancelled';
    const ics = buildIcsInvite({
      uid: booking.id,
      dtStampIso: nowStr,
      startIso: booking.start_time,
      endIso: booking.end_time,
      summary: booking.title,
      description: details,
      location: booking.video_url,
      method: isCancelled ? 'CANCEL' : 'REQUEST',
      status: isCancelled ? 'CANCELLED' : 'CONFIRMED',
      sequence: booking.updated_at !== booking.created_at ? 1 : 0,
    });

    const safeSlug = pool.slug.replace(/[^a-z0-9_-]/gi, '-') || 'elephant-meeting';
    return new Response(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="elephant-${safeSlug}.ics"`,
        'Cache-Control': 'no-store',
      },
    });
  });

  app.post('/api/public/book/:slug/bookings/:id/reschedule', async (c) => {
    c.header('Cache-Control', 'no-store');
    await enforceOtpVerifyLimit(deps.rateLimiter, {
      scope: 'viewer',
      ip: c.req.header('CF-Connecting-IP'),
    });

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const { d1, tenantId, nowMs, nowStr } = await initEmbeddedStore();
    const body = await parseJson(c, RescheduleBookingBody);
    const slug = (c.req.param('slug') ?? '').trim().toLowerCase();
    const bookingId = (c.req.param('id') ?? '').trim();

    const [pools, booking, bookings] = await Promise.all([
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      getRecord<BookingRecord>(d1, tenantId, 'bookings', bookingId),
      listRecords<BookingRecord>(d1, tenantId, 'bookings'),
    ]);

    const pool = pools.find((p) => p.slug.trim().toLowerCase() === slug);
    if (!pool || !booking || booking.pool_id !== pool.id) {
      throw new AppError('not_found', 'Booking not found');
    }

    const verified = await verifyBookingManageToken({
      token: body.manage_token,
      signingSecret: bookingSigningSecret(),
      nowMs,
      expectedBookingId: booking.id,
      expectedPoolSlug: pool.slug,
    });
    if (!verified.valid) {
      throw new AppError('unauthenticated', verified.reason);
    }

    if (booking.status === 'cancelled') {
      throw new AppError('conflict', 'Cancelled bookings cannot be rescheduled.');
    }

    const [rules, activeHolds] = await Promise.all([
      loadPoolRules(d1, tenantId, pool.id),
      loadActiveSlotHolds(d1, tenantId, pool.id, nowMs),
    ]);

    // Minimum 2-hour reschedule notice guard on the existing booking start time
    const existingStartMs = Date.parse(booking.start_time);
    const rescheduleGuardMs = rules.reschedule_min_notice_min * 60_000;
    if (Number.isFinite(existingStartMs) && existingStartMs - nowMs < rescheduleGuardMs) {
      throw new AppError(
        'validation',
        `Bookings cannot be rescheduled within ${Math.round(rules.reschedule_min_notice_min / 60)} hours of the scheduled start time.`,
      );
    }

    const requestedStart = body.new_start_at ?? body.start_at ?? '';
    const newStartMs = Date.parse(requestedStart);
    if (!Number.isFinite(newStartMs)) {
      throw new AppError('validation', 'new_start_at must be a valid upcoming ISO timestamp');
    }

    const durationMinutes = pool.duration_minutes > 0 ? pool.duration_minutes : 30;
    const newEndMs = newStartMs + durationMinutes * 60_000;
    const newStartIso = new Date(newStartMs).toISOString();
    const newEndIso = new Date(newEndMs).toISOString();

    const poolBookings = bookings.filter((b) => b.pool_id === pool.id);
    const conflict = checkSlotConflict({
      startMs: newStartMs,
      endMs: newEndMs,
      nowMs,
      bookings: poolBookings,
      holds: activeHolds,
      rules,
      ignoreBookingId: booking.id,
      ignoreHoldToken: body.hold_token,
    });
    if (!conflict.available) {
      if (conflict.status === 'min_notice') {
        throw new AppError('validation', conflict.reason);
      }
      throw new AppError('conflict', conflict.reason);
    }

    const previousStart = booking.start_time;
    const updatedBooking: BookingRecord = {
      ...booking,
      start_time: newStartIso,
      end_time: newEndIso,
      status: 'confirmed',
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'bookings', booking.id, updatedBooking, {
      isSample: false,
      createdAt: booking.created_at,
      updatedAt: nowStr,
    });

    if (body.hold_token) {
      await releaseSlotHold({
        d1,
        tenantId,
        poolId: pool.id,
        holderToken: body.hold_token,
        nowMs,
      });
    }

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      d1,
      tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: tenantId,
        company_id: booking.company_id ?? null,
        contact_id: booking.contact_id ?? null,
        deal_id: booking.deal_id ?? null,
        actor_id: booking.host_user_id,
        kind: 'meeting_rescheduled',
        channel: 'scheduling',
        summary: `Guest rescheduled "${booking.title}" from ${previousStart} to ${newStartIso}.`,
        metadata_json: {
          booking_id: booking.id,
          pool_slug: pool.slug,
          previous_start_time: previousStart,
          new_start_time: newStartIso,
          timezone: body.timezone ?? 'UTC',
        },
        occurred_at: nowStr,
      },
      { isSample: false, createdAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'scheduling.public_booking_rescheduled',
      actorId: booking.attendee_email,
      principalKind: 'public',
      entityType: 'booking',
      entityId: booking.id,
      payload: {
        pool_slug: pool.slug,
        previous_start_time: previousStart,
        new_start_time: newStartIso,
      },
      createdAt: nowStr,
    });

    const hostDisplayName = formatPublicHostDisplayName(booking.host_user_id);
    const details = buildPublicDetailsText(hostDisplayName, booking.video_url);
    const icsUrl = buildPublicIcsUrl(pool.slug, booking.id, body.manage_token);
    const ics = buildIcsInvite({
      uid: booking.id,
      dtStampIso: nowStr,
      startIso: newStartIso,
      endIso: newEndIso,
      summary: booking.title,
      description: details,
      location: booking.video_url,
      sequence: 1,
    });
    const calendarLinks = buildCalendarLinks({
      title: booking.title,
      startIso: newStartIso,
      endIso: newEndIso,
      details,
      location: booking.video_url,
    });

    return c.json({
      ok: true,
      host_name: hostDisplayName,
      booking: {
        id: updatedBooking.id,
        pool_id: updatedBooking.pool_id,
        contact_id: updatedBooking.contact_id,
        company_id: updatedBooking.company_id,
        deal_id: updatedBooking.deal_id,
        title: updatedBooking.title,
        attendee_name: updatedBooking.attendee_name,
        attendee_email: updatedBooking.attendee_email,
        host_display_name: hostDisplayName,
        start_time: updatedBooking.start_time,
        end_time: updatedBooking.end_time,
        status: updatedBooking.status,
        video_url: updatedBooking.video_url,
        timezone: body.timezone ?? 'UTC',
        created_at: updatedBooking.created_at,
        updated_at: updatedBooking.updated_at,
      },
      manage_token: body.manage_token,
      ics_url: icsUrl,
      ics,
      calendar_links: {
        google: calendarLinks.google,
        outlook: calendarLinks.outlook,
      },
      google_calendar_url: calendarLinks.googleCalendarUrl,
      outlook_calendar_url: calendarLinks.outlookCalendarUrl,
    });
  });

  app.post('/api/public/book/:slug/bookings/:id/cancel', async (c) => {
    c.header('Cache-Control', 'no-store');
    await enforceOtpVerifyLimit(deps.rateLimiter, {
      scope: 'viewer',
      ip: c.req.header('CF-Connecting-IP'),
    });

    if (deps.gtmV2Proxy?.embedded !== true) {
      return c.json({ error: 'gtm_core_unconfigured' }, 503);
    }

    const { d1, tenantId, nowMs, nowStr } = await initEmbeddedStore();
    const body = await parseJson(c, CancelBookingBody);
    const slug = (c.req.param('slug') ?? '').trim().toLowerCase();
    const bookingId = (c.req.param('id') ?? '').trim();

    const [pools, booking] = await Promise.all([
      listRecords<SchedulingPoolRecord>(d1, tenantId, 'scheduling_pools'),
      getRecord<BookingRecord>(d1, tenantId, 'bookings', bookingId),
    ]);

    const pool = pools.find((p) => p.slug.trim().toLowerCase() === slug);
    if (!pool || !booking || booking.pool_id !== pool.id) {
      throw new AppError('not_found', 'Booking not found');
    }

    const verified = await verifyBookingManageToken({
      token: body.manage_token,
      signingSecret: bookingSigningSecret(),
      nowMs,
      expectedBookingId: booking.id,
      expectedPoolSlug: pool.slug,
    });
    if (!verified.valid) {
      throw new AppError('unauthenticated', verified.reason);
    }

    const updatedBooking: BookingRecord = {
      ...booking,
      status: 'cancelled',
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'bookings', booking.id, updatedBooking, {
      isSample: false,
      createdAt: booking.created_at,
      updatedAt: nowStr,
    });

    const reason = body.reason?.trim() || 'Guest cancelled via manage link';
    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      d1,
      tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: tenantId,
        company_id: booking.company_id ?? null,
        contact_id: booking.contact_id ?? null,
        deal_id: booking.deal_id ?? null,
        actor_id: booking.host_user_id,
        kind: 'meeting_cancelled',
        channel: 'scheduling',
        summary: `Guest cancelled "${booking.title}" (${reason}).`,
        metadata_json: {
          booking_id: booking.id,
          pool_slug: pool.slug,
          reason,
        },
        occurred_at: nowStr,
      },
      { isSample: false, createdAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'scheduling.public_booking_cancelled',
      actorId: booking.attendee_email,
      principalKind: 'public',
      entityType: 'booking',
      entityId: booking.id,
      payload: {
        pool_slug: pool.slug,
        reason,
      },
      createdAt: nowStr,
    });

    const hostDisplayName = formatPublicHostDisplayName(booking.host_user_id);
    return c.json({
      ok: true,
      status: 'cancelled',
      cancelled_at: nowStr,
      booking: {
        id: updatedBooking.id,
        pool_id: updatedBooking.pool_id,
        title: updatedBooking.title,
        attendee_name: updatedBooking.attendee_name,
        attendee_email: updatedBooking.attendee_email,
        host_display_name: hostDisplayName,
        start_time: updatedBooking.start_time,
        end_time: updatedBooking.end_time,
        status: updatedBooking.status,
        updated_at: updatedBooking.updated_at,
      },
    });
  });

  return app;
}

import {
  AppError,
  assertCan,
  can,
  createShareBodySchema,
  defaultShareTitle,
  MailerDisabledError,
  newShareToken,
  normalizeShareBodyInput,
  PatchShareBody,
  resolveExpiry,
  ShareListQuery,
  shareInviteEmail,
  shareState,
  summarizeViewing,
} from '@vision/core';
import { library, shares } from '@vision/db';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { cursorOf, idParam, parseCursor, parseJson, parseQuery } from '../validate.js';

const TIMELINE_LIMIT = 200;

type EmailDelivery = 'sent' | 'dev-outbox' | 'disabled' | 'none' | 'failed';

/** Screenings (staff side): create, list, analytics, change expiry, revoke. */
export function shareRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config, mailer } = deps;

  app.use('/api/shares', requireUser);
  app.use('/api/shares/*', requireUser);

  /**
   * The share when the caller may see it: their own, or any with `share.read_all`. Anything else is a plain 404
   * (a member cannot tell another member's share from a missing one).
   */
  async function visibleShare(c: Context<AppEnv>) {
    const user = currentUser(c);
    const share = await shares.findPublicById(db, idParam(c, 'id'));
    const own = share?.createdBy === user.id;
    if (!share || !(own ? can(user.role, 'share.read_own') : can(user.role, 'share.read_all'))) {
      throw new AppError('not_found', 'Screening not found');
    }
    return share;
  }

  /** Like `visibleShare`, for changes: revoking/extending another user's share needs `share.revoke_any`. */
  async function changeableShare(c: Context<AppEnv>) {
    const user = currentUser(c);
    const share = await visibleShare(c);
    const own = share.createdBy === user.id;
    if (!can(user.role, own ? 'share.revoke_own' : 'share.revoke_any')) {
      throw new AppError('not_found', 'Screening not found');
    }
    return share;
  }

  const present = (share: NonNullable<Awaited<ReturnType<typeof shares.findPublicById>>>) => {
    const { creatorName, createdBy, ...rest } = share;
    return {
      ...rest,
      createdBy: { id: createdBy, name: creatorName },
      status: shareState(share, clock.now()),
    };
  };

  // ------------------------------------------------------------ create

  app.post('/api/shares', async (c) => {
    const user = currentUser(c);
    assertCan(user.role, 'share.create');
    const now = clock.now();
    const body = await parseJson(
      c,
      z.preprocess(normalizeShareBodyInput, createShareBodySchema(now)) as z.ZodType<
        z.infer<ReturnType<typeof createShareBodySchema>>
      >,
    );
    const expiresAt = resolveExpiry(body.expiry, now);

    const found = new Map((await shares.videosById(db, body.videoIds)).map((v) => [v.id, v]));
    const unavailable = body.videoIds.filter((id) => found.get(id)?.status !== 'published');
    if (unavailable.length > 0) {
      throw new AppError('conflict', 'Only published videos can be shared', {
        videoIds: unavailable,
      });
    }

    const named = await shares.namedCustomersOf(db, body.videoIds);
    const namedCustomers = body.videoIds.flatMap((videoId) => {
      const names = named.filter((n) => n.videoId === videoId).map((n) => n.name);
      return names.length > 0 ? [{ videoId, customers: names }] : [];
    });
    const acknowledged = namedCustomers.length > 0 && body.acknowledgeNamedCustomers === true;
    if (namedCustomers.length > 0 && !acknowledged) {
      throw new AppError('conflict', 'This screening names customers', { namedCustomers });
    }

    const titles = body.videoIds.map((id) => found.get(id)?.title ?? '');
    const title = body.title?.trim() || defaultShareTitle(titles);
    const message = body.message?.trim() || null;
    const { token, tokenHash } = await newShareToken();

    const audit = (action: 'share.create' | 'share.named_ack', metadata: Record<string, unknown>) =>
      auditFor(deps, c, { action, targetType: 'share', targetId: '', metadata, at: now });
    const id = await shares.createScreening(db, {
      tokenHash,
      createdBy: user.id,
      title,
      message,
      expiresAt,
      watermark: body.watermark,
      namedAckAt: acknowledged ? now : null,
      createdAt: now,
      videoIds: body.videoIds,
      recipients: body.recipients,
      audits: [
        audit('share.create', {
          videoCount: body.videoIds.length,
          recipientCount: body.recipients.length,
          expiresAt,
          watermark: body.watermark,
        }),
        ...(acknowledged
          ? [
              audit('share.named_ack', {
                videoIds: namedCustomers.map((n) => n.videoId),
              }),
            ]
          : []),
      ],
    });

    const url = `${config.appOrigin}/s/${token}`;
    const emailDelivery = await sendInvites(id, user.name ?? user.email, {
      recipients: body.recipients,
      videoCount: body.videoIds.length,
      message,
      link: url,
      expiresAt,
    });
    c.header('Cache-Control', 'no-store');
    return c.json({ id, url, emailDelivery }, 201);
  });

  /** After commit: the share exists whatever happens here. Logs never carry the link or an address. */
  async function sendInvites(
    shareId: string,
    senderName: string,
    o: {
      recipients: readonly string[];
      videoCount: number;
      message: string | null;
      link: string;
      expiresAt: number | null;
    },
  ): Promise<EmailDelivery> {
    if (o.recipients.length === 0) return 'none';
    const mail = shareInviteEmail({
      appOrigin: config.appOrigin,
      senderName,
      videoCount: o.videoCount,
      message: o.message,
      link: o.link,
      expiresAt: o.expiresAt,
    });
    const results = await Promise.allSettled(
      o.recipients.map((to) => mailer.send({ to, ...mail })),
    );
    const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
    if (failures.some((f) => f instanceof MailerDisabledError)) return 'disabled';
    if (failures.length > 0) {
      console.error(
        'shares: invite delivery failed',
        JSON.stringify({
          shareId,
          failed: failures.length,
          of: o.recipients.length,
          error: failures[0] instanceof Error ? failures[0].name : 'unknown',
        }),
      );
      return 'failed';
    }
    return config.mailer === 'dev-outbox' ? 'dev-outbox' : 'sent';
  }

  // ------------------------------------------------------------ list

  app.get('/api/shares', async (c) => {
    const user = currentUser(c);
    const q = parseQuery(c, ShareListQuery);
    assertCan(user.role, q.scope === 'all' ? 'share.read_all' : 'share.read_own');
    const cursor = parseCursor(q.cursor);
    const now = clock.now();
    const page = await shares.list(db, {
      limit: q.limit,
      now,
      status: q.status,
      cursor,
      ...(q.scope === 'mine' ? { createdBy: user.id } : {}),
    });
    return c.json({
      items: page.items.map((s) => ({
        id: s.id,
        title: s.title,
        createdBy: { id: s.createdBy, name: s.creatorName },
        createdAt: s.createdAt,
        expiresAt: s.expiresAt,
        revokedAt: s.revokedAt,
        flaggedAt: s.flaggedAt,
        status: shareState(s, now),
        itemCount: s.itemCount,
        viewerCount: s.viewerCount,
        opens: s.opens,
        plays: s.plays,
      })),
      nextCursor: cursorOf(page.nextCursor),
    });
  });

  // ------------------------------------------------------------ detail

  app.get('/api/shares/:id', async (c) => {
    const share = await visibleShare(c);
    const [items, viewerRows, stats, timeline] = await Promise.all([
      shares.itemsOf(db, share.id),
      shares.viewersOf(db, share.id),
      shares.viewStatsOf(db, share.id),
      shares.timelineOf(db, share.id, TIMELINE_LIMIT),
    ]);
    const summary = summarizeViewing(
      viewerRows,
      stats,
      new Map(items.map((i) => [i.videoId, i.durationMs])),
    );
    return c.json({
      share: present(share),
      items: items.map((i) => {
        const available = i.status === 'published';
        return {
          videoId: i.videoId,
          title: i.title,
          posterUrl: available && i.posterKey ? library.posterUrlOf(i.videoId) : null,
          status: available ? 'available' : 'unavailable',
        };
      }),
      viewers: summary.viewers,
      totals: summary.totals,
      timeline: timeline.map((t) => ({
        email: t.email,
        type: t.type,
        videoId: t.videoId,
        at: t.at,
      })),
    });
  });

  // ------------------------------------------------------------ change

  app.patch('/api/shares/:id', async (c) => {
    const user = currentUser(c);
    const share = await changeableShare(c);
    const now = clock.now();
    const body = await parseJson(c, PatchShareBody);
    const expiresAt = resolveExpiry(body.expiry, now);
    const applied = await shares.setExpiry(db, {
      shareId: share.id,
      expiresAt,
      audit: auditFor(deps, c, {
        action: 'share.extend',
        targetType: 'share',
        targetId: share.id,
        metadata: { from: share.expiresAt, to: expiresAt, by: user.id },
        at: now,
      }),
    });
    if (!applied) throw new AppError('conflict', 'This screening has been revoked');
    return c.json({
      id: share.id,
      expiresAt,
      status: shareState({ expiresAt, revokedAt: null }, now),
    });
  });

  app.post('/api/shares/:id/revoke', async (c) => {
    const share = await changeableShare(c);
    const now = clock.now();
    await shares.revoke(db, {
      shareId: share.id,
      at: now,
      audit: auditFor(deps, c, {
        action: 'share.revoke',
        targetType: 'share',
        targetId: share.id,
        at: now,
      }),
    });
    const current = await shares.findPublicById(db, share.id);
    return c.json({ id: share.id, revokedAt: current?.revokedAt ?? now });
  });

  return app;
}

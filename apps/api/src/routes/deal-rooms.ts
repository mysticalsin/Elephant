import {
  AppError,
  CreateDealRoomBody,
  CreateMilestoneBody,
  decryptShareToken,
  DEFAULT_NDA_BODY,
  DEFAULT_NDA_TITLE,
  encryptShareToken,
  formatNdaVersion,
  hasSection,
  newId,
  normalizeDomain,
  randomToken,
  sha256Hex,
  slugifySegment,
  UpdateDealRoomBody,
  UpdateMilestoneBody,
  UpdateRoomSyncBody,
} from '@vision/core';
import { dealRoomsRepo, recordAudit } from '@vision/db';
import { Hono, type Context } from 'hono';
import { auditFor } from '../admin-audit.js';
import type { AppDeps } from '../deps.js';
import { currentUser, requireUser } from '../middleware/auth.js';
import type { AppEnv, StaffUser } from '../types.js';
import { idParam, parseJson } from '../validate.js';

const MAX_INTRO_BYTES = 25 * 1024 * 1024;
const ALLOWED_INTRO_MIMES = new Set(['video/webm', 'video/mp4', 'video/quicktime']);

function requireDealRoomAccess(c: Context<AppEnv>): StaffUser {
  const user = currentUser(c);
  if (
    !hasSection(user.sections, 'shares') &&
    !hasSection(user.sections, 'bid') &&
    !hasSection(user.sections, 'platform.admin')
  ) {
    throw new AppError('forbidden', 'Deal room access requires Shares, Bid, or Admin permissions');
  }
  return user;
}

export function dealRoomRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, clock, config, storage } = deps;

  app.use('/api/deal-rooms/*', requireUser);

  const logAudit = (
    c: Context<AppEnv>,
    action: Parameters<typeof auditFor>[2]['action'],
    targetType: string,
    targetId: string,
    metadata?: Record<string, unknown>,
    at?: number,
  ) =>
    recordAudit(
      db,
      auditFor(deps, c, {
        action,
        targetType,
        targetId,
        ...(metadata !== undefined ? { metadata } : {}),
        ...(at !== undefined ? { at } : {}),
      }),
    );

  async function roomPublicUrl(tokenEnc: string): Promise<string | null> {
    if (!config.secrets.shareLinkKey) return null;
    try {
      const token = await decryptShareToken(config.secrets.shareLinkKey, tokenEnc);
      return `/room/${token}`;
    } catch {
      return null;
    }
  }

  app.get('/api/deal-rooms', async (c) => {
    const user = requireDealRoomAccess(c);
    const isAdmin = hasSection(user.sections, 'platform.admin');
    const rows = await dealRoomsRepo.listRooms(db, isAdmin ? undefined : user.id);
    const items = await Promise.all(
      rows.map(async (r) => ({
        ...r,
        roomUrl: await roomPublicUrl(r.tokenEnc),
      })),
    );
    return c.json({ items });
  });

  app.post('/api/deal-rooms', async (c) => {
    const user = requireDealRoomAccess(c);
    const body = await parseJson(c, CreateDealRoomBody);
    const now = clock.now();
    const id = newId();
    const rawToken = randomToken(24);
    const tokenHash = await sha256Hex(rawToken);
    const tokenEnc = config.secrets.shareLinkKey
      ? await encryptShareToken(config.secrets.shareLinkKey, rawToken)
      : rawToken;
    const slug = `${slugifySegment(body.accountName, 'room').slice(0, 40)}-${id.slice(-6).toLowerCase()}`;
    const expiresAt = body.expiresInDays ? now + body.expiresInDays * 86_400_000 : null;

    const milestones = body.milestones.map((m, position) => ({
      id: newId(),
      roomId: id,
      title: m.title,
      ownerSide: m.ownerSide,
      ownerName: m.ownerName,
      dueDate: m.dueDate ?? null,
      status: 'todo' as const,
      linkedArtifactUrl: m.linkedArtifactUrl ?? null,
      position,
      createdAt: now,
      updatedAt: now,
    }));

    const room = await dealRoomsRepo.createRoom(
      db,
      {
        id,
        slug,
        tokenHash,
        tokenEnc,
        title: body.title,
        accountName: body.accountName,
        accountDomain: normalizeDomain(body.accountDomain),
        welcomeMessage: body.welcomeMessage,
        accessMode: body.accessMode,
        requireNda: body.requireNda,
        ndaTitle: body.ndaTitle ?? DEFAULT_NDA_TITLE,
        ndaBody: body.ndaBody ?? DEFAULT_NDA_BODY,
        ndaVersion: formatNdaVersion(body.ndaVersion),
        landingId: body.landingId ?? null,
        bidId: body.bidId ?? null,
        shareId: body.shareId ?? null,
        documentShareId: body.documentShareId ?? null,
        introVideoKey: null,
        introVideoMime: null,
        introCaption: body.introCaption,
        expiresAt,
        revokedAt: null,
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
      },
      milestones,
    );

    await logAudit(c, 'deal_room.create', 'deal_room', id, {
      title: room.title,
      accountName: room.accountName,
      requireNda: room.requireNda,
    }, now);

    return c.json(
      {
        room: { ...room, roomUrl: `/room/${rawToken}` },
        token: rawToken,
        milestones,
      },
      201,
    );
  });

  app.get('/api/deal-rooms/:id', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to access this deal room');
    }

    const [milestones, agreements, roiScenarios, annotations, dwell, sync, concierge] =
      await Promise.all([
        dealRoomsRepo.listMilestones(db, id),
        dealRoomsRepo.listAgreements(db, id),
        dealRoomsRepo.listRoiScenarios(db, id),
        dealRoomsRepo.listAnnotations(db, id),
        dealRoomsRepo.summarizeDwell(db, id),
        dealRoomsRepo.getSyncState(db, id),
        dealRoomsRepo.listConciergeLogs(db, id),
      ]);

    return c.json({
      room: { ...room, roomUrl: await roomPublicUrl(room.tokenEnc) },
      milestones,
      agreements,
      roiScenarios,
      annotations,
      dwell,
      sync,
      concierge,
    });
  });

  app.patch('/api/deal-rooms/:id', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to edit this deal room');
    }
    const body = await parseJson(c, UpdateDealRoomBody);
    const now = clock.now();
    await dealRoomsRepo.updateRoom(db, id, {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.welcomeMessage !== undefined ? { welcomeMessage: body.welcomeMessage } : {}),
      ...(body.requireNda !== undefined ? { requireNda: body.requireNda } : {}),
      ...(body.ndaTitle !== undefined ? { ndaTitle: body.ndaTitle } : {}),
      ...(body.ndaBody !== undefined ? { ndaBody: body.ndaBody } : {}),
      ...(body.ndaVersion !== undefined ? { ndaVersion: body.ndaVersion } : {}),
      ...(body.introCaption !== undefined ? { introCaption: body.introCaption } : {}),
      ...(body.revoked !== undefined ? { revokedAt: body.revoked ? now : null } : {}),
      updatedAt: now,
    });
    await logAudit(c, 'deal_room.update', 'deal_room', id, body, now);
    const updated = await dealRoomsRepo.findById(db, id);
    return c.json({ room: updated });
  });

  app.delete('/api/deal-rooms/:id', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to delete this deal room');
    }
    if (room.introVideoKey) {
      await storage.deletePrefix(`deal-rooms/${id}/`);
    }
    await dealRoomsRepo.deleteRoom(db, id);
    await logAudit(c, 'deal_room.delete', 'deal_room', id, { title: room.title });
    return c.json({ deleted: true });
  });

  // ---------------------------------------------------------------- Async Rep Video Intro (#14)
  app.post('/api/deal-rooms/:id/intro', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to update this deal room');
    }

    const contentType = (c.req.header('content-type') ?? 'video/webm').split(';')[0]!.trim().toLowerCase();
    if (!ALLOWED_INTRO_MIMES.has(contentType)) {
      throw new AppError('validation', 'Intro video must be video/webm, video/mp4, or video/quicktime');
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_INTRO_BYTES) {
      throw new AppError('validation', 'Intro video must be between 1 byte and 25 MB');
    }

    const key = `deal-rooms/${id}/intro`;
    await storage.put(key, bytes, { contentType });
    const now = clock.now();
    const caption = c.req.query('caption')?.trim().slice(0, 200);
    await dealRoomsRepo.updateRoom(db, id, {
      introVideoKey: key,
      introVideoMime: contentType,
      ...(caption ? { introCaption: caption } : {}),
      updatedAt: now,
    });
    await logAudit(c, 'deal_room.intro_upload', 'deal_room', id, {
      bytes: bytes.byteLength,
      contentType,
    }, now);
    return c.json({ uploaded: true, bytes: bytes.byteLength, contentType }, 201);
  });

  // ---------------------------------------------------------------- Milestones (#12)
  app.post('/api/deal-rooms/:id/milestones', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to edit this deal room');
    }
    const body = await parseJson(c, CreateMilestoneBody);
    const existing = await dealRoomsRepo.listMilestones(db, id);
    const now = clock.now();
    const milestone = await dealRoomsRepo.createMilestone(db, {
      id: newId(),
      roomId: id,
      title: body.title,
      ownerSide: body.ownerSide,
      ownerName: body.ownerName,
      dueDate: body.dueDate ?? null,
      status: 'todo',
      linkedArtifactUrl: body.linkedArtifactUrl ?? null,
      position: existing.length,
      createdAt: now,
      updatedAt: now,
    });
    return c.json({ milestone }, 201);
  });

  app.patch('/api/deal-rooms/:id/milestones/:milestoneId', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const milestoneId = idParam(c, 'milestoneId');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to edit this deal room');
    }
    const body = await parseJson(c, UpdateMilestoneBody);
    await dealRoomsRepo.updateMilestone(db, id, milestoneId, {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.ownerSide !== undefined ? { ownerSide: body.ownerSide } : {}),
      ...(body.ownerName !== undefined ? { ownerName: body.ownerName } : {}),
      ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      ...(body.status !== undefined ? { status: body.status } : {}),
      updatedAt: clock.now(),
    });
    return c.json({ ok: true });
  });

  app.delete('/api/deal-rooms/:id/milestones/:milestoneId', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const milestoneId = idParam(c, 'milestoneId');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    if (room.createdBy !== user.id && !hasSection(user.sections, 'platform.admin')) {
      throw new AppError('forbidden', 'Not allowed to edit this deal room');
    }
    await dealRoomsRepo.deleteMilestone(db, id, milestoneId);
    return c.json({ deleted: true });
  });

  // ---------------------------------------------------------------- Live Co-Browse Sync (#15)
  app.put('/api/deal-rooms/:id/sync', async (c) => {
    const user = requireDealRoomAccess(c);
    const id = idParam(c, 'id');
    const room = await dealRoomsRepo.findById(db, id);
    if (!room) throw new AppError('not_found', 'Deal room not found');
    const body = await parseJson(c, UpdateRoomSyncBody);
    const state = await dealRoomsRepo.upsertSyncState(db, {
      roomId: id,
      hostEmail: body.hostEmail || user.email,
      activeTab: body.activeTab,
      activeVideoId: body.activeVideoId ?? null,
      videoTimeSec: body.videoTimeSec,
      videoPlaying: body.videoPlaying,
      activeDocId: body.activeDocId ?? null,
      activeDocPage: body.activeDocPage,
      activeRoiScenarioId: body.activeRoiScenarioId ?? null,
      updatedAt: clock.now(),
    });
    return c.json({ sync: state });
  });

  return app;
}

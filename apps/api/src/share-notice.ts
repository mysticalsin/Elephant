import {
  MailerDisabledError,
  SHARE_EXPIRE_LOOKBACK_MS,
  shareCreateKind,
  shareEventEmail,
  shareExpiryDue,
  type Clock,
  type Mailer,
  type ShareEventKind,
} from '@vision/core';
import { recordAudit, shares, type Db } from '@vision/db';
import type { AppConfig } from './config.js';

/**
 * Share-event mail. v1 sends every notice to one address: the bootstrap operator
 * (`BOOTSTRAP_ADMIN_EMAIL`, Tony on this deployment). Invited watchers and the person who
 * shared are not copied on this note. Buyer invitations and forward notices stay on their own path.
 */
export interface ShareNoticeDeps {
  db: Db;
  clock: Clock;
  config: AppConfig;
  mailer: Mailer;
}

interface NoticeShare {
  id: string;
  title: string | null;
  expiresAt: number | null;
  revokedAt: number | null;
}

function logFailure(kind: string, shareId: string, err: unknown): void {
  console.error(
    'share notice failed:',
    JSON.stringify({
      kind,
      shareId,
      error: err instanceof Error ? err.name : 'unknown',
    }),
  );
}

/**
 * Hands one notice to the mailer. Returns whether it was accepted.
 * A disabled mailer, or a thrown delivery error, returns false and never includes an address or token in the log.
 */
export async function deliverShareNotice(
  deps: ShareNoticeDeps,
  event: {
    kind: ShareEventKind;
    shareId: string;
    title: string | null;
    actorName: string | null;
    videoCount: number;
    /**
     * The instant the sentence is dated. An expiry notice uses the screening's
     * `expiresAt`, so a notice sent the next day does not say the screening ended then.
     * The other events happen as they are sent, and omit this.
     */
    at?: number;
  },
): Promise<boolean> {
  if (deps.config.mailer === 'disabled') return false;
  let mail: ReturnType<typeof shareEventEmail>;
  try {
    mail = shareEventEmail({
      appOrigin: deps.config.appOrigin,
      kind: event.kind,
      title: event.title,
      actorName: event.actorName,
      videoCount: event.videoCount,
      at: event.at ?? deps.clock.now(),
      screeningUrl: `${deps.config.appOrigin}/screenings/${event.shareId}`,
    });
  } catch (err) {
    logFailure(event.kind, event.shareId, err);
    return false;
  }
  try {
    await deps.mailer.send({
      to: deps.config.secrets.bootstrapAdminEmail,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    return true;
  } catch (err) {
    if (!(err instanceof MailerDisabledError)) logFailure(event.kind, event.shareId, err);
    return false;
  }
}

async function deliverLifecycle(
  deps: ShareNoticeDeps,
  event: {
    kind: ShareEventKind;
    share: NoticeShare;
    actorName: string | null;
  },
): Promise<void> {
  try {
    const videoCount = await shares.itemCountOf(deps.db, event.share.id);
    await deliverShareNotice(deps, {
      kind: event.kind,
      shareId: event.share.id,
      title: event.share.title,
      actorName: event.actorName,
      videoCount,
    });
  } catch (err) {
    logFailure(event.kind, event.share.id, err);
  }
}

/** After a screening is stored: shared the first time those videos go out, reshared when one already has. */
export async function notifyShareCreated(
  deps: ShareNoticeDeps,
  event: {
    shareId: string;
    title: string | null;
    actorName: string | null;
    videoIds: readonly string[];
  },
): Promise<void> {
  if (deps.config.mailer === 'disabled') return;
  try {
    const again = await shares.videoSharedBefore(deps.db, event.videoIds, event.shareId);
    await deliverShareNotice(deps, {
      kind: shareCreateKind(again),
      shareId: event.shareId,
      title: event.title,
      actorName: event.actorName,
      videoCount: event.videoIds.length,
    });
  } catch (err) {
    logFailure('shared', event.shareId, err);
  }
}

/** Link copy or revoke. Revoke callers pass this only when this request is the one that revoked. */
export async function notifyShareLifecycle(
  deps: ShareNoticeDeps,
  event: {
    kind: 'link_copied' | 'revoked';
    share: NoticeShare;
    actorName: string | null;
  },
): Promise<void> {
  if (deps.config.mailer === 'disabled') return;
  await deliverLifecycle(deps, event);
}

/**
 * Sends the expiry notice once, when the screening is inside the lookback and delivery succeeds.
 * A failed or disabled send is not recorded, so a later run can try again.
 */
export async function noticeShareIfExpired(
  deps: ShareNoticeDeps,
  share: NoticeShare,
): Promise<void> {
  if (deps.config.mailer === 'disabled') return;
  const now = deps.clock.now();
  if (!shareExpiryDue(share, now) || share.expiresAt === null) return;
  try {
    if (await shares.shareExpiryNoticed(deps.db, share.id)) return;
    const videoCount = await shares.itemCountOf(deps.db, share.id);
    const sent = await deliverShareNotice(deps, {
      kind: 'expired',
      shareId: share.id,
      title: share.title,
      actorName: null,
      videoCount,
      at: share.expiresAt,
    });
    if (!sent) return;
    await recordAudit(deps.db, {
      actorType: 'system',
      action: 'share.expire',
      targetType: 'share',
      targetId: share.id,
      metadata: { expiresAt: share.expiresAt },
      at: now,
    });
  } catch (err) {
    logFailure('expired', share.id, err);
  }
}

/** Daily pass: screenings that expired inside the lookback and have not been noticed yet. */
export async function noticeExpiredShares(deps: ShareNoticeDeps): Promise<void> {
  if (deps.config.mailer === 'disabled') return;
  const now = deps.clock.now();
  let due: Awaited<ReturnType<typeof shares.expiriesDue>>;
  try {
    due = await shares.expiriesDue(deps.db, now, now - SHARE_EXPIRE_LOOKBACK_MS);
  } catch (err) {
    logFailure('expired', '', err);
    return;
  }
  for (const share of due) {
    await noticeShareIfExpired(deps, {
      id: share.id,
      title: share.title,
      expiresAt: share.expiresAt,
      revokedAt: null,
    });
  }
}

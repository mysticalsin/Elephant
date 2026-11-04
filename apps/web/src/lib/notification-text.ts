import type { NotificationItem } from './portal';

export interface NotificationView {
  text: string;
  /** Where the notification leads; null for a kind this version does not know. */
  to: string | null;
}

/** Plain-language text and destination for a notification. Unknown kinds still show, without a link. */
export function describeNotification(
  n: Pick<NotificationItem, 'kind' | 'payload'>,
): NotificationView {
  const p = n.payload ?? {};
  switch (n.kind) {
    case 'version_ready':
      return {
        text: 'A video has finished processing and is ready for review.',
        to: p['videoId'] ? `/admin/review/${p['videoId']}` : null,
      };
    case 'version_failed':
      return {
        text: 'A video could not be processed.',
        to: p['videoId'] ? `/admin/videos/${p['videoId']}` : null,
      };
    case 'video_names_customer':
      return {
        text: 'A published Anonymised video mentions a customer that was added later. Review it.',
        to: p['videoId'] ? `/admin/videos/${p['videoId']}` : null,
      };
    case 'share_flagged':
      return {
        text: 'A screening now includes a video that names a customer.',
        to: p['shareId'] ? `/screenings/${p['shareId']}` : null,
      };
    case 'share_forwarded':
      return {
        text: p['email']
          ? `${p['email']} opened a forwarded link to your screening.`
          : 'Someone opened a forwarded link to your screening.',
        to: p['shareId'] ? `/screenings/${p['shareId']}` : null,
      };
    default:
      return { text: 'You have a new notification.', to: null };
  }
}

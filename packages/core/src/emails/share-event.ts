import type { ShareEventKind } from '../share-notice.js';
import {
  assertSafeUrl,
  block,
  formatUtcDate,
  PRIVACY_NOTE,
  present,
  renderHtml,
  renderText,
  singleLine,
  type EmailContent,
} from './layout.js';

export type { ShareEventKind } from '../share-notice.js';

export interface ShareEventMailInput {
  appOrigin: string;
  kind: ShareEventKind;
  title: string | null;
  /** Staff display name. Null or blank becomes "A member of staff". Ignored for expiry. */
  actorName: string | null;
  videoCount: number;
  /**
   * Epoch ms the sentence is dated on. For an expiry this is when the screening
   * ended. For the other events it is when that event happened.
   */
  at: number;
  /** Staff screening URL. Never the public token link. */
  screeningUrl: string;
}

const SUBJECT: Record<ShareEventKind, string> = {
  shared: 'A screening was shared',
  reshared: 'A screening was shared again',
  link_copied: 'A screening link was copied',
  revoked: 'A screening was revoked',
  expired: 'A screening expired',
};

function videoPhrase(count: number): string {
  const n = Number.isInteger(count) && count > 0 ? count : 0;
  return `${n} ${n === 1 ? 'video' : 'videos'}`;
}

function screeningName(title: string | null): string {
  const trimmed = present(title);
  return trimmed ? `'${singleLine(trimmed)}'` : 'a screening';
}

function actorName(name: string | null): string {
  const trimmed = present(name);
  return trimmed ? singleLine(trimmed) : 'A member of staff';
}

function lead(input: ShareEventMailInput): string {
  const screening = screeningName(input.title);
  const videos = videoPhrase(input.videoCount);
  const when = formatUtcDate(input.at);
  const actor = actorName(input.actorName);
  switch (input.kind) {
    case 'shared':
      return `${actor} shared ${screening} (${videos}) on ${when}.`;
    case 'reshared':
      return `${actor} shared ${screening} again (${videos}) on ${when}.`;
    case 'link_copied':
      return `${actor} copied the link for ${screening} (${videos}) on ${when}.`;
    case 'revoked':
      return `${actor} revoked ${screening} (${videos}) on ${when}.`;
    case 'expired':
      return `${screening === 'a screening' ? 'A screening' : screening} expired on ${when}. It included ${videos}.`;
  }
}

/** Operator notice for one share-lifecycle event. The subject is fixed so a title cannot add mail headers. */
export function shareEventEmail(input: ShareEventMailInput): EmailContent {
  assertSafeUrl(input.appOrigin, 'app origin');
  const subject = SUBJECT[input.kind];
  const sentence = lead(input);
  const open = `Open the screening: ${input.screeningUrl}`;
  return {
    subject,
    html: renderHtml({
      appOrigin: input.appOrigin,
      preheader: subject,
      privacyNote: PRIVACY_NOTE.operator,
      blocks: [
        block.heading(subject),
        block.paragraph(sentence),
        block.button(input.screeningUrl, 'Open the screening'),
        block.paragraph('People invited to watch are not named in this note.', true),
      ],
    }),
    text: renderText(
      [subject, sentence, open, 'People invited to watch are not named in this note.'],
      PRIVACY_NOTE.operator,
    ),
  };
}

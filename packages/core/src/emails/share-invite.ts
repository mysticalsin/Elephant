import {
  block,
  formatUtcDate,
  PRIVACY_NOTE,
  present,
  renderHtml,
  renderText,
  singleLine,
  type EmailContent,
} from './layout.js';

export interface ShareInviteInput {
  appOrigin: string;
  senderName: string;
  videoCount: number;
  /** Sender's personal message, if any. */
  message?: string | null | undefined;
  /** Full screening URL (`${appOrigin}/s/<token>`). */
  link: string;
  /** Epoch ms; null = never expires. */
  expiresAt: number | null;
}

export function shareInviteEmail(input: ShareInviteInput): EmailContent {
  const sender = singleLine(input.senderName);
  const videos = `${input.videoCount} ${input.videoCount === 1 ? 'video' : 'videos'}`;
  const heading = `${sender} shared ${videos} with you`;
  const message = present(input.message);
  const expiry =
    input.expiresAt === null ? 'No expiry' : `Available until ${formatUtcDate(input.expiresAt)}`;
  const verify = "You'll verify your email with a one-time code before you watch.";
  return {
    subject: heading,
    html: renderHtml({
      appOrigin: input.appOrigin,
      preheader: heading,
      privacyNote: PRIVACY_NOTE.viewer,
      blocks: [
        block.heading(heading),
        ...(message ? [block.quote(message)] : []),
        block.button(input.link, 'Watch now'),
        block.paragraph(expiry),
        block.paragraph(verify, true),
      ],
    }),
    text: renderText(
      [heading, ...(message ? [message] : []), `Watch now: ${input.link}`, expiry, verify],
      PRIVACY_NOTE.viewer,
    ),
  };
}

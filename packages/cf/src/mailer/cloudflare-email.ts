import type { Mailer } from '@vision/core';

export interface EmailAddress {
  email: string;
  name?: string;
}

/**
 * The part of the Cloudflare Email Service Workers binding (`send_email` in wrangler config,
 * `env.EMAIL`) this adapter uses. Verified against
 * https://developers.cloudflare.com/email-service/api/send-emails/workers-api/ (structured
 * message builder; resolves to `{ messageId }`, rejects with an Error carrying an `E_*` `code`).
 */
export interface EmailSendBinding {
  send(message: {
    to: string;
    from: string | EmailAddress;
    subject: string;
    html: string;
    text: string;
  }): Promise<{ messageId: string }>;
}

/** Sends through Cloudflare Email Service. The `from` domain must be onboarded to Email Sending. */
export class CloudflareEmailMailer implements Mailer {
  constructor(
    private readonly binding: EmailSendBinding,
    private readonly from: EmailAddress,
  ) {}

  async send(msg: { to: string; subject: string; html: string; text: string }): Promise<void> {
    await this.binding.send({
      to: msg.to,
      from: this.from,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
    });
  }
}

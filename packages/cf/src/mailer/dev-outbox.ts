import type { Clock, Mailer } from '@vision/core';
import { devOutbox, type Db } from '@vision/db';

/** Local development: "sends" by storing the message in `dev_outbox` for the dev outbox page. */
export class DevOutboxMailer implements Mailer {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  async send(msg: { to: string; subject: string; html: string; text: string }): Promise<void> {
    await devOutbox.create(this.db, {
      toEmail: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      createdAt: this.clock.now(),
    });
  }
}

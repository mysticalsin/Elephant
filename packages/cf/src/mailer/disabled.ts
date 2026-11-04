import { MailerDisabledError, type Mailer } from '@vision/core';

/**
 * MAILER=disabled. `send` rejects with `MailerDisabledError` so callers can tell "delivery is
 * switched off" from a real failure: OTP request endpoints catch it and still answer with the
 * generic 202 (no enumeration, no leak of server config); everything else lets it surface as a 500.
 */
export class DisabledMailer implements Mailer {
  send(): Promise<void> {
    return Promise.reject(new MailerDisabledError());
  }
}

# Custom domain and email

Vision cannot email anyone until a domain sits on your Cloudflare account. No email means no staff codes and no screening invitations. Buy the domain before you show the deployed demo to anyone. Until then, sign in with the admin link ([runbook.md](runbook.md#admin-sign-in-link)).

Sources: Cloudflare docs for Custom Domains and Email Service (checked 2026-11-04). Email Service is in open beta, so screens and wrangler subcommands may change. Nothing here has been run against a live account yet.

## 1. Buy the domain

1. Cloudflare dashboard, **Domain Registration** > **Register Domains**. Search, buy. About $10 a year for a common `.com`.
2. The zone appears in your account with Cloudflare DNS active. Email Service needs Cloudflare DNS.

Decide the hostname for the app. A dedicated subdomain keeps the root free for other things, for example `vision.yourdomain.com`.

## 2. Route the Worker to the domain

Add a Custom Domain route to the top-level config in `apps/api/wrangler.jsonc`:

```jsonc
"routes": [{ "pattern": "vision.yourdomain.com", "custom_domain": true }],
```

Rules (Cloudflare docs):

- The hostname must not already have a CNAME record.
- Cloudflare creates the DNS record and the certificate for you.
- Your login needs permission to edit routes on the zone.

Then set the origin in `vars`:

```jsonc
"APP_ORIGIN": "https://vision.yourdomain.com",
```

`APP_ORIGIN` must match exactly what users type: scheme and host, no trailing slash, no path. It goes into emailed links, and the media container calls back to it.

Deploy ([deploy-cloudflare.md](deploy-cloudflare.md#deploy)):

```bash
npm run build -w @vision/web
cd apps/api
npx wrangler deploy
```

Check it:

```bash
curl -sI https://vision.yourdomain.com/ | grep -i -E "^HTTP|content-security-policy"
```

The `workers.dev` address keeps working unless you set `"workers_dev": false`. Turn it off once the custom domain is live, so there is one origin. Session cookies are host-only (`__Host-`), so old `workers.dev` sessions do not carry over. Everyone signs in again after the move.

## 3. Onboard the domain to Cloudflare Email Service

Dashboard: **Compute** > **Email Service** > **Email Sending** > **Onboard Domain**. Choose the domain. Review the records, then **Done**.

Cloudflare adds these DNS records:

| Record | Where | Purpose |
|---|---|---|
| MX | `cf-bounce.yourdomain.com` | Bounce handling |
| TXT (SPF) | `cf-bounce.yourdomain.com` | Authorises Cloudflare to send |
| TXT (DKIM) | `cf-bounce._domainkey.yourdomain.com` | Signs outgoing mail |
| TXT (DMARC) | `_dmarc.yourdomain.com` | Policy for failures (see below) |

Propagation usually takes 5 to 15 minutes, at most 24 hours. The records are locked after onboarding.

Command line, same result:

```bash
cd apps/api
npx wrangler email sending enable yourdomain.com
npx wrangler email sending dns get yourdomain.com
npx wrangler email sending settings yourdomain.com
```

A subdomain counts as a separate sending domain. If you would rather send from `mail.yourdomain.com`, onboard that instead and use it in the `from` address below.

## 4. Add the send binding

Add to the top-level config in `apps/api/wrangler.jsonc`. Bindings are not inherited by `env.dev` and `env.e2e`, and those two use `dev-outbox` anyway, so leave them alone.

```jsonc
"send_email": [{ "name": "EMAIL", "allowed_sender_addresses": ["vision@yourdomain.com"] }],
```

`allowed_sender_addresses` is optional and worth having: the binding then cannot send from any other address. The sender must be on the onboarded domain.

## 5. Wire the mailer (code change needed)

**Not done yet.** The adapter exists (`CloudflareEmailMailer` in `packages/cf/src/mailer/cloudflare-email.ts`) but `apps/api/src/worker.ts` does not pass it a binding or a `from` address, so `MAILER=cloudflare` fails at start-up with "needs a send_email binding and a sender address". Before you switch, make this small change:

1. `apps/api/src/env.ts`: add `EMAIL?: EmailSendBinding;` (type from `@vision/cf`) and `EMAIL_FROM?: string;` to `Env`.
2. `apps/api/wrangler.jsonc`, top-level `vars`: add `"EMAIL_FROM": "vision@yourdomain.com"`.
3. `apps/api/src/worker.ts`, in `buildApp`, pass the pieces to `createMailer`:

```ts
mailer: createMailer(config.mailer, {
  db,
  clock,
  email:
    env.EMAIL && env.EMAIL_FROM
      ? { binding: env.EMAIL, from: { email: env.EMAIL_FROM, name: 'Mantu Vision' } }
      : undefined,
}),
```

4. Run `npm run typecheck && npm test`, then deploy.

Keep this edit in its own commit. If you would rather not touch `Env` for the sender, hard-code the address, but a var is easier to change later.

## 6. Switch MAILER

In `apps/api/wrangler.jsonc`, top-level `vars`:

```jsonc
"MAILER": "cloudflare",
```

Deploy again. The accepted values are `disabled`, `cloudflare` and `dev-outbox`. `dev-outbox` is refused in production.

What `disabled` does today: code requests still answer 202 (so nothing leaks), no email goes out. Creating a screening answers with `emailDelivery: "disabled"` and the creator copies the link by hand.

## 7. Test send

Raw delivery, outside Vision:

```bash
cd apps/api
npx wrangler email sending send \
  --from vision@yourdomain.com --from-name "Mantu Vision" \
  --to you@mantu.com --subject "Vision test" --text "It works."
```

Through Vision:

1. Open `https://vision.yourdomain.com/sign-in` in a private window.
2. Enter your work address. The 6-digit code should arrive within a minute.
3. Create a screening to a second address you control. Check the invitation arrives, the link opens, and the code step works.
4. Check the forward notice: verify a third address on the same link and confirm the creator is emailed.

If nothing arrives: `npx wrangler tail vision --format pretty` and look for mailer errors. The Workers binding rejects with an `E_*` code. Common causes: DNS not propagated, sender not on the onboarded domain, or the recipient is on the suppression list (the binding throws `E_RECIPIENT_SUPPRESSED`).

## Deliverability

- **DMARC.** Cloudflare adds a DMARC record with `p=reject` when none exists. That is strict. If you already publish DMARC, Cloudflare leaves it alone. Check with `dig TXT _dmarc.yourdomain.com +short`. For a new domain, many teams start at `p=none` with a report address, read the reports for a few weeks, then move to `p=quarantine` and `p=reject`. Edit the record only if you are sure your other mail sources pass SPF or DKIM.
- **One SPF record.** A domain must have exactly one TXT record that starts with `v=spf1`. Do not add a second.
- **Separate subdomain** for Vision mail if the root domain already sends Mantu mail, so a problem on one does not hurt the other.
- **Keep the From address stable**, and monitor the mailbox that receives bounces and replies.
- **Plain, short mail.** The templates carry a text part and a one-line privacy note. Do not add tracking pixels or link shorteners.
- **Warm up.** Start with internal recipients. Watch bounces before the first customer screening.
- Verify records any time: `dig TXT cf-bounce._domainkey.yourdomain.com +short`.

## Rolling back to no email

Set `MAILER` back to `disabled` and deploy. The admin sign-in link keeps working either way.

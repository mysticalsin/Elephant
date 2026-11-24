# Share reel and the sender's email

Tony,

This is the first inventory of VISION-SHARE-REEL-EXPOSES-SENDER-EMAIL for Vision at Mantu. The code was read on `origin/main` `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3`. It covers the five share events: share, reshare, link copy, revoke, and expire.

This is a roadmap entry. It does not change the product, deploy, or spend.

## What a verified buyer sees

On an active screening, `findShareByTokenHash` in `packages/db/src/repos/viewers.ts` loads the creator as `senderName` (`COALESCE(users.name, users.email)`) and `senderEmail` (`users.email`). `GET /api/public/s/:token/reel` in `apps/api/src/routes/public-share.ts` returns both. `Reel` in `apps/web/src/lib/viewer.ts` requires `sender.email`. `ScreeningRoom` passes that object to `SenderCard`, which prints the address under "Shared by" and puts it on the "Reply by email" link.

The reel test expects that address to be the creator's `sender.name@mantu.com` (`apps/api/test/public-share.test.ts`). The viewer check expects the reply link to be a `mailto` (`e2e/viewer.spec.ts`).

The landing, before a viewer session, returns `sender.name` only (`ScreeningLanding`). When the creator has no display name, that name is their email, because of the same `COALESCE`.

## The five events

### Share

`POST /api/shares` writes `share.create` and returns the screening id, the link, and the invite result. The audit records counts, expiry, watermark, and domain-lock size. The invite (`packages/core/src/emails/share-invite.ts`) is sent from Vision, and its heading uses `user.name`, or the email when the name is empty (`apps/api/src/routes/shares.ts`). After the buyer verifies, the reel above is what they see, address included.

Staff lists use the same name fallback (`creatorName` in `packages/db/src/repos/shares.ts`). The staff payload has no separate email field.

### Reshare

Vision records a reshare as a forward. A person who was not invited verifies on the same link. `ensureViewer` marks them `forward`. They receive the same reel, so they see the original sender's email. There is no second sender.

The creator is told by `forwardNoticeEmail`, delivered to `senderEmail`. The mail says the new viewer's address. The in-app notice is `share_forwarded`, and its payload is that viewer's address, the share, and the viewer id.

### Link copy

`GET /api/shares/:id/link` returns `{ url }` and writes `share.link_view` with no metadata (`CopyLink` labels this "Copy link"). The response is the screening URL. A revoked screening is refused. An expired, unrevoked screening still returns the URL, because this route checks `revokedAt` and leaves `shareState` to the public viewer. While the screening is active, anyone who opens that URL and verifies sees the reel, address included.

### Revoke

`POST /api/shares/:id/revoke` returns the id and `revokedAt`, and writes `share.revoke`. Disabling the creator writes the same action with reason `creator_disabled` (`apps/api/src/routes/admin-users.ts`). `shareState` treats revoked as final. The public landing is `{ state: 'ended' }`. The reel answers 410. `ScreeningEnded` says the screening has ended and asks for a new link. It carries no name and no email. Copying the link after a revoke is refused.

### Expire

There is no `share.expire` audit. `shareState` in `packages/core/src/shares.ts` returns `expired` when `expiresAt` is set and now is at or past that instant. A revoke still wins over an expiry. The public result matches revoke: ended landing, reel 410, and the ended page with no address. Staff move the date with `PATCH /api/shares/:id` (`share.extend`); that response is the id, the new expiry, and the status.

## Files

| Path | Role on main |
| --- | --- |
| `packages/db/src/repos/viewers.ts` | Loads `senderName` and `senderEmail` for the public share |
| `apps/api/src/routes/public-share.ts` | Reel returns `sender.email`; forward notice is mailed to that address |
| `apps/web/src/lib/viewer.ts` | `Reel.sender` includes `email`; landing sender is a name |
| `apps/web/src/routes/viewer/ScreeningRoom.tsx` | Passes `reel.sender` to the card |
| `apps/web/src/components/viewer/SenderCard.tsx` | Renders the address and the `mailto` link |
| `apps/web/src/routes/viewer/ScreeningLanding.tsx` | Shows the sender's name before verification |
| `apps/web/src/routes/viewer/ScreeningEnded.tsx` | Ended page for revoke and expire |
| `packages/core/src/emails/share-invite.ts` | Invite heading is the sender's name |
| `packages/core/src/emails/forward-notice.ts` | Reshare notice names the new viewer |
| `packages/core/src/shares.ts` | `shareState`: active, expired, revoked |
| `apps/api/src/routes/shares.ts` | Create, link copy, revoke, and extend |
| `packages/db/src/repos/shares.ts` | Staff `creatorName` uses the same name fallback |
| `apps/web/src/components/share/CopyLink.tsx` | Copies the fetched URL |
| `apps/api/src/routes/admin-users.ts` | Disable writes `share.revoke` |
| `apps/api/test/public-share.test.ts` | Expects the creator address on `GET /reel` |
| `e2e/viewer.spec.ts` | Expects the reply link to be a `mailto` |

Open pull requests already own several of these, so a later code change has to land with those owners: `public-share.ts` on 8, 30, 60, 63, and 67; `viewers.ts` on 30, 34, and 95; `viewer.ts` on 60 and 67; `ScreeningRoom.tsx` on 60; `ScreeningLanding.tsx` on 30 and 67; `ScreeningEnded.tsx` on 67; `shares.ts` (API) on 53, 67, and 74; `admin-users.ts` on 18; `admin.ts` on 18, 22, and 58; `public-share.test.ts` on 8, 30, 67, and 71; `e2e/viewer.spec.ts` on 32, 67, and 86. `SenderCard.tsx`, the two email templates, `packages/core/src/shares.ts`, `packages/db/src/repos/shares.ts`, and `CopyLink.tsx` have no open pull request. They stay held with the rest.

This entry leaves `packages/core/src/rooms.ts`, `packages/core/src/rate-limit.ts`, migrations, `spec.md`, `docs/state-machines.md`, `CHANGELOG.md`, and the pull request 60 docs unchanged.

## WP-13 hold

WP-13 holds this row. The decision is whether a verified buyer should see the sender's email. It covers an active share, a reshare, and a copied link that is still active. Revoke and expire already answer with the ended page. Product code, tests, and the share, viewer, and email sources stay as they are on main until you decide, and until the gates below are closed.

## Gates before implementation

All of these stay open. This inventory closes none of them.

- Devin CODE+BODY
- Sentinel
- Inspector APP-FIT
- Verified-by
- QA
- CUA
- Tony

Vision · Mantu Group

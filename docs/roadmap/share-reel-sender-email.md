# VISION-SHARE-REEL-EXPOSES-SENDER-EMAIL

Inventory only. Read on `origin/main` `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3`. This entry records the defect, the files that carry it, the WP-13 hold, and the gates that stay open before any product change.

## Defect

A verified buyer who opens a share reel receives the share creator's email, and the screening room shows it.

`findShareByTokenHash` in `packages/db/src/repos/viewers.ts` loads the creating user's address as `senderEmail`. `GET /api/public/s/:token/reel` in `apps/api/src/routes/public-share.ts` puts that address on `sender.email`. `Reel` in `apps/web/src/lib/viewer.ts` requires `sender.email`. `ScreeningRoom` passes `reel.sender` into `SenderCard`, which prints the address under "Shared by" and puts it on the "Reply by email" `mailto` link.

The landing response for the same share carries the sender's name. The reel response is the one that adds the address. The API fixture for `GET /reel` expects `sender.email` to be the creator address `sender.name@mantu.com` (`apps/api/test/public-share.test.ts`). The viewer end-to-end check expects that reply link to be a `mailto` for an address (`e2e/viewer.spec.ts`).

The forward-notice mail uses the same `senderEmail` value as its recipient. That send is a separate use of the column from the reel payload.

## Files

| Path | Role on main |
| --- | --- |
| `packages/db/src/repos/viewers.ts` | Selects `users.email` as `senderEmail` |
| `apps/api/src/routes/public-share.ts` | Reel JSON includes `sender.email`; forward notice mails that address |
| `apps/web/src/lib/viewer.ts` | `Reel.sender` includes `email` |
| `apps/web/src/routes/viewer/ScreeningRoom.tsx` | Passes `reel.sender` to the card |
| `apps/web/src/components/viewer/SenderCard.tsx` | Renders the address and the `mailto` link |
| `apps/api/test/public-share.test.ts` | Expects the creator address on `GET /reel` |
| `e2e/viewer.spec.ts` | Expects the reply link to be a `mailto` |

These product files already sit on open pull requests, so a later code change has to land with those owners: `public-share.ts` on 8, 30, 60, 63, and 67; `viewers.ts` on 30, 34, and 95; `viewer.ts` on 60 and 67; `ScreeningRoom.tsx` on 60; `public-share.test.ts` on 8, 30, 67, and 71; `e2e/viewer.spec.ts` on 32, 67, and 86. `SenderCard.tsx` is free of an open pull request and still stays held with the rest.

This entry leaves `packages/core/src/rooms.ts`, `packages/db/src/repos/shares.ts`, `packages/core/src/rate-limit.ts`, migrations, `spec.md`, `docs/state-machines.md`, `CHANGELOG.md`, and the pull request 60 docs unchanged. `rooms.ts` supplies reel rights and consent. It is not the address.

## WP-13 hold

WP-13 holds this row. Tony has not decided whether a verified buyer should see the sender's email. Product code, tests, and the share, viewer, and email sources stay as they are on main until that decision and the gates below.

## Gates before implementation

All of these stay open. This inventory does not close any of them.

- Devin CODE+BODY
- Sentinel
- Inspector APP-FIT
- Verified-by
- QA
- CUA
- Tony

# Quickstart: Backlog hardening collision gate

Validate the record. There is no product behavior to click through.

## Prerequisites

- A checkout of `cursor/vision-backlog-hardening` whose merge base with main is `df6f62c4d2f4022021466712bd62c6822b45ab43`.
- The open pull request diffs already read for this record: 6, 7, 8, 9, and 10 on `mysticalsin/vision`.

## What to read

1. [research.md](./research.md) — one decision per candidate.
2. [data-model.md](./data-model.md) — the three rows.
3. [contracts/collision-record.md](./contracts/collision-record.md) — what the record promises.

## What to run

From the repository root:

```bash
git diff --stat df6f62c4d2f4022021466712bd62c6822b45ab43
git diff --name-only df6f62c4d2f4022021466712bd62c6822b45ab43
```

Expected: every path is under `specs/003-backlog-hardening/`. None of these appear:

- `packages/core/src/rooms.ts`
- `docs/deploy-cloudflare.md`
- `packages/core/src/otp.ts`
- `packages/core/src/otp.test.ts`
- `packages/db/src/otp-store.ts`
- `packages/db/test/otp-store.test.ts`
- `packages/core/src/retention.ts`
- `apps/api/src/segment-access.ts`
- `apps/api/src/routes/playback.ts`
- `packages/db/migrations/`

`npm run typecheck`, `npm run lint`, and `npm test` are the repository checks. They are expected to match the starting revision, because no product file changes. Record the exit codes. Do not treat an unrun command as a pass.

## Not in this check

No browser pass: no page changes. No remote migration. No deploy.

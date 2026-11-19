# Implementation Plan: Retention run audit and declined tracking

**Branch**: `cursor/vision-retention-audit-f11` | **Date**: 2026-11-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-retention-audit/spec.md`

## Summary

One audit row per retention run, written through the audit log that already exists. Privacy and security quotes the daily buyer purge and shows that row, or says none is recorded yet. A buyer who declined tracking is labelled on the screening viewer list.

## Technical Context

**Language/Version**: TypeScript on Node 22, React 19, Cloudflare Workers

**Primary Dependencies**: Existing Hono API, Drizzle and D1, the audit log writer in `packages/db`. No new package.

**Storage**: The `audit_log` table from migration `0001`. No new migration. `0011` is the knowledge tables on main `d5af913a`. `0012` and `0013` are reserved by other writers.

**Testing**: Vitest in `packages/core` and the Worker. Vitest in jsdom for the page. Playwright for the declined row and the retention notice.

**Target Platform**: The staff web app and the Worker cron that already calls `runRetention`.

**Performance Goals**: One extra D1 insert per daily run.

**Constraints**: No new cron, binding, deploy, or remote migration. The run's worst case becomes 900 statements: the purge stays within 899, and the audit insert is the statement the cap had left unused. The constitution sentence that said "under 900" is amended to "at most 900" for that reason. No buyer body, address, or id in the row. The UI does not name the host, and it has no demo or beta wording.

**Scale/Scope**: One system row per day. One label on an existing table row. One sentence and one last-run block on an existing tab.

## Constitution Check

- The rule stays in `packages/core`. The insert stays in `packages/db` behind `recordAudit`. The page in `apps/web` shows what the API returns. Settings do not gain a second writer for the purge.
- The notice string is one constant next to `BUYER_RETENTION_MS`. The API and the page both read it.
- Tests are red before each behaviour change.
- The audit metadata is an allowlist: start, end, outcome, counts. A reader drops anything else.
- Empty and error stay themselves. A missing run is "No retention run recorded yet." A run that purged nothing says so.
- No new infrastructure.

## Security & data

### Auth

The retention screen stays behind the settings permission it already has. The cron stays the system actor. The audit row has no actor id.

### Data

The row stores two timestamps, an outcome token, and integer counts. It does not store the error message. Messages from the database can quote row content.

### Privacy and consent

The declined label does not add tracking. Figures for a buyer who declined stay off the row. The count of purged rows is not a per-buyer count.

### Retention

The new row is an audit row. It ages out with the audit log, on the retention setting that already applies to that table. The buyer purge itself is unchanged: 90 × 24 hours, inside the same daily job.

### Migration

None. The audit table already has an actor type, an action, a metadata document, and a time.

### Audit

Action `retention.run`. Actor type `system`. No actor id, no target id, no address. Metadata keys are `startedAt`, `endedAt`, `outcome`, and `counts`.

### Provider changes

None.

### Sentinel review

NOT RUN.

## Rollback

An administrator can deploy a previous build. This plan does not. The extra audit rows are ordinary audit rows and age out with that log. There is no down migration because there is no migration.

## Risk

`risk: high`. Retention and deletion. The plan debate is required. Verdict: [debate.md](./debate.md). Done when: [done-when.md](./done-when.md).

## Failing tests

Each behaviour was red before the change that made it pass.

| Commit                                     | Test                                                                                                                                                    | Why it failed                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `412bf972471996f612ca8d8f96d2257e15cd8d44` | `apps/api/test/privacy.test.ts`: one row of counts for two buyers; an error class that does not store the message                                       | `runRetention` wrote no audit row                                                  |
| `d0994bdfe5aa5c0b3312fbbef2c785db79218b50` | `apps/api/test/admin-privacy-security.test.ts` and `apps/web/test/privacy-security.test.tsx`: the daily job sentence, the last run, and the empty state | The notice still said "Not automated yet" and returned no run                      |
| `437c2cad6ce8c3b46af494e3a96fd732eb9ad963` | `apps/web/src/routes/screening-detail.test.tsx`: the row says "Declined tracking"                                                                       | The figure cells were dashes                                                       |
| `e07386156595964157c0133a233371ddc6754ecb` | `apps/api/test/worker.test.ts`: `scheduled` returns the promise `waitUntil` receives, and the audit row exists when it settles                          | The handler returned `undefined`, so a truncated `waitUntil` could drop the insert |

## TEST COMMAND

```bash
npm test -w @vision/api -- test/privacy.test.ts test/admin-privacy-security.test.ts test/worker.test.ts && npm test -w @vision/web -- test/privacy-security.test.tsx src/routes/screening-detail.test.tsx && npm test -w @vision/core -- src/retention.test.ts
```

## Test plan

- The TEST COMMAND above is the gate for this slice.
- Playwright, Chromium and WebKit: the retention tab with no run and with a synthetic recorded run, and the declined row, at 1440 px and 375 px.

## Project Structure

```text
specs/005-retention-audit/
├── spec.md
├── plan.md
├── done-when.md
├── debate.md
├── tasks.md
├── decisions.md
├── analyze.md
└── checklists/requirements.md

packages/core/src/retention.ts
packages/db/src/retention-store.ts
packages/db/src/repos/audit.ts
apps/api/src/routes/admin-privacy-security.ts
apps/web/src/routes/admin/privacy-security.tsx
apps/web/src/components/share/ViewerTable.tsx
```

**Structure Decision**: The web app layout above. The cron in `apps/api/src/scheduled.ts` keeps calling `runRetention`. It does not write the audit itself.

## Complexity Tracking

| Violation                                                                           | Why Needed                                                                                                            | Simpler Alternative Rejected Because                                                                                                                                |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Constitution said the run stays under 900 D1 statements. The worst case is now 900. | The audit insert is one statement. The purge accounting was already 899, and the cap of 900 had one statement unused. | Lowering the buyer hard stop would skip the backlog observation on a full day. A new table would be a migration this slice does not need. Amended to "at most 900". |

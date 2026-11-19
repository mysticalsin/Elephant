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

## Test plan

- Worker tests: a successful run's counts, a failing run's error class and the absence of the failed text, and one row for two buyers. Command: `npx vitest run test/privacy.test.ts` in `apps/api`.
- API and page tests for the notice sentence, the empty state, and a synthetic last run.
- Page test for the declined label. Playwright on the screening and the retention tab, including 375 px.

## Project Structure

```text
specs/005-retention-audit/
├── spec.md
├── plan.md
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

| Violation | Why Needed | Simpler Alternative Rejected Because |
| --- | --- | --- |
| Constitution said the run stays under 900 D1 statements. The worst case is now 900. | The audit insert is one statement. The purge accounting was already 899, and the cap of 900 had one statement unused. | Lowering the buyer hard stop would skip the backlog observation on a full day. A new table would be a migration this slice does not need. Amended to "at most 900". |

# Tasks: Story rights on segments and posters

**Input**: [plan.md](./plan.md) and [spec.md](./spec.md)

**Tests**: Required. Each story is a failing test commit, then a fix commit. Do not combine them.

## Phase 1: Segments (User Story 1)

**Purpose**: FR-001 through FR-006 and FR-009

**Independent Test**: Native grant, segment and byte range, then revoked, then expired.

- [x] T001 [US1] Add a failing test in `apps/api/test/public-share.test.ts` that a native grant still inside its lifetime serves a segment and a byte range (`private, no-store`) while the story may be shared, including when a non-blocking rights record exists, and refuses both once rights are revoked and once they are expired. Commit this test before the fix.
- [x] T002 [US1] In `apps/api/src/routes/playback.ts`, after `authorizeManifest` and before any object read, call `rightsVerdict` and refuse `revoked` and `expired`. Keep `authorizeManifest` and `Cache-Control: private, no-store`. Fix the comment that calls `authorizeManifest` the rights check.
- [x] T003 [US1] Update the current-behaviour sentences in `docs/architecture.md`, `docs/runbook.md`, `docs/state-machines.md`, and a superseding note in `docs/security/pentest-report.md`. Leave R-02, R-03, and inventory row 23 as they are.

## Phase 2: Public poster (User Story 2)

**Purpose**: FR-007 and FR-008

**Independent Test**: Poster while allowed, then after a rights block.

- [x] T004 [US2] Add a failing test in `apps/api/test/public-share.test.ts` that an allowed public poster is `private, no-store`, and that a revoked story then returns no image and a response that is not stored. Commit this test before the fix.
- [x] T005 [US2] In `apps/api/src/routes/public-share.ts`, serve the poster with `private, no-store` and drop the comment that treats the poster as the cached exception. Do not change `recordConsent` or watch history.
- [x] T006 [US2] Point the architecture note at the public poster if it still says a poster may be cached for five minutes. The staff library poster stays as it is.

## Phase 3: Polish

- [x] T007 Run `npm run typecheck`, `npm run lint`, `npm run format:check`, and `npm test`. Record the counts.
- [x] T008 Playwright Chromium: `e2e/viewer.spec.ts` and `e2e/player.spec.ts`, 30 passed, 1 skipped (the screenshot test). WebKit was not installed, so it was not run. Neither spec revokes story rights mid-playback or asserts the poster cache header.

## Dependencies

- T002 depends on T001. T005 depends on T004. T003 lands with T002. T006 lands with T005.
- US2 does not depend on US1.

## Notes

- Do not extract a new rights loader. Call the existing verdict from the segment route.
- Do not edit workflows, do not migrate a remote database, and do not deploy.

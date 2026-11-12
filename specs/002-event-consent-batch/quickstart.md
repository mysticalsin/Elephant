# Quickstart: Consent and watch-history erasure

Validation for rule B. No deploy, no remote database, no migration.

## Prerequisites

- Repository root, branch `cursor/vision-consent-withdrawal`
- Dependencies already installed (`npm ci` has been run in this environment)

## What to run

From the repository root.

1. The database tests, which include the withdrawal, the empty denial, the other viewer, the allow regression, and the in-flight play:

```bash
npm test -w @vision/db -- test/repos.test.ts
```

2. The HTTP tests, which include Allow-then-Decline, the receipt left unchanged, the other viewer, and the allow budget:

```bash
npm test -w @vision/api -- test/rooms.test.ts
```

3. The checks the pull request already requires:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
```

4. The viewer end-to-end spec, which withdraws consent and opens the privacy notice:

```bash
npx playwright test e2e/viewer.spec.ts --project=chromium
```

## Expected outcomes

- Before the production change, the tests rewritten for rule B fail because the play stored during the allow is still there after the denial.
- After the change, those tests pass: the denying viewer's events and totals are gone, the other viewer's are not, a play that races the denial is not stored, and an allow does not erase.
- `npm run typecheck`, `npm run lint`, and `npm run format:check` exit 0.
- The full unit suite passes. Counts belong in the pull request notes, not here, so a stale number is not copied forward.

## Not part of this check

Do not run a remote migration, `npm run deploy`, or a workflow edit.

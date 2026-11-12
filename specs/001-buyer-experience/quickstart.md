# Quickstart: proving the problem room

Validation guide for a later writer. This phase does not run it. Status of every command below: NOT RUN.

No production data. Use a synthetic story and a `.example` address, as `CONTRIBUTING.md` requires. Do not send mail. Do not deploy. Do not apply a remote migration.

## Before

The spec, plan and tasks in this directory are the contract. Tony authorized implementation on `cursor/vision-speckit-pilot`, not merged (card t892s3372). Sentinel has not reviewed plan.md "Security & data". Until that review is recorded, do not start an implementation task. This phase stops at the spec update.

## Setup

From the repository root, the contributor setup in `CONTRIBUTING.md` is enough. No new package is installed. `apps/api/wrangler.jsonc` is not edited. The production cron stays `0 3 * * *`. Dev and e2e stay with an empty cron list. Tests call the retention function directly.

## Red, then green

For each implementation task in [tasks.md](./tasks.md), run the test named on the preceding task and see it fail. Then make the change. Then see that test pass. The purge tests are among those tests. They are not optional.

The suite command, when those tests exist, is:

```bash
npm test
```

The files a writer adds are listed in [plan.md](./plan.md). Filter `npm test` to the new file while it is red so a failure is the one under test.

When the room UI changes, the browser suite is also required:

```bash
npm run e2e
```

That suite is not part of CI. `CONTRIBUTING.md` says the local run is the gate. Include the existing `e2e/rooms.spec.ts` journey so a private question still reaches an answer and a buyer confirmation.

## What a pass looks like

Synthetic data only.

1. With no template, a verified buyer opens the link and sees an unavailable room.
2. Staff approve one synthetic template and bind one cleared synthetic proof. The buyer sees the problem, the proof and its caveats. A template or proof that is not synthetic is refused, and no counsel step appears.
3. An illustrative proof is refused and is not shown as evidence.
4. An in-range save returns, an out-of-range save does not change the stored value, and a blank assumption shows as unknown. Replacing the value does not move the first-stored time.
5. A second verified buyer on the same link does not see the first buyer's value or brief.
6. Releasing the brief does not add a dev-outbox row.
7. The screening metric shows an error and no number when the count cannot be computed, and shows "no rooms in this window" with no rate when the test window has no opens.
8. A save creates no watch event after the buyer refuses analytics.
9. The existing private-question journey still passes.
10. One retention function, given a question, a calculator entry, an open mark, and a brief each first stored more than 90 × 24 hours ago, deletes all four. A younger row of each kind remains. No object key remains. The log has counts only.
11. An erasure before day 90 deletes that person's rows at once. A later purge does not recreate them. The audit entry has no question body, no answer, no assumption value, and no brief text.
12. `docs/gdpr/retention.md` states the 90-day full delete for questions, calculator entries, and brief text.

## After

Do not deploy. An admin deploys, per `CONTRIBUTING.md` and `docs/deploy-cloudflare.md`.

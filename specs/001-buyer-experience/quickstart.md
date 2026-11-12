# Quickstart: proving the problem room

Validation guide for a later writer. This pilot does not run it. Status of every command below: NOT RUN.

No production data. Use a synthetic story and a `.example` address, as `CONTRIBUTING.md` requires. Do not send mail. Do not deploy.

## Before

The spec, plan and tasks in this directory are the contract. Sentinel has reviewed plan.md "Security & data" (until then, do not start). Tony has authorized implementation in spec.md Clarifications with a message id (until then, do not start). A retention rule, if still OPEN, is supplied only inside a test. Do not invent a production period.

## Setup

From the repository root, the contributor setup in `CONTRIBUTING.md` is enough. No new package is installed.

## Red, then green

For each implementation task in [tasks.md](./tasks.md), run the test named on the preceding task and see it fail. Then make the change. Then see that test pass.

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
2. Staff approve one synthetic template and bind one cleared synthetic proof. The buyer sees the problem, the proof and its caveats.
3. An illustrative proof is refused and is not shown as evidence.
4. With no retention rule configured, a save stores nothing.
5. With a rule that exists only inside the test, an in-range save returns, an out-of-range save does not change the stored value, and a blank assumption shows as unknown.
6. A second verified buyer on the same link does not see the first buyer's value or brief.
7. Releasing the brief does not add a dev-outbox row.
8. The screening metric shows an error and no number when the count cannot be computed, and shows "no rooms in this window" with no rate when the test window has no opens.
9. A save creates no watch event after the buyer refuses analytics.
10. The existing private-question journey still passes.
11. No screen shows "6 6 6".

## After

Do not deploy. An admin deploys, per `CONTRIBUTING.md` and `docs/deploy-cloudflare.md`.

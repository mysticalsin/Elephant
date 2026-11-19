# Plan debate: Retention run audit

**Risk**: high. Retention and deletion.

**Voices**: optimist, pessimist, realist. At most 3 rounds.

**Head under debate**: `e3a97ff751af21c1028c1f9922908e5d9d679045`

## Round 1

**Optimist.** The audit document is built from a fixed list of count names and integer totals. The reader drops every other key. The tests put an address and an id in the failing delete and in a poisoned metadata document, and neither comes back. A thrown delete is caught per table, the class name is kept, and `recordRetentionRun` runs before the handler rethrows. The retention panel's empty state is "No retention run recorded yet." The standing sentence does not use the word "automated".

**Pessimist.** Four holes.

1. Buyer data. `recordAudit` will store whatever object it is given. A future edit that spreads the error, the backlog, or a row into `metadata` would put an address in the log. The allowlist has to stay the only writer, and the test has to keep failing if an address appears.
2. A run that fails in the middle. The outcome is written only after every table has been attempted. A throw inside `recordRetentionRun` itself leaves the deletes done and no row. A kill before that line does the same.
3. `ctx.waitUntil` truncation. `apps/api/src/worker.ts` registers the purge with `waitUntil` and returns nothing. The scheduled event can end when the handler returns. Work still inside `waitUntil` can be dropped. Deletes already committed stay deleted. The audit insert, which is last, never runs. The panel then shows the empty state for a purge that did happen.
4. The notice. "No retention run recorded yet." is honest. The sentence above it still says the data "is purged by a daily scheduled job" when no row exists. That must not slide back into the word "automated", and the empty state must stay on screen beside it.

**Realist.** Points 1 and 4 hold on the current code. The writer lists the count keys. The reader uses `retentionRunFromMetadata` and returns null for a bad document. The empty panel does not contain "automated". Point 2 holds for a thrown statement: the class is stored and the message is not. It does not hold for a process that dies first. Point 3 is a defect. The handler's return value is `undefined`, so the event lifetime is only whatever `waitUntil` is granted after the handler has finished.

## Round 2

**Optimist.** Returning the same promise from the scheduled handler, and still passing it to `waitUntil`, keeps the event open until the insert settles. No second row. No new outcome word. A kill after that still cannot write, and the empty state remains the honest report of "no row".

**Pessimist.** Agree, if the returned promise is the same promise `waitUntil` receives. A second, shorter promise would bring the truncation back. Do not write a "started" row. The log is append-only, and a second row would break one row per run. Do not invent an outcome for a process that died. The panel must keep the word "automated" out when `lastRun` is null.

**Realist.** The product change is the scheduled handler only. The failing test is that `worker.scheduled` returns a promise, and that the audit row exists when that promise settles. The notice and the allowlist stay as they are. A new assertion locks the word "automated" out of the empty panel. That assertion passes on the current copy, so it is a lock, not a fix.

## Round 3

**Optimist.** Agreed.

**Pessimist.** Agreed. The handler returns the waited promise. Nothing else in the product changes.

**Realist.** Agreed.

CONSENSUS: AGREED

The scheduled handler returns the promise it passes to `waitUntil`. One audit row, written after a thrown failure and before the rethrow, stays the outcome. No start row. The empty notice does not say "automated".

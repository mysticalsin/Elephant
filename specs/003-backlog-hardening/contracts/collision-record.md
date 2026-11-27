# Contract: Collision record

A reviewer can answer, from this directory alone, what happened to each backlog candidate.

## Reader

One reading of [research.md](../research.md) plus the table in [data-model.md](../data-model.md).

## Guarantees

1. There are three candidates: rights dates, the deploy note, and overlapping sign-in codes.
2. Each candidate has exactly one outcome: dropped, deferred, or done.
3. A dropped or deferred candidate names the open pull request and the document that caused the stop.
4. The product diff for this branch does not include a dropped or deferred candidate's documents.
5. The product diff does not include retention, segment access, playback, upload claim, consent or event paths, or migrations.
6. The sign-in overlap is deferred, not done.

## Out of contract

This record does not choose a time zone for a future rights-date display. It does not edit pull requests 6, 7, 8, 9, or 10. It does not merge.

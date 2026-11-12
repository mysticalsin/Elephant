# Data model: Collision record

No product entity is added. Nothing is stored in the database. The only model is the written record in this directory.

## Collision record

| Field        | Rule                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| Candidate    | One of `rights-dates`, `deploy-note`, `sign-in-overlap`. Exactly three rows.                                  |
| Outcome      | Exactly one of `dropped`, `deferred`, `done`.                                                                 |
| Open changes | The pull requests whose diff contains a file the candidate would edit. Empty only when the outcome is `done`. |
| Documents    | The repository paths that caused the stop.                                                                    |
| Reason       | Why the outcome is not `done`, or why it is.                                                                  |

A candidate has one outcome. `deferred` is only for the sign-in overlap when it meets the open sign-in change. `dropped` is for a candidate that shares a file with an open pull request and was not given a deferral rule. `done` would mean this branch changes the product for that candidate. This slice has no `done` row.

## Rows

The filled rows are the decisions in [research.md](./research.md):

| Candidate       | Outcome  | Open changes |
| --------------- | -------- | ------------ |
| rights-dates    | dropped  | 7, 8         |
| deploy-note     | dropped  | 6            |
| sign-in-overlap | deferred | 10           |

## State

There is no lifecycle. The record is written once for this starting revision and these five open pull requests. It is not updated when those pull requests later merge. A later slice starts from the revision it is cut from.

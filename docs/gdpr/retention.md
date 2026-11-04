# Retention

What Vision deletes, when, and how. Source of truth: `packages/core/src/retention.ts` (rules) and `packages/db/src/retention-store.ts` (queries). If this page disagrees with them, the code wins.

## How it runs

- A cron trigger runs the job daily at **03:00 UTC** (`"crons": ["0 3 * * *"]` in `apps/api/wrangler.jsonc`). It does not run in the `dev` and `e2e` environments.
- Each table is deleted in batches of **500 rows**, up to **112 batches per table per run** (56,000 rows). A bigger backlog drains over the following days. The cap keeps a run under D1's per-invocation statement limit.
- A failing table is logged by name (`retention.failed`, with the error class only) and skipped. The others still run. The run then fails so the cron history shows it. The next run retries.
- Logs carry table names and counts, never row content (`retention.done`).
- Check it: `cd apps/api && npx wrangler tail vision --search retention`.

## The rules

| Data (table) | Deleted when | Default |
|---|---|---|
| Sign-in codes and admin links (`otp_challenges`) | Created more than 24 hours ago | 24 hours |
| Staff sessions (`sessions`) | Absolute expiry reached, or not seen for the idle limit | 7 days absolute, 8 hours idle |
| Viewer sessions (`viewer_sessions`) | `expires_at` reached: the screening's end or 7 days, whichever is first | up to 7 days |
| Rate-limit counters (`rate_limits`) | Window started more than 24 hours ago (keys can hold email addresses and network prefixes) | 24 hours |
| Dev outbox (`dev_outbox`) | Created more than 7 days ago. Development and e2e only. | 7 days |
| Viewing events (`view_events`) | Older than the retention setting | **24 months** |
| Audit log (`audit_log`) | Older than the retention setting | **24 months** |
| Read notifications (`notifications`) | Read more than 90 days ago. **Unread ones are kept.** | 90 days |

### The retention setting

One setting, `retentionMonths`, drives viewing events and the audit log. Admin portal: **Settings** > **Retention**. Allowed range 1 to 60 months. A missing or out-of-range stored value falls back to 24. A month is counted as 30.44 days (365.25 / 12). Changes are audited (`settings.update`) and apply at the next daily run. A shorter setting deletes older rows at that run.

### What stays

- **Aggregate totals** (`view_stats`: opens, plays, watch time, furthest point, completion per viewer per video) are kept when events are deleted. Totals carry no timeline. They link to a viewer row.
- Screenings, their items, and the library itself.

## Not purged by the daily job

These stay until someone deletes them:

| Data | Why it matters | What ends it |
|---|---|---|
| `viewers` rows (email, domain, first and last seen, origin) | Personal data of external people, kept after their events are gone | Privacy erase (email replaced by `erased`) |
| `share_recipients` (invited emails, invite time) | Personal data | Privacy erase |
| `shares` (title, personal message) | The message can name people | Not deleted automatically |
| Staff `users` rows | Needed for ownership and audit | Manual, see [dsar-procedure.md](dsar-procedure.md) |

This is a gap against the privacy notice, which says viewing activity is deleted after 24 months. Events are. The viewer's address is not. Decide one of: purge viewers and recipients of screenings that ended more than N months ago (needs a code change), or reword the notice. Tracked in the maintainer notes of [privacy-notice.md](privacy-notice.md).

## Deleting a video

Deleting a video (admin) removes its metadata and its R2 files, and keeps a tombstone row so screenings show "no longer available". Share items stay. Search chunks and vectors are removed. R2 deletion is permanent: there is no restore.

## Backups

D1 Time Travel keeps 30 days of history. A restore brings back rows the job deleted, up to 30 days back. After a restore, run the job's effect again (it runs on its own at 03:00 UTC), and re-apply any privacy erase done since the restore point. See [runbook.md](../runbook.md#backups).

## Erased viewers and analytics

An erase deletes that person's viewing events. Period analytics are computed from events, so counts for past periods can go down after an erase. The analytics page says so. Totals in `view_stats` and the per-screening headline numbers do not change.

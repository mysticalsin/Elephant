# PREMERGE vision #82 #89 #67 #74

Read-only review of the named heads, code and body, in that order. None of the four heads moved, so none is VOID. Main is still `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3`. Project-owned #93 at `89f4b3cbd98a6e8a3a7e4822536bae3e23701e58` stays out of the verdict. Its merge-tree with each of these four heads is clean.

**SUBSTITUTE.** GitHub Actions is budget-blocked. The local substitute is `npm run typecheck`, `npm run lint`, and `npm test` twice on each exact head. Typecheck and lint exited 0 once per head. The two test runs were sequential, identical, 0 skipped, exit 0. `services/media` is untouched, so `uv run pytest` was not run. End-to-end browsers were not re-run.

Forge used for every head:

| | |
| --- | --- |
| a | Identity. The head is the named SHA, the base is main `d9e049a9`, and a named tree matches. A moved head would be VOID. |
| b | The diff is the change the body describes. No secrets, no renumbered migration that is already on main. |
| c | Red first. The named red commit fails the new assertion. The fix makes that assertion pass, and the full suite stays green. |
| d | Security. Collapsed auth answers stay collapsed. A HIGH finding stays PENDING until a Sentinel record says AGREED. |
| e | Merge-tree against main is clean. Overlapping peers are reported. #93 is not a gate. |
| f | The body matches the pull request template, and its counts, revert list, and risk line match this tree. |

## Verdict

| PR | Head | Result |
| --- | --- | --- |
| #82 | `7ddc21c6e6316ea670b9d2ff1934128023f49df7` | Clear to merge first. The prefix check passes on main and fails the colliding migration peers. |
| #89 | `21b5136285571132745d7a5d62b63092cdcaa151` | Code holds. **Sentinel CONSENSUS PENDING.** No merge until AGREED. |
| #67 | `1a025207dd3d3b2be5e2c5b91fdd51d0ac21299a` | Loop 3 response oracle and the unknown/dead prepare count hold. **Sentinel CONSENSUS PENDING.** |
| #74 | `5678dfbb9ae434350ee907deb2f75191b4f53ec9` | Clear on the 10,000 threshold and the floored compact figures. |

#67 and #74 both edit `apps/web/src/routes/screening-new.tsx` and do not merge cleanly with each other. Each is clean against main.

## #82 — merge-first migration check

https://github.com/mysticalsin/vision/pull/82

| | |
| --- | --- |
| Title | Check D1 migration prefixes for duplicates, gaps, and bad names |
| Branch | `chore/migration-prefix-check` |
| Base | `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3` |
| Head | `7ddc21c6e6316ea670b9d2ff1934128023f49df7` |
| Tree | `5458a8de32137d3c4a9868560ccbc7d432348226` |
| State | Open, not draft. Merge-tree against main is that same tree. |

### Code

Five files, no SQL renamed and no remote migration applied. `scripts/migration-prefix.ts` reads every `migrations_dir` from Wrangler jsonc, ignores Durable Object `migrations` tags, and checks top-level `NNNN_name.sql` only. Prefixes must be unique and contiguous from `0001`. The only allowed absence is `0009`, which main still skips between `0008_synthetic_origin.sql` and `0010_access.sql`. A later `0009_name.sql` still passes. When `meta/_journal.json` is present, its tags must be the SQL stems and its `idx` values must run `1, 2, 3, ...`. Main's journal is dense (`idx` 9 is `0010_access`), so the historical file gap and the journal index are different sequences, and both pass.

The check is on `vitest.checks.config.ts`, so `npm test` runs it. `npm run typecheck` now includes `tsc --noEmit -p scripts` for the two new files. The real migrations directory on this head reports no problems, and the same checker on main's migrations directory reports none.

### Red first

Red `2593a063a54778ba211ce4ee9d1ba69bd4df4911` stubs `migrationPrefixProblems` to return `[]`. The new file then fails 5 and passes 4. The duplicate case fails with an empty list where `duplicate` is required. Fix `7ddc21c6` is the head. The full suite on that head passes, including the 9 cases in `scripts/migration-prefix.test.ts`.

### SUBSTITUTE

Typecheck exit 0. Lint exit 0. `npm test` twice, identical, 0 skipped, exit 0:

| Workspace | Files | Tests |
| --- | ---: | ---: |
| api | 46 | 923 |
| web | 60 | 407 |
| cf | 13 | 143 |
| core | 55 | 622 |
| db | 12 | 111 |
| root checks | 12 | 40 |
| total | 198 | 2246 |

The body table matches these counts.

### Forge

| | |
| --- | --- |
| a | Head, base, and merge-tree match. Not VOID. |
| b | The diff is the checker, its tests, the Vitest include, and the scripts tsconfig. No migration file changes. |
| c | Red failed on the duplicate, the gap, the bad name, and the journal. Green suite passes. |
| d | This is a CI guard, not an auth change. It does not apply migrations. |
| e | Clean against main, #89, #67, #74, and #93. Migration peers are below. |
| f | Summary, How I checked it, and the checklist are present. Screenshots are correctly omitted. The branch checkbox stays open because the branch is `chore/`, and the template asks for `feat/`, `fix/`, or `docs/`. The two revert lines match the two commits, fix then red. Counts match. `Verified-by` in the body is still PENDING; this section is the verification. |

### Merge-tree, merge first

`#82` adds no SQL, so a peer's own migration folder is what the check sees after this lands and that peer is updated onto main.

| Peer | Current head | Git merge with #82 | Prefix check |
| --- | --- | --- | --- |
| #18 | `075354924920` | Clean | Passes. Adds `0012_upload_claim.sql` and `0013_pending_upload_abort.sql`. |
| #51 | `ea33ce814dd3` | Clean | Passes alone. Adds `0012_privacy_erase_jobs.sql`. |
| #18 then #51 | | Journal conflicts | Duplicate `0012` (`0012_upload_claim.sql` and `0012_privacy_erase_jobs.sql`). |
| #22 | `2c810243e00a` | Clean | Fails. Missing `0012` through `0016` (`0017_knowledge_drafts.sql`, `0018_knowledge_confidential.sql`, `0019_user_job_title.sql`). |
| #26 | `ad34989691c0` | Conflicts in `vitest.checks.config.ts` only | Fails. Missing `0012`, `0013`, and `0014` (`0015_company_facts.sql`, `0016_bids.sql`, `0017_bid_send_confirmations.sql`). |
| #22 then #26 | | Conflicts, including `meta/_journal.json` | Duplicate `0017`, plus the gaps. |
| #58 | `fa27a938f881` | Clean | Fails. Missing `0012` through `0019` (`0020_query_indexes.sql`). |

Main itself passes. Landing this PR first makes the next migration PR fail CI until its number is the next free one. Two open PRs that each look valid alone (`#18` and `#51`, both using `0012`) still collide only when both are in the same tree. The journal conflicts in that case as well, because both append a different `idx` 11.

## #89 — one open OTP code per slot

https://github.com/mysticalsin/vision/pull/89

| | |
| --- | --- |
| Title | fix: keep one open OTP code per slot |
| Branch | `fix/otp-single-active-code` |
| Base | `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3` |
| Head | `21b5136285571132745d7a5d62b63092cdcaa151` |
| Tree | `7b0d097657bdf16904dd1a986b9b6c5b606b2e0d` (matches the body) |
| State | Open draft. Merge-tree against main is that same tree. |
| Risk | HIGH |

### Code

`issueOtp` now calls `replaceActive`. The D1 store invalidates the open rows and inserts the new challenge in one `db.batch`, so the two writes commit together. `verifyOtp` loads every open row for the slot, ignores expired rows, and returns `locked` when any live row is already at 5 attempts. One `incrementOpenAttempts` bumps every open unexpired row, then every returned hash is compared with `constantTimeEqual`. A match consumes every open row in the slot through `consumeOpen`, which freezes the matched ids in a `MATERIALIZED` CTE before the update. Staff verify in `apps/api/src/routes/auth.ts` still collapses `invalid`, `expired`, and `locked` into one `Invalid or expired code`.

The rate limiter is unchanged. The diff is the six OTP files only.

The red D1 test really did overlap: six parallel `issueOtp` calls left 6 open rows and 6 codes signed in. After the fix the same test expects one open row and one sign-in, and the suite passes. The route test still has to put the mailed rows back to open, because the workerd pool finishes one request before the next. That reopened state is what verify now collapses to one session.

A burst still sends every email that gets through the existing limit. Only the latest code in the slot verifies. The body states that limit, and the code matches it.

### Sentinel

**CONSENSUS PENDING.** The body says no merge without AGREED. This review found no AGREED record on the pull request (no review, no consensus comment). Inspector APP-FIT is also PENDING in the body. This review does not supply either record.

### Red first

Red `ea95a40ea5191bbfbe4701e2185c39f9251585c7`:

- Core: 6 open rows and 6 sign-ins, where the test requires 1 and 1. The shared-budget cases fail with it.
- D1: the same 6 open rows and 6 sign-ins.
- API route: 4 sign-ins and 4 sessions, where the test requires 1 and 1.

Fix `21b5136285571132745d7a5d62b63092cdcaa151` is the head. The full suite passes.

### SUBSTITUTE

Typecheck exit 0. Lint exit 0. `npm test` twice, identical, 0 skipped, exit 0:

| Workspace | Files | Tests |
| --- | ---: | ---: |
| api | 46 | 924 |
| web | 60 | 407 |
| cf | 13 | 143 |
| core | 55 | 627 |
| db | 12 | 118 |
| root checks | 11 | 31 |
| total | 197 | 2250 |

The body matches these counts.

### Forge

| | |
| --- | --- |
| a | Head, base, and tree match. Not VOID. |
| b | The diff is the single-active OTP write, the shared attempt budget, and the tests. No limiter edit. |
| c | Red showed six live codes. Green suite passes on the head. |
| d | **Sentinel CONSENSUS PENDING.** HTTP failures stay one answer. Comparison stays constant-time per hash. Time still grows with leftover open rows; a normal slot has one after `replaceActive`. |
| e | Clean against main, #82, #67, #74, and #93. |
| f | Template sections are present, including Screenshots marked as not a UI change. The branch checkbox matches `fix/`. The docs checkbox stays open; the behavior change is described in the body and not in product docs. Revert lines match the two commits. Risk line is HIGH and PENDING. Counts match. |

### Merge

Merge waits on Sentinel AGREED. The code and the substitute suite are ready for that review.

## #67 — loop 3, screening link oracle

https://github.com/mysticalsin/vision/pull/67

| | |
| --- | --- |
| Title | Fix screening, review, and retention copy |
| Branch | `fix/ux-sense-sweep3` |
| Base | `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3` |
| Head | `1a025207dd3d3b2be5e2c5b91fdd51d0ac21299a` |
| Tree | `b467ef7a05a1c56f11637887296b20f62d3cd45b` (matches the body) |
| State | Open draft. Merge-tree against main is that same tree. |
| Risk | HIGH |

### Code

Before a session, `GET /api/public/s/:token` hashes the token, looks it up, and returns `{state:"verify"}` for a live link, a dead link, and an unknown token. It does not return the sender, the title, the expiry, or a domain lock. `viewerContext` treats a missing session as 401 for live, dead, and unknown. A session that still belongs to a link that has ended is 410, and consent withdrawal for that session still returns 200.

Unknown and dead consent both HMAC the cookie and call `findSessionForWithdrawal`. An unknown token uses `UNKNOWN_SHARE_ID` (`00000000000000000000000000`) so the lookup still runs. The identical-response test counts prepares and session lookups. It does not compare wall-clock time. On the red commit, unknown consent had 0 session lookups and revoked consent had 1. On this head those three tokens (unknown, revoked, expired) match on status, body, headers, and prepare counts for the landing, the reel, and consent, including a forged cookie.

Live, dead, and unknown also match on status, body, and headers for those three routes, with and without a forged cookie. The page shows the email step until a session exists. The ended page is for a session that has been told the screening is over.

With a cookie present, the live path and the dead path still use different session statements: `findSession` (join to viewers, expiry predicate) and `findSessionForWithdrawal` (no join, no expiry). Each is one prepare, and a forged cookie misses both. The live/dead test does not count prepares. The HTTP answer matches. The statements do not.

`Uploader.tsx` and `uploader.test.tsx` are identical to main. This PR does not take the checkbox lines #72 owns.

`normaliseRoleSections` drops `winloss` from role unions because that page is not in the product. The union test covers it. The 4 November attack rows stay, with a note that the current landing is `verify`. `B1.a`, `B1.b`, `D3.a`, and live check `L4` expect `{"state":"verify"}`. After revoke, a session still loses the reel, grants, and events.

### Red first

Loop 3 red `ad1ccc7d7858fa2892bc7816433b97479d7b01eb` fails two tests in `public-share.test.ts`:

- Unknown versus revoked consent: `sessionLookups` 0 versus 1, same status 410.
- Live versus dead landing: both status 200, and the live body still carries sender, title, item count, expiry, and `access.limited`.

Fix for that pair is `f55eb84482ea039917385d47ddb8a27298d9c80f`. The head is the later docs commit. The full suite on the head passes.

### SUBSTITUTE

Typecheck exit 0. Lint exit 0. `npm test` twice on the exact head, identical, 0 skipped, exit 0:

| Workspace | Files | Tests |
| --- | ---: | ---: |
| api | 46 | 926 |
| web | 67 | 424 |
| cf | 13 | 144 |
| core | 55 | 625 |
| db | 12 | 111 |
| root checks | 11 | 31 |
| total | 204 | 2261 |

The body's per-workspace test counts match. The body recorded those counts on `1ac87cde` and a docs check on this head. This substitute ran the full suite on this head.

Public-share and consent end-to-end runs claimed in the body were not repeated here.

### Forge

| | |
| --- | --- |
| a | Head, base, and tree match. Not VOID. |
| b | Landing, reel, and consent answers match the loop 3 claim. Uploader files match main. |
| c | Red showed the prepare-count split and the landing leak. Green suite passes. |
| d | **Sentinel CONSENSUS PENDING.** Response oracle on the tested routes is closed. Database-work parity is closed for unknown, revoked, and expired. Live and dead session SQL still differ when a cookie is present. |
| e | Clean against main and against #72 at the body's `bdd4d77a9ef8` and at the current head `8fa6e3830f38`. The merged `Uploader.tsx` equals current #72. Conflicts with #74 in `screening-new.tsx`. Clean with #82, #89, and #93. |
| f | Summary, loop 3, risk, revert (11 commits, 11 revert lines), and checklist are present. There is no Screenshots section; the template asks for one when the UI changes. The substitute counts match the claimed test totals. `Verified-by` remains PENDING in the body. |

### Merge

Merge waits on Sentinel AGREED. #72 can follow on its own uploader copy. #74 needs a resolution of `screening-new.tsx` (keep this PR's empty-library and mailer copy, and keep #74's in-flight submit ref).

## #74 — loop 3, compact share figures

https://github.com/mysticalsin/vision/pull/74

| | |
| --- | --- |
| Title | fix(web): ignore a second submit and honour reduced motion |
| Branch | `fix/a11y-a2-submit-motion` |
| Base | `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3` |
| Head | `5678dfbb9ae434350ee907deb2f75191b4f53ec9` |
| Tree | `3b749770e32238380a20dc5619eb9669f9872827` (matches the body) |
| State | Open draft. Merge-tree against main is that same tree. |
| Risk | Low, as stated |

### Code

Counts below 10,000 stay full en-GB digits. From 10,000 the figure is floored to one decimal in the current unit (`k`, `m`, `bn`, `tn` from `Intl`), and the exact count is the `aria-label` and the `title`. Checked values:

| Count | Shown |
| --- | --- |
| 9,999 | `9,999` |
| 10,000 | `10k` |
| 10,001 | `10k` |
| 99,999 | `99.9k` |
| 100,000 | `100k` |
| 456,799 | `456.7k` |
| 999,999 | `999.9k` |
| 1,000,000 | `1m` |
| 1,099,999 | `1m` |
| 1,100,000 | `1.1m` |
| 1,323,579 | `1.3m` |

`1,099,999` shows as `1m` because one decimal of a million floors to `1.0`, which is printed as `1`. The exact count stays on the label and the title. The same rule is why `10,001` shows as `10k`. The body states the threshold and the 99,999 / 999,999 edges.

Watch time and average completion are not compacted. The UTC caption is unchanged. Reduced motion does not start the watermark interval, and a later `change` event starts or stops it. Staff sign-in, viewer email, and new-screening submit ignore a second submit in the same turn with a ref, and allow another submit after the request settles.

### Red first

Loop 3 red `3bae810ae455fd4b4d152af9ad3f1493f1288818`: 1 failed, 2 passed. `99,999` rendered as `100k`, and the test requires `99.9k`. The 9,999 / 10,000 / 10,001 cases were already passing, so the failure is the rounded bucket. Fix `5678dfbb` is the head. The full suite passes.

### SUBSTITUTE

Typecheck exit 0. Lint exit 0. `npm test` twice, identical, 0 skipped, exit 0:

| Workspace | Files | Tests |
| --- | ---: | ---: |
| api | 46 | 923 |
| web | 65 | 414 |
| cf | 13 | 143 |
| core | 55 | 622 |
| db | 12 | 111 |
| root checks | 11 | 31 |
| total | 202 | 2244 |

The body table matches. The claimed a11y end-to-end run (143 passed) was not repeated here.

### Forge

| | |
| --- | --- |
| a | Head, base, and tree match. Not VOID. |
| b | The diff is the submit guard, reduced motion, the UTC caption, and the floored compact counts. |
| c | Red failed on `100k` versus `99.9k`. Green suite passes, including 9,999, 10,000, and 10,001. |
| d | Low. The exact count remains the accessible name. No auth change. |
| e | Clean against main, #72 at `8fa6e3830f38`, #82, #89, and #93. Conflicts with #67 in `screening-new.tsx`. |
| f | Template sections are present. The branch is `fix/`. Screenshots says no images are attached; the template asks for before and after on a UI change. The media checkbox is marked not applicable, which matches the diff. Revert lines match the seven commits. Counts match. `Verified-by` in the body is still PENDING; this section is the verification. Inspector APP-FIT FIT is the body's statement from the earlier loop. |

### Merge

Clear against main. Land beside #67 only after `screening-new.tsx` keeps both the copy from #67 and the submit ref from this PR.

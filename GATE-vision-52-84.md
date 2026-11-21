# GATE Vision #52 and #84

Read-only CODE+BODY gate of pull requests 52 and 84 as one unit. No push, comment, approval, or merge was made on either pull request. Heads were read again at the end of the gate and still match the pins, so the unit is not VOID.

| PR  | Head                                       | Tree                                       | Base                                                                          |
| --- | ------------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------- |
| #52 | `932566a7b80f45cdcfa0f8fd79fd57d5af385817` | `5de22d1f614c683121563173c83d015181399702` | `main` `d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3`                             |
| #84 | `0065860114933c16e7c23c4b37ff1fea44c53821` | `8348bdfc4cfd06528369038a7b4ec9e074271991` | `fix/dev-outbox-and-link-prefetch` `932566a7b80f45cdcfa0f8fd79fd57d5af385817` |

#84 is two commits on top of #52. Red `cacc3d720a740245db9c8ea44150391583798bc5` has parent `932566a7b80f45cdcfa0f8fd79fd57d5af385817`. The unit tree is the #84 head.

## #52 body

Raw API body sha256 (JSON-decoded `body`, no extra newline): `69aa768ef51d53d9323b76fbefc0e48818d9d3fba133c4a34cff98ed06a727cb`. Matches the pin.

Verified-by verbatim: `Verified-by: PENDING`

Inspector APP-FIT verbatim: `Inspector APP-FIT: PENDING`

Ask row, present:

| Ask                                                                                            | Source                                      |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Keep the dev outbox on loopback, and spend an admin sign-in link only after the admin confirms | Tony <mysticalsin@users.noreply.github.com> |

That mailbox is the `Co-authored-by` trailer on every commit in the unit. `mysticalsin` owns the repository. Other history is authored by Tony <tony.walteur@gmail.com>. The row names a real account.

Risk text: `Risk: HIGH with Sentinel`. There is no line `CONSENSUS: AGREED`, and the head SHA is not bound to a Sentinel consensus. Auth routes are HIGH, so this row fails.

Revert block, newest first, full SHAs, no merge commits so `-m 1` does not apply:

```
git revert 932566a7b80f45cdcfa0f8fd79fd57d5af385817
git revert 98ef077074de9d4f152959a699344e0e7d668f51
git revert 883033f599a6d99936b122a5ef071823eb0a02a4
git revert 5874d7d316aa7376b4eac615a611a9bede3d05d6
git revert 1a840095956417aef629e3333c90b148641d559e
git revert d2c3a2abad76880f3dd7b6df64282bcce78a99fb
```

Each line omits `--no-edit`. The required form is `git revert --no-edit <full sha>`.

Known limits: present (per-IP auth POST limiter left unchanged, with the two source hashes, and the reduced-motion rule).

SUBSTITUTE CI line, present: `SUBSTITUTE CI: Actions is budget-blocked. Local commands and counts stand in for the workflow.`

## #84 body

Raw API body sha256: `4180cf691d406999154b93ecf19bd3eaeee556f708f4d321c7d79941d3f8245c`. Matches the pin.

Verified-by verbatim: `Verified-by: PENDING`

Inspector APP-FIT verbatim: `Inspector APP-FIT: PENDING`

Ask row, present:

| Ask                                                                                                                | Source                                      |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Canonicalise sensitive paths before referrer and cache checks, and let the stylesheet own the reduced-motion delay | Tony <mysticalsin@users.noreply.github.com> |

Same real account identity as #52.

Risk text: `Risk: HIGH` and `Sentinel CONSENSUS PENDING (no merge without AGREED)`. That is an explicit hold. It is not `CONSENSUS: AGREED`, and it is not bound to `0065860114933c16e7c23c4b37ff1fea44c53821`.

Revert block, newest first, full SHAs, `--no-edit` present, no merges:

```
git revert --no-edit 0065860114933c16e7c23c4b37ff1fea44c53821
git revert --no-edit cacc3d720a740245db9c8ea44150391583798bc5
```

Known limits: present. The limit says a merge that keeps only `applyCachePolicy` leaves the token page on `public, max-age=0`, and that the resolution belongs in #64. That description matches the merge-tree below.

SUBSTITUTE CI line, present, same sentence as #52.

## Code

`canonicalRequestPath` in `apps/api/src/paths.ts` is the only canonicaliser. It decodes with `decodeURIComponent` at most 4 times (`PATH_DECODE_BOUND` at line 15), returns null when decoding throws, when the bound is the only reason the loop stops, or when a `%` remains, then case-folds with `toLowerCase`, collapses slashes, and resolves `.` and `..`. Matching uses both the pre-dot surface and the resolved path (`matchesRoute`, line 89), so a secret that `..` would erase stays sensitive when the unresolved string is what the function sees.

Call sites are `prefetchExclusion` and `isNoReferrerPath`. `security-headers.ts` uses those results only to set `Cache-Control` and `Referrer-Policy`. `app.ts` serves static files with `options.assets(c.req.raw)`. `GET /api/auth/link/:token` redirects to `` `/sign-in/link/${token}` `` from the route param (`auth.ts:173`). A probe through the real middleware echoed the path Hono saw in the body. The canonical string is a match key. It is not a route rewrite and it does not select a different resource.

The historical #52 helper had `decodeURIComponent` at `paths.ts:18` and the trailing-slash strip at `paths.ts:22`. #84 replaced that helper. The four mutants below are the successor of line 18. The trailing-slash mutants are the successor of line 22, now `collapseSlashes` at line 70.

### Four decode mutants

Each mutant was applied to `canonicalRequestPath`, the named test was run, and the file was restored. All four fail that named test.

| Mutant                                                 | Named test                                                                 | Result                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------- | ----------------------------------- |
| no-decode (`decoded = current`)                        | kills the no-decode mutant: %252F is the confirm page                      | fail, expected true, received false |
| decodeURI                                              | kills the decodeURI mutant: %2F is the confirm page                        | fail, expected true, received false |
| no-catch (try/catch removed)                           | kills the no-catch mutant: a malformed percent is private and not referred | fail, `URIError: URI malformed`     |
| double-decode (exactly two `decodeURIComponent` calls) | kills the double-decode mutant: %25252F is the confirm page                | fail, expected true, received false |

On the unmutated tree those four tests pass. No live decode mutant survived. Two extra edits, dropping `current.includes('%')` after a stable decode and dropping the later `%` check on the surface, also left the canonical tests green. After a successful `decodeURIComponent`, a stable string cannot still contain `%`, because a valid escape changes the text and an invalid one throws. Those two checks are unreachable. They are not a behavioural gap.

### Trailing-slash mutants

Ruling: the trailing-slash mutants are equivalent. They survive the tests, and that survival is not CODE INCOMPLETE.

`collapseSlashes` collapses `/{2,}` first, so a trailing run is already one slash. Replacing `/\/+$/` with `/\/$/` deletes the same character. Removing the `length > 1` guard turns the single path `/` into `''`. Neither `/` nor `''` matches a sensitive prefix. Deleting the strip entirely leaves `paths.test.ts` and `security.test.ts` at 183 passed. `startsWithSegment` already treats a trailing slash as inside the prefix (`path.startsWith(prefix + '/')`), and `resolveDots` skips empty segments, so the strip does not change a header.

### Bypasses

Measured through Hono's `getPath` and the real `securityHeaders` middleware. The HTML fixture arrived as `public, max-age=0`. Token material is 43 `A` characters.

| Case                                            | Cache-Control                             | Referrer-Policy                   | Result                                                                                                                                                                   |
| ----------------------------------------------- | ----------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 5 encodings of the slash (`%252525252F`)        | `no-store, private`                       | `no-referrer`                     | Fail closed. The 4-decode cap stops before the text is stable. `isSignInLinkPage` is false. The response is private and unreferred, not the default policy.              |
| 4 encodings                                     | `no-store, private`                       | `no-referrer`                     | Also fail closed. Three encodings (`%25252F`) settle inside the bound and are the confirm page (`no-store`, `no-referrer`).                                              |
| `%2F` and `%2f`                                 | `no-store`                                | `no-referrer`                     | Both are the confirm page. Hex case does not matter. `decodeURI` would have missed `%2F`, and that mutant is killed.                                                     |
| Raw backslash                                   | `no-store`                                | `no-referrer`                     | The Fetch URL parser rewrites `\` to `/` before Hono reads the path, so the request that arrives is the real confirm path.                                               |
| `%5C` and `%5c`                                 | `public, max-age=0`                       | `strict-origin-when-cross-origin` | Open. The token remains in the path. The SPA shell still answers.                                                                                                        |
| `;` matrix (`/sign-in/link;jsessionid/<token>`) | `public, max-age=0`                       | `strict-origin-when-cross-origin` | Open. A semicolon after the token segment stays under the prefix and is closed.                                                                                          |
| Overlong UTF-8 `%C0%AF` and `%E0%80%AF`         | `no-store, private`                       | `no-referrer`                     | Fail closed. `decodeURIComponent` does not turn an overlong sequence into `/`.                                                                                           |
| Kelvin sign U+212A in `link`                    | `no-store`                                | `no-referrer`                     | Closed. `toLowerCase` maps U+212A to `k`.                                                                                                                                |
| Dotless i U+0131, U+0130, fullwidth K U+FF2B    | `public, max-age=0`                       | `strict-origin-when-cross-origin` | Open. `toLowerCase` does not fold these to ASCII.                                                                                                                        |
| NUL between segments (`%00` before the token)   | `public, max-age=0`                       | `strict-origin-when-cross-origin` | Open. A NUL after the token stays inside the prefix and is `no-store` / `no-referrer`.                                                                                   |
| `//` at the start                               | `no-store`                                | `no-referrer`                     | Closed. The parser keeps the doubled slash and `collapseSlashes` folds it.                                                                                               |
| `/./` and `/../` above root                     | `no-store`                                | `no-referrer`                     | Closed. The URL parser resolves them to `/sign-in/link/<token>` before matching. The function also resolves them when it is given the raw string.                        |
| `/sign-in/link/<token>/../../library`           | `public, max-age=0` on `/sign-in/library` | default                           | The parser removes the token before the app sees the path. Nothing secret remains to refer. Given the unresolved string, the function still marks the surface sensitive. |
| Query on the confirm path                       | `no-store`                                | `no-referrer`                     | `getPath` stops at `?`. The path match is unchanged.                                                                                                                     |
| Token only in the query (`/sign-in?token=`)     | `public, max-age=0`                       | `strict-origin-when-cross-origin` | The ordinary sign-in shell. The product keeps the single-use token in the path.                                                                                          |
| Fragment `#`                                    | `no-store`                                | `no-referrer`                     | The fragment is not part of the request path. Encoded `%3F` and `%23` stay in the path, under the prefix, and receive `no-store` / `no-referrer`.                        |

The open rows are lookalike documents. The case-sensitive client route `/sign-in/link/:token` does not mount the confirm card for them. The emailed link and the encoded, mixed-case, dotted, and double-slash forms that the fix names are closed. The open rows still return the SPA document with the token in the address and the default referrer policy, which is the same class of leak the mixed-case not-found page was closed for.

### Cache-Control on this unit

Measured on the #84 tree, which does not contain `applyCachePolicy`.

| Path                                                             | Status | Cache-Control | Referrer-Policy                   |
| ---------------------------------------------------------------- | ------ | ------------- | --------------------------------- |
| `/sign-in/link/<token>` HTML that arrived as `public, max-age=0` | 200    | `no-store`    | `no-referrer`                     |
| `/api/forbidden`                                                 | 403    | `no-store`    | `strict-origin-when-cross-origin` |
| `/api/ok`                                                        | 200    | `no-store`    | `strict-origin-when-cross-origin` |

`headers.set` at `security-headers.ts:66` replaces the asset host's `public, max-age=0` when the canonical path is the confirm page and the body is HTML. API responses with no policy of their own get `no-store` at line 70. A path that cannot be canonicalised gets `no-store, private` at line 65.

The token page on this unit is `no-store`. It is not cacheable here. That is not a blocker for this unit.

### #64

`git merge-tree` of the unit onto `main` (`d9e049a92d9b3a1930cc4ff5744706fca5d1b2c3`) is clean. The unit is a descendant of that commit.

`git merge-tree` of the unit with #64 `808a87ee26d4390f29853babff34c5ffadef4bb9` (still that head) conflicts in both:

- `apps/api/src/middleware/security-headers.ts`
- `apps/api/test/security.test.ts`

#64's `applyCachePolicy` returns immediately when `Cache-Control` already contains `no-store` or `private`. If the resolution keeps only that function and drops the confirm-page `headers.set`, an HTML response that already carries `public, max-age=0` is left as it arrived: the function sees a public policy, and it returns because a `Cache-Control` header is present. The token page would then be `public, max-age=0`. API success and the API 403 would stay `no-store`, because a missing API policy is still filled. That resolution would be a blocker. A sign-in token page should be `no-store`. This unit does not copy `applyCachePolicy`. The blocker appears only if that merge drops line 66. The #84 body states the same hazard, and it matches the conflict.

### Workers fetch

The diff from `d9e049a` to `0065860` adds no `fetch(`. The Workers rule that a Worker fetch must set `redirect: 'error'` (High when it does not) has no new call to judge.

## Forge A-F

A. Ancestry. #84 red `cacc3d72` is test-only (four files) and its parent is #52's head, which is the PR base. #52's three reds (`d2c3a2a`, `5874d7d`, `98ef077`) are test-only as well.

B. Behavioural red. On `cacc3d72`, `paths.test.ts` and `security.test.ts` fail assertions: `isNoReferrerPath` is false where the test expects true, and `Referrer-Policy` is `strict-origin-when-cross-origin` where the test expects `no-referrer`. The malformed-percent case expects no-referrer and receives the default. The reduced-motion test fails with expected inline delay `80ms` and received `''`, which is the parent card omitting the inline style when motion is reduced. These are assertion failures, not missing imports.

C. The #84 head makes those tests pass (full `npm test` below, and the four named mutant tests pass on the unmutated source).

D. Revert gate. `git revert --no-commit 0065860114933c16e7c23c4b37ff1fea44c53821` on a throwaway worktree restores both failures: `%252F` is not the confirm page (expected true, received false), and the inline delay is `''` again. The revert was not pushed.

E. Format gate. `prettier --check .` on the unit tree exits 0. `eslint .` exits 0. The changed files are included.

F. The fix commit adds the mutant tests and the cache pin. It does not delete or loosen the red assertions. The e2e hunk in that commit is line wrapping. The `sign-in.tsx` change is the inline `80ms` the red test requires, and the stylesheet remains the rule that sets the used delay to `0s`.

## Substitute CI

Exact-head CI. #52 run `44870776519` on `932566a7b80f45cdcfa0f8fd79fd57d5af385817` completed as failure. Both jobs, "Typecheck, lint, test" and "Media service (Python 3.12)", have an empty step list and `runner_id` 0. The annotation is: `The job was not started because an Actions budget is preventing further use.` #84's head has zero workflow runs. `.github/workflows/ci.yml` triggers `pull_request` only for `main`, and #84 targets `fix/dev-outbox-and-link-prefetch`. The budget block is proven on the parent head. SUBSTITUTE CI applies.

Heads were read again after this report's first commit. #52 is still `932566a7b80f45cdcfa0f8fd79fd57d5af385817` and #84 is still `0065860114933c16e7c23c4b37ff1fea44c53821`. The body hashes are unchanged. The unit is still not VOID.

This report's own commit `5e1f429ac0b57351ef9d88bbbf6b6949f9064d06` got run `44878519748`. Both jobs failed before start with the same budget annotation. That run does not execute the unit.

Local substitute, all on the #84 tree:

| Command                                               | Result                                         |
| ----------------------------------------------------- | ---------------------------------------------- |
| `npm run typecheck`                                   | exit 0                                         |
| `npm run lint` (`eslint .`)                           | exit 0                                         |
| `prettier --check .`                                  | exit 0                                         |
| `npm test` run 1                                      | exit 0                                         |
| `npm test` run 2                                      | exit 0                                         |
| `CI=1 npm run e2e -- e2e/sign-in.spec.ts --retries=0` | exit 0, 63 passed (47.7s), Chromium and WebKit |
| `uv run pytest` in `services/media`                   | exit 0, 81 passed (34.39s)                     |

Both `npm test` runs:

| Suite          | Files | Tests |
| -------------- | ----: | ----: |
| `@vision/api`  |    47 |  1064 |
| `@vision/web`  |    61 |   414 |
| `@vision/cf`   |    13 |   143 |
| `@vision/core` |    55 |   622 |
| `@vision/db`   |    12 |   111 |
| root checks    |    11 |    31 |
| Total          |   199 |  2385 |

0 skips. The two runs printed the same counts. No flake. An earlier pair exited 1 on the same three root tests in `e2e/helpers/element-fullscreen.test.ts` because WebKit could not launch (browser missing, then system libraries missing). After `playwright install-deps`, those three pass inside the two green runs above. That was an environment gap, and it was the same failure both times, not a product flake.

Sign-in e2e matches the claimed 63 passed at retries 0 on Chromium and WebKit. Wrangler logged TLS handshake `CertificateUnknown` against the local certificate. Playwright is configured to ignore that certificate, and the run exited 0.

`services/media` is outside the unit diff, so this pytest is the same tree the media job would have run. `uv sync --frozen` then `uv run pytest` exited 0: 81 passed.

## Findings

#52

`BODY | HIGH | Risk is HIGH and the body has no Sentinel line CONSENSUS: AGREED bound to 932566a7b80f45cdcfa0f8fd79fd57d5af385817.`

`BODY | MEDIUM | The revert block is six full SHAs, newest first, and none are merges, but every line is git revert <sha> and omits --no-edit.`

#84

`apps/api/src/paths.ts:58 | MEDIUM | toLowerCase folds Kelvin sign U+212A, so that spelling is no-store and no-referrer. Dotless i U+0131, U+0130, and fullwidth K U+FF2B stay on public, max-age=0 and strict-origin-when-cross-origin while the token is still in the URL. The confirm card does not mount.`

`apps/api/src/paths.ts:69 | MEDIUM | collapseSlashes rewrites only /. %5C, %5c, a semicolon matrix segment, and a NUL before the token stay on public, max-age=0 and the default referrer. A raw backslash is rewritten by the URL parser and is covered.`

`BODY | HIGH | Risk is HIGH. The body says Sentinel CONSENSUS PENDING and has no CONSENSUS: AGREED line bound to 0065860114933c16e7c23c4b37ff1fea44c53821.`

`BODY | LOW | The exact head has no workflow run because ci.yml triggers pull_request only for main. The budget annotation is on #52 run 44870776519. The SUBSTITUTE CI line is still the right stand-in.`

## Verdicts

#52: CODE PASS. BODY FAIL. Head `932566a7b80f45cdcfa0f8fd79fd57d5af385817`. Tree `5de22d1f614c683121563173c83d015181399702`. body_sha256 `69aa768ef51d53d9323b76fbefc0e48818d9d3fba133c4a34cff98ed06a727cb`.

#84: CODE PASS. BODY FAIL. Head `0065860114933c16e7c23c4b37ff1fea44c53821`. Tree `8348bdfc4cfd06528369038a7b4ec9e074271991`. body_sha256 `4180cf691d406999154b93ecf19bd3eaeee556f708f4d321c7d79941d3f8245c`.

Unit: FAIL. The stacked tree keeps the emailed sign-in link, its encoded and dotted forms, and a 5-deep encoding on `no-store` (5-deep is `no-store, private`) and `no-referrer`. The four decode mutants die on their named tests. The trailing-slash mutants are equivalent. The token page on this unit is `no-store`, so cacheability is not a blocker here. Both bodies are HIGH auth without `CONSENSUS: AGREED` bound to the head, and #52's revert lines omit `--no-edit`. Do not merge.

SUBSTITUTE CI: Actions is budget-blocked on #52 head `932566a7b80f45cdcfa0f8fd79fd57d5af385817` (run 44870776519) and on this report commit `5e1f429ac0b57351ef9d88bbbf6b6949f9064d06` (run 44878519748). #84 head has no run. Local typecheck, lint, prettier, two identical `npm test` runs (2385, 0 skips), sign-in e2e (63 passed, retries 0, Chromium and WebKit), and media pytest (81 passed) stand in for the workflow.

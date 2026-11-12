# Implementation Plan: Story rights on segments and posters

**Branch**: `cursor/vision-bugsweep-df6` | **Date**: 2026-11-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-story-rights-playback/spec.md`

## Summary

Segment serving calls the subject and publication check (`authorizeManifest`) and then reads the object. It never calls the story-rights verdict (`rightsVerdict`). A native grant therefore keeps returning segments, including byte ranges, after the story is revoked or expires. The comment beside that read describes `authorizeManifest` as the rights check.

The public poster route already refuses a rights block through the same verdict, then serves an allowed poster with `Cache-Control: private, max-age=300`. A cache can keep serving that image after the block.

Both fixes reuse `rightsVerdict`. No new verdict rule. Consent and watch history are not edited.

## Technical Context

**Language/Version**: TypeScript, Node 22, existing Hono routes

**Primary Dependencies**: `@vision/core` (`rightsVerdict`, `resolveRightsGate`, `ROOM_SETTING_KEYS`), `@vision/db` (`rooms.rightsOf`, `rooms.factsOf`, `settingsRepo.get`)

**Storage**: Existing `video_rights` and `settings` rows. No migration.

**Testing**: Vitest in `apps/api` (`public-share.test.ts`). Red test, then fix, for each story.

**Target Platform**: Cloudflare Worker API

**Project Type**: Web API inside the existing monorepo

**Constraints**: Keep `authorizeManifest`. Segment `Cache-Control` stays `private, no-store`. No consent or watch-history edits. No workflow edits. No deploy. No remote migration.

## Constitution Check

No project constitution is in the tree, and this change does not add one. The spec's own gates stand in: reuse the existing verdict, one refusal rule, tests before each fix, and no extra refactor.

## Project Structure

### Documentation (this feature)

```text
specs/001-story-rights-playback/
├── spec.md
├── plan.md
├── tasks.md
├── analysis.md
└── checklists/requirements.md
```

### Source Code

```text
apps/api/src/routes/playback.ts          # segment route: call rightsVerdict, fix the comment
apps/api/src/routes/public-share.ts      # poster Cache-Control
apps/api/test/public-share.test.ts       # both red tests
docs/architecture.md                     # segment and poster facts
docs/runbook.md                          # revocation limitation
docs/state-machines.md                   # current playback paragraph only
docs/security/pentest-report.md          # new superseding note; R-02 and R-03 rows stay
```

**Structure Decision**: The verdict already lives in `@vision/core`. The segment route loads the same facts the screening routes load and calls that function. A new shared loader would touch every rights caller for two call sites. That is a wider refactor than this fix needs, so it is not done.

## Design

### Segments

After the path check and `authorizeManifest`, and before `storage.head` or `storage.get`, load the story's rights and the rights gate and call `rightsVerdict`. If `block` is `revoked` or `expired`, throw the same forbidden error the segment route already uses for "playback is no longer available" (`403`). Do not read the object.

Leave the header set as `private, no-store`, including byte ranges and the `416` answer's own `no-store`.

Replace the comment that calls `authorizeManifest` the rights check. State that revoked or expired story rights were re-checked on this request, including a byte range.

`authorizeManifest` stays for manifests and for segments. Manifests do not gain a story-rights call.

### Public poster

`playableItem` already returns not found when `rightsVerdict` has any block. Change the successful poster response from `private, max-age=300` to `private, no-store`. Update the route comment that names the poster as the cached exception.

The blocked response is the existing not-found error. It carries no poster bytes. The API default for a response that does not set a cache policy is `no-store`.

## Residuals (accepted in this plan)

- In-player buffer.
- Manifests do not call `rightsVerdict`.
- Stale, internal-only, named-client, channel, and unreviewed (gate `enforce`) do not stop an already issued segment.
- The staff library poster stays `private, max-age=300`.
- Inventory row 23 in `docs/state-machines.md` stays the historical "behaviour unchanged" note.

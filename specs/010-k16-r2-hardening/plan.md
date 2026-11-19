# Implementation Plan: K16 round 2 hardening

**Branch**: `cursor/vision-k16-r2-hardening` | **Date**: 2026-11-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/010-k16-r2-hardening/spec.md`

## Summary

Two availability and privacy fixes on the knowledge store. DOCX text is read by mammoth, which follows the zip central directory. The local-header caps in `readZip` never see an entry that directory hides, so a small DOCX can inflate without a bound. Cap entry count, per-entry inflated size, and total inflated size on that central-directory walk, and stop while inflating. Separately, delete of a hidden knowledge item returns 404 with the same body as a missing id.

## Technical Context

**Language/Version**: TypeScript on Node 22, Cloudflare Workers

**Primary Dependencies**: Existing mammoth (JSZip) for DOCX, Vitest, Hono. No new package.

**Storage**: D1 and R2 as they are. No new table and no new migration.

**Testing**: Vitest. The DOCX cases build synthetic zips in the test. The delete case uses the local Worker database and synthetic users.

**Target Platform**: The Worker API and the `packages/cf` document parser.

**Performance Goals**: A refused DOCX stops during inflation. The decompressor is not allowed to finish a stream that has already passed the cap.

**Constraints**: No new dependency, infrastructure, deploy, or remote migration. Upload limit stays 25 MiB. Synthetic fixtures only.

**Scale/Scope**: Two functions: DOCX central-directory reading in `packages/cf/src/knowledge/parse.ts`, and the knowledge delete route in `apps/api/src/routes/admin-knowledge.ts`.

## Constitution Check

- The parser stays in `packages/cf`. The HTTP decision stays in `apps/api`. No new boundary.
- Spec files are in this directory before the production change. Tests are committed failing before the fix.
- No secret, token, or document body in the log or the fixtures. Names in fixtures are synthetic (Northwind).
- The caps are written here, with the unit and the reason. They are not filled in later.
- No model is called.
- No new infrastructure.

## Security & data

### Auth

Delete stays with the owner and an actual Admin. A caller who cannot see the item is answered as if the id does not exist. A caller who can see the item but does not own it is still forbidden. Get already uses the scoped lookup. This file has no update route.

### Data

A refused DOCX writes no row and no object. The parse throws inside `readUpload`, which the route awaits before `insertKnowledgeItem`. Nothing new is stored on the success path either.

### Privacy and consent

None. This does not touch viewer consent, watch history, or cookies.

### Retention

None. No new record is kept. The cap log is a Worker log line, not a stored row.

### Migration

None. Existing rows are unchanged. A hidden item that used to answer 403 on delete now answers 404. The row is not rewritten.

### Audit

A refused upload writes no audit row, because the insert never runs. A hidden delete writes no audit row, because the delete never runs. The cap log is:

`{"event":"knowledge.docx_inflate_cap","reason":"entries"|"entry"|"total","entries":<count>,"inflated":<bytes already accepted>}`

It must not include entry names, file bytes, or document text.

### Provider changes

None. Mammoth and JSZip are already dependencies. No network call is added.

### Sentinel review

NOT RUN.

## Rollback

Revert the commits on this branch. There is no migration to undo and no stored flag to clear. An administrator deploys the rollback. This plan does not deploy it.

## Test plan

Failing tests come first, in their own commit. They exit 1 on `62ff1290` because the crafted DOCX parses and the hidden delete returns 403.

**TEST COMMAND**:

```bash
npm test -w @vision/cf -- src/knowledge/parse-docx-cap.test.ts && npm test -w @vision/api -- test/knowledge-docx-cap.test.ts && npm test -w @vision/api -- test/knowledge-scope.test.ts -t "same 404 as a missing id"
```

- `packages/cf/src/knowledge/parse-docx-cap.test.ts` builds a DOCX whose central directory points at a high-ratio deflate stream the local-header scan does not see, and a DOCX whose central directory lists 300 extra entries. Both must throw `That file is too large`. The inflate test counts decompressor output and requires it to stop within 64 KiB of the cap, short of the full stream. The Northwind fixture must still parse.
- `apps/api/test/knowledge-docx-cap.test.ts` uploads the high-entry DOCX and requires 400, an empty `source_items` table, and an empty `knowledge/` prefix.
- `apps/api/test/knowledge-scope.test.ts` requires the hidden delete and the missing-id delete to share status and JSON body, and requires the row to remain. Get is asserted the same way, because that route already behaves.

Anything not in this command, including the full suite and end-to-end, is reported with the gates after the fix. Not run at plan time: NOT RUN.

## Limits

The upload limit is `MAX_KNOWLEDGE_BYTES` = 25 MiB (`25 * 1024 * 1024`) in `packages/cf/src/knowledge/parse.ts`.

| Cap            | Value  | Why this fits a real DOCX under that upload limit                                                                                                                                                                                     |
| -------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entries        | 256    | A package has a few dozen fixed parts plus one part per image. Two hundred images plus the package parts fit. The test uses 300 extra central-directory records.                                                                      |
| Per entry      | 32 MiB | One stored part can be the whole 25 MiB upload. 32 MiB is that ceiling plus room for one verbose `word/document.xml`. A part that inflates further is refused.                                                                        |
| Total inflated | 64 MiB | About 2.5 times the upload. Stored media does not expand. Word XML does, and a long report still lands under 64 MiB. A zeros payload at the ratio in the test (hundreds to one) crosses 64 MiB while the file stays far under 25 MiB. |
| Declared ratio | 100    | Kept from the existing zip check. The upload test that deflates 300,000 repeated letters still has to fail. A lied uncompressed size under this ratio is caught by the streaming cap, not by the ratio.                               |

XLSX and PPTX keep 64 entries and 8 MiB. Those readers inflate every part themselves. DOCX does not use that walk: mammoth follows the central directory, and a real Word file with images does not fit in 64 parts or 8 MiB. Applying those tighter numbers on the DOCX path would refuse ordinary files the 25 MiB upload already allows.

## Project Structure

### Documentation (this feature)

```text
specs/010-k16-r2-hardening/
├── spec.md
├── done-when.md
├── plan.md
└── decision.md
```

No research, data-model, or contract file. There is no new entity, provider, or response shape. The error body is the existing validation and not-found bodies.

### Source Code (repository root)

```text
packages/cf/src/knowledge/parse.ts
packages/cf/src/knowledge/parse-docx-cap.test.ts
apps/api/src/routes/admin-knowledge.ts
apps/api/test/knowledge-docx-cap.test.ts
apps/api/test/knowledge-scope.test.ts
CHANGELOG.md
```

**Structure Decision**: The cap lives next to the parser. The 404 decision lives on the delete route, using the scoped lookup the get route already uses.

## Tasks

1. Commit the failing tests named in the test plan. Run the TEST COMMAND and record exit 1.
2. Cap the DOCX central directory in `parse.ts` and return 404 for a hidden delete. Update the two existing assertions that expected 403 for a hidden delete.
3. Run the TEST COMMAND (exit 0), then the gates.

## Complexity Tracking

None. The constitution check has no violation to justify.

# Implementation Plan: Backlog hardening collision gate

**Branch**: `cursor/vision-backlog-hardening` | **Date**: 2026-11-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-backlog-hardening/spec.md`

**Note**: This template is filled in by the plan command. This slice stops before product code.

## Summary

Three backlog hardenings were checked against open pull requests 6, 7, 8, 9, and 10. Each one touches a document one of those pull requests already changes. None is implemented. The deliverable is the collision record in this directory. Product behavior stays on main `df6f62c4d2f4022021466712bd62c6822b45ab43`.

## Technical Context

**Language/Version**: TypeScript on Node 22, unchanged. No new runtime.

**Primary Dependencies**: None added. Spec Kit 1.4.0 command scripts were run from a local copy of that release and are not part of this diff.

**Storage**: N/A. No schema and no migration.

**Testing**: No new product test. The candidate test files are already changed by open pull requests. Verification is the diff described in [quickstart.md](./quickstart.md).

**Target Platform**: The existing Vision repository. No deploy.

**Project Type**: Record only. No library, service, or UI change.

**Performance Goals**: N/A. No request path changes.

**Constraints**: Synthetic data only. No secrets, no real customer data, no production access, no remote migration, no deploy, no infrastructure spend. Do not edit retention, segment access, playback, upload claim, consent or event paths, or migrations. One concern per commit. Red test then green fix only when a candidate survives the collision gate. If a clean fix needs a refactor, stop and report.

**Scale/Scope**: Three candidates, five open pull requests, zero product files.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

The constitution loaded for this command is Vision Constitution v1.0.0, ratified 2026-11-12. It already states Tony's rule that Spec Kit is required for every change. This slice does not amend it. The file `.specify/memory/constitution.md` is not in this diff: open pull request 9 adds that path. The principles are referenced, not copied.

- **I. Simple first**: Pass. The slice is one record. No extra product structure.
- **II. No bolt-ons**: Pass. A new date module, or a new sign-in test file beside the open change, would be a bolt-on. Both were refused.
- **III. Delete before adding**: Pass. No new dependency and no new abstraction.
- **IV. Explicit state**: Pass. No lifecycle is added or edited. `docs/state-machines.md` is not edited.
- **V. Red first**: Pass with a recorded limit. There is no product behavior to test. A failing test for rights dates or overlapping sign-in codes would edit a file an open pull request already changes, or would add a new module. Principle II forbids the new module. Tasks do not list a red product test, because there is no green product fix. This is a stop, not an untested behavior change.
- **VI. Security and data are a floor**: Pass. The Security & data section below is filled. Nothing in it changes.
- **VII. Evidence over claims**: Pass. quickstart.md lists the checks. Anything not run is NOT RUN.
- **VIII. Owner decisions are verbatim**: Pass. The collision rule, the deferral rule for the sign-in check, and the stop-on-refactor rule are the request's words, recorded in spec.md Assumptions.
- **IX. One source per rule**: Pass. The constitution is not copied into this spec.

Vision repository rules: no deploy, no consent-copy change, spec before code. This directory is that spec. The implementation command is not run.

## Project Structure

### Documentation (this feature)

```text
specs/003-backlog-hardening/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── collision-record.md
├── checklists/
│   └── requirements.md
├── spec.md
├── tasks.md
└── analysis.md
```

`analysis.md` is the saved text of the read-only analyze report. The analyze command itself does not edit files. The report is copied here afterwards so the packet can be hashed.

### Source Code (repository root)

No source directory is added or edited.

**Structure Decision**: The only files this branch adds are under `specs/003-backlog-hardening/`. Product paths stay at the starting revision.

## Complexity Tracking

No constitution violation needs a complexity exception. The red-first limit is recorded in the gate above, not as a new abstraction.

## Security & data

No auth, data, privacy, payment, migration, audit, or provider change.

No new secret. No production access. No remote migration. No deploy. No infrastructure spend. The record uses pull request numbers, paths, and the starting revision. It does not copy customer data or live credentials.

Sentinel review: nothing to review.

## Post-design constitution check

Phase 1 adds only the documents listed above. The gates are unchanged. No product path is introduced, so the bolt-on and red-first limits still hold.

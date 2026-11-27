# Feature Specification: K16 round 2 hardening

**Feature Branch**: `cursor/vision-k16-r2-hardening`

**Created**: 2026-11-19

**Status**: Draft

**Input**: VISION-K16-R2-1 (DOCX zip inflation) and VISION-K16-R2-2 (knowledge delete existence leak).

## User Scenarios & Testing

### User Story 1 - A Word file cannot exhaust the Worker (Priority: P1)

An administrator uploads a DOCX. The file is a zip. The reader that turns it into text follows the zip central directory. A small file can declare a huge inflated size, or list a huge number of entries, and the Worker spends memory and CPU on that inflation. The upload is refused before any knowledge item is stored.

**Why this priority**: This is an availability bug on the upload path. One request can exhaust the Worker.

**Independent Test**: Parse a crafted DOCX whose central directory hides a high-ratio deflate stream and another whose central directory lists more entries than a real document. Both are refused with the same sentence the store already uses for an oversized file. A normal DOCX still returns its text.

**Acceptance Scenarios**:

1. **Given** a DOCX whose central directory points at a deflate stream that expands past the cap, and whose local headers do not show that stream, **When** the file is parsed, **Then** inflation stops while the output is still at the cap, the caller gets a validation error, and nothing is stored.
2. **Given** a DOCX whose central directory lists more entries than the cap, and whose local headers list only the real parts, **When** the file is parsed, **Then** the entry walk stops at the cap and the caller gets the same validation error.
3. **Given** the existing Northwind DOCX fixture, **When** it is parsed, **Then** the text still contains "Northwind keeps the regional proposal".

### User Story 2 - A hidden knowledge item looks missing (Priority: P1)

A staff member who can open Knowledge tries to delete an item they cannot see. Today a missing id returns 404 and an existing hidden item returns 403, so the status says whether the other person's item exists. Both cases return the same 404. The row stays. The owner and an actual Admin still delete.

**Why this priority**: The status is an existence leak for the most restrictive confidentiality.

**Independent Test**: Sign in as someone who is not the owner and not an actual Admin. Delete an internal item and delete a valid id that was never stored. Compare status and body. Count the rows.

**Acceptance Scenarios**:

1. **Given** an internal item owned by someone else, **When** a non-owner deletes it, **Then** the status and body match a delete of a missing id, and the row is still there.
2. **Given** the same item, **When** the owner or an actual Admin deletes it, **Then** the delete still succeeds.
3. **Given** an item the caller can see but does not own, **When** they delete it, **Then** the answer stays forbidden. They already learned the item exists by reading it.

### Edge Cases

- A central-directory size that is already over the cap is refused before inflation starts.
- A central-directory size that claims to be small, while the deflate stream expands past the cap, is refused during inflation.
- A zip64 sentinel (the 32-bit fields at their maximum) is over the cap and is refused.
- A DOCX with no central directory is unreadable. Mammoth cannot open it.
- An id that is not a ULID stays the existing "Not found" answer. The comparison id is a valid ULID that is absent.
- Get of a hidden item already returns not found. There is no update route in the knowledge route file.

## Requirements

### Functional Requirements

- **FR-001**: DOCX parsing MUST cap the central-directory entry count, each entry's inflated size, and the total inflated size.
- **FR-002**: The caps MUST be applied while the central directory is walked and while each entry is inflated. A check that runs only after the whole entry is in memory does not meet this.
- **FR-003**: Crossing a cap MUST fail with `That file is too large` and a structured log that names the event, the reason, the entry count, and the inflated byte count. The log MUST NOT contain file bytes, entry names, or document text.
- **FR-004**: A refused DOCX MUST NOT leave a knowledge row or a stored object.
- **FR-005**: A normal DOCX under the caps MUST still parse.
- **FR-006**: Spreadsheet and presentation zip checks stay as they are.
- **FR-007**: Delete of a knowledge item the caller cannot see MUST return the same status and body as delete of a missing id. The row MUST remain.
- **FR-008**: Delete by the owner or an actual Admin MUST stay as it is. Delete of a visible item the caller does not own MUST stay forbidden.

### Key Entities

- **Knowledge item**: An uploaded document. Internal confidentiality is visible to the owner and an actual Admin. Delete of an internal item is the owner or an actual Admin.
- **DOCX package**: A zip. Mammoth reads it through the central directory. The local-header scan is a different path.

## Success Criteria

### Measurable Outcomes

- **SC-001**: The crafted high-ratio DOCX is refused, and the inflated output observed during the read stays within one decompressor chunk of the cap.
- **SC-002**: The crafted high-entry DOCX is refused. Its local-header count stays inside the older 64-entry scan, so that scan is not what refuses it.
- **SC-003**: The Northwind DOCX fixture still parses.
- **SC-004**: A non-owner delete of a hidden item and a delete of a missing id return the same status and JSON body, and the hidden row is still present.
- **SC-005**: No new dependency, migration, or infrastructure.

## Assumptions

- The upload size limit stays 25 MiB (`MAX_KNOWLEDGE_BYTES`).
- The user-facing sentence stays `That file is too large`, which is the sentence the store already returns for an oversized file.
- "Cannot see" means the scoped knowledge lookup returns no row. That is internal confidentiality for someone who is not the owner and not an actual Admin.
- A visible item the caller does not own is not an existence leak on delete, because get already returns it.
- XLSX and PPTX keep the existing local-header caps (64 entries, 8 MiB inflated, ratio 100).

# Feature Specification: Story rights on segments and posters

**Feature Branch**: `cursor/vision-bugsweep-df6`

**Created**: 2026-11-12

**Status**: Clarified

**Input**: User description: "Segments keep playing after a story's rights are revoked or expire, because segment serving does not use the story-rights verdict. A public poster answered with a five-minute private cache is still served as cached content after a rights block. Do not change consent or watch history."

## Clarifications

### Session 2026-11-12

- Q: Which story-rights outcomes stop a segment already granted? → A: Revoked and expired only. Other outcomes stay as they are.
- Q: Which responses refuse? → A: The segment itself, including a byte range. The existing subject and publication check stays. Segment caching stays private and not stored.
- Q: What must a blocked public poster do? → A: It is not stored, and it is not served as cached content. A rights block does not return the image.
- Q: What stays out? → A: Consent recording and watch history. No second rights rule. No change to how long a grant lasts.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A revoked or expired story stops the next segment (Priority: P1)

A viewer already holds a native playback grant. That grant lasts the video's length plus 30 minutes, and never more than 4 hours. While it is still valid, an owner revokes the story's rights, or those rights pass their expiry. The next segment request, including a request for a byte range, is refused. Bytes already buffered in the player can finish. A request that has not been made does not.

**Why this priority**: The grant is a bearer URL. Leaving segments open after rights end is the leak this change closes.

**Independent Test**: Issue a native grant, fetch a segment and a byte range, then revoke the story and repeat both requests. Repeat with rights that have reached their expiry while the grant is still inside its lifetime.

**Acceptance Scenarios**:

1. **Given** a live screening and a native grant whose story may still be shared, **When** the viewer fetches a segment or a byte range, **Then** the bytes are served and the response is private and not stored.
2. **Given** that same grant, still inside its lifetime, **When** the story's rights are revoked, **Then** the next segment and the next byte range are refused and the segment bytes are not returned.
3. **Given** that same grant, still inside its lifetime, **When** the story's rights reach their expiry, **Then** the next segment and the next byte range are refused the same way.
4. **Given** a story whose rights are recorded and still allow sharing, **When** the viewer fetches a segment, **Then** it is served. A rights record by itself is not a refusal.

---

### User Story 2 - A blocked public poster is not cached content (Priority: P2)

A viewer of a screening loads a story poster. Later the story's rights block sharing. The poster must not remain available as cached content, and a blocked request must not return the image.

**Why this priority**: The poster is the story's picture. A five-minute private cache keeps showing it after the rights block.

**Independent Test**: Fetch the poster while the story may be shared, then block the rights and fetch it again.

**Acceptance Scenarios**:

1. **Given** a story the screening may still show, **When** the viewer fetches its poster, **Then** the image is served with a response that is not stored.
2. **Given** that poster URL, **When** the story's rights block it, **Then** the image is not returned and the refusal is not stored.

### Edge Cases

- A byte range is refused the same way as the whole segment. The object is not read in order to answer the refusal.
- Rights that expire at the current instant are expired.
- A story with no rights record is unchanged: it is not treated as revoked or expired.
- The grant's lifetime is unchanged. Refusal happens because the story's rights no longer allow it, not because the grant was shortened.
- Media the player has already buffered can still play. This change covers the next request only.
- Consent and watch history are unchanged.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Segment serving MUST refuse once the story's rights are revoked, while the playback grant is still valid.
- **FR-002**: Segment serving MUST refuse once the story's rights are expired, while the playback grant is still valid.
- **FR-003**: A byte range of that segment MUST be refused on the same terms, and the segment bytes MUST NOT be returned.
- **FR-004**: The existing check that the grant's subject may still watch, and that the video is still the published one (or an allowed admin preview), MUST stay in front of any read.
- **FR-005**: A served segment MUST stay private and not stored.
- **FR-006**: The note beside segment serving MUST describe the story-rights refusal. It MUST NOT call the subject and publication check the story-rights check.
- **FR-007**: A public screening poster MUST be served with a response that is not stored, so a later rights block cannot be satisfied from cached content.
- **FR-008**: After a rights block, the public poster request MUST NOT return the image, and that refusal MUST NOT be stored.
- **FR-009**: The system MUST use the existing story-rights verdict for FR-001 and FR-002. It MUST NOT add a second rule for expiry or revocation.
- **FR-010**: Recording consent, and any watch-history behaviour, MUST stay as they are.

### Key Entities

- **Story rights**: The owner's record for one story. Revoked and expired are the outcomes that stop segments. A missing record is not revoked and not expired.
- **Playback grant**: A signed capability already issued to a viewer or a staff member. Its lifetime is not changed here.
- **Public poster**: The image a screening shows for a story. It follows the same rights block as the rest of that screening.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: After rights are revoked, the next segment request and the next byte-range request are refused in the automated test, and the body is not the segment.
- **SC-002**: After rights expire, the same two requests are refused while the grant is still inside its lifetime.
- **SC-003**: Before that change, a served segment remains private and not stored.
- **SC-004**: A public poster response is not stored, and a rights-blocked poster request does not return the image.
- **SC-005**: Consent and watch-history tests that already pass keep passing with no change to those paths.

## Assumptions

- "Revoked" and "expired" are the two story-rights outcomes named in the review. Stale, internal-only, named-client, channel, and unreviewed outcomes are not part of this fix.
- Staff and viewers share one segment route, so both stop when a story is revoked or expired.
- Manifests keep the subject and publication check only. They are not given a new story-rights check in this change.
- The staff library poster is a different response and is not part of this change.
- The in-player buffer remains a residual: bytes already held by the player are not recalled.

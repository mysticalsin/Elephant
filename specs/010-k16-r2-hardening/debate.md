# Plan debate: K16 round 2 hardening

**Risk**: HIGH. The change adds resource limits on DOCX inflation and changes who may delete a knowledge item. Devin is right that "not high-risk" does not fit.

Proponent argues the change as it is on this branch. Pessimist tries to break it. A resolution cites the code or a test that already exists. An objection that the code does not answer is an open residual. No code is changed from this debate.

## 1. Declared sizes against real inflated bytes

**Proponent.** The central directory is what mammoth's JSZip inflates. Declared uncompressed size and the ratio of 100 are checked first. The bytes that actually come out of `DecompressionStream` are counted, and the read stops when that count passes the room left under the cap. A header that claims a small size does not get to finish inflating.

**Pessimist.** A zip bomb lies. Local headers can hide the real stream. Data-descriptor bit 3 puts the real sizes after the data. ZIP64 puts them in an extra field. Checking the 32-bit declared size is how the last bomb got through.

**Resolution.** The high-ratio test builds that lie. The central directory says the entry is 1024 bytes uncompressed. The deflate stream is one mebibyte past the 32 MiB part cap, and the local-header scan does not see the entry (`localEntryCount` stays at or under 64). The test counts decompressor output and requires it to pass the part cap, stay within 64 KiB of that cap, and stay under the full plain size. That is `packages/cf/src/knowledge/parse-docx-cap.test.ts` in `rejects a high-ratio central-directory entry while it is still inflating`. The stop is `inflateCapped` in `packages/cf/src/knowledge/parse.ts`: each chunk is added, and the reader is cancelled when the sum is greater than `cap`. `capDocxCentralDirectory` passes `min(32 MiB, 64 MiB - already inflated)`. The total-cap test uses three lied entries of 24 MiB and requires the counted output to stop around 64 MiB rather than reach 72 MiB.

ZIP64 sentinels are refused before inflate. An end-of-central-directory entry count of `0xFFFF`, or a central-directory size or offset of `0xFFFFFFFF`, throws `That file is too large` in `centralRecords`. A per-entry compressed or uncompressed size of `0xFFFFFFFF` throws in `capDocxCentralDirectory`. JSZip only replaces a size from the ZIP64 extra when the 32-bit field is that sentinel, so a file we refuse is a file mammoth would have treated as ZIP64. A non-sentinel 32-bit size is the size both readers use, and that size is still passed through `inflateCapped`.

**Covered.** A data-descriptor DOCX (bit 3 set, local sizes 0, real sizes in the descriptor and the central directory) and a ZIP64 extra whose 32-bit fields are not `0xFFFFFFFF` are both tested just under and just over the 32 MiB part cap, using the measured inflated length. Under is accepted. Over is rejected and stores nothing. A third fixture keeps the real size in the data descriptor and lies low in the central directory; the read stops mid-stream. The tests are `accepts a data-descriptor docx just under the part cap`, `rejects a data-descriptor docx just over the part cap`, `accepts a zip64-extra docx just under the part cap`, `rejects a zip64-extra docx just over the part cap`, and `rejects a data-descriptor docx whose central directory lies low, mid-stream` in `packages/cf/src/knowledge/parse-docx-cap.test.ts`, plus the four storage tests of the same names' upload half in `apps/api/test/knowledge-docx-cap.test.ts`.

## 2. Are 256 entries, 32 MiB per part, and 64 MiB total the right limits?

**Proponent.** The upload limit is 25 MiB (`MAX_KNOWLEDGE_BYTES`). Media inside a DOCX barely expands. Word XML does. 32 MiB is enough for one part that is the whole upload plus some expansion. 64 MiB is about two and a half times the upload, so the package can hold that media and the expanded XML. 256 entries covers the fixed package parts plus one part per image for a large bid document. The numbers are in `specs/010-k16-r2-hardening/plan.md`.

**Pessimist.** A real bid document can carry more than 256 images, or one `document.xml` that expands past 32 MiB, and still be under 25 MiB compressed. Refusing it as "too large" is a false bomb. And 64 MiB of output is a lot for one Worker request if something inflates it twice.

**Resolution.** A file past any cap throws `That file is too large` from `docxTooLarge` and never reaches mammoth, because `extractDocx` awaits `capDocxCentralDirectory` first. The same sentence is what an honest oversized file and a bomb both get. The upload test shows that refusal does not store a row or an object. Raising the numbers is not required for the security property: past the cap, the Worker stops and stores nothing. Mammoth runs only after the cap has accepted the central directory. JSZip does not promote a non-sentinel size from a ZIP64 extra, so it does not inflate a larger stream than the one the cap already counted.

**Residual, not blocking.** No test parses a real bid DOCX with hundreds of images or a long `document.xml`. The Northwind fixture is small (`reads a normal docx`). The limits are a written choice, not a measurement of the bid corpus. A legitimate file over those limits is refused. That is fail-closed, and this debate does not change the numbers.

## 3. Does the refusal leak or store a partial item?

**Proponent.** The parser throws before the route inserts. The response is the existing validation body. The log is four fields and no document.

**Pessimist.** A failed parse can still leave a row, an R2 object, or a log line that quotes the entry name or the file. The caller could also learn whether someone else's item exists from the wording.

**Resolution.** `readUpload` awaits `extractDocument` at `packages/cf/src/knowledge/upload.ts` before it returns. The upload route awaits `readUpload` before `insertKnowledgeItem`. `apps/api/test/knowledge-docx-cap.test.ts` posts the 300-entry DOCX and expects status 400, body `{ error: { code: 'validation', message: 'That file is too large' } }`, zero `source_items` rows, and an empty `knowledge/` prefix. `docxTooLarge` logs only `event`, `reason`, `entries`, and `inflated`. The entry-count test and both inflate tests expect `knowledge.docx_inflate_cap` and the reason, and the function has no other field. The message is the same sentence the store already uses for an oversized file. It does not name another item.

## 4. Is a hidden delete the same as a missing item?

**Proponent.** Delete uses the same scoped lookup as get. A hidden row and a missing id both miss, and both throw `not_found` with `Knowledge item not found`. The delete and its audit row are after that throw.

**Pessimist.** Status and body are not the whole leak. Timing, the audit log, and Worker logs can still say the row was there. A custom role with platform admin, or any role that is not the owner, might still delete an internal item it cannot see. An actual Admin must still be able to delete it.

**Resolution.**

- Status and body. `apps/api/test/knowledge-scope.test.ts`, `returns the same 404 as a missing id for a hidden knowledge item`, compares get and delete for a hidden internal item and for the valid missing id `01ARZ3NDEKTSV4RRFFQ69G5FAV`. Status matches, JSON body matches, and `source_items` still has one row. A malformed id is a different message (`Not found` from `idParam`) because the id is not a ULID. That is not an existence answer.
- Timing. Both cases call `findKnowledgeById` with the caller's scope and then throw on a null row (`apps/api/src/routes/admin-knowledge.ts`, the delete handler). There is no second query and no log on that branch. The scoped SQL is the same statement whether the id is absent or filtered out (`packages/db/src/repos/knowledge.ts`, `findKnowledgeById`).
- Audit and logs. `deleteKnowledgeItem`, which is what writes the audit row, is only called after the null check. A hidden delete never reaches it. The handler does not call `console.error`. Nothing in that path records the hidden id differently from a missing id.
- Who can delete. The scope treats only an actual Admin as admin: the seeded Admin role or the bootstrap account (`isActualAdmin`). A custom role with platform admin is not that. The test `does not treat platform admin on a custom role as an actual Admin` expects delete to return 404 and the row to remain. The owner of a visible external item still gets 204, and an actual Admin still deletes an internal item (`hides a restrictive item...`, owner 204 and admin 204). A caller who can see an item but does not own it still gets 403 (`deniedExternal`). They already learned it exists from get.

**Covered.** `hidden delete matches a missing id in status, body, audit, and logs` and `delete of another tenant matches a missing id in status, body, audit, and logs` in `apps/api/test/knowledge-hidden-delete-parity.test.ts` compare status, JSON body, the audit count (nothing added), and a console spy (nothing logged). Response time is still not measured. The handler still does one scoped select and one throw for both outcomes.

## 5. Rollback

**Proponent.** Revert the commits. There is no migration and no new column. Rows that were refused were never written. Hidden items that now 404 are still in the table.

**Pessimist.** Rollback has to put the 403 back, and it has to be done by an administrator, not by this plan. A revert that only drops the cap would leave the authz change, or the reverse.

**Resolution.** The cap and the delete check are in the same branch but in separate commits (`c110a30` is the behaviour, `3093f60` is the spec number). Reverting the behaviour commit restores both the uncapped DOCX read and the 403 for a hidden delete. Reverting the whole branch does the same. No down migration is required. An administrator deploys the rollback. This debate does not deploy it.

## Residuals

- (a) Data-descriptor and non-sentinel ZIP64 fixtures, including a central directory that lies low, are covered by the tests named in section 1.
- (b) Measuring real bid documents against 256 entries, 32 MiB per part, and 64 MiB total is tracked in Backlog. Over the cap, the file is refused and nothing is stored.
- (c) Hidden-delete status, body, audit count, and logs are covered by the tests named in section 4. Response time is still not measured.

CONSENSUS: AGREED

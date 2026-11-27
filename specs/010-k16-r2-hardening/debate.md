# Plan debate: K16 round 2 hardening

**Risk**: HIGH. The change adds resource limits on DOCX inflation and changes who may delete a knowledge item. Devin is right that "not high-risk" does not fit.

Proponent argues the change as it is on this branch. Pessimist tries to break it. A resolution cites the code or a test that already exists. An objection that the code does not answer is an open residual. Sections 1 to 5 are the original debate. Section 6 records the S27-1 fix.

## 1. Declared sizes against real inflated bytes

**Proponent.** The central directory is what mammoth's JSZip inflates. Declared uncompressed size and the ratio of 100 are checked first. The bytes that actually come out of `DecompressionStream` are counted, and the read stops when that count passes the room left under the cap. A header that claims a small size does not get to finish inflating.

**Pessimist.** A zip bomb lies. Local headers can hide the real stream. Data-descriptor bit 3 puts the real sizes after the data. ZIP64 puts them in an extra field. Checking the 32-bit declared size is how the last bomb got through.

**Resolution.** The high-ratio test builds that lie. The central directory says the entry is 1024 bytes uncompressed. The deflate stream is one mebibyte past the 32 MiB part cap, and the local-header scan does not see the entry (`localEntryCount` stays at or under 64). The test counts decompressor output and requires it to pass the part cap, stay within 64 KiB of that cap, and stay under the full plain size. That is `packages/cf/src/knowledge/parse-docx-cap.test.ts` in `rejects a high-ratio central-directory entry while it is still inflating`. The stop is `inflateCapped` in `packages/cf/src/knowledge/parse.ts`: each chunk is added, and the reader is cancelled when the sum is greater than `cap`. `checkedDocx` passes `min(32 MiB, 64 MiB - already inflated)`. The total-cap test uses three lied entries of 24 MiB and requires the counted output to stop around 64 MiB rather than reach 72 MiB.

ZIP64 sentinels on a per-entry compressed or uncompressed size are refused before inflate, in `checkedDocx`. JSZip only replaces a size from the ZIP64 extra when the 32-bit field is that sentinel, so a file we refuse for that sentinel is a file mammoth would have treated as ZIP64. A non-sentinel 32-bit size is still passed through `inflateCapped`. Section 6 replaces the hand-rolled central-directory walk those checks used to sit on.

**Covered.** A data-descriptor DOCX (bit 3 set, local sizes 0, real sizes in the descriptor and the central directory) and a ZIP64 extra whose 32-bit fields are not `0xFFFFFFFF` are both tested just under and just over the 32 MiB part cap, using the measured inflated length. Under is accepted. Over is rejected and stores nothing. A third fixture keeps the real size in the data descriptor and lies low in the central directory; the read stops mid-stream. The tests are `accepts a data-descriptor docx just under the part cap`, `rejects a data-descriptor docx just over the part cap`, `accepts a zip64-extra docx just under the part cap`, `rejects a zip64-extra docx just over the part cap`, and `rejects a data-descriptor docx whose central directory lies low, mid-stream` in `packages/cf/src/knowledge/parse-docx-cap.test.ts`, plus the four storage tests of the same names' upload half in `apps/api/test/knowledge-docx-cap.test.ts`.

## 2. Are 256 entries, 32 MiB per part, and 64 MiB total the right limits?

**Proponent.** The upload limit is 25 MiB (`MAX_KNOWLEDGE_BYTES`). Media inside a DOCX barely expands. Word XML does. 32 MiB is enough for one part that is the whole upload plus some expansion. 64 MiB is about two and a half times the upload, so the package can hold that media and the expanded XML. 256 entries covers the fixed package parts plus one part per image for a large bid document. The numbers are in `specs/010-k16-r2-hardening/plan.md`.

**Pessimist.** A real bid document can carry more than 256 images, or one `document.xml` that expands past 32 MiB, and still be under 25 MiB compressed. Refusing it as "too large" is a false bomb. And 64 MiB of output is a lot for one Worker request if something inflates it twice.

**Resolution.** A file past any cap throws `That file is too large` from `docxTooLarge` and never reaches mammoth, because `extractDocx` awaits `checkedDocx` first. The same sentence is what an honest oversized file and a bomb both get. The upload test shows that refusal does not store a row or an object. Raising the numbers is not required for the security property: past the cap, the Worker stops and stores nothing. Mammoth runs only on a stored copy of the entries already inflated under the cap. Section 6 is why that copy exists.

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
- S27-1 is fixed on this branch and is not closed. Sentinel's round 2 has not reviewed it.

## 6. S27-1: one view for the cap and for mammoth

**Proponent.** The cap asks JSZip 3.10.2 for the entries it will read (`ZipEntries` from `jszip/lib/zipEntries.js`, the package already in the lockfile). The count is checked before any inflate. Every entry on that list is inflated, including a directory, a duplicate name, and a local name that is not the central-directory name. A declared size can refuse a file. It cannot admit one. `inflateCapped` adds each decompressed chunk and cancels the reader when the sum passes the cap. Mammoth then receives a new stored DOCX built from those bytes.

**Pessimist.** Mammoth's public API takes a buffer and calls `loadAsync` on it. Parsing the original buffer a second time can inflate an entry the cap skipped. Three disagreements were enough: a central-directory name that ends with `/` while the local name does not, an end-of-central-directory record chosen because its comment lands on the last byte, and a central-directory offset that is not shifted when bytes are prepended. One shared `jszip@3.10.2` does not close that. Mammoth would still read the original bytes.

**Resolution.** Choice (a) in `decision.md`. `checkedDocx` inflates the `ZipEntries` list and `storeCheckedDocx` writes only those bytes. `extractDocx` passes that buffer to mammoth. The original upload is not passed through. The three routes are built in `packages/cf/test/fixtures/docx-s27-fixtures.ts` and uploaded by `apps/api/test/knowledge-s27.test.ts`. Each expects status 400, `That file is too large`, no `source_items` row, and an empty `knowledge/` prefix. On `05420512` the central-name and two-record uploads returned `That file could not be read`, and the prepended upload returned `That file type is not supported` until its first bytes were `PK`, after which it also returned `That file could not be read`. On the fix all three pass.

Taking the streaming inflate out, and adding the declared size instead, makes the three red again. The central-name and two-record uploads return `That file could not be read`. The prepended upload returns 201. Putting each old view back also goes red, one at a time: skip a central-directory name that ends with `/`, keep only the end-of-central-directory record whose comment lands on the last byte, and read a prepended zip at the unshifted offset. Each returns `That file could not be read`. The mutants were reverted.

The six edge tests stay green on the unmutated fix. Moving 256, 32 MiB, or 64 MiB by one byte makes the matching N or N+1 test fail. Those mutants were reverted.

Reason (1) for keeping `ZipEntries` is measured false. On a part of 34,603,008 bytes, `file.internalStream('uint8array')` called `pause()` at 33,570,816 bytes (the cap plus 16 KiB) and stopped at 34,308,096. The whole part did not inflate first. Reason (2) stands: `loadAsync` collapses 257 duplicate names to 1, so the entry cap still needs `ZipEntries`. The cap keeps that list, the exact `3.10.2` pin, and the contract test for reason (2) alone. The route fixtures parse as a small document under the old walk, and a lied uncompressed size is still refused from the bytes that actually inflate.

## 7. S27-2 and S27-3

**Proponent.** The rebuild was holding the inflated bytes, the stored archive, a copy, and a slice at once. Drop the copy and the slice. Count every part, including images, and keep only the Word XML mammoth reads for text. Refuse a central directory of more than 256 records before `ZipEntries.load` allocates them.

**Pessimist.** A 16 MiB total cap, which would make the peak small, also refuses a normal file of images. And a count read from the end record can be a lie, so the loader still walks every central-directory signature.

**Resolution.** The counted caps stay 32 MiB per part and 64 MiB total. A file of 24 stored 1 MiB images is upload 25,171,465 bytes and inflates to 25,167,701, with a largest part of 1,048,576. It is accepted, and the sentence comes back. A 16 MiB total cap would refuse it, so the total cap is not lowered. Images are counted and left out of the archive. The text kept for mammoth is 4 MiB. A 120-page proposal is upload 25,485, inflated 790,995, largest part 789,050. `parseDocument` accepts it. The upload route refuses it, on this head and on base, because that text is 152 chunks and the pre-existing limit is `MAX_KNOWLEDGE_CHUNKS` = 100. This pull request does not change that limit. It is tracked as Backlog `VISION-KNOWLEDGE-CHUNK-LIMIT-REFUSES-LONG-DOCS`. Heap is `heapUsed + external`, sampled through the parse and read again when it returns, after `global.gc()` when that exists. At 16 MiB of text the measured heap max was 111,713,466, over the 100,663,296 (96 MiB) line that leaves 25% under the 134,217,728 isolate limit. 4 MiB is the cap that still accepts the proposal. Devin measured fifty parses at that cap: `global.gc()` before each parse, `heapUsed + external` sampled every 1 ms. min 51,555,576, median 51,979,160, max 52,007,160. Headroom is 48,656,136 bytes under 100,663,296. The in-test sampler reads about 49.4 MB and is not the reference. The length sum 59,834,368 is not a heap measurement and is not reported as one. The entry count is the end-record count and a walk of central-directory signatures, both before `load`. Claimed counts of 256 pass and call `load` once. 257 and 4,096 are refused with no call. PR #16 R2-1: bypass closed; memory bound closed by S27-2 fix. Devin's max at the 4 MiB text cap is 52,007,160, under 100,663,296.

CONSENSUS: AGREED, risk HIGH

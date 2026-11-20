# Decision record: K16 round 2 hardening

- **Done when**: [done-when.md](./done-when.md)
- **TEST COMMAND**: `npm test -w @vision/cf -- src/knowledge/parse-docx-cap.test.ts && npm test -w @vision/api -- test/knowledge-docx-cap.test.ts && npm test -w @vision/api -- test/knowledge-scope.test.ts -t "same 404 as a missing id"`
- **Risk**: HIGH. The DOCX caps are new resource limits, and the hidden-item delete changes authorisation. The debate is [debate.md](./debate.md). It ends `CONSENSUS: AGREED`.
- **Features touched**: DOCX parsing, knowledge delete.

## Decisions

- The cap sits on the central directory, which is the path mammoth asks JSZip to read. `readZip` walks local headers and stops at the first byte that is not a local header. A stored local part can cover another local header. JSZip then seeks to the offset in the central directory and inflates `compressedSize` from that directory, not from the local header. Checking the local headers does not bound that read.
- DOCX does not go through the 64-entry and 8 MiB `readZip` caps. Those numbers refuse a Word file that is still under the 25 MiB upload: one image per part, and media that does not shrink. The numbers in [plan.md](./plan.md) replace them for DOCX only. XLSX and PPTX stay on `readZip`.
- The declared ratio stays 100, so the existing upload of a highly compressed `document.xml` is still refused. A central-directory uncompressed size that is lied downward (small enough to pass the ratio and the declared size) is refused while `DecompressionStream` is reading, because the output cap is applied to each chunk.
- The user-facing sentence is `That file is too large`. That is the sentence `parse.ts`, the upload route, and the other zip checks already return. A second sentence would make the same failure look like a different error.
- The log event is `knowledge.docx_inflate_cap`. Fields are `reason`, `entries`, and `inflated`. No name and no bytes.
- Delete uses `findKnowledgeById` with the same scope as get. A hidden row and a missing id both miss that lookup, so both throw `not_found` / `Knowledge item not found`. The route does not load the row with a null scope and then throw `forbidden`.
- Get already passes that scope and already returns 404 for a hidden item. It is covered by the same test and is not changed.
- There is no update route in `admin-knowledge.ts`. Replacing text is the upload of the same bytes, and that path uses `findVisibleKnowledgeBySha`. A hidden item is not found there, and the caller gets their own copy. That is the existing rule and it does not return 403.
- A visible item the caller does not own still returns 403 on delete. Get already returns that item, so the delete status does not reveal it.
- No new dependency, migration, table, or binding. `jszip` stays the copy already in the lockfile. It is now pinned to exactly `3.10.2` on `@vision/cf`. Mammoth's range still dedupes to that copy.
- S27-1 uses choice (a). Mammoth's public API takes a buffer and calls `JSZip.loadAsync` itself, so the cap cannot hand mammoth an already-built JSZip object without using mammoth internals. The cap loads the upload with `ZipEntries` from `jszip/lib/zipEntries.js`. It checks the entry count before any inflate. It then inflates every entry on that list, including directories, duplicate names, and names that differ between the local header and the central directory. A declared uncompressed size or ratio can only refuse a file. Bytes are counted while `DecompressionStream` reads, and the reader is cancelled when the count passes the cap. `storeCheckedDocx` writes a new stored DOCX from those inflated bytes, and that buffer is what `extractDocx` passes to mammoth. Passing the original buffer would let mammoth parse an entry the cap skipped.
- The public stream was the preferred way to drop the `ZipEntries` import. Reason (1), that `file.internalStream('uint8array')` inflates a whole part before `pause()` can stop it, is measured false. On a part of 34,603,008 bytes, `pause()` ran at 33,570,816 bytes (the cap plus 16 KiB) and the stream stopped at 34,308,096. The whole part did not inflate first. Reason (2) stands: `loadAsync` collapses duplicate names into `zip.files`, so 257 copies of one central-directory record become 1 file and the entry cap would miss them. The cap keeps `ZipEntries` for reason (2) alone. `@vision/cf` depends on `jszip` exactly `3.10.2`, the lockfile records that version, and `packages/cf/test/jszip-contract.test.ts` fails if the installed version differs or if `ZipEntries.files[]` loses `fileNameStr`, `dir`, `compressedSize`, `uncompressedSize`, or `decompressed.compressedContent` / `compression.magic`.
- S27-1 is closed on the three routes. Sentinel round 2 left S27-2 and S27-3.
- S27-2 keeps the 64 MiB counted inflate and the 32 MiB per-part cap. A total cap of 16 MiB would refuse an ordinary image file: 24 stored 1 MiB images, upload 25,171,465 bytes, inflated total 25,167,701, largest part 1,048,576, and the sentence still extracts. That file is accepted. Mammoth's `extractRawText` reads the Word XML, not `word/media`, so image bytes are counted and then dropped. The generated archive is passed to mammoth with no copy and no slice.
- The text kept for mammoth is 4 MiB. A 120-page proposal with headings, paragraphs, tables, styles and numbering is upload 25,485 bytes, inflated total 790,995, largest part 789,050, and it is accepted under that cap. 4 MiB is the smaller cap that still accepts it.
- S27-2 memory is `process.memoryUsage().heapUsed + process.memoryUsage().external`, sampled every millisecond during `parseDocument` and again when it returns. `global.gc()` runs first when Node was started with `--expose-gc`. The earlier figure 59,834,368 was a sum of buffer lengths taken before mammoth ran. It is not the heap. At a 16 MiB text part that measured heap reached max 111,713,466 across 50 runs (min 94,314,522, median 111,653,546). Devin measured 130,429,546 at parse return, 3,788,182 under the 134,217,728 isolate limit. The bound for the measured peak is 100,663,296 (96 MiB), 25% under 128 MiB. `docxLivePeakBytes` is removed so that length sum is not reported as a peak.
- S27-3 counts central-directory records before `ZipEntries.load`. The end-of-central-directory count is read, a ZIP64 sentinel is refused, and the central-directory signatures are walked, stopping at 257. A claimed count of 256 is accepted and calls `load` once. 257 and 4,096 are refused with `load` not called. `load` still checks `files.length` afterwards.
- At the 4 MiB text cap, Devin measured the heap. Method: `global.gc()` before each parse, then `heapUsed + external` sampled every 1 ms, 50 parses. min 51,555,576, median 51,979,160, max 52,007,160 bytes. Headroom is 48,656,136 bytes under 100,663,296. The in-test sampler reads about 49.4 MB and is not the reference.
- PR #16 R2-1: bypass closed; memory bound closed by S27-2 fix. Devin's measured heap at the 4 MiB text cap is 52,007,160 at most, under 100,663,296.

## Analyze

The change fits the constitution. Parsing stays in `packages/cf`. The HTTP decision stays in `apps/api`. Tests are synthetic. The caps are stated with units against the 25 MiB upload. No provider is added. Sentinel's first review failed on S27-1. This record does not close that finding.

## Not done

No deploy, no remote migration, and no change to spreadsheet or presentation parsing.

CONSENSUS: AGREED, risk HIGH

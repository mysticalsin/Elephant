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
- The public stream was the preferred way to drop that deep import, and it does not enforce the cap. `file.internalStream('uint8array')` inflates through pako. A compressed part arrives as one block, and pako emits the whole output synchronously, 16 KiB at a time, before `pause()` can stop the worker. A part that inflates to 33 MiB is fully inflated before the cap can abort, so the read does not stop at cap+1. `loadAsync` also collapses duplicate names into `zip.files`, so 257 copies of one central-directory record become one file and the entry cap would not fire. The fallback is the pin: `@vision/cf` depends on `jszip` `3.10.2` with no range, the lockfile records that same version, and `packages/cf/test/jszip-contract.test.ts` fails if the installed version is anything else or if `ZipEntries.files[]` loses `fileNameStr`, `dir`, `compressedSize`, `uncompressedSize`, or `decompressed.compressedContent` / `compression.magic`.
- S27-1 is not closed by this record. Sentinel's round 2 has not reviewed the fix.

## Analyze

The change fits the constitution. Parsing stays in `packages/cf`. The HTTP decision stays in `apps/api`. Tests are synthetic. The caps are stated with units against the 25 MiB upload. No provider is added. Sentinel's first review failed on S27-1. This record does not close that finding.

## Not done

No deploy, no remote migration, and no change to spreadsheet or presentation parsing.

CONSENSUS: AGREED, risk HIGH

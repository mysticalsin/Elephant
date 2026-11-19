# Done when

- A DOCX whose zip central directory inflates past the cap, or lists more entries than the cap, is refused with `That file is too large` while the entry is still being read. The log line is `knowledge.docx_inflate_cap` and carries a reason, an entry count, and an inflated byte count. It does not carry the file.
- The same refusal stores no knowledge row and no object.
- The Northwind DOCX fixture still parses.
- A non-owner who cannot see an item gets the same 404 body and status on delete as a missing id. The row remains. The owner and an actual Admin still delete. A visible item the caller does not own stays 403.
- Get of a hidden item stays 404. The knowledge route file has no update route to change.
- No new dependency, migration, infrastructure, or deploy.

**TEST COMMAND**:

```bash
npm test -w @vision/cf -- src/knowledge/parse-docx-cap.test.ts && npm test -w @vision/api -- test/knowledge-docx-cap.test.ts && npm test -w @vision/api -- test/knowledge-scope.test.ts -t "same 404 as a missing id"
```

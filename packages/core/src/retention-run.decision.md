# Decision record: retention run audit

**Debate**: CONSENSUS: AGREED. Full text: `specs/005-retention-audit/debate.md`.

**Risk**: high. Retention and deletion.

**Result**. One audit row per run, counts only. A thrown delete stores the error class and not the message. The scheduled handler returns the promise it passes to `waitUntil`, so the event stays open until that row is written. No second "started" row. When no run is recorded, the retention panel does not say "automated".

**TEST COMMAND**:

```bash
npm test -w @vision/api -- test/privacy.test.ts test/admin-privacy-security.test.ts test/worker.test.ts && npm test -w @vision/web -- test/privacy-security.test.tsx src/routes/screening-detail.test.tsx && npm test -w @vision/core -- src/retention.test.ts
```

**Commits**. Failing test, then the change.

| Change                                            | Red                                        | Fix                                        |
| ------------------------------------------------- | ------------------------------------------ | ------------------------------------------ |
| Count-only audit row                              | `412bf972471996f612ca8d8f96d2257e15cd8d44` | `85c1a293cc2f65dcc06964e0c2cf8049b7a7480f` |
| Notice and last run                               | `d0994bdfe5aa5c0b3312fbbef2c785db79218b50` | `4a1eafe814bce455fcb4c86679b9b3db38f62bc6` |
| Declined tracking label                           | `437c2cad6ce8c3b46af494e3a96fd732eb9ad963` | `80d48857244e415d3317e27dc69cddf121296282` |
| Scheduled event stays open until the audit insert | `e07386156595964157c0133a233371ddc6754ecb` | `ec712fbf7dc1a6377a9ba81b000275e946946895` |

**Features touched**.

- Daily retention run (`packages/core/src/retention.ts`, `packages/db/src/retention-store.ts`, `apps/api/src/worker.ts`)
- Privacy and security retention notice (`apps/api/src/routes/admin-privacy-security.ts`, `apps/web/src/routes/admin/privacy-security.tsx`)
- Screening viewer row (`apps/web/src/components/share/ViewerTable.tsx`)

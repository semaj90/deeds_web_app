# Symbol-to-chunk coverage: ACEAssemblerRecommendations (read-only, 2026-12-19)

| Item | Result |
|---|---|
| File | `scripts/agent/ace-assembler-recommendations.mjs`, sha256 `56de36ad…` |
| Declaration bytes | 502-3446 (2,944) |
| Stored chunks | 8; all stamped with the current source_revision; representation_revision null on all 8; 1 of 8 has an EG2 vector (does not overlap the symbol) |
| Covered by chunks whose text is in the file | 2,210 bytes (75%); gaps 502-744 and 2954-3446 |
| Chunks `97bf6635`, `1b8bbc38` | Text not in the current file, although stamped current. `1b8bbc38` has the old `import.meta.url` guard; the file also now imports `fileURLToPath` |

Sample (1,500 files with a source_revision, ordered by md5 of path): 10,719 chunks stamped with their file's current revision; 423 (3.9%), in 20 files, have trimmed text that is not in that file (BOM and CRLF normalised). lineage_producer_revision is empty on all 423. Cause not established. The table has no byte offsets; spans were found by text match.

## Likely cause (inferred from code and row values, not from run receipts)

1. Chunk text was indexed 2026-07-04; the file changed 2026-08-11.
2. `scripts/atlas/backfill-codebase-chunk-index-file-content-hash-v1.mjs` hashes the file on disk at run time and writes that hash to every row for the path, without checking the chunk text is in the file. All sampled rows of this file, stale ones included, carry the current file hash.
3. A lineage step then matched rows to source bindings by that file hash and set source_revision. Which script did this is not identified (lineage_producer_revision is NULL).

Fix order: (a) make that backfill reject rows whose text is not in the file; (b) repair affected rows (re-index those files, a database write); (c) do not run the lineage join again before (a).

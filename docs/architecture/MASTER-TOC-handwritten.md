# Parent Atlas Master TOC (handwritten)

Hand-maintained short map, written 2026-12-25. The generator never rewrites it. Navigation only, not authority.

## Start here

| Need | Go to |
|---|---|
| Full generated index | [MASTER-TOC-v2](../MASTER-TOC-v2.md) |
| Generated architecture index | [ARCH-TOC-v2](ARCH-TOC-v2.md) |
| Project rules | [CLAUDE.md](../../CLAUDE.md), [AGENTS.md](../../AGENTS.md) |
| Phase 1-20 to-do | [master to-do](../parent-atlas-phase1-20-master-todo.md) |
| Task ledgers | [openspec/changes](../../openspec/changes) |
| Feature ABI and HMM crosswalk | [report](../reports/parent-atlas-feature-hmm-crosswalk-2026-12-25.md) |

## Live versions (checked 2026-12-25)

| Service | Port | Seen |
|---|---|---|
| PostgreSQL (canonical) | 5434 | 18.4, pgvector 0.8.3, pg_search 0.25.1, pg_trgm 1.6 |
| Qdrant (mirror) | 6333 | 1.20.2 |
| EG2 CPU embedding | 8094 | ONNX Runtime 1.27.0, q8 |
| GPU executor | 8098 | CUDA available, no torch |
| TurboVec | 8791 | not answering |
| EG2 RTX embedding | 18094 | not answering |

## Open items

- `:8098` row in the generated TOC lists torch and RAPIDS versions that the service does not show.
- The generated TOC gives 219,998 `semantic_768` rows; a 2026-11-02 count was 274,428.
- No production caller sets `implementation_files_found`.
- The 12 specs touched for TSK-15b/c still have 61 failures.

## Update rule

Edit by hand, then run `npm run atlas:docs:toc:v2` so the registry records the new checksum.

# Multi-hop tuple creation and n-ary relations: status (2026-12-19)

**TL;DR**: The n-ary contract and schema are in place. A fixture-level n-ary materializer exists. The live producer, the live write path and the live readback are not proven. Multi-hop traversal over the codebase graph has a PASS for 4 of 5 file classes. Live row counts could not be re-measured this session because the TRACE DB tool and Docker are down.

## Status by source

| Source (date) | Item | Recorded status |
|---|---|---|
| `docs/reports/hypergraph-nary-materialize-v1.json` (2026-09-07) | First n-ary slice, `ApiContractObservationV1` → `HyperedgeV1` | `FIXTURE_PROVEN_SHAPE_ONLY`. 5 tests pass. `writesPerformed:false`, `liveScannerWired:false` |
| `docs/reports/nary-hypergraph-lineage-hardening-v1.json` | Tuple lineage guard | `FAIL_CLOSED_LINEAGE_GUARD_PROVEN`. 20 focused tests pass. Live promotion `BLOCKED` on source/packet/chunk admission |
| `openspec/changes/atlas-feature-intelligence/tasks.md` | FI-01, FI-13A (contracts) | `[x]` done |
| same | FI-04 (migrations/materializers) | `[ ]` manual PG18 migration written; apply/readback pending |
| same | FI-13B (persist N-ary header/member rows) | `[ ]` writer exists; live migration/receipt pending |
| same | FI-16I (query-conditioned PPR executor) | `[ ]` CPU executor wired; cuGraph/Neo4j parity and live receipt pending |
| same | FI-16J (dynamic SQL hyperedges) | `[ ]` `promotable=false`, `writes_performed=false`; extractor and live readback pending |
| same | Invariant: dynamic SQL hyperedges need promotion review | `[ ]` |
| same | Pairwise and incidence projections reconstruct the N-ary relation | `[x]` executed 2026-09-22 |
| `docs/reports/multihop-traversal-class-matrix.md` (2026-06-04) | Multi-hop traversal per file class | 4 PASS (route, ACE, DB schema, Svelte). 1 PARTIAL (`scripts/atlas`: no Qdrant/SOM mapping) |
| `docs/reports/openspec-workboard-v1.json` | Atlas-wide overall progress | 6492/9850 tasks; `atlas-feature-intelligence` is WAVE-03 to WAVE-05 work, not started as a gate |
| `CLAUDE.md` (2026-12-15 section) | Admitted arity-4 hyperedges | 25 hyperedges and 100 members admitted. Totals 62,827 / 125,704 quoted. **Not re-verified** |

## Verification gaps

- Live counts of `atlas_hyperedges` and `atlas_hyperedge_members` are unverified. The `docker exec` path is down (`docker ps` returns nothing). The TRACE `db_schema_overview` tool returned ECONNREFUSED. The Postgres port 5434 is open, but I did not read credentials to query it directly.
- The `CLAUDE.md` figures (62,827 / 125,704) and the 2026-12-15 admission receipt are doc claims. They need a live readback before use.
- The 2026-06-04 class matrix predates later graph and source-revision changes. It is historical.

## Next steps

1. Start Docker, then re-run the two counts with `docker exec legal-ai-postgres psql ... -c "select count(*) from atlas_hyperedges"` (read-only).
2. Wire `sveltekit-api-contract-observer-v1.ts` to a bounded caller, so real `ApiContractObservationV1` rows come from live source (materializer open gate 1).
3. Prove the persist path for FI-13B on one arity ≥ 3 fact, with readback, before any bulk write.
4. Keep FI-16J dynamic hyperedges `promotable=false` until review exists.
5. Re-run `npm run smoke:multi-hop-traversal` for the `scripts/atlas` partial class.

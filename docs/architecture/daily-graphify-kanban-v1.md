# Daily Graphify Kanban V1 — AtlasBoard integration

Status: read-only UI slice; no GPU/DB/graph/cache execution or task promotion. Reuse canonical OpenSpec workboard, existing completion route, receipt view and report events. Search in this slice is literal filtering, not lexical ranking. Selected is not running; checked is not accepted. Do not use this projection as a scheduler or independent verifier.

## Incremental daily pipeline (proposed, not wired by this slice)

1. Run existing `atlas:graphify:daily:readiness` read-only. Pin repo/worktree revision and source manifest. Stop on stale or incompatible inputs. Use existing Graphify delta owner; detect additions, modifications, renames and deletions by path plus content hash. Invalidate reverse import/call dependents and tombstone removed facts.
2. Extract AST/CST symbols, imports, call sites, signatures, SQL identifiers and UTF-8 spans through existing Graphify/AST owners. Preserve unresolved dynamic edges as proposals. Compare current schema introspection from `packages/parent-atlas/src/core/postgres-schema-introspector.ts` against migration/Drizzle declarations. Bind schema objects to exact database profile and snapshot fingerprint (not OID alone).
3. Use existing MCP registry `tools/list`, `ops.search_tools` and contract inspection; verify actual handlers, JSON Schema checksums, side-effect class and grants. Historical tool names require live readback. Tool-argument stitching maps source output JSON pointer to destination typed input, validates shape, units, provenance, sensitivity and permissions. No arbitrary model parameter stitching.
4. Update authorized EG2 representations and lexical postings incrementally under current admission and GPU lease; reuse native BM25-CSR owner `python/atlas_graph_runtime/eg2_mrl_latent_sparse_mlp_bridge_v1.py`. Remove dense intermediates, freeze corpus-wide statistics, compare field-aware BM25F challenger. RRF once via SearchRuntime: one logical lexical vote and one EG2 vote. Graph features advisory.
5. Project admitted HyperRelationV1 records into existing SparseIncidenceTensorV1 and reversible entity/hyperedge ordinal maps. GPU cuGraph BFS/PPR or sparse ATen; CPU reference, bounded expansion, typed predicates, complete n-ary facts. Task dependency DAG remains CPU topological sort, not inferred from semantic proximity.
6. Cache exact results and neighborhoods by workspace + graph + schema + corpus/tokenizer/representation + query + traversal budget + ACL/grant revision; include dependency fingerprints. Semantic hits are candidates only; current source and authorization readback required before reuse. L0 memory/L1 Valkey/L2 immutable Arrow/Parquet; invalidate changed source, schema, tool or grant dependencies. No raw sensitive tool arguments or values in shared caches.
7. Rank eligible workboard tasks using existing priority/dependency owner plus proposed expected utility and 13D candidate snapshot; separate task utility ABI. Generate structured file plan, Prefill DAG/KAG/ACE, Plannotator review, scoped OpenCode, independent acceptance receipt. Do not check tasks from ranking, cache hits, AST presence or test generation.
8. Publish daily board snapshot and telemetry after reconciliation, through existing report/event owner. Schedule on workstation (GPU and local DB unavailable to hosted runner). Read-only plan by default; explicit authorization for DB/projection writes and GPU lease. Prevent overlapping runs. No default branch commits from daily job.

## Proposed task card enrichment
- Source: stableKey, task revision, sourceRef, file/symbol versions, byte spans, requirement IDs.
- Database: profile, schema/table/column/index/FK/constraint identity and exact observed definition; migration and caller crosswalk.
- Graph: bounded typed paths, PPR, dependency readiness, graph revision and evidence refs.
- Retrieval: lexical score/type, EG2 recipe and cosine, RRF rank, feature mask, executor receipt.
- Tool: registered name, schema checksum, binding source/output pointer, destination parameter, validation and authorization decision (redacted).
- Cache: exact/semantic/miss/stale/refused disposition, provenance revision, age, dependency coverage, avoided work and latency.
- Execution: proposed file actions, attempts, independent verifier status and current acceptance receipt. Unknown values remain unknown.

## Implementation backlog (proposals; reconcile existing OpenSpec tasks before adding)
- [ ] Daily delta/readiness receipt and failure/retry replay; no accidental writes.
- [ ] Schema catalog and AST SQL binding; qualify ambiguous identifiers, changed columns and indexes.
- [ ] MCP typed parameter resolver and adversarial stale/schema/grant tests.
- [ ] Native sparse lexical postings and BM25F experiment with CPU/GPU parity.
- [ ] Bounded incidence projection, PPR and typed 1–3 hop expansion; compare CPU/GPU.
- [ ] Revision-aware cache keys, dependency invalidation, isolation and stale-hit tests.
- [ ] Existing candidate snapshot and workboard evidence enrichment; no extra fusion owner.
- [ ] Existing ACE/KAG and plan review integration; independently verified E2E replay.
- [ ] Daily telemetry: changed files, admitted/failed facts, graph coverage, cache dispositions, retrieval quality, P50/P95, GPU peak memory, selected/attempted/accepted tasks.

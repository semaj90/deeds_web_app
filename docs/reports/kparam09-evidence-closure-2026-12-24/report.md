# KPARAM-09 evidence closure (2026-12-24)

**Status: PARTIAL. PROPOSAL_ONLY. No database writes, no index changes, no verdicts, no commits.**

## TL;DR

- Concept IDs are missing: the canonical concept tables are empty, the tuple producer writes name-based IDs, and no resolver run has been persisted. Tuples also carry no source revision or span.
- A regeneration lane (REL-01) already exists and stopped before human review. Continue it rather than building a second one.
- This evidence justifies no index change.

## Ontology

| Fact | Value |
|---|---|
| `feature_ontology_tuples` | 539,124, all `UNRESOLVED` |
| Canonical concept, relation, tuple, linked-tuple tables | 0 rows |
| Writers found in code search | Only `atlas_ontology_linked_tuples` (3 files); none for concepts, relations or tuples |
| Canary (32) | 8 qualified, 0 ambiguous, 2 rejected, 22 abstained; 0 admissible |
| Domain predicates, exact match | 40,552 qualified each for `CLASSIFIED_AS` and `BELONGS_TO_DOMAIN` |
| REL-01 cohort | 6 sources, 595 historical tuples, 202 fresh candidates; 4 of 6 sources extracted |
| REL-01 next gate (2026-09-16) | `RE_EXTRACT_STALE_SOURCES_BEFORE_HUMAN_REVIEW` |
| REL-01 re-extraction, after fix (2026-12-24, `docs/reports/feature-ontology-fresh-extraction-v1.json`) | 6 of 6 extracted, 289 candidates, 21 source-span grounded across 5 sources. `trace-reranker.ts` returned none; 3 sources had spans rejected as mismatched. Concept IDs are model-proposed, not canonical |
| REL-01 span check (2026-12-24, `docs/reports/feature-ontology-source-span-revision-v1.json`) | 6 of 6 source revisions current; 21 of 21 spans match the live files; 268 candidates claim no span. Next gate: `HUMAN_REVIEW_AND_GROUNDED_SEMANTIC_VALIDATION_BEFORE_REL_01B` |
| REL-01 Tree-sitter evidence | Re-extracted 2026-12-24: 6 of 6 sources current, workspace revision matches the candidates. `STRUCTURAL_EXACT` now also needs a verified span: 21 of 289 (was 236). Earlier only `langgraph-client.ts` was stale. Old receipts: `docs/reports/archive/2026-12-24-before-structural-exact-gate/` |
| REL-01 re-extraction, before fix (2026-12-24) | 6 of 6 extracted, 267 candidates, 0 source-span grounded. Both earlier receipts in `docs/reports/archive/2026-12-24-before-rel01-reextraction/`. Many terms are noise (`into`, `the`, `when`). Cause (one diagnostic request, `langgraph-client.ts`): sidecar skipped grounding, `SOURCE_PACKET_WORKSPACE_LINEAGE_REQUIRED`. The extractor omits `source_revision`, `workspace_revision` and `packet_key`, and sends a 4,000-character window; `miniforge_nlp_sidecar.py:1645` requires the revision to hash the analyzed text |
| Current cohort (2026-11-23) | 0 current tuples of 353,973 `USES_CONCEPT`; 331,464 have no exact Graphify source |

LangExtract and EG2 appear in many modules that also mention concepts (list cut off by the search). Their data flow into tuples was not traced, and neither was used in the canary.

## REL-01 proposed review verdicts (not recorded, not admitted)

Recommendations only, checked against the source line of each candidate. All 21 are `STRUCTURAL_EXACT`, which says nothing about meaning. The other 268 stay ungrounded proposals. ID prefix: `fresh-multilane:`.

| Candidate ID | File | Text | Proposed | Verdict | Corrected concept | Note |
|---|---|---|---|---|---|---|
| `8583c788bc8df46114030c2e778c6f3b` | langgraph-client.ts | Valkey | valkey | ACCEPT | valkey |  |
| `3f3ce4569f0f0d55f5aa851008546b60` | langgraph-client.ts | Valkey | cache-contract | REJECT | cache-service | Line describes caching; no contract is mentioned |
| `08315b74c5cfc9215955784abbf16e4a` | langgraph-client.ts | LangGraph | langgraph | ACCEPT | langgraph |  |
| `eaf61c1713f78c50b459bf1147a1ee75` | langgraph-client.ts | LangGraph | service | REJECT |  | Too generic |
| `0e4532dc8b4d78d1fed7bd6882dcd6c1` | langgraph-client.ts | LangGraph | orchestration-service | DECIDE | workflow-orchestration-framework or langgraph-synthesis-service | Line says "the LangGraph synthesis service", and that service is live on :8091 |
| `a399f4ba54bd0d4b8d3d5212d8d0dddb` | langgraph-client.ts | Neo4j | database | REVISE | graph-database |  |
| `ee81574abc1baea55b16956a1da1ccd1` | langgraph-dag.ts | StateGraph | stategraph | MERGE | langgraph-state-graph |  |
| `f8816b1d0b8831b5a8fe3eeb0984539c` | langgraph-dag.ts | StateGraph | langgraph-state-graph | ACCEPT | langgraph-state-graph |  |
| `0e0c2f5daac0992ff0210b4c2bf391bc` | langgraph-research.ts | Ollama | model | REJECT | model-serving-runtime | Ollama is not a model |
| `935569b96ba0a8f205b167f1db0fadc6` | langgraph-research.ts | Qdrant | database | REJECT | vector-db | Redundant |
| `70ca5fddef78216c0b8ba615f48d87b1` | langgraph-research.ts | Qdrant | vector-db | ACCEPT | vector-db |  |
| `7ee66e9beed0a447884f6573fcbc82c9` | langgraph-research.ts | L1→L2→L3 Ollama cache | caching-layer | REVISE | tiered-inference-cache | Comment names Ollama; current cache ownership not verified |
| `892aac7555983d15ce3d2952731d72ab` | cross-encoder-reranker.ts | Redis | redis | DECIDE | redis-protocol or valkey | Code says Redis; the running service is Valkey |
| `b8347cec3802bb1eb64c22829d3427cb` | cross-encoder-reranker.ts | Redis | cache | REVISE | cache-service |  |
| `77fde97d8166cefea299cf77ab92517f` | cross-encoder-reranker.ts | Redis | caching | MERGE | cache-service |  |
| `899a70d501cbd8e9fea5582e5b1424ce` | cross-encoder-reranker.ts | Qdrant | vector-db | ACCEPT | vector-db |  |
| `29d1f4188ef3f7dcc75055c56c413f7d` | cross-encoder-reranker.ts | Triton Inference Server | inferencing | REVISE | inference-serving-runtime | No Triton answered on :8000 |
| `7e4eec02e0ea6568e94ebca8ebb936e7` | cross-encoder-reranker.ts | RabbitMQ | message-broker | ACCEPT | message-broker | RabbitMQ 3.13.7 running |
| `919d985c0bde66bb4eaa49207103f475` | cross-encoder-reranker.ts | cacheBackend | cache-backend | ACCEPT | cache-backend | Property name in a type, not a declared symbol |
| `4271372871cdaa514d14d290bdfaf593` | langextract-reranker.ts | GRPO | grpo | ACCEPT | group-relative-policy-optimization |  |
| `531c8e4b38f47f6baeb68959d7ee794d` | langextract-reranker.ts | GRPO | reranking-method | REJECT | reinforcement-learning-optimization |  |

- **`trace-reranker.ts`, no grounded candidates:** the model returned 5 results; `python/miniforge_nlp_sidecar_v2.py` skipped all 5 because each lacked usable text or a source position, and reported `COMPLETED_EMPTY`. Proposed fix: record these skips as their own state. Needs a `:8095` restart; not done.

## Runtime check (2026-12-24, read-only)

| Component | Live result |
|---|---|
| `:8090` llama-server | `ornith-1.5-9b`; current chat model |
| `:11434` Ollama | Running, 0.40.25; legacy, not the chat model |
| `:8094` EG2 CPU / `:18094` EG2 RTX | Up / down |
| `:8095` NLP sidecar | Up; still reports the old Gemma 4 model name |
| `:8091` LangGraph, `:8098` GPU graph | Up; no torch, cuGraph or cuVS reported in `:8095`, no torch in `:8098` |
| `:8100` Go retrieval | Up; code search not ready (`PROJECTION_REVISION_REQUIRED_PER_REQUEST`) |
| Neo4j 5.26.30 community | Bolt login works; GDS 2.13.12 with BFS, DFS, PageRank, Louvain, Leiden, topological sort, GraphSAGE procedures; 623,193 nodes |
| Neo4j gaps | 0 vector (HNSW) indexes, 0 projected graphs, 0 trained models. Golden-label checks and Arrow/CSR export not examined |
| Qdrant / Valkey / RabbitMQ | 1.20.2 / up, password required / 3.13.7 |
| CPU | SSE2, AVX2 and AVX-512F available in Windows and WSL |

## Layout benchmark (synthetic data, CPU, median of 7; all results equal)

| Operation | Timings |
|---|---|
| Sparse multiply, 60k nodes, 300k edges | SciPy CSR 0.72 ms; ATen CSR (4 threads) 0.97 ms; edge list 3.99 ms |
| Membership, 305,149 rows | Packed bits 0.10 ms, 38 KB; bool array 0.23 ms, 305 KB; Python set 2.54 ms |
| 13-feature mask, 305,149 rows | uint16 0.17 ms, 610 KB; bool matrix 2.57 ms, 3.97 MB |

Other jobs were running, so treat timings as rough. AVX2 was not compared with AVX-512.

**13D ABI:** the ordered names are `ATLAS_RANK_FEATURE_NAMES_V1` in `python/atlas_graph_runtime/tree_node_ppr_hmm_multihead_ranker_v1.py`, with a separate availability mask. Of these, `obo_overlap` is the only slot that takes ontology evidence. Mapping reviewed concepts to feature IDs waits on the verdicts above.

## Projection and currentness

| Item | Finding |
|---|---|
| `atlas_projection_outbox` | 0 rows. Writers only in proof-called modules; no consumer found; `hyperrag-packet-pipeline.ts:398` marks its use deferred |
| `promotion_outbox` | Separate queue; `promote-results-outbox.ts` both inserts and updates it |
| `outbox_events` | 6 rows, 6 published; separate from the projection queue |
| Possible Neo4j/Qdrant projectors | `audit-canonical-projection-fabric.mjs`, `qdrant-parity-repair.mjs`, evidence vector projection workers, legal ingestion worker (file matches only, not read) |
| Graphify | `CURRENTNESS_UNRESOLVED`: the latest binding revision has 0 executions |
| Source authority | `current-source-evidence-authority-v1.json` (generated 2026-10-06): `NO_CURRENT_COMPLETED_BOUND_SOURCE_OWNER`; older than the latest bindings |

## SQL (largest batch)

| Query | p50 / p95 ms | Max Q-error |
|---|---|---|
| Symbol by source ref | 4.9 / 5.6 | 1.45 |
| Symbol byte span (exact owner) | 15.5 / 16.7 | 512 |
| Tuples by file (exact owner) | 0.87 / 0.95 | 110 |
| Hypergraph hydration join (owner subquery, outer filters omitted) | 116 / 144 | 23 |
| Exact identifier, pg_search | 28 / 29.5 | 3,207 |

- The 51,002 vs 5,051 estimate came from a simplified lookup with a rewritten cast. The owner-aligned join estimates 125,756 against 10,102.
- In-memory CSR returned the same edge IDs as SQL. It covers only that lookup; memory was one growth sample, not a peak.
- Only 25 of 62,827 hyperedges have a `sha256` source revision.
- The MCP ACE packet lookup SQL was not located or benchmarked.

## Statistics

- Crash recovery at 20:33Z discarded cumulative statistics. No table had been analyzed since start.
- `track_counts` and `track_activities` on, `track_io_timing` off, `pg_stat_statements` not installed.
- Counters accumulate again, but include this audit's own scans, so they are not a representative usage window.

## Symbol byte-span contract (`symbol-ace-align-v1.ts`, `SYMBOL_VERSIONS_SQL`)

| Field | Value |
|---|---|
| Parameter | `$1::jsonb` array of `{sourceRef, sourceRevision, startByte, endByte, declarationSha256, name, kind}` |
| Joins | `atlas_symbol_versions` to `atlas_symbol_registry` (`status='active'`) |
| Cap | `LIMIT 2000` |
| Measured | 512 keys, p50 15.5 ms; not admitted |

## Observation classes

Candidate labels assigned by hand, not HMM output. HMM stays `NOT_EVALUATED`.

| Observation | Class | Candidate state |
|---|---|---|
| Cardinality Q-error | Planner estimate | none |
| Empty concept tables | Ontology admission | `BLOCKED` |
| Empty projection queue, no consumer | Missing implementation | `MISSING_IMPLEMENTATION` |
| Stale workspace revision | Source authority | `STALE_SOURCE` |
| Unbuilt index ideas | Schema candidate | `INSUFFICIENT_EVIDENCE` |

## ACEREC-04

19 cards in `acerec04-review-cards.md`; record verdicts in `../acerec04-review-sheet-2026-12-23.md` (blank). #2, #7, #15 and #18 would replace a stored recommendation. #15 and #19 themselves say not to implement yet.

### Recommended verdicts (not recorded)

Claude's reading of each card against the cited files, 2026-12-24. Your verdict is what counts, and the review sheet is still blank. No live table was queried for this pass. Totals: 4 unsupported, 8 useful, 5 wrong, 2 should-have-abstained.

| Card | ID | Task | Recommended | Why |
|---|---|---|---|---|
| 1 | `014db13bac58e638` | ACEPKT-06 | unsupported | No reviewed query set exists in the cited files, and one citation is an unrelated migration list. Also waits on ACEPKT-05 |
| 2 | `13106ad5586974c9` | NS-6 | useful | Correct file, correct gate. Waits on NS-3 |
| 3 | `1df84d638b8270a5` | ACEPKT-14 | useful | Named exports exist. It misses that `hamming128_avx512_msvc.cc` already exists, so verify that file instead of writing a new one |
| 4 | `23017b239a113d77` | ACEPKT-22 | useful | File hash still matches and the mismatch check comes first, as the task says. Waits on ACEPKT-07 |
| 5 | `2abf0a11198278be` | ACEPKT-11 | useful | Matches the task and the null-plus-mask rule. Waits on ACEPKT-09 and ACEPKT-10 |
| 6 | `3a2747a0f7c404f7` | ACEPKT-17 | useful | `fuseSearchRuntimeCandidates` and the Redis short-circuit both exist. Waits on ACEPKT-05 and reviewed labels |
| 7 | `5c9da98f9a1fc036` | NS-4 | unsupported | Tells you to find LangGraph nodes that already read the risk report; `packages/atlas-core/src` has none |
| 8 | `61eac8220e1360ec` | ACEPKT-18 | unsupported | Mixes up two sources: the 0 concepts are in PostgreSQL, while this driver reads OBO files. Those terms are still unreviewed |
| 9 | `6d8c3cb32f5df5f9` | ACEPKT-15 | wrong | The manifest lists source pages and tags. It has no capture recipe or byte-span fields to compare |
| 10 | `6e2a7de0d2b38b05` | ACEPKT-05 | wrong | Treats the storage owner as settled. The table has no vector column, and `model` is not a representation revision |
| 11 | `7132ec2c7de3c741` | ACEPKT-09 | useful | Reuses the right parser and packet builder; `PROPOSAL_ONLY` kept. The first task here that can start now |
| 12 | `8251528ef2bb7f22` | ACEPKT-19 | unsupported | Cites only a folder. Does not name which of several cosine implementations it means, or where the 13D ABI lives |
| 13 | `879986618d1fef5e` | ACEPKT-16 | wrong | The task is to count populated signature columns. This replaces the count with re-reading a file that never mentions them |
| 14 | `ad19be12f20b822c` | ACEPKT-12 | useful | Measures size and checks for raw vectors, as asked. 4096 bytes is a limit you set, not a measurement |
| 15 | `bcb31f00f82187a1` | NS-5 | wrong | Correctly finds that outcomes are already logged, then drops the task. Recommendation and decision logging is still missing |
| 16 | `be4cd5a6cca13dc5` | ACEPKT-10 | should-have-abstained | Asks to verify a symbol summary that is not built yet, citing only a folder |
| 17 | `c190aaeed7aaad15` | ACEPKT-07 | wrong | Calls `phase110-end-to-end-retrieval-flow.ts` the live caller, but nothing imports it |
| 18 | `ce28a3f61ea163af` | NS-3 | useful | Right next step, but its acceptance check is wrong: hand labels go in a separate file and do not change the report's `HEURISTIC` values |
| 19 | `ea6951ed8d8d93cf` | ACEPKT-08 | should-have-abstained | The task is deferred, and the advice is only to wait |

## Not done

- 13D presence mask: not evaluated.
- Index-removal proposals: definitions compared only; dependencies and usage not verified.
- Regression test file for parameter substitution: not saved (write declined).
- The packet uses `atlas.kparam09-closure.v1`; it was not validated against MCP, ACP, A2A or DSPy contracts.

## Files

- `closure.json`: recommendation packet, canary, hypergraph and statistics data.
- `evidence.json`: query plans and timings.
- `acerec04-review-cards.md`: the 19 recommendations.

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
| REL-01 Tree-sitter evidence | Corrected: only `langgraph-client.ts` is stale; an earlier version of this report wrongly also listed `trace-reranker.ts` and `cross-encoder-reranker.ts`, whose parsed-text digests match. The merge now compares digests: 236 of 289 candidates (15 of 21 grounded) keep `STRUCTURAL_EXACT`, which means same file revision, not concept agreement |
| REL-01 re-extraction, before fix (2026-12-24) | 6 of 6 extracted, 267 candidates, 0 source-span grounded. Both earlier receipts in `docs/reports/archive/2026-12-24-before-rel01-reextraction/`. Many terms are noise (`into`, `the`, `when`). Cause (one diagnostic request, `langgraph-client.ts`): sidecar skipped grounding, `SOURCE_PACKET_WORKSPACE_LINEAGE_REQUIRED`. The extractor omits `source_revision`, `workspace_revision` and `packet_key`, and sends a 4,000-character window; `miniforge_nlp_sidecar.py:1645` requires the revision to hash the analyzed text |
| Current cohort (2026-11-23) | 0 current tuples of 353,973 `USES_CONCEPT`; 331,464 have no exact Graphify source |

LangExtract and EG2 appear in many modules that also mention concepts (list cut off by the search). Their data flow into tuples was not traced, and neither was used in the canary.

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

## Not done

- 13D presence mask: not evaluated.
- Index-removal proposals: definitions compared only; dependencies and usage not verified.
- Regression test file for parameter substitution: not saved (write declined).
- The packet uses `atlas.kparam09-closure.v1`; it was not validated against MCP, ACP, A2A or DSPy contracts.

## Files

- `closure.json`: recommendation packet, canary, hypergraph and statistics data.
- `evidence.json`: query plans and timings.
- `acerec04-review-cards.md`: the 19 recommendations.

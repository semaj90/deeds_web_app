# KPARAM-09 index audit (read-only)

**Status: PARTIAL, not PROVEN.** No index, schema or data change. Graphify currentness not assessed. ACEREC-04 pending human review; ACEREC-05 pending write approval.

## Ranked recommendations

**Measured improvements: none** (nothing was created or dropped). Every row is an untested hypothesis. No P0.

| Rank | Proposal | Measured today | Storage |
|---|---|---|---|
| P1 | Index `atlas_symbol_registry(created_from_source_ref)` | sequential scan, 5 to 9 ms warm p50, 2,393 buffers (88 ms in one earlier mixed-cache run) | about 3.0 MB added |
| P1 | Drop exact duplicate `idx_atlas_packets_packet_key` | catalog only | 5.3 MB freed |
| P2 | Review 10 leading-prefix overlaps | catalog only | up to 79.6 MB freed |
| P2 | Hypergraph member statistics | estimate 51,002 vs 5,051 actual, switches to sequential scan | none |
| P2 | Lineage lookup planning and statistics | estimate 1 vs 512; planning 12.7 ms vs 2.6 ms execution | none |

Not proposed: a partial index on active ontology tuples (lookup by file is already under 1 ms), a JSONB params index, or any BM25 change.

## Timings (ms, p50 / p95, 10 runs after one warm-up)

| Query | SQL | Smallest batch | Largest batch | Plan p50 | Buffers hit / read | Est / actual rows |
|---|---|---|---|---|---|---|
| kanban.tickets_by_id | representative | 0.04 / 0.06 (1) | 1.15 / 2.14 (512) | 0.26 | 364 / 0 | 512 / 512 |
| kanban.events_by_task | representative | 0.04 / 0.04 (1) | 2.45 / 3.09 (512) | 1.75 | 456 / 0 | 557 / 556 |
| ace.packet_preimage | verbatim | 0.04 / 0.06 (1) | 0.23 / 0.37 (390) | 0.22 | 147 / 0 | 247 / 390 |
| mcp.lookup_by_keyword | representative | 0.02 / 0.04 (1) | 0.02 / 0.04 (1) | 0.08 | 6 / 0 | 1 / 1 |
| symbol.registry_by_file | verbatim | 6.19 / 6.96 (1) | 5.07 / 7.96 (512) | 2.08 | 1803 / 0 | 2000 / 2000 |
| symbol.registry_by_name | representative | 0.04 / 0.06 (1) | 1.58 / 2.58 (512) | 1.42 | 415 / 0 | 1 / 373 |
| symbol.versions_by_symbol | representative | 0.02 / 0.03 (1) | 0.72 / 0.90 (512) | 0.20 | 275 / 0 | 512 / 512 |
| ast.nodes_by_path | representative | 0.04 / 0.05 (1) | 9.60 / 10.80 (512) | 1.54 | 11531 / 0 | 21159 / 12087 |
| workspace.bindings_by_ref | representative | 0.05 / 0.07 (1) | 9.74 / 10.95 (512) | 0.36 | 12515 / 0 | 18092 / 20127 |
| ontology.active_tuples_by_file | representative | 0.03 / 0.05 (1) | 0.54 / 0.57 (512) | 1.76 | 11 / 0 | 12 / 12 |
| ontology.reverse_by_object | hypothetical | 0.06 / 0.13 (1) | 0.84 / 1.40 (512) | 1.83 | 525 / 0 | 16613 / 512 |
| hypergraph.edges_by_member | subquery verbatim | 0.11 / 0.19 (1) | 9.09 / 12.43 (512) | 1.09 | 1506 / 0 | 62557 / 5051 |
| lineage.proven_by_chunk | representative | 0.03 / 0.04 (1) | 2.63 / 3.92 (512) | 12.72 | 3802 / 0 | 1 / 512 |
| eg2.vectors_by_chunk | representative | 0.02 / 0.08 (1) | 1.03 / 1.66 (512) | 0.21 | 1539 / 0 | 515 / 512 |
| lexical.pg_search_bm25 | installed challenger | 32.59 / 192.16 (1) | 32.59 / 192.16 (1) | 0.94 | 5271 / 0 | 20 / 20 |
| lexical.native_fts_rank_cd | native tsvector | 42.70 / 125.89 (1) | 42.70 / 125.89 (1) | 0.36 | 32877 / 0 | 20 / 20 |

## Lexical owners

ParadeDB BM25 (`@@@`) and native `ts_rank_cd` each used their own index. One query string, no relevance judgement: the timings do not rank them.

## Large tables

`atlas_packets`: 83 indexes. `codebase_chunk_index`: 47 indexes. Overlaps found: 5 and 1 rows.

## Gaps blocking PROVEN

- SQL marked representative is not byte-identical to its caller
- Not measured: SYMBOL_VERSIONS_SQL byte-span/declaration-hash join; lookup by file (tuples @>); code_retrieval_chunks, the declared lexical owner
- Chunk-to-concept not measurable: resolved_concept_id is null on all rows
- Projection status not measurable: atlas_projection_outbox is empty
- All runs warm cache; P95 of 10 runs is the maximum; keys are the first N, mostly not random
- Overlap check covers exact duplicates and btree leading prefixes with identical predicate: a lower bound
- Table and index activity counters are zero with no recorded stats_reset, so no usage or write-amplification claim is possible

Reproduce: `node scripts/atlas/audit-kparam09-index-v1.mjs` (overwrites `evidence.json`).

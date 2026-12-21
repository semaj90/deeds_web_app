# Parent Atlas — Master To-Do

**Status**: verified 2026-12-02 from on-disk receipts; rechecked 2026-12-20 where marked "(2026-12-20)" | **Owner ledger**: `openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md`
**Ownership hierarchy** (2026-12-20): this file = executive summary and unresolved dependencies only. `next_steps/active/END_TO_END_GAP_CHECKLIST.md` = integration readiness, blockers, receipts. OpenSpec `tasks.md` = detailed requirements and task IDs. The Kanban workboard derives status from those and from verified receipts. Do not keep a second task database here.
**Cross-reference to the checklist** (2026-12-20):

| MASTER-TODO | Checklist row (Top 10 Workboard) | Note |
|---|---|---|
| G1 ordinal binding | #2 source/AST/symbol/chunk membership | Candidate-ordinal binding is not its own checklist row; add under #2 |
| G1b GPU exact KNN | #9 numerical tournament | Blocked on GPU lease |
| G2 ARPC/MessagePack, G3 native radix | none | Gap: no checklist row yet (see "Aligned 2026-12-20" below) |
| G5 credential rotation, `taskId` binding | none | Gap: no checklist row yet |
| G7 CAGRA/TurboVec | #9 | Experimental; must not block baseline ACE replay |
| G8 clustering A-G | #10 | |
| G9, G10 | none | Colab-only; checklist has no Colab row |

**Rule**: this file replaces loose `*_todo*.txt` lists. Update the owning OpenSpec task and cite its receipt path here. Checkboxes are not changed by this file.

---

## TL;DR

The corpus (Pass 3C) is built and independently verified. Lexical and EG2 CPU analyses are done, and the GPU clustering comparison is done. Still open: a CPU columnar env (needs approval), Colab upload (needs approval), SOM/4D topology, binary transport parity, and the adaptive MLP/QLoRA lane.

---

## 1. Done and verified (this session)

| Item | Receipt | Result |
|---|---|---|
| Pass 1 board join | `.tmp/atlas/pass1-board-join-2026-12-01/pass1-receipt.json` | 6,725 unique; 44 ambiguous resolved |
| Pass 2 OBO mapping | `.tmp/atlas/pass2-obo-2026-12-01/obo-receipt.json` | 6,524 mapped; `ATLASEXT:md` is file-type, not content |
| Corpus DuckDB counts | Ledger section "PASS 3C VERIFICATION RECEIPT" in `tasks.md` | 7 tables match receipt exactly (scratch copy, read-only, `atlas-dspy-exp`) |
| Corpus checksums | `build-manifest.json` | 11 of 11 match |
| Step 7 OBO ↔ source join | `.tmp/atlas/pass3-join-2026-12-01/pass3-obo-source-join-receipt.json` | 6,524 of 6,524; domain-only coverage 40.9% |
| Step 8 sparse SVD + KMeans | `.tmp/atlas/pass4-baseline-2026-12-01/…baseline-receipt.json` | silhouette 0.02–0.06; ARI near chance (floor, not finding) |
| Step 9 Arrow IPC round-trip | `.tmp/atlas/pass5-arrow-2026-12-01/…roundtrip-receipt.json` | 7 of 7 equal; ordinal spaces are separate (earlier cross-space mismatch withdrawn) |
| Step 10 Colab bundle manifest | `.tmp/atlas/colab-bundle-2026-12-01-v1/bundle-manifest.json` | 17 files staged, not uploaded; 81 quarantined sources excluded, 0 referenced |
| EG2 FP32 CPU, Document prompt | `.tmp/atlas/pass6-eg2-cpu-2026-12-01/pass6-eg2-cpu-embedding-receipt.json` | 6,524 × 768; unit norm; finite |
| EG2 acceptance, MRL 512/256/128, exact KNN-50 | `…/pass6-eg2-acceptance-receipt.json` | 163 of 6,524 truncated at 256 (2.5%); alignment exact |
| FP16 storage vs FP32 | `…/pass6-eg2-fp16-storage-check.json` | top-50 overlap 99.96%; storage only, not FP16 inference |
| EG2 FP32 GPU, Clustering prompt | `.tmp/atlas/pass7-eg2-gpu-clustering-2026-12-02/pass7-eg2-gpu-clustering-receipt.json` | RTX 3060 Ti; 28 s; 4.0 GB peak |
| Document vs Clustering prompt | `…/prompt-comparison.json` | Clustering silhouette 0.046 vs Document 0.036 (k=8); both weak |

---

## 2. Blocked on approval

| Item | Needed | Notes |
|---|---|---|
| Create `atlas-columnar-cpu` (Miniforge) | Your approval | Dry-run clean: py3.12.16, python-duckdb 1.4.4, polars 2.2.0, pyarrow 26.0.1, numpy 2.5.5, scipy 1.18.1, scikit-learn 1.9.1. 926 GB free |
| Colab upload of bundle | Explicit approval | Bundle is staged only |
| Any further GPU job | VRAM check + lease | Llama-server `:8090` was stopped at the 2026-12-02 check; (2026-12-20) `:8090` `/health` ok, `:18094` unavailable, `:8094` ok |
| Independent DuckDB reopen in new env | Env approval | Current DuckDB check ran in `atlas-dspy-exp` (scratch copy) |

---

## 3. Open engineering gates

| # | Gate | Owner (existing) | Status |
|---|---|---|---|
| G1 | Join candidate-local and feature-local ordinals via `observationId` | `CandidateOrdinalMapV1` | **Crosswalk done** 2026-12-02: `.tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/pass8-ordinal-crosswalk-receipt.json`; 6,524 of 6,524 have EG2 row, candidate and feature ordinal. Not yet bound to `CandidateOrdinalMapV1` as a sealed map. **Ledger read 2026-12-20:** adapters now exist that validate against a caller-supplied sealed `CandidateOrdinalMapV1` (`atlas-8098-dense-hit-adapter-v1.ts`, `rankSemanticCandidateSnapshotOn8098V1`; ledger lines ~4843-4861), but the 6,524-row crosswalk ordinal is still "proposal-only" (line ~4682) |
| G1b | GPU exact KNN on PyTorch CUDA (parity vs CPU reference) | Existing GPU lease | **Blocked**: VRAM manager reports active lease `eg2-trt-rtx-18094` (granted 2026-11-30T23:43Z, `EXISTING_LEASE_ACTIVE`). Needs your release decision |
| G1c | OKF export placeholder (`mockDocument`) at `src/routes/api/export/okf/+server.ts` | Placeholder ledger | **UNIMPLEMENTED / unresolved** (2026-12-20): no `api/export` route under `sveltekit-frontend/src/routes`. Resolve an existing owner or explicitly defer |
| G2 | ARPC / MessagePack binary transport parity | `duckdb_bytea_rpc_packet_v1.py`, existing ARPC codec | **Partial** (ledger read 2026-12-20): 10/10 ARPC roundtrip and 6,524×768 MRL parity offline (line ~4704); `arpc-envelope-v1.spec.ts`, `qualified-candidate-arpc-v1.spec.ts` and Go `arpc_codec_test.go` exist. Cross-language serialization/readback parity still listed "Not done" (lines ~4377, 4424) |
| G3 | Native radix / C++ parity | Existing C++ radix helper; owner now `packages/atlas-native-core` (commit `2c1a2ee1efc`); `68db6bb771a` added BigInt radix (2026-12-20) | **Partial** (ledger read 2026-12-20): Node-API radix vs Python path gave identical order on 600 synthetic keys (line ~2198, fixture only); `radixSortSomCandidateIndicesV1` live in `atlas_native_core.node`. GAN rule: radix checks report WIRED/BLOCKED, never PROVEN (line ~4734). Native radix parity at corpus scale still "Not done" (line ~4424) |
| G4 | Review Colab helper import-closure | Staged helper bundle | Not started; excluded from bundle until reviewed |
| G5 | CouchDB MapReduce runner default credential | `sveltekit-frontend/scripts/wiki/setup-couchdb-mapreduce.mjs`, `run-mapreduce-pipeline.mjs` | **Decision 2026-12-02**: keep the built-in fallback as the graceful default (agents don't read `.env.local`). Scripts already prefer `COUCHDB_URL` from the environment. The credential remains in the repo. **Open security requirement (P0, needs operator action):** rotate it and remove it from the committed scripts; do not print it. Not done. Related: ledger `COLAB-SEC-01` (line ~4219): a literal fallback DB password in `prove_radix_simdjson_tricubic_rpc_alignment_v1.py` also needs rotation |
| G6 | Ontology incidence arrays | Existing OBO mapper | **Done** 2026-12-02: `.tmp/atlas/pass9-ontology-incidence-2026-12-02/` (6,524 × 79 binary CSR, EG2 row order; domain-only sub-matrix 3,826 nnz; 2,665 rows with a domain term). OBO proposals, not reviewed labels |
| G7 | Exact KNN with CAGRA / TurboVec comparison | cuVS, TurboVec `:8791` | CPU KNN-50 done. **PG18 HNSW recall@10 (2026-12-02, read-only)**: `codebase_chunk_eg2_trt_rtx_v1_hnsw` valid; 100 queries, HNSW vs exact (index scans disabled): mean 0.9970, min 0.9000. Ties not separated. CAGRA/TurboVec comparison not started |
| G8 | Clustering experiments A–G (lexical, EG2 variants, OBO, graph) | Spherical KMeans, SOM, Hilbert, custom PageRank | Only A (lexical) and B/D (EG2 prompts) run |
| G9 | Text-only EG2 encoder config | sentence-transformers | Not tested; needs library-version check |
| G10 | Colab notebook consumes verified CPU reference | Adaptive GraphRAG v2 notebook | Not started |

---

## 4. Graph and PageRank pipeline (existing owners; not rebuilt)

| Stage | Owner | Note |
|---|---|---|
| Neo4j GDS compute | `scripts/atlas/compute-pagerank-neo4j-v2.mjs` | Cypher: `neo4j/gds-pagerank-smoke.cypher` |
| Promote to Postgres authority | `scripts/atlas/promote-pagerank-authority-from-neo4j.mjs` | Freshness not yet verified |
| Custom CPU PageRank / CheiRank | `python/atlas_graph_runtime/networkx_executor.py` (`run_pagerank_v2`, `run_cheirank`) | |
| Reference implementation | `python/parent_atlas_pagerank_reference.py` | |
| Parity proof | `scripts/atlas/prove-pagerank-networkx-neo4j-parity.py` → `docs/reports/pagerank-networkx-neo4j-parity.json` | Check date before citing |
| GPU | `sveltekit-frontend/scripts/atlas/cugraph-pagerank.py`, `python-workers/worker_pagerank.py` | Needs lease |

---

## 5. Retrieval and RPC surfaces (partially mapped)

| Surface | Path | Status |
|---|---|---|
| SearchRuntime | `packages/atlas-core/src/types/packet-envelope.ts` (types); `sveltekit-frontend/src/routes/api/search/hyperrag/+server.ts` (route) | Class location not confirmed — search did not find `class SearchRuntime` |
| Context assembler | `assembleACEContext` (per CLAUDE.md) | Not located by grep; verify before use |
| RPC packet materializer | `sveltekit-frontend/src/lib/server/acp/packet-materializer-pipeline.ts` | Present |
| Hyperrag packet RPC | `sveltekit-frontend/src/lib/server/retrieval/hyperrag-packet-rpc.ts`, `src/routes/api/hyperrag/packet-rpc/+server.ts` | Present |
| gRPC protos | `proto/*.proto` (generation, gpu, graph, memory, packet_topology_envelope, shared_ids, trace) | Present; alignment with TS/Python not verified |
| TurboVec | `scripts/atlas/kag_prefill_router_v1.py`, `python/atlas_compute/procedural_canary_graph_router_v1.py` | Present |

---

## 5b. July 6 OKF integration: reconciliation (2026-12-02, CPU, existing owners)

| Gate | Existing owner found | Test run | Remaining |
|---|---|---|---|
| G1 strict schema | `python/parent_atlas_ontology/okf_yaml_schema_validation_v1` | `tests/test_okf_yaml_schema_validation_v1.py` passes | Connect to identity contracts; no Pydantic `OKFEnvelope` needed if this suffices |
| G2 timestamps/scores/domains | `scripts/atlas/validate_okf_concept_gaps.py` (jsonschema) | `tests/test_okf_concept_gap_schema_v1.py` passes | Domain registry link not checked |
| G3 citations (4 fields, max 3) | **Exists**: `WebSearchResult { title, url, content, engine }` in `sveltekit-frontend/src/lib/server/ai/web-search-utils.ts`; `performWebSearch(query, maxResults)` already maps SearXNG results. Field `content` = the plan's `snippet` | Adapter only: rename `content`→`snippet` at the OKF boundary, pass `maxResults=3`. No new type |
| G4 NetworkX metrics | No existing 0.0–1.0 policy for NetworkX metrics. Min-max normalization is used in SOM alignment (`aligned_snapshot_experiment*.py`), not in graph export | Define normalization per metric; missing values stay null, not 0.0 |
| G5 YAML + queries | YAML validator exists; `yq` not installed (not installed, by decision) | `.okf` YAML: 45 of 45 parse with PyYAML (RAPIDS env, CPU); manifest query returns keys | Query helper uses PyYAML, not `yq`. Representative query set still to define |

Envelope identity test `test_atlas_doc_admission_envelope_identity_v2.py`: **fixed** 2026-12-02 by adding `output_root="."` to the test's `SimpleNamespace` fixture (`python/test_atlas_doc_admission_envelope_identity_v2.py`). Now passes 1 of 1. Builder code unchanged.

Placeholder `api/export/okf` route: not found; no change made.

## 5c. P0 gates (2026-12-02)

| Gate | Status | Evidence |
|---|---|---|
| Workstation addendum applied | Done, once | `docs/parent-atlas-workstation-todo.md`, marker `atlas-workstation-handoff:2026-12-01-rpc-closure-v1` (start and end lines; 55 insertions) |
| EG2 CPU and RTX receipts recovered | Done | `pass6-eg2-cpu-2026-12-01/`, `pass7-eg2-gpu-clustering-2026-12-02/` |
| Ordinal alignment (observationId crosswalk) | Crosswalk done; not bound to `CandidateOrdinalMapV1` | `pass8-ordinal-crosswalk-2026-12-02/` (6,524 of 6,524) |
| Packet validator: strict sealing | Opt-in `sealing` option added (`packet-validator-v1.ts`); new code `MISSING_RESOLVED_BUFFER`; 14 of 14 spec tests pass | Default behavior unchanged. Callers not yet migrated. UTF-8/checksum now fail-closed only when sealing |
| Packet validator: revision and ordinal checks | Still optional | Not changed; needed before final sealing |
| ARPC / MessagePack binary readback | Not started in this pass | Existing: `arpc-envelope-v1.spec.ts` (4 of 4 pass) |
| HyperRAG materializer persisted bytes | Unproven (Sept 8 receipt: zero MessagePack bytes) | Not rerun |

---

## 6. Kanban and task identity

| Item | Path | Note |
|---|---|---|
| `task_id` PK | `sveltekit-frontend/drizzle/manual/20261108_atlas_kanban_dag_prefill_v1.sql` (line 10) | CHECK blocks `task:ordinal:` ids |
| Task board UI | `sveltekit-frontend/src/routes/(app)/admin/atlas/` | Exists |
| Resolved task IDs for prefill candidates | — | **All `taskId` values are null**; candidates are proposal-only. **Open requirement:** bind each candidate to an existing OpenSpec/task-registry id (never derived from embedding similarity or task text); ledger line ~4310 (2026-12-02) still says all `taskId` null; no later change found in the ledger or `src/lib/server/atlas/prefill` (no `taskId` there) 2026-12-20 |

---

## 7. Governance (do not violate)

- Never write canonical Postgres, Qdrant, Neo4j, or Valkey from scratch jobs.
- Preserve `task_id: null` where unresolved; do not mint identities from local paths.
- Exclude `ATLASEXT:*` from semantic coverage.
- Keep FP32 as reference; FP16 only as a checked storage format.
- EG2 PyTorch 256-token Document/Clustering vectors are a separate lane from ONNX Q8 and TensorRT-RTX.
- Keep Pass 1–5 receipts; do not repeat completed passes.

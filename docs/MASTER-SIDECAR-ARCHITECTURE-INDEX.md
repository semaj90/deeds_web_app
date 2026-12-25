# Parent Atlas — Handwritten Master Sidecar & Corpus Architecture Index

> **Ownership & Mutability:** This file is **handwritten and permanent**. `npm run atlas:docs:toc:v2` (`scripts/atlas/build-master-toc-v2.mjs`) indexes and links to this file but **never overwrites it**.
> **Authority Boundary:** `canonical_authority: false`. PostgreSQL 18 (`:5434`) owns canonical source/chunk/symbol/evidence state; `openspec/changes/*/tasks.md` owns task completion state. P12 source-revision schema writes remain deferred until P20 DSPy + GPU sidecar tournament closure.
> **Machine-Readable Companion:** `.okf/corpora/master-sidecar-toc-v1.yaml` (live-checked by `py -3.13 scripts/atlas/verify-master-sidecar-toc-versions-v1.py`).

---

## 1. Version-Pinned Sidecar & Store Matrix (Verified 2026-12-25)

| Service / Store | Port | Live Process Verified (2026-12-25) | Separate Env / Build Pin | Role & Canonical Boundary |
|---|---|---|---|---|
| **PostgreSQL 18** | `:5434` | `PostgreSQL 18.4`; `pgvector 0.8.3`; `pg_search 0.25.1`; `pg_trgm 1.6` (**UP**) | — | **Canonical authority**: `codebase_chunk_index`, `codebase_chunk_eg2_embeddings` (`146,572` qualified FP32 rows / `241,590` chunks), `atlas_external_doc_pages`/`chunks`, symbol registry, N-ary hyperedges, FTS/ParadeDB BM25 |
| **Qdrant Turbo8** | `:6333` / `:6334` | `Qdrant v1.20.2` (`23065a0b`) (**UP**) | `github.com/qdrant/go-client v1.20.2` | Rebuildable vector projection (`codebase_chunks_eg2_768_turbo8`, `codebase_chunks_eg2_mrl512_turbo8`). Never `:8094`. |
| **EG2 CPU ONNX** | `:8094` | `onnx-community/embeddinggemma2-q8`; `ORT 1.27.0` (**UP**) | `dims: [768, 512, 256, 128]`, `max_tokens: 512` | DEV-qualified EG2 query embedder (strictly separate from EG2 RTX FP32 and legacy EG1) |
| **EG2 TRT-RTX GPU** | `:18094` | **DOWN** (operator-started; unverified live) | `google/embeddinggemma-2` FP32 TRT-RTX | Canonical FP32 document/code embedder (`semantic_768_eg2_trt_rtx_v1`); requires free GPU VRAM & idle `:8090` |
| **NLP / OAK Sidecar** | `:8095` | `Python 3.13.15`; `oaklib 0.7.4` (**UP**) | `tree-sitter-language-pack 0.9.0` (incl. Svelte 5 grammar) | CPU-only AST/CST, AST-grep, OBO CURIE/DAG, `/step1/pack-pfb1` |
| **GPU RAPIDS Sidecar** | `:8098` | `cudaAvailable: true`, `torchAvailable: false`, `executionOnly: true` (**UP**) | **Separate WSL2 env** `/home/james/miniforge3/envs/atlas-rapids-cu13`: `cuvs 26.6.0`, `pylibraft 26.6.0`, `cuml 26.6.0`, `cugraph 26.6.0`, `cudf 26.6.1`, `polars 1.39.3`, `torch 2.13.0` | Derived GPU execution lane (`CAGRA`, `IVF-PQ`, brute-force k-NN, `cuGraph`/`nx-cugraph`). **Note:** live `:8098` HTTP currently reports `torchAvailable: false`; CPU NetworkX remains oracle. |
| **Neo4j / GDS** | `:7474` / `:7687` | Bolt/HTTP (**UP**) | — | Derived GraphRAG / GDS / DAG / hyperedge projection (never canonical identity) |
| **Go Retrieval** | `:8100` / `:50053` | **UP** (`PROJECTION_REVISION_REQUIRED_PER_REQUEST`) | `Go 1.25.0` (`go.mod 1.26.0`) | Read-only hybrid executor feeding `SearchRuntime` (sole RRF owner) |
| **TurboVec Challenger** | `:8791` | **DOWN** (operator-started; unverified live) | `py-3.13` 128D INT4 challenger | Optional ANN challenger (Recall@10 + P95 gated) |
| **TRACE MCP / ACP / A2A** | `:8788` | `TRACE MCP v1.0.0` (**UP**) | Postgres + Valkey + LangGraph enabled | Authenticated tool broker + ACE envelope validation |
| **Ornith 1.5 9B (`llama-server`)** | `:8090` | **DOWN** (operator-started; verify via `/v1/models` & `/props`) | `ornith-1.5-9b` (text-only) | Local chat, synthesis, summaries, and tool calls (distinct from EG2 embedding owner) |

---

## 2. Materialized vs. Proposed Sidecar Contracts

### Materialized & Tested (`canonicalAuthority: false`, zero unauthorized DB writes)
- **OKF Corpus Workboard (26 specs: 13 @ Stage 4/7, 13 @ Stage 1):** `.okf/corpora/corpus-wiki-workboard-v1.yaml` & `.okf/corpora/corpus-wiki-workboard-v1.md`
- **OBO `ATLASFEAT:*` Taxonomy Proposals (23 terms, 163 keywords):** `.okf/ontologies/proposals/feature-label-obo-taxonomy-v1.yaml` & `.okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo`
- **5-Lane Hybrid KAG/DAG/EG2 Alignment Engine:** `scripts/atlas/query-kag-dag-e2e-alignment-v1.py` (`keyword_pfb1`, `obo_kag_dag`, `pg18_live_fts`, `okf_stage4_kv`, `eg2_dense_qdrant_turbo8`)
- **MultiDiGraph vs. Ontology DAG Auditor + Cycle Quarantine + RFC 9562 UUIDv8 Sidecar Synthesis:** `scripts/atlas/audit-kag-multigraph-vs-dag-v1.py`
- **8D → 13D Feature ABI & 6-State → 8-State HMM Crosswalk Auditor:** `scripts/atlas/audit-feature-abi-and-hmm-crosswalk-v1.py` (enforces disjoint `uint64` LSB0 PFB1 taxonomy mask vs `uint16` 13D ranking presence mask; all 8 HMM states reachable with explicit `implementation_files_found: False`)
- **Ewin-Tang ε-768D Low-Rank Challenger & `coord4d_v2` Hilbert/Hamming/Cosine Probe:** `python/atlas_compute/sparse_feature_svd_recommender_v1.py`, `python/atlas_graph_runtime/adaptive_hmm_quaternion_hilbert_v1.py`
- **PG18 → Qdrant EG2 Turbo8 Lexical + AST/CST + Symbol Fanout:** `scripts/atlas/project-eg2-turbo8-lexical-ast-symbol-fanout-v1.mjs`
- **Live Version-Pin Verifier:** `scripts/atlas/verify-master-sidecar-toc-versions-v1.py`

### Proposed Sidecar JSON Schemas (`PROPOSAL_SPEC_NOT_MATERIALIZED` — not yet written to disk)
- `okf-ast-cst-lexical-ll-v1.okf.json` — doubly-linked AST/CST/lexical KV chains (`prev_id`, `next_id`, `head_id`, `tail_id`)
- `cuvs-cagra-bf-turbovec-manifest-v1.json` — CAGRA ANN + brute-force exact + TurboVec KV + Qdrant `:6333/:6334`
- `atlas-8098-dag-routing-v1.json` — `:8098` cuGraph / `nx-cugraph` DAG build & Neo4j GDS fallback routing
- `ace-simdjson-aligned-schema-v1.json` — 64-byte cache-line aligned ACE JSON framing + deterministic RFC 9562 UUIDv8 projection IDs

---

## 3. Binary, Representation & Indexing Invariants

- **Byte / Bit Order:** `little_endian`, `LSB0`.
- **Disjoint Bitmasks:** `PFB1` taxonomy bitmask (`uint64` LSB0, e.g., `0x0000000000200000` for bit 21) is strictly separate from the `13D` ranking feature-presence mask (`uint16`, bits `0..12`).
- **UUID Synthesis:** Sidecar projection IDs use deterministic RFC 9562 **UUIDv8** (not wall-clock UUIDv7) derived from `(packet_nibble_header, byte_lane_hash, okf_span_offset)` for idempotent re-runs (`canonicalAuthority: false`). Never overwrites PostgreSQL 18 canonical UUIDs.
- **How This Document Stays Indexed in PostgreSQL 18:**
  1. **Workspace Codebase Index (`codebase_chunk_index` + `codebase_chunk_eg2_embeddings`):** Because this file lives under `docs/`, recapturing and admitting a workspace snapshot indexes it automatically alongside `docs/MASTER-TOC-v2.md` via `scripts/atlas/build-eg2-index-batch-v1.mts` (requires operator approval + `:18094` for EG2 FP32 vectors).
  2. **OKF External Doc Index (`atlas_external_doc_pages` / `atlas_external_doc_chunks`):** Can be extracted via `scripts/atlas/build-okf-doc-corpus-kv-nary-v1.py` and upserted to PG18 only under explicit operator approval (same fail-closed gate as the PostgreSQL 18 PDF upsert).
  3. **Live Drift Check:** Run `py -3.13 scripts/atlas/verify-master-sidecar-toc-versions-v1.py` at any time (read-only) to verify that live running services still match `.okf/corpora/master-sidecar-toc-v1.yaml`.

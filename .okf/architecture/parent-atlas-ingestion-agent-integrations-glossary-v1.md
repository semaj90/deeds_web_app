---
type: architecture
title: Parent Atlas Ingestion & Agent Integrations Glossary
id: architecture/parent-atlas-ingestion-agent-integrations-glossary-v1
status: active
owners:
  - legal-ai-team
source_refs:
  - docs/MASTER-TOC-v2.md
  - AGENTS.md
  - .okf/pipelines/web-sources.md
  - .okf/systems/parent-atlas-compute-ownership.md
  - docs/.okf/research/deltanet-swiglu/manifest.json
  - docs/.okf/research/deltanet-swiglu/published-current.json
  - sveltekit-frontend/src/lib/server/retrieval/retrieve-candidates.ts
related:
  - system/hyperrag
  - pipeline/web-sources
  - pipeline/retrieval-ranking-synthesis
---

# Parent Atlas Ingestion, Lexical, Vector & Agentic Glossary (v1)

## 1. Core Terminology & Boundary Contracts

### BeautifulSoup
* **Definition**: Python HTML/XML document parser (`beautifulsoup4`), active inside Miniforge Python 3.13 (`:8095`).
* **Boundary**: The parser only processes already-acquired markup: no network requests, JavaScript execution or database writes. The `BEAUTIFULSOUP_HTTP` provider in the `:8095` sidecar is a separate fetch step that does request URLs.
* **Ingestion Role**: Normalizes HTML dom trees from crawled documents into clean markdown/text spans before Treesitter CST/AST chunking.

### Firecrawl
* **Definition**: Web crawl/fetch acquisition engine for dynamic and rendered documentation/pages.
* **Boundary**: Acquisition and staging only. Raw fetched markup is retained with `source_url`, `crawl_timestamp`, provider, and byte hash.
* **Ingestion Role**: Stored in the external-document tables (`atlas_external_doc_pages`, `atlas_external_doc_chunks`); `external_programming_docs_768` is the Qdrant projection collection, not a table. It **never** writes directly into canonical workspace source registries (`atlas_packets` or `codebase_chunk_index`) without passing through explicit workspace source admission (`SOURCE-BINDING-03`).

### DeltaNet
* **Definition**: Attention/memory architecture family using delta-rule state updates; gated variants may be combined with other attention layers.
* **Boundary**: Model-internal architecture, not a Parent Atlas retrieval lane, routing ID, packet field, or embedding conversion. Reference: Yang et al., [Gated Delta Networks](https://arxiv.org/abs/2412.06464); staged reference-only corpus: `docs/.okf/research/deltanet-swiglu/`.

### SwiGLU
* **Definition**: A gated feed-forward activation variant that combines a SiLU-transformed projection with a learned gate.
* **Boundary**: Feed-forward block operation, distinct from attention architecture, embedding dimension, and autoencoder latent transform. Reference: Shazeer, [GLU Variants Improve Transformer](https://arxiv.org/abs/2002.05202). Model-specific use must be established from that model's architecture/configuration evidence.

### Selection receipt
* **Definition**: A revision/checksum-bound record linking a query run, candidate snapshot and ordinal map, optional routing manifest, ordered Top-K result, evidence/tuple references, task phase/gate, and ContextManifest identity/admission.
* **Boundary**: A proposed cross-contract binding, not a new canonical identity owner. Routing IDs name routing artifacts/decisions; canonical packet/source IDs remain with existing identity contracts. `laneMask` records provenance and does not create additional votes.

### n-gram / Trigram (`pg_trgm`)
* **Definition**: Substring n-tuples of adjacent characters or tokens. In PostgreSQL, `pg_trgm` provides 3-character fuzzy matching and trigram similarity over text fields.
* **Boundary**: Not a lane in `retrieve-candidates.ts`: substring fallback is deliberately excluded there.
* **Label Invariant**: The label `postgres_trigram` is still used in the RRF search routes and tests. It is not BM25 or FTS.

### PostgreSQL FTS (`postgres_fts`)
* **Definition**: PostgreSQL native lexical search via `tsvector` and `ts_rank(search_vector, to_tsquery('english', ...))` indexed with GIN.
* **Boundary**: `retrievePostgresFts` (alias `retrieveBM25`) is not called by the live lexical lane; the callers found for the alias are tests.
* **Label Invariant**: Labeled `postgres_fts`. The qualified Go scope uses the same label when its scorer is `PG_TS_RANK_CD`.

### BM25
* **Definition**: Best Matching 25 (Okapi BM25) probabilistic relevance algorithm based on document length normalization and term frequency saturation.
* **Boundary**: Live in code, promotion not confirmed. The `bm25` lane in `retrieve-candidates.ts` calls `retrievePostgresBm25` (ParadeDB `pg_search`, index `idx_codebase_chunk_pgsearch_bm25`, label `postgres_bm25`), and `SearchRuntime` requests `PARADEDB_BM25` for a qualified scope. No relevance-label evidence for promoting it was found in this review.

---

## 2. Lineage Keys, Deduplication & PostgreSQL Uniqueness

### `(chunk_id, content_hash)` Non-Uniqueness Analysis
* **Observed State** (2026-12-21): 725 duplicate `(chunk_id, content_hash)` groups holding 1,452 rows (723 pairs, 2 triples), plus one group of 37 rows where both keys are null.
* **Database Constraint**: `codebase_chunk_index` defines primary key `id (uuid)` and unique index on `qdrant_id`. It does **not** have a unique index on `(chunk_id, content_hash)`.
* **Likely Cause**: Two historical ingestion passes. ID formats are consistent with this (727 numeric, 725 UUID); the summary difference was not rechecked.
  1. Legacy pass with numeric `qdrant_id` strings (e.g., `'1413774487'`) and older summaries.
  2. Modern pass with UUID `qdrant_id` strings (e.g., `'6462eb27-708f-9377-a9af-131453ce05c5'`).
* **Lineage Invariant**:
  - Joins between Qdrant and PostgreSQL must use `qdrant_id` $\leftrightarrow$ `qdrant_point_id` or canonical `id (uuid)` rather than ambiguous `chunk_id`.
  - Deduplication mutations must remain gated until an explicit promotion recipe verifies which point ID is active in Qdrant's live index.

---

## 3. Qdrant Snapshots & Vector Alignment (EmbeddingGemma vs Legacy 384)

### Snapshot Inventory
* **Snapshot readback (2026-10-12, historical)**: 18 collections, 18 API-visible snapshots (5 collections have two, 8 have one, 5 have none), 5,163,315,712 snapshot bytes, and no aliases. Receipt: `.tmp/atlas/production-hardening-seed-20261012/qdrant-pruning-audit-v2.json`. This is an inventory, not a retention authorization; no snapshot was pruned. A 2026-12-21 readback listed 60 collections; snapshots were not recounted.
* **Container snapshot directories**: 43 collection-named directories plus `tmp`; 30 collection names are absent from the live API. Twenty-eight non-current directories hold 7,403,776 bytes, and the `codebase_chunks_384` and `codebase_chunks_384_hybrid` directories are empty. The 384 snapshot payload files are absent; empty directories remain. Receipt: `.tmp/atlas/production-hardening-seed-20261012/qdrant-volume-storage-readback-v1.json`.
* **Canonical Embedding Authority**:
  - Canonical embedding is moving to EG2 (`google/embeddinggemma-2`, 768-d). EG1 (`embeddinggemma:latest`, Ollama) remains usable during the transition, and `codebase_chunk_index.content_embedding_768` holds EG1 vectors. EG1 and EG2 vectors are different spaces: never search one with a query embedded by the other.
  - The Go service (`:8097`) is one EG1 path, not the only one: `embedding-service.ts` defaults to Ollama directly.
* **Retired Embedding & Sparse Stacks**:
  - `codebase_chunks_384` and `codebase_chunks_384_hybrid` exist in Qdrant with 0 points (2026-12-21). The packet-grain PostgreSQL column `atlas_packets.content_embedding_384` remains populated on 58,109 rows; producer/model, archival provenance, and physical-drop authorization remain unresolved. Do not infer its model from dimension.
  - No validated BM42 encoder or live sparse 384 collection is established. The historical FNV-1a/log-TF adapter is not BM42 and is an explicit-opt-in legacy path; the default SearchRuntime does not enable it. PostgreSQL FTS is the lexical baseline.
  - MiniLM/FastEmbed are not established as current production embedding owners. Their historical presence does not identify the producer of the surviving 384-D packet values.
* **Recalculation / Upsert Contract**:
  - Qdrant snapshots can be recreated on-demand via `POST /collections/{collection_name}/snapshots`.
  - Upserts to Qdrant must be projection-only mirrors derived from PostgreSQL canonical rows.
  - Never treat Qdrant point IDs or snapshot timestamps as source authority.
  - Canonical PostgreSQL ownership does not make a snapshot disposable. Require an isolated restore/readback and rollback/alias review before cleanup.

---

## 4. RTX Agentic Dense Search & Agentic Error Fixing LUT

### Architecture Order
1. **Dense Search**: `retrieveQdrant` embeds the query (768-d, EG1 by default) and searches Qdrant `codebase_chunks_768`. `_768_v2` holds far fewer points (52,816 vs 338,908), so the collection cutover is open.
2. **Lexical Fusion**: the `pg_search` BM25 lane is fused with the other lanes by `SearchRuntime`, the single fusion owner.
3. **Tool selection**: `hmm-tool-selector.ts` is used by `/api/tools/search`. It does not read `hmm_error_risk`, which belongs to the ranking and ACE files.
4. **Agentic Error Fixing** (target, not proven end to end): verified failures produce bounded diagnostic packets before non-destructive patches are proposed. The `fixer_memory_768` Qdrant collection did not exist on 2026-12-21.

## Model boundary terms (added 2026-10-13)

- **Ornith 1.5 9B** — the only synthesis and tool-use model, served by llama-server on `:8090` (alias `ornith-1.5-9b`). GGUF metadata (`hforf.gguf`): architecture `qwen35`, hidden size (`embedding_length`) 4096, 32 layers, trained context 262,144. Served context 65,536 (`/props`). The GGUF has no sliding-window key, so a "512 sliding window" is not a fact about this model. It is not a Gemma model and is not an embedding writer.
- **AtlasGemmaRankV1 / `atlas_gemma_rank_service.py`** — a separate numerical scorer on its own standalone checkpoint (`models/atlas-gemma-rank-v1/standalone-init-bf16/`), built on a Gemma 4 assistant-style backbone. It never calls `:8090` and never generates text. Its rank head is untrained (Xavier init): responses carry `rankHeadTrained: false` and `rankingQualityProven: false`, so its scores are not relevance evidence.
- **EmbeddingGemma** — the canonical 768-dimensional embedding model (`semantic_768`). Not Ornith, not the rank model.
- **MiniLM (all-MiniLM-L6-v2)** — a separate 384-dimensional model. Its card says inputs longer than 256 word pieces are truncated by default and that training used sequence length 128; do not report 128 as the model's maximum input context. Its historical use is not proven to be the producer of the surviving 384-D PostgreSQL packet values; this repo does not contain its artifacts.

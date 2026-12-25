# OKF Running Corpus & Specification Wiki Workboard

> Auto-rendered from `.okf/corpora/corpus-wiki-workboard-v1.yaml` (`updated_at: 2026-12-25`, `canonical_authority: false`).
> Tracks every language, library, datastore, RFC/W3C spec, and native API across the 7-stage documentation-to-ACE pipeline.

## 7-Stage Completion Pipeline

1. **Version Pinned** (`toolchain_versions` resolved in `.okf/languages/`)
2. **Local Source Acquired** (PDF / HTML snapshot / RFC text saved under `.okf/docs/` or `docs/.okf/`)
3. **Text + Tree-sitter Chunked** (native text/HTML + Tree-sitter CST + exact UTF-8 byte spans)
4. **API KV + N-ary Tuples** (typed `featureLabel` cards + `arity >= 3` `PROPOSAL_ONLY` tuples + OBO CURIEs)
5. **EG2 RTX Embedded (PG18)** (`:18094` FP32 768D + MRL512 in PostgreSQL 18 `pgvector` HNSW)
6. **Qdrant Turbo8 / BM25 Fanout** (`codebase_chunks_eg2_768_turbo8` / `_mrl512_turbo8` + ParadeDB BM25)
7. **Evaluated & Admitted** (held-out Recall@10 / MRR / nDCG@10 + human ontology/eval sign-off)

## Overall Progress

- **Total tracked specs/products:** 26
- **Stage >= 4 (API KV + N-ary Tuples proven):** 13
- **Stage >= 2 (Local source captured):** 13
- **Stage 1 (Version pinned / docs queued):** 13

## Datastores & Search Engines

| Spec / Product | Version | Stage | Status | Local Source / Receipt | Notes |
|---|---|---:|---|---|---|
| [ ] **PostgreSQL 18.4 + pgvector 0.8.3 + ParadeDB 0.25.1** (`database.postgresql`) | `18.4` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/wave48-postgresql-local-index-v1/api-kv-receipt-v1.json` | 5,881 cards, 682 SQL KV ASTs, 4,910 N-ary tuples (77.7% classified); local EG2/BM25/RRF eval done; PG18 upsert gated on DOCPIPE-05/06. |
| [ ] **Qdrant v1.20.2 (EG2 Turbo8 / MRL512)** (`retrieval.qdrant`) | `1.20.2` | **1/7** | `RUNTIME_VERIFIED_DOCS_PENDING` | `*(queued)*` | Live gRPC :6334 / HTTP :6333 verified; 1,000-chunk PG18->Turbo8 fanout dry-run proven on both 768 and MRL512 collections. |
| [ ] **Neo4j / GraphRAG Projection** (`graph.neo4j`) | `5.x` | **1/7** | `PROJECTION_GATED` | `*(queued)*` | Derived projection only; graph admission tracked under KBSYNC-07 / REV-OWNER-GRAPH-05B. |
| [ ] **Valkey / BitFrost Cache (:6379)** (`cache.valkey`) | `8.x` | **1/7** | `HELD_NO_VECTORS` | `*(queued)*` | Auth enforced; centroid vector caching held under DAILY-PASS-05; manifests/cards only. |
| [ ] **SeaweedFS Filer / S3 Gateway (:8888)** (`storage.seaweedfs`) | `latest` | **1/7** | `DOCS_PENDING` | `*(queued)*` | Primary S3 gateway for raw HTML/PDF artifacts (DOCPIPE-09). |
| [ ] **CouchDB MapReduce Fusion** (`storage.couchdb`) | `3.x` | **1/7** | `DOCS_PENDING` | `*(queued)*` | Non-canonical card writer in couchdb-writer.ts + agentic-error-mapreduce.mjs. |

## Programming Languages & Runtimes

| Spec / Product | Version | Stage | Status | Local Source / Receipt | Notes |
|---|---|---:|---|---|---|
| [ ] **TypeScript 5.9.3 / Node v22.23.3** (`frontend.sveltekit`) | `5.9.3` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-ts-morph-v1/api-kv-receipt-v1.json` | 15 ts-morph docs -> 48 cards, 235 Tree-sitter TS CST blocks, 48 N-ary tuples. |
| [ ] **Python 3.13.5 (PyTorch 2.8.0+cu128, sqlglot 30.41.0, PyMuPDF 1.26.6)** (`runtime.python`) | `3.13.5` | **1/7** | `VERSION_PINNED` | `*(queued)*` | All core runtime packages resolved in .okf/languages/python.yaml. |
| [ ] **Go 1.25.0 (go.mod 1.26.0, qdrant/go-client v1.20.2)** (`retrieval.go`) | `1.25.0` | **1/7** | `VERSION_PINNED` | `*(queued)*` | Powers Go Retrieval (:8100 HTTP / :50053 gRPC). |
| [ ] **NVIDIA CUDA / C++ / TensorRT-RTX / RAPIDS cuVS & cuGraph** (`gpu.cuda`) | `cu13 / trt-rtx` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-tensorRTX7_26-v1/api-kv-receipt-v1.json` | 5 TRT-RTX docs -> 12 cards, 12 N-ary tuples; EG2 TRT-RTX worker on :18094, WSL2 RAPIDS on :8098. |

## Frameworks & Libraries

| Spec / Product | Version | Stage | Status | Local Source / Receipt | Notes |
|---|---|---:|---|---|---|
| [ ] **NVIDIA cuVS 26.6.0 + RAFT (CAGRA / IVF-PQ / GPU KMeans & k-NN)** (`gpu.cuvs.raft`) | `26.6.0` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-nvidia-cuvs-raft-v1/api-kv-receipt-v1.json` | Verified WSL2 cuvs/pylibraft/cuml/cugraph 26.6.0; GPU build -> CPU deploy interoperability; :8098 executionOnly. |
| [ ] **Svelte 5.53.3 + SvelteKit 2.59.1 + Bits UI 2.16.2 + Drizzle 0.45.2** (`frontend.sveltekit`) | `2.59.1` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-sveltekit-2-59-1-v1/api-kv-receipt-v1.json` | 59 cards, 84 Tree-sitter TS CST blocks, 59 N-ary tuples (arity 5-6); ready for EG2 RTX embed + PG18 upsert. |
| [ ] **OAK / oaklib 0.7.4 (OBO / CURIE / SPARQL / DAG)** (`ontology.oaklib`) | `0.7.4` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-oaklib-0-7-4-v1/api-kv-receipt-v1.json` | 200 pages -> 1,792 cards, 1,118 Tree-sitter CST blocks, 1,792 N-ary tuples + 126 OBO CURIEs / 78 DAG edges; DB admission gated on DOCPIPE-07. |
| [ ] **DSPy 3.5 / GEPA** (`agent.dspy`) | `3.5.0` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-dspy-3-5-v1/api-kv-receipt-v1.json` | 500 pages -> 7,507 cards, 5,427 Tree-sitter Python CST blocks, 7,507 N-ary tuples (arity 5-6); offline GEPA optimization only. |
| [ ] **LangExtract (Source-Grounded Extraction)** (`extraction.langextract`) | `pinned` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-langextract-v1/api-kv-receipt-v1.json` | 7 docs -> 79 cards, 79 N-ary tuples; feeds proposal-only entity/API spans. |
| [ ] **Tree-sitter 0.9.0 + AST-grep** (`structural.treesitter`) | `0.9.0` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-ast-grep-v1/api-kv-receipt-v1.json` | 16 docs -> 92 cards, 128 Tree-sitter CST blocks, 92 N-ary tuples; live on :8095. |
| [ ] **EmbeddingGemma 2 (EG2 768D FP32 / MRL512)** (`embedding.eg2`) | `google/embeddinggemma-2` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-embeddinggemma2-v1/api-kv-receipt-v1.json` | 3 docs -> 24 cards, 4 CST blocks, 24 N-ary tuples; canonical target embedding family (:18094 RTX / :8094 CPU). |
| [ ] **tRPC + Zod** (`api.trpc`) | `v11 / v4` | **4/7** | `KV_AND_NARY_PROVEN_LOCAL` | `.tmp/review/okf-corpus-trpc-v1/api-kv-receipt-v1.json` | 9 docs -> 55 cards, 56 Tree-sitter TS CST blocks, 55 N-ary tuples. |

## Network Protocols, RFCs & W3C Specs

| Spec / Product | Version | Stage | Status | Local Source / Receipt | Notes |
|---|---|---:|---|---|---|
| [ ] **HTTP/1.1, HTTP/2, HTTP/3 & QUIC (RFC 9110–9114, RFC 9000, HTTP QUERY)** (`protocol.http`) | `RFC 9110-9114` | **4/7** | `PARTIAL_KV_AND_NARY_PROVEN` | `.tmp/review/okf-corpus-rfc-http-query-v1/api-kv-receipt-v1.json` | HTTP QUERY RFC -> 2 cards, 2 N-ary tuples; remaining HTTP/2 & QUIC RFCs queued. |
| [ ] **gRPC over HTTP/2 + Protocol Buffers (proto3)** (`protocol.grpc`) | `proto3` | **1/7** | `DOCS_QUEUED` | `*(queued)*` | Used by Go Retrieval (:50053), Qdrant (:6334), and ACP gRPC/QUIC bridge. |
| [ ] **SSE (WHATWG) + WebSockets (RFC 6455) + JSON-RPC 2.0** (`protocol.streaming`) | `Living / RFC 6455` | **1/7** | `DOCS_QUEUED` | `*(queued)*` | Used for streaming chat, Kanban SSE updates, and MCP JSON-RPC. |
| [ ] **MCP (Model Context Protocol) + ACP + A2A** (`protocol.agentic`) | `2025/2026` | **1/7** | `DOCS_QUEUED` | `*(queued)*` | Tool dispatch (:8788 TRACE), ACP envelope validation, A2A RPC. |
| [ ] **W3C WebGPU / WebGL2 / WebAssembly / Service Worker / Fetch & Streams** (`web.w3c.webgpu`) | `W3C CR/WD` | **4/7** | `PARTIAL_KV_AND_NARY_PROVEN` | `.tmp/review/okf-corpus-webgpu-llms-full-v1/api-kv-receipt-v1.json` | webgpu.llms-full.txt -> 2 cards, 2 CST blocks, 2 arity-6 N-ary tuples; WASM/SW/Fetch specs queued. |

## Native APIs & Binary Formats

| Spec / Product | Version | Stage | Status | Local Source / Receipt | Notes |
|---|---|---:|---|---|---|
| [ ] **Apache Arrow IPC / Parquet / Polars Columnar Format** (`binary.arrow`) | `Arrow IPC v1` | **1/7** | `DOCS_QUEUED` | `*(queued)*` | Bounded tile streams in arrow_tile_stream.py and arrow-batch-export.mjs. |
| [ ] **MsgPack / ARPC + PFB1 (104B Header + LSB0 Bitset + 4+4 Nibble)** (`binary.pfb1`) | `PFB1 v1` | **1/7** | `CONTRACT_PROVEN_DOCS_QUEUED` | `*(queued)*` | Fixture-proven in packed_feature_block_v1.py and packet-envelope-validator.ts. |
| [ ] **Node-API (N-API) + pybind11 / Cython ABI** (`native.abi`) | `N-API v9 / C++20` | **1/7** | `DOCS_QUEUED` | `*(queued)*` | Native C++/SIMD helpers; CPU reference parity required before production routing. |

# Next Steps: Summaries → EG2 Indexing → RFF Retrieval

**Updated**: 2026-12-06 | **Scope**: summary generation, EG2 (768-d) indexing, reranking lanes | **No 384-d lane** (retired)

## TL;DR

Retrieval indexes `semantic_768` vectors. EG2 (`google/embeddinggemma-2`) is the target canonical embedding, but only 15,404 of 274,428 chunks have a digest-verified EG2 row; the rest wait on source admission, a write grant and the `:18094` RTX worker. Summaries exist for 15,807 of 61,718 packets. Nothing below is production-proven unless its status says `LIVE_PROVEN`.

## Live state (read-only, 2026-12-06)

| Item | State | Status |
|---|---|---|
| `atlas_packets` | 61,718 rows, 15,807 with a summary | CREATED |
| `atlas_packets` embedding columns | `embedding`, `content_embedding_384` (retired, keep values). No `summary_embedding` column | BLOCKED (needs a schema decision) |
| `codebase_chunk_index` | 274,465 chunks, 274,428 EG1 `content_embedding_768` | LIVE_PROVEN |
| EG2 rows | 15,404 `semantic_768_eg2_trt_rtx_v1` (input digest verified), 1,000 q8 challenger (no digest, unverifiable) | LIVE_PROVEN (subset) |
| EG2 Qdrant lanes | `codebase_chunks_eg2_768_turbo8`, `_mrl512_turbo8`, `_mrl128_turbo8` (15,404 each), `atlas_codebase_eg2_mrl_v1` | LIVE_PROVEN (diagnostic recall only) |
| EG1 Qdrant lanes | `codebase_chunks_768_turbo16` (76,000), `_turbo8` (5,000), `_v2` (52,816) | CREATED, keep |
| TurboVec `:8791` | 274,428 indexed, 128-d 4-bit, `CHALLENGER_ONLY` | LIVE_PROVEN (274k; 10M unmeasured) |
| `packet_binary_registry` | live, 0 rows; real persist/retrieve/purge 5/5 | LIVE_PROVEN |
| `:8090` llama-server | not answering at last probe; intended model `gemma4-legal-iq4xs-direct.gguf` (verify with `GET :8090/props`) | UNVERIFIED |
| `:18094` EG2 RTX worker | not running; start is human-only and needs a GPU lease owner | BLOCKED |
| EG2 write grant | request prepared, route returned 403 because the dev-bypass session is refused by design | BLOCKED |

## Embedding lanes (no 384, no `latent512`)

| Lane | Dims | How made | Training |
|---|---|---|---|
| EG2 full | 768 | `:18094` worker, canonical in `codebase_chunk_eg2_embeddings` | none |
| EG2 MRL512 / 256 / 128 | 512 / 256 / 128 | prefix of the 768 vector, L2 renormalized | none |
| `latent_256`, `latent_128`, `latent_64` | 256 / 128 / 64 | AE (`ae:train`), `latent_64` = prefix of `latent_128` | blocked until a qualified EG2 dataset exists |

`latent_512` is not an AE output (512 is a hidden layer). Each representation keeps its own collection, `representation_id` and model revision; EG1 and EG2 vectors are never mixed in one collection.

## Pipeline order

| Step | What | Owner | Status |
|---|---|---|---|
| A | Generate summaries into `atlas_packets.summary` | `sveltekit-frontend/scripts/atlas/gemma4-batch-summarize-packets.mjs` (dry-run by default; `--apply` writes) | NOT_RUN, needs `:8090` verified |
| B | Embed summaries with EG2 | no script exists (`phase1-backfill-summary-embeddings.mjs` was never created); target column or table undecided | BLOCKED |
| C | Qdrant payload sync | `sveltekit-frontend/scripts/atlas/phase2-sync-qdrant-rff-payloads.mjs` | CREATED, not extended for summaries |
| D | Cache warmup | no script exists (`phase4-rff-cache-warmup.mjs`); BitFrost writes need their own approval | BLOCKED |
| E | End-to-end retrieval check | Go Retrieval `:8100` HTTP / `:50053` gRPC, PG18 BM25, `SearchRuntime` as the only fusion owner (`:8096` is retired) | NOT_RUN |

Writes to `atlas_packets`, Qdrant payloads and caches each need explicit approval. Postgres first, mirrors after.

## Reranking lanes (all `CHALLENGER_ONLY` until held-out evaluation passes)

| Pass | Method | Notes |
|---|---|---|
| 1st: candidate generation | BM25 / Postgres FTS, MRL256/512 prefilter, KMeans shard probe, explicit identifier and `:8095` AST symbol match | KMeans routes shards; it never reranks final hits |
| 2nd: rerank | full 768-d cosine rescore, then XGBoost / MLP over the 145-d feature matrix (13 PFB1 + 64 GraphSAGE or GATv2 + 64 AE + 4 context) | gated by held-out receipts before replacing RRF |
| 4D topology | `sveltekit-frontend/scripts/atlas/topology-rerank.mjs`, x/y/z/w from `atlas_topology_index` | derived projection, no identity |
| XGBoost | `sveltekit-frontend/scripts/atlas/phase18-xgboost-reranker.mjs` | needs reviewed labels |

Polars and DuckDB (CPU, host RAM) assemble the feature tables; the 8 GB RTX is reserved for EG2 embedding and explicitly leased CUDA jobs. cuVS CAGRA in WSL2 (`/home/james/miniforge3/envs/atlas-rapids-cu13`, `:8098`) stays an offline, leased challenger. PyTorch env for WSL jobs: that same env's `bin/python`; Windows TensorRT-RTX ONNX: `.venv-eg2-gpu\Scripts\python.exe`.

## What blocks more EG2 rows (first unresolved invariant: source admission)

1. No admitted workspace revision (`c63620c4…`, `72dc0854…` and `9e731af4…` are candidates only).
2. Grant: submit `.tmp/review/eg2-parent-task-grant-request-9e731af4-v1.json` from a real signed-in admin session (the dev-bypass session is refused).
3. A human starts the `:18094` worker with a GPU lease owner; `:8090` must be idle.
4. Existing plan: `.tmp/review/eg2-parent-batches-9e731af4-20261205/` (4,993 entries, 50 children of 100).

## Restored detail (from the June 2026 plan, corrected)

### Retrieval lanes feeding RRF (5 lanes, one fusion owner)

| Lane | Source | State |
|---|---|---|
| 1 Content semantic | EG2 768 (target) or EG1 `content` named vector today | EG2 only on 15,404 rows |
| 2 Error pattern | Qdrant `error` named vector (turbo collections carry `content`, `signature`, `error`) | CREATED, EG1-derived |
| 3 Code signature | Qdrant `signature` named vector | CREATED, EG1-derived |
| 4 BM25 / FTS over summaries | PG18 native FTS (`postgres_fts`), `pg_search` BM25 as unpromoted challenger; call Go Retrieval `:8100` | needs summaries (15,807 of 61,718 packets) |
| 5 Topology | Neo4j bounded 1-hop plus `atlas_topology_index` 4D | derived, no identity |

Flow: embed the error with the EG2 query prompt (768-d, never 384) -> lanes 1-5 -> `SearchRuntime` RRF `score = sum(1 / (k + rank_i))` -> top candidates -> ACE `ContextManifest` -> bounded synthesis. Raw hits never go to the model.

### Reranker scripts and their real invocations (no npm wrappers exist for these)

| Script | Run | Safe default |
|---|---|---|
| Summaries | `node sveltekit-frontend/scripts/atlas/gemma4-batch-summarize-packets.mjs` (add `--apply` to write) | dry-run; model from `GEMMA4_MODEL` or `LLAMA_SERVER_MODEL`, default `gemma4-legal-iq4xs-direct.gguf`; batch 10, concurrency 2 |
| XGBoost rerank | `node sveltekit-frontend/scripts/atlas/phase18-xgboost-reranker.mjs --input <path> --out <path>` | Redis writes only with `--publish`; falls back to a JS heuristic if Python is unavailable |
| 4D topology rerank | `node sveltekit-frontend/scripts/atlas/topology-rerank.mjs --input <ndjson> --query "<text>" --limit 5` | read-only; axes x semantic focus, y complexity, z linkage density, w entropy |
| Qdrant payload sync | `node sveltekit-frontend/scripts/atlas/phase2-sync-qdrant-rff-payloads.mjs --dry-run` (then `--apply`) | dry first; not yet extended for summary fields. The npm wrappers `atlas:phase2:sync:rff:dry/apply` point at `../scripts/atlas/...` (repo root), where the file does not exist, so they fail until the path is fixed |
| LangExtract | `src/lib/server/services/langextract-service.ts` | evidence-only proposals, feeds ACE assembly, no identity |

### Verification gates (run after each step; all read-only)

```sql
-- After A: summaries
SELECT count(*) AS total, count(*) FILTER (WHERE summary IS NOT NULL AND btrim(summary) <> '') AS with_summary FROM atlas_packets;
-- EG2 coverage and recipe state
SELECT representation_id, count(*) FROM codebase_chunk_eg2_embeddings GROUP BY 1;
```

```bash
# Qdrant lane point counts
curl -s http://127.0.0.1:6333/collections/codebase_chunks_eg2_768_turbo8
# Go Retrieval health before any lane test
curl -s http://127.0.0.1:8100/health
```

Summary-embedding and cache-warmup gates stay `NOT_RUN` until their scripts and target columns exist. A passing gate is evidence for that gate only.

### Rough effort (estimate, not measured)

Summaries: ~16,000 remaining at the script's 10-per-batch, 2-concurrent rate needs `:8090` verified first. EG2 re-embed of 258,773 chunks is a long GPU job and runs only in resumable child batches under a lease.

## Standing rules

- Postgres is truth; Qdrant, Valkey and Neo4j are rebuildable mirrors; join by `packet_key` and `source_ref`, never `feature_id` alone.
- No summary or embedding fabricated when a service is down; seed scripts fail closed.
- Checklist: `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md`.

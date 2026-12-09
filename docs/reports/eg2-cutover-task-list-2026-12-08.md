# EG1 → EG2 cutover: task list (2026-12-08)

**Scope:** replace the default `embeddinggemma:latest` (EG1, `semantic_768`) with EG2 (`semantic_768_eg2_trt_rtx_v1`) without mixing vectors or creating a second owner.
**Authority:** CLAUDE.md "EG2 challenger lane" gates (1-7). This list does not relax any gate.
**Source census:** `docs/reports/mcp-tool-census-v1-2026-12-08.json` (static; 571 `embeddinggemma:latest` refs, 8 runtime).
**Live reconciliation (PG18, read-only, 2026-12-08):** 284,905 chunks; 274,428 with EG1 `content_embedding_768`; 135,287 EG2 rows for `semantic_768_eg2_trt_rtx_v1` (one per source, zero orphans, zero path/hash mismatches); 1,000 q8 challenger rows (separate representation).

## Rules (no duplication)

1. **One identity owner.** Model identity constants live in one place. Current candidate: `sveltekit-frontend/src/lib/ai/model-ids.ts` (`SERVER_EMBEDDING_MODEL`). Callers import it; no new string literals.
2. **Representations never mix.** EG1 and EG2 vectors are separate `representation_id`s. Never write EG2 into `content_embedding_768`.
3. **Flip only at the gate.** Defaults change in one commit, after gates 1-6 pass. Service restarts are human-only.
4. **Classify before removing.** Tasks marked CLASSIFY keep the EG1 string until the flip; tasks marked FLIP change it.

## A. Gates (from CLAUDE.md; evidence needed to close each)

| Gate | Requirement | Status (2026-12-08) | Evidence still needed |
|---|---|---|---|
| G1 | Re-embed corpus with prefix-aware EG2 recipe into challenger table | PARTIAL: 135,287 of 284,905 chunks; 149,618 chunks have no TRT-RTX EG2 row | Receipt reconciling the 149,618 (unembedded / refused / stale), the 10,440 new chunks, and the 188 truncated rows |
| G2 | CPU-vs-TRT-RTX parity receipt | PARTIAL: `models/embeddinggemma2/onnx-trt-rtx/manifests/parity-receipt.json` (2026-11-28, `PROVEN`): CPU Q8 vs RTX FP32 `model_trt.onnx`, 12 text fixtures, min cosine 0.999924, recall@3 1.0 | Parity for the launched EPContext graph (revision `eg2-trt-epcontext@sha256:ca64…`); its compile receipt checks only input shape [1,16]. Image/audio not covered |
| G3 | Tie-aware recall@10 on frozen 1,000-query set ≥ EG1 (0.984 pgvector HNSW) | OPEN | Run on frozen set; record both lanes |
| G4 | One `representation_id` + `model_revision` for canonical lane | DONE for the TRT lane (`eg2-trt-epcontext@sha256:ca64…`) | Confirm no other canonical candidate |
| G5 | Reviewed migration for canonical column or alias; archive EG1 (never delete) | OPEN | Drizzle/manual SQL with pre-image, ROLLBACK rehearsal, archive plan |
| G6 | One change: `:8097` default, Qdrant named vector, schema consts, `.okf` pipelines, retrieval doc | OPEN | Single commit list (see section C) |
| G7 | Service restarts | HUMAN-ONLY | Operator action |

## B. Single-owner consolidation (CLASSIFY → then FLIP)

| # | Task | Files | Type |
|---|---|---|---|
| B1 | Export one EG1 and one EG2 constant from `model-ids.ts`; add a test that fails if a new `embeddinggemma:latest` literal appears outside the allow-list | `src/lib/ai/model-ids.ts`, new spec | CLASSIFY (no behavior change) |
| B2 | Replace the 3 fallback literals in MCP runtime metadata with the constant | `src/mcp/index.ts:104,130,152` | CLASSIFY (value unchanged) |
| B3 | Classify `server.ts:2771` (live `/api/embed`-style request body) | `src/mcp/server.ts:2771` | DECISION: keep EG1 until G6, or route via the EG2 client |
| B4 | Classify `mcp-gpu-orchestrator.ts:156-157, 370-371` (path label `mcp` only; likely not MCP runtime) | `src/mcp-gpu-orchestrator.ts` | CLASSIFY |
| B5 | Route `new-tools-eg2-routing.spec.ts` fixtures through the constant | `src/mcp/new-tools-eg2-routing.spec.ts:142` | CLASSIFY |
| B6 | Inventory the 106 test-fixture and 457 other-code references; tag each as FIXTURE / DOC / CALLER | census JSON | CLASSIFY (no edits) |

## C. Gate-dependent flip (only after G1-G6)

| # | Task | Owner file(s) | Blocked by |
|---|---|---|---|
| C1 | `:8097` embed service default `EMBED_MODEL` → EG2 | Go embedding service | G6, G7 |
| C2 | Qdrant named vector `content` → EG2 collection (keep EG1 collection as archive) | `feature-intelligence.yaml`, Qdrant config | G5 |
| C3 | Schema consts (`agentic-documentation-context-v1.schema.json`, `pca-projection-experiment-v1.schema.json`) | schema files; `npx svelte-check-native --workspace . --threshold error` gate | G6 |
| C4 | `.okf` pipelines (`ast-entity-prefill.yaml`, `feature-label-agentic-error-fixing-v1.yaml`) | `.okf/pipelines/` | G6 |
| C5 | `atlas_embedding_tools.ts` and `server.ts` callers → constant | MCP files | C1 |
| C6 | Retrieval doc rewrite (`.okf/pipelines/retrieval-ranking-synthesis.md` is stale; rewrite, not patch) | `.okf/pipelines/` | G6 |

## D. Data writes (need explicit authorization each)

| # | Task | Authorization |
|---|---|---|
| D1 | Persist any further EG2 rows via `scripts/atlas/build-eg2-index-batch-v1.mts` (only writer) | Operator grant + GPU lease |
| D2 | Archive EG1 column (`content_embedding_768`) with checksum before any change | Operator |
| D3 | Qdrant EG2 projection (MRL 768/512/128, Turbo8) | Operator + Qdrant snapshot first (AGENTS.md) |

## E. Verification (each closes with a receipt under `docs/reports/`)

- E1: `node scripts/atlas/mcp-tool-census-v1.mjs --output docs/reports/<new>.json` shows the `embeddinggemma:latest` count falling after each CLASSIFY/FLIP task. Never overwrite the prior receipt.
- E2: `npm run check` (authoritative) after each flip commit.
- E3: Retrieval smoke on the frozen 1,000-query set, both lanes, same cohort.

## Blockers and risks

- G3 is unmeasured and G2 is partial. Nothing in C can start until both are closed.
- EPContext artifacts now live in `models/embeddinggemma2/onnx-trt-rtx/ep-context-20261127/` (gitignored, so not backed up by git). The launcher and the four other scripts that read it now default to this folder; the `.tmp/review` original is retained. Relocation receipt: `docs/reports/eg2-epcontext-relocation-receipt-v1-2026-12-08.json`. A relocated-worker replay is NOT_PROVEN.
- Launcher artifact hash check was a no-op until 2026-12-08 (PowerShell `$receipt`/`$Receipt` name collision). Earlier launches were not hash-verified by the launcher; the current files match the compile receipt. The batch writer separately checks the worker's reported model, engine and tokenizer hashes (`validateWorkerHealthV1`, committed 2026-11-28 in `13d884e31f9`); the 135,287 TRT-RTX rows are dated 2026-11-29 onward.
- 149,618 chunks lack EG2 rows. The chunk-level cutover can't be claimed until G1 explains them.
- The `:8090` and `:18094` GPU lease is required for D1 and is not currently available (see the EG2 handoff notes).
- Live EG2 rows and reported figures in older notes differ (15,404 vs 135,287). Use the live PG18 numbers above.

## Next executable step (read-only)

- E1 baseline: already written at `docs/reports/mcp-tool-census-v1-2026-12-08.json`.
- B1 can start now: a read-only check of `model-ids.ts` and the 3 `index.ts` literals. No behavior change.

## G1 breakdown of chunks without a TRT-RTX EG2 row (read-only, 2026-12-09T04:03Z)

Source: `.tmp/review/eg2-reembed-manifest-20261209T040212041Z/receipt.json` (`--missing-only`). Not proven there: source revision, workspace currentness, chunk boundaries.

| Bucket | Chunks | Meaning |
|---|---|---|
| Eligible now | 76,057 | indexed path holds the chunk text (314 truncate at 512 tokens) |
| File absent, text found under `sveltekit-frontend/` | 25,508 | path is rooted at the frontend; needs an explicit namespace rule |
| File absent, no frontend match | 13,559 | not found at either path |
| Text not found in file | 34,441 | file changed since indexing |
| Blank (16 in manifest, 37 excluded by SQL) | 53 | nothing to embed |

Of the eligible set, 30,835 are in `sveltekit-frontend/memory/` (16,175) and `scripts/api-cleanup/` (14,660): agent memory dumps and backup/disabled files by sample. Operator decision 2026-12-09: do NOT exclude them; both folders stay in the EG2 run.

## Handoff status (2026-12-09, read-only checks only; no embedding, lease, grant or DB write by this session)

| # | Item | State |
|---|---|---|
| H1 | EG2 backfill of the 76,057 eligible chunks | BLOCKED_NOT_ADMITTED. Source: `.tmp/review/parent-atlas-retrieval-closure-20261209.json` (`eg2Blockers`): workspace currentness not proven (workspaceRevision null, concurrent edits unconfirmed); historical source-revision recovery evidence missing; 0 active grants; no admitted cohort |
| H2 | First action | Operator pauses other sessions editing the repo, then a read-only workspace/source binding capture and EG2 admission preflight rerun |
| H3 | `source_revision` conflict | CLAUDE.md defers all source_revision writes until after Phase 20. Not checked whether the 76,057 can be admitted without one; if the preflight says a write is required, the operator must lift the rule for this job |
| H4 | Batch plans | `.tmp/review/eg2-parent-batches-pg2-shard000..014` are `CANDIDATE_REQUIRES_CURRENT_AUTHORITY`, built from an older manifest. Rebuild from the 2026-12-09 manifest after admission; do not approve as is |
| H5 | EG2 ETA | About 4.5 h at the historical average of 287 rows/min, up to about 13 h at the median of 100 rows/min |
| H6 | GPU lease / worker | Lease gen 67 owner `eg2-trt-rtx-18094` valid until 2026-12-09T06:44Z (granted by someone else, not this session). Worker on `:18094` ran from 20:44 PST and then stopped; its health showed `gpu_execution_proven: false`, `PROFILE_REQUIRED`. It loaded the relocated `trt_cache` folder, which is the first sign the relocated artifacts load, but no replay receipt exists |
| H7 | EG2 search via `:8100` | NOT_PROVEN. Qdrant `codebase_chunks_eg2_768_turbo8` and `_mrl512_turbo8` hold 135,287 points each (matches PG). Three queries returned `ATLAS_RETRIEVAL_ADAPTER_UNAVAILABLE` (worker down). The worker binds `127.0.0.1` by default while the container calls `host.docker.internal:18094`: reachability unconfirmed |
| H8 | go-retrieval | Not rebuilt. Image built 2026-12-07 08:47 PST; `main.go` last modified 09:06 that day, so the container may lack that edit. Docker status `unhealthy` |
| H9 | EG1 dense lane on `:8100` | `EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED` by design: `EMBEDDING_REPRESENTATION_REVISION`, `EMBEDDING_CONTENT_SELECTION_REVISION`, `EMBEDDING_INPUT_POLICY_REVISION` empty in the retrieval container. Recommendation: do not configure, EG1 is being retired |
| H10 | BM25 on `:8100` | Untested: `SERVICE_AUTH_REQUIRED`. Postgres has both native FTS and pg_search BM25 indexes |
| H11 | Other pipeline pieces | `:8095`, Neo4j (623,192 nodes, 450,484 rels, PageRank on 349,358 nodes, freshness unchecked), CouchDB, and both native addons are up or built. The Go service has no Neo4j, PageRank, NDJSON, fanout or CouchDB code. Nothing listens on `:8081` or `:8087`; no repo reference to 8087 |
| H12 | Uncommitted EG2 files from this session | launcher, four scripts (default path), relocation receipt, this task list. Not committed; commit separately from other sessions' changes on approval |
| H13 | Unstarted brief | The pasted ontology and feature-topology audit (852-point external-doc reconciliation, KMeans/SOM artifacts, feature_ontology_tuples audit, CPU-only learning plan) was not run |

Next after H2: re-run preflight, then (operator) grant + worker start, then 100-row canary, stop worker and verify GPU profile, then remaining children.

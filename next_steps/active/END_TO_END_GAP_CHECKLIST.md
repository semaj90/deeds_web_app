# End-To-End Gap Checklist — EG2 Workboard

**Status**: ACTIVE | **Updated**: 2026-12-17 | **Replaces**: July 10 board (recoverable from git: `git show 36a989a61dd:next_steps/active/END_TO_END_GAP_CHECKLIST.md`)

This is a workboard, not a specification authority. Contracts live in the OpenSpec owners named per row. A row is DONE only with a receipt, never from this file.

## TL;DR

Retrieval is part-way: BM25 and dense EG2 run in `/api/ace/ask`; `:8100` is down because it refuses the CPU worker. CPU EG2 is qualified as a challenger (recall@10 0.983–0.987, accepted with deviation). Source/graph currentness, runtime-cache admission and the numerical tournament are open. The EG2 backfill is blocked on operator steps.

## Refreshed Facts (2026-12-17, read-only)

| Item | Value |
|---|---|
| Chunks / RTX EG2 vectors | 285,316 / 159,516 (56%); q8 challenger 1,000 |
| Chunks without RTX vector | 125,800 |
| Services up | `:8094` `:8095` `:8098` `:8788` `:8100` (CPU lane, READY_EG2) |
| Services down | `:8100` (503, by design), `:8791`, `:5173`, `:8090` (freed by operator) |
| OpenTelemetry | installed (`@opentelemetry/*` in `sveltekit-frontend/package.json`); bootstrap exists at `src/instrumentation.server.ts` |
| `llm_synthesis_events` | table exists |
| RTX worker | stopped ~15:45 (was PID 20156); lease gen 111 lapses 15:56 local, not released. `:8090` Ornith restored text-only (profile `ornith-1.5`, 64K, `/props` verified); bare `restore` action picked wrong mmproj and failed |
| Go change | commits `cefd270dcea`, `fce98dbfb6c`, `71a5d7ecd5d`; DEV exception approved, v2 receipt `docs/reports/eg2-cpu-query-compat-receipt-v2.json` |

OTel has two files: `src/instrumentation.server.ts` (bootstrap) and `src/lib/server/observability/opentelemetry.ts` (+ spec); both exist, runtime enablement unverified.

Stale in the July board: "OTel not installed", "no bootstrap", 384d JEPA gate, Gemma/Ollama architecture diagram.

## Top 10 Workboard

| # | Task | Owner / OpenSpec | State | Gate |
|---|---|---|---|---|
| 1 | Deploy CPU query lane to `:8100` | go-retrieval-service; EG2 pipeline §2 | DEPLOYED with receipt-file check (`71a5d7ecd5d`): READY_EG2, query worker qualified, production_ready false; receipt bytes verified in container (`b231e00c…`). `/search/bm25` returns real code (3 hits for `scoreSourceForInjectedLane`, `EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED`; `source_ref` empty on hits). `/search/codebase` refuses all queries: `EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING` | MRL512 projection binding (needs registration approval); HTTP/gRPC parity; cache isolation; 13D coverage; ACE replay |
| 2 | Current source/AST/symbol/chunk membership | `parent-atlas-eg2-mrl-symbol-reranker-pipeline` 12.2; `parent-atlas-retrieval-lineage-dag-convergence` | PARTIAL (21,855 of 32,897 candidates; 7,845 straddle chunks) | lineage producer run needs approval |
| 3 | Fresh workspace snapshot, Graphify execution, admission | operator-owned; `.tmp/review/eg2-recovery-20261209/HANDOFF.md` | BLOCKED | `CANONICAL_SOURCE_BINDING_WRITE` + scoped grant |
| 4 | EG2 backfill of 125,800 chunks | EG2 pipeline §2 | BLOCKED on #3 | dry-run child 0 first |
| 5 | Neo4j + NetworkX `:8098` graph snapshot | `parent-atlas-retrieval-lineage-dag-convergence` | NOT_PROVEN (snapshots superseded) | revision-qualified snapshot |
| 6 | Runtime-cache admission + ACE three-pass checkpoints | `parent-atlas-ace-rlm-bitfrost-integration` (ACE-PRODUCER-TRACE-01, ACE-BITFROST-CALLER-01, ACE-BITFROST-CANARY-01) | NOT_PROVEN | operator authorization for canary |
| 7 | Promotion decisions + `llm_synthesis_events` writer | `retrieval-promotion-policy.ts` | table exists; writer not proven | persisted readback |
| 8 | OTel/Langfuse runtime spans | existing `instrumentation.server.ts`, `observability/langfuse.ts` | bootstrap exists; spans not proven | one traced request receipt |
| 9 | Numerical tournament: MRL512/256/128, TurboVec INT4, PCA, SVD | `turbovec-ae-quantized-benchmark-v1.py`, `simd_executors.hpp`, `turbovec_pack.hpp` | NOT_STARTED | frozen 16,384-row cohort |
| 10 | KMeans/E-means/SOM 20x20, NES LOD, nested latent AE | `unsupervised_topology_tang_pipeline_v1.py`, `atlas_corpus_lib`, `train_latent_autoencoder.py` | NOT_STARTED; AE `BLOCKED_FP32_NULL_VALUES` | cohort first; training gated |
| 11 | Packet-JEPA re-run and promotion gate | `scripts/atlas/export-packet-jepa-training-pairs.mjs`, `train-packet-jepa.py`, `score-packet-jepa-similarity.mjs` | EXPERIMENT; July gate was 384d coverage (384 is retired, so the cohort must be re-based on EG2 768D) | promote into XGBoost/MLP reranking only if it beats baseline MRR and NDCG@10 |
| 12 | DSPy / GEPA above retrieval | `python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py`, `gepa_frozen_corpus_adapter_v1.py`, `doc14_bounded_rlm_recommender_v1.py`; `python/parent_atlas_dspy_repair.py`, `parent_atlas_dspy_community.py`; `scripts/atlas/run-live-dspy-ace-check-v1.py`, `ace_packet_proposal_v1.py`, `dspy_agentic_error_fixer.py`, `ace_bifrost_lm_v1.py`; tests `python/tests/test_gepa_frozen_corpus_adapter_v1.py`, `test_dspy_predict_ace_recommender_v1.py`; `atlas-dspy-repair-worker` container is exited | NOT_PROVEN (code present; live status not re-run) | reviewed examples + held-out set; bounded read-only tools; no self-promotion |
| 13 | OaK: ontology kernel and learning lane | ontology kernel `python/atlas_oak_kernel.py` (`:8095`, live but `atlas_ontology_*` tables are empty) + `sveltekit-frontend/src/lib/server/agent/tools/oak-resolve.ts`; learning lane = sealed `LearningOutcomeV1` into OaK/DSPy-GEPA, shadow mode only (`parent-atlas-ace-rlm-bitfrost-integration`) | kernel LIVE_EMPTY; learning lane NOT_PROVEN | populate ontology from a reviewed source (operator decision); shadow mode only |
| 14 | Headroom (LangGraph bridge V2) | legacy `sveltekit-frontend/src/mcp/langgraph-bridge.ts` (character budgets, truncation), plus `langgraph-orchestrator.ts`, `dispatcher-middleware.ts`; plugin adapter dir `src/lib/server/plugins/` | LEGACY; V2 not built (`HEADROOM-V2-01` in `tasks.md`) | UTF-8 byte budgets, pinned identity/DAG/evidence refs, fail closed; after retrieval and cache wiring |
| 15 | Agentic error fixing (diagnose, retrieve, patch, validate) | `openspec/changes/parent-atlas-agentic-repair-fabric` (55/62; open 15.4 ACE-CONTEXT-01, 15.8 KANBAN-RUNTIME-PROOF-01, 15.9 ACE-GEPA-01, 15.10 ACE-MLP8-01, 15.11 ACE-GRPO-01, 15.12 ACE-HLL-01); `parent-atlas-agentic-repair-bundle-integration` (29/95; bundle diff vs repair spine, T7 RFF and T9 ablation gated on live evidence); `sveltekit-frontend/openspec/changes/parent-atlas-agentic-diagnostic-repair-v1` (0/46; R04 AST evidence, R05 repair DAG + ContextManifest, R06 baseline, R07 Ornith probe, R08 first isolated patch, R09 handoff, R10 20-50 task eval; EX-01..23 exclusion checks); `parent-atlas-repair-candidate-feature-matrix` (150/199; ACE3-12 end-to-end replay on a real broken file, CEI-16b embedding admission, SUM-04..06); `e2e-error-intelligence-kanban` (43/72); `parent-atlas-error-embedding-768-migration` (12/26); `parent-atlas-agentic-completion` (11/19); `parent-atlas-agentic-run-receipt-binding` (16/16 checked) | NOT_PROVEN end to end (counts are checked boxes, not proof; no real-file replay yet) | one real broken file replayed under one run id, with receipt and independent readback |

Task counts read 2026-12-17 from each `tasks.md` (checked / total). Older `next_steps/active` notes on this topic (`2026-05-30_ATLAS_JOIN_FIX_*`, `PHASE_19*`, `2026-06-10_PHASE-3-ATLAS-3A-SYMBOL-MAP.md`, `2026-10-12-opencode-ace-addendum.md`) are historical; the OpenSpec tasks above are the owners. `docs/reports/openspec-workboard-v1.json` is dated 2026-12-12 and needs a refresh before it is cited.

Verified OpenSpec recommendations and mutation DAG feedback follow #7–#12; they need verified evidence before any DAG mutation. Rows 11 and 12 were wrongly dropped in the first rewrite and are restored here.

## Standing Rules (carried from the July board)

- Postgres stays canonical truth.
- Runtime cache stays deterministic and side-effect free on health checks.
- OTel stays execution evidence only.
- JEPA stays experimental until it clears the baseline gate (MRR, NDCG@10).
- DSPy stays above retrieval, not in the identity layer.
- Plugin boundary (Headroom): a thin adapter that isolates plugin inputs, outputs and failures; plugin calls are side-effect free with respect to canonical truth and are not a control-plane authority. Still open; do it after retrieval and cache wiring are stable.
- Runtime-cache needs a single route-level contract for exact-hit, near-hit and rejected, and a real integration test (the July path `sveltekit-frontend/tests/integration/runtime-cache-promotion.test.ts` does NOT exist at this checkout; find existing coverage or add it through the test owner), not only the contract-level smoke test.
- Promotion decisions need durable records for replay and audit.
- GPU topology: SOM 20x20 and KMeans need one derived-metrics writeback path; Neo4j consumes derived topology, not raw runtime packets.

## Checklist Detail (merged 2026-12-17 from the operator-supplied root board)

Source: untracked `END_TO_END_GAP_CHECKLIST.md` in the repo root (written 14:16, based on GitHub revision `e956fa0`, not this checkout). Its numbers are operator-reported, not re-verified here. `[x]` = evidenced today, `[~]` = partial, `[ ]` = open.

**A. CPU EG2 / RTX qualification and Go `:8100`**
- [x] 1,000-chunk CPU diagnostic with prepared-input digests: 1,000/1,000 match, recall@10 0.986, cosine mean 0.9999.
- [~] Frozen real queries: 132 (not 1,000), no reviewed labels, numeric agreement only; 1-point margin missed by about 0.3-0.7, `ACCEPTED_WITH_DEVIATION`.
- [x] CPU queries and RTX queries encoded and compared (lease gen 111).
- [~] CPU-query / RTX-document profile in Go: code committed (`cefd270dcea`), not deployed. Keep `EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED`, `EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED` and projection-binding safeguards.
- [ ] PG18 dense baseline, exact/BM25/hybrid paths, failure/cancel, GPU-offline serving; restore `:5173`/`:5178` and test the real ACE route.

**B. Source admission, AST/symbol membership, Graphify**
- [ ] Reconcile the two 2,735-file manifests (changed-file indexing vs missing Graphify source refs) and the 2,919/53,380 vs 2,735/49,091 proposals; no bulk insert until storage and grants allow.
- [~] 411-row canary (main.go 241, search-runtime.ts 170) exists; run `classifySymbolChunkCoverageV1` with exact UTF-8 spans; preserve CRLF/UTF-16 conversions.
- [ ] Svelte/`:8095` provenance and actual chunker grammar selection; do not block TS extraction on Svelte parity.
- [ ] Many-to-many source -> occurrence -> symbol version -> chunk -> EG2 dry run; `planReplacementChunksV1` for replacement fragments; currentness from bindings, never restamping.
- [ ] Current Graphify snapshot; prove `find_dependencies`; scale 2 -> 10 -> 100 -> 1,000 files.

**C. Runtime cache and ACE**: all open. Single exact/near/rejected contract; cache identity bound to environment, actor/case/ACL, revisions, representation, model, policy; ACE passes 1-3 with ContextManifest and checkpoints; serialized evidence <=4,096 tokens (separate from 64K context); health probes must not mutate state; negative tests (stale source, wrong model, permission change, replay, eviction, reconnect, cross-scope).

**D. Persistence and synthesis**: all open. `retrieval_promotion_decisions` INSERT/readback via `recordPromotionDecision` (inspect swallowed errors); `llm_synthesis_events` bound to ContextManifest and outcome (ANSWERED/PARTIAL/ABSTAINED/BLOCKED/FAILED); task/attempt/outbox owners; XP only for admitted proof.

**E. OTel/Langfuse**: all open. Verify SDK init and exporter, no duplicate bootstrap; correlate spans across SSE/ACE, Go, encoder, fusion, refine, AST/graph, cache, ACP, synthesis; redact; real trace plus cancel/error tests.

**F. Tournament**: all open. MRL/Turbo8/TurboVec/PCA/SVD at matched widths, TopK 50-1,000, scalar/AVX2/AVX-512 with thread cap, KMeans K=16/32/64/128, SOM 5/8/16 epochs, 13D/5D ABI with explicit masks; Four-head 13D ONNX vs 16D XGBoost incompatibility stays blocked.

**G. AE and Packet-JEPA**: all open. `TRAINING_AUTHORITY_PROVEN=False` stays; P4.15 exits 78, P4.17 found no compatible checkpoint among five files; train only from PG18 EG2 FP32; MRL and PCA/SVD before learned AE/JEPA; no legacy exporter or scoring writes without provenance review.

**H. Plugins, recommendations, NVMe**: all open. Headroom/plugin audit; Top10/100/1000 from one frozen population; one repair hyperedge retrievable by a later ACE query; NVMe restore benchmark only after caches are proven.

**I. Storage and credentials**
- [x] SeaweedFS filer metadata on a named volume (`f0aa3601bfa`); old volume untouched.
- [ ] Refresh C: and Docker headroom; authenticated object readback and object-data backup before the 4.46 upgrade (compose pins 4.46, 4.36 runs).
- [ ] Tracked `docker/seaweedfs/s3.json`: audit without printing keys, replacement credentials and client migration, then revoke; no Git history rewrite without review.

## EG2 Representation Contract (from the operator board)

| Representation | Width | Role |
|---|---:|---|
| `semantic_768_eg2_trt_rtx_v1` | 768 FP32 | numerical reference (`embedding_fp32`) |
| EG2 halfvec | 768 FP16 | derived; never cast to fake FP32 provenance |
| MRL | 512/256/128 (64 experimental) | prefix of admitted 768, then L2 renormalize |
| Turbo8 | 768/512 | quantized candidates; exact FP32 refinement |
| TurboVec | 128/64 | INT4/2-bit CPU shortlist challenger; no duplicate fusion vote |
| PCA/SVD | 512/256/128/64 | fit on training partition only |
| Nested AE | 768-512-256-128, 64 prefix | gates closed |
| 13D / static 5D / PCA4D + SOM 20x20 | 13 / 5 / 4 + 400 cells | ranking ABI / task layout / topology |

Equal widths are not compatible representations. Document recipe `title: <source_ref> | text: <content.trim()>` (the title is the mapped source ref; 97 of 1,000 sampled rows use `sveltekit-frontend/<relative_path>`); query recipe `task: code retrieval | query: <query>`.

P4.14/P4.16 (Dec 16, operator-reported, 131,697 FP32 rows, 1,000 stored-vector queries, tie-aware recall@10 vs exact FP32): halfvec exact .9997; Turbo8 768 .9786 (top200 + FP32 refine .9964); MRL512 Turbo8 .8901 (.9950); MRL512 exact .8945 (1.0000); MRL256 exact .7778 (.9991); MRL128 exact .5941 (.9685). Numerical agreement only, not reviewed relevance.

Proposed benchmark caps: at most 4 workers and 6 numerical threads; query batches 1/8/16/32, document tiles 2,048/4,096/8,192; never a full N x N matrix; start at 512/2,048/8,192/16,384 rows; 512 MiB-1 GiB working memory; at 159,516 rows raw FP32 768 is about 467 MiB, TurboVec128 INT4 about 9.7 MiB, 128-byte LOD blocks about 19.5 MiB.

## Dependency DAG

```text
1 deploy :8100 ──────────────┐
3 snapshot/admission ─▶ 4 backfill ─▶ 10 AE/JEPA (needs FP32)
2 membership ─▶ 5 graph ─▶ 6 ACE/cache ─▶ 7 events ─▶ OpenSpec recs ─▶ DAG feedback
9 tournament ─▶ 10 KMeans/SOM/LOD
4 backfill ─▶ 11 JEPA re-run ─▶ (only if it beats baseline) reranking
6 ACE/cache + 7 events ─▶ 12 DSPy/GEPA (offline, reviewed examples) ─▶ 13 OaK learning lane (shadow)
13 ontology populate (operator) ─▶ 13 OaK kernel usable
6 ACE/cache stable ─▶ 14 Headroom V2 adapter
8 OTel spans (parallel, observes 1–7)
```

## File-By-File Targets

| Target | Change |
|---|---|
| `services/go-retrieval-service/main.go` | lane done; env + compose override remain |
| `docker-compose.yml` (go-retrieval) | `EG2_CPU_QUERY_COMPAT_RECEIPT_SHA256`, `EG2_CPU_QUERY_DOCUMENT_MODEL_REVISION`, `EG2_EMBED_SERVICE_URL` to `:8094` |
| `scripts/atlas/symbol-packet-span-closure-dryrun-v1.py` | disposition for straddling symbols |
| `scripts/atlas/build-eg2-index-batch-v1.mts` | backfill apply, after #3 |
| `sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts` | single fusion owner; no new ranker |
| `sveltekit-frontend/src/lib/runtime-cache/contracts.ts` | route-level exact/near/rejected contract |
| `sveltekit-frontend/src/lib/server/atlas/retrieval-promotion-policy.ts` | persist decisions |
| `sveltekit-frontend/src/instrumentation.server.ts` | extend spans only |
| `python/atlas_compute/unsupervised_topology_tang_pipeline_v1.py` | reuse for KMeans/E-means/SOM |
| `python/atlas_graph_runtime/feature_matrix_5_layout_v1.py` | 5D static layout, unchanged |

## Boundaries (unchanged)

- EG2 768D FP32 is canonical; 13D retrieval ABI, static 5D layout (`atlas.feature-matrix-5.entropy-first.v2`) and 4D topology stay separate.
- No new parser, chunker, telemetry bootstrap, clustering, ranker or schema.
- Numerical experiments: at most 4 CPU workers and 6 aggregate threads; Ornith and the 64K context preserved; ACE evidence capped at 4,096 tokens.

## Acceptance (per row)

- Exact test command, revision-qualified input, receipt path and independent readback.
- CPU lane (#1): `/health` reports the named lane; `go test ./...` passes; one live `/search/codebase` with workspace binding.
- Tournament (#9): tie-aware recall@10 vs FP32, RSS, threads, latency, candidate counts 50–1000.
- ACE (#6): serialized packet counted with the real tokenizer at or below 4,096.
- No claim of DONE from existing files, passing unit tests or healthy services.

## Not Authorized Here

Database writes, GPU interruption, model training, bulk indexing, projection activation, S3 credential rotation.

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

## Check 2026-12-19 (read-only)

| Item | Value |
|---|---|
| Turbo8 registry audit | `docs/reports/eg2-turbo8-serving-registry-audit-2026-12-19-v1.json`: both collections missing all 8 binding fields; `WORKSPACE_FENCE_MISMATCH` |
| Turbo8 mapping workspace | `e24bb971…` (Sept execution) |
| Latest completed Graphify execution | `d1681bbb…` (2026-12-16) |
| Newest source bindings | `47073e90…` (2026-12-17), no matching completed execution in the four newest |
| Chunks / RTX EG2 | 285,316 / 159,516 (unchanged) |
| Indexer fix | `index-full-repo-for-search.mjs` upsert no longer nulls `workspace_revision` when source bytes are unchanged (tests in `lib/indexed-chunk-reuse-v1.test.mjs`) |
| Still open | `index-stream/+server.ts`, `batch-upsert-codeintel.mjs`, `mirror-qdrant-to-postgres.ts` replace `content` without resetting stored revisions |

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

### Workstation convergence audit — 2026-12-18

- **Frozen EG2 ranking:** `.tmp/review/workstation-eg2-eight-ranking-20261218.json` records Recall@5 = 1.0 for both Turbo8 collections on eight stored-vector self-excluded queries, restricted to the same eight points. Full-corpus recall and judged relevance remain unproven.

- **Svelte symbols:** 394 of 518 proposed bindings contain 8,679 source-span-checked virtual symbol observations. Canonical symbol-version joins remain unproven. See `.tmp/review/workstation-svelte-symbol-overlap-20261218.json`.
- **Graph admission:** `.tmp/review/workstation-graphrag-gate-20261218.json` reports no active grants for the examined revision and no bound shell operator pin.
- **Numerical checks:** 21/21 spectral/low-rank and 16/16 hypergraph/sparse/topology CPU tests passed. Focused Go tests and Go vet passed. Live hybrid replay remains blocked.

- **Go retrieval:** authenticated scoped HTTP request returned 503 `EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED`. No chunks returned. Both collection mappings belong to another workspace; zero match the requested workspace. See `.tmp/review/workstation-go-eg2-binding-probe-20261218.json` and `.tmp/review/workstation-turbo8-registry-requested-20261218.json`.
- **Temporal provenance:** 9/9 match the legacy OpenCode diagnostic checksum recipe. Canonical event fields remain absent, so 0/9 qualify for training. See `.tmp/review/workstation-temporal-producer-20261218.json`.
- **Svelte recovery:** `.tmp/review/workstation-svelte-chunk-recovery-v7-20261218.json` covers 667 rows across all matching source refs. 547 rows across 59 files match selected source revisions, with 518 BIND proposals and 29 REVIEW. Another 120 rows across 5 files have stale revisions. FP32 model, shape, norm and embedding input match on the 518 proposals, while model/vector and packet remapping remain unqualified. No writes applied.
- **External docs:** live PostgreSQL FTS → citation readback → ACE manifest built with 4/4 frozen bindings verified. Graph and semantic lanes remain unproven in this replay.

- **P0 / EG2 projection, PARTIAL:** `node scripts/atlas/audit-eg2-turbo8-serving-registry-v1.mjs .tmp/review/workstation-audit-turbo8-registry-20261218.json` passed the read-only audit. Both collections lack the eight required projection fields; neither mapping is qualified. Receipt SHA-256 `741bb865fa50316f389e437ab4e9a6e976667df5f912538cad444547010327f0`.
- `node --import tsx scripts/atlas/audit-eg2-source-byte-qualification-v1.mts --limit=8 --evidence=.tmp/review/workstation-eg2-source-canary-20261218.jsonl --output=.tmp/review/workstation-eg2-source-canary-20261218.json` verified 8/8 source-byte bindings against the pinned readmit-r5 authority. The source receipt records the workspace revision and manifest digest. This bounded check grants no projection or write authority.
- `node scripts/atlas/audit-eg2-turbo8-source-bound-canary-v1.mjs .tmp/review/workstation-eg2-source-canary-20261218.json .tmp/review/workstation-eg2-source-bound-turbo8-20261218.json` returned 8/8 numerical parity in each collection. Minimum cosine 0.9999576573660052 (768D) and 0.9999733182350126 (512D). All 8 per collection still require workspace and projection metadata. Zero admitted. Cross-store reads are not atomic.
- Health readback reported :8094 and :8095 ok, :8100 READY_EG2 for its worker, :18094 unavailable. Worker health does not prove semantic search or ACE. Source lookup through atlas-tools returned TRACE_TOOL_ERROR / NO_PACKET; local code and direct readback supplied evidence.
- Next: review point-level projection lineage and scoped authorization before any metadata canary. Then verify registry admission, authenticated Go search and ACE independently. No database writes, GPU lifecycle changes or task closures.
### Svelte EG2 ranking diagnostic — 2026-12-18

- Read-only revalidation of 518 frozen BIND proposals against source bytes, input recipe and FP32 vectors passed. Both Qdrant collections matched the inspected point identities and vector parity threshold for 518/518 rows.
- On 24 deterministic self-excluded queries over the same restricted pool, mean Recall@10 against FP32 768D was 1.00 for 768 Turbo8 and 0.95 for MRL512 Turbo8. MRL512 exact-prefix versus 768D recall was also 0.95; Turbo8 versus exact prefix was 1.00.
- This is a diagnostic cohort. Workspace/projection serving admission, judged relevance, full-corpus recall and live ACE remain open. No datastore writes or promotion occurred.
- Evidence: `.tmp/review/workstation-svelte-eg2-ranking-v2-20261218.json`. Numerical helper tests 3/3 passed.
- A separate 128-row bounded PCA4 and cosine-neighbor spectral4 diagnostic measured Recall@10 of 0.4820 and 0.5039 respectively. Spectral eigen residual was 1.72e-15. This fit uses the same cohort and provides no held-out or factual graph proof.
- Evidence: `.tmp/review/workstation-svelte-spectral-20261218.json`; spectral validation tests 2/2 passed. The v3 Qdrant timing includes response decoding.
- Native TurboVec 4-bit challengers on the same 518 rows and 24 self-excluded queries yielded Recall@10 of 0.6625 at 128D and 0.5667 at 64D versus 768D FP32. Build plus batch query took approximately 298 ms and 281 ms respectively. Evidence: `.tmp/review/workstation-svelte-eg2-ranking-v4-20261218.json`. These measurements do not establish production relevance.
- Existing code-aware BM25 built a verified 518-row CSR/CSC reference in 219 ms. Eight filename self-lookups returned positive lexical hits, but the originating chunk ranked 4–473. This diagnostic lacks reviewed relevance labels. Evidence: `.tmp/review/workstation-svelte-eg2-ranking-v5-20261218.json`.
- Exact MRL512/256/128 prefix Recall@10 against 768D was 0.95/0.8875/0.7875 on the same 24 queries. Evidence: `.tmp/review/workstation-svelte-eg2-ranking-v6-20261218.json`.

### Svelte membership and serving gates — 2026-12-18

- [ ] Recover the September multi-member evidence or independently review a new immutable freeze. PG18 shows 508 links in 48 multi-member packets, while the referenced proposal contains zero rows. Nine single-member links match the original evidence. The telemetry page has no packet. See `.tmp/review/workstation-svelte-whole-packet-v2-20261218.json`.
- [ ] Reconcile packet, chunk and Graphify execution revisions through the existing owners. The readmit-r5 source check verified 517 joined IDs and excluded one. No current graph memberships for the 58 paths. See `.tmp/review/workstation-svelte-readmit-r5-v1-20261218.json`.
- [ ] Review the separate Turbo8 digests, workspace and point-level lineage before any registry change. Both numerical checks passed 32/32, both mappings belong to another workspace, and scoped Go search returned 503. Require authenticated source readback and ACE before closure. See `.tmp/review/svelte-r5-32-registry-20261218.json` and `.tmp/review/svelte-r5-32-go-20261218.json`.
- Mixed-corpus source tests: 19/19 passed, covering code chunks sharing a packet, source revision conflicts and policy mismatch. Live replay remains unproven.
- Fresh read-only service probe: TCP accepted on 5434, 6333, 6334, 8100, 8094, 8095 and 8098; 8791 refused. PostgreSQL read-only query timed out, the external-document readback exited 1 with connection terminated, and HTTP readiness probes failed or timed out. TCP acceptance alone does not establish readiness. No services restarted or datastore writes performed.

### Source-first analysis expansion — 2026-12-18

- .tmp/review/file-analysis-before-ace-v6-20261218.json: 63/64 source-bound chunks passed lexical and EG2 recipe checks. Structural observations: 37 JS/TS, 3 JS/TS with parse errors, 7 JSON/YAML, 9 Markdown, 3 SQL, 2 Svelte symbol overlaps, 1 Svelte without overlap, 1 Python without a declaration overlap. One source remains unqualified.
- The bounded BM25 query produces source-referenced ranks. Four structurally observed chunks passed CPU Q8 embedding and norm/checksum checks in .tmp/review/file-analysis-eg2-cpu-probe-20261218.json. This remains an experiment. No canonical indexing, resolved-symbol admission, or ACE promotion occurred.
- Python/SQL byte-span tests passed 3/3 with isolated Tree-sitter dependencies; token-window tests passed 2/2. Continue with current compiler symbol and canonical chunk membership readback before qualified search and ACE.

- Compiler/registry follow-up: .tmp/review/file-analysis-semantic-symbols-20261218.json resolved 23/29 syntax candidates across eight bounded TypeScript files using a partial ts-morph project. Read-only registry join .tmp/review/file-symbol-chunk-joins-v3-20261218.json found 0/29 exact joins. All 29 have matching source revisions in the registry but only a different workspace revision (sha256:23413763d52c94ecf5e4566edbfbe283505e048aafe7f2b7a417dc55c74492e5). No rebinding or ACE admission performed. Review current workspace membership before search promotion.

### Local research and EG2 indexing canary — 2026-12-18

- P0: `.tmp/review/local-research-readiness-auth-20261218.json` records authenticated PG18.4 read-only access, SearXNG JSON 200 (30 results), Qdrant and CPU EG2 health, Ornith `/props`, Go and TRACE HTTP health. LDR 1.10.1 is stopped; its network differs from SearXNG. RTX is unavailable. No service lifecycle changes. HTTP health alone does not establish authenticated retrieval.
- P0 source audit: updated the existing LDR client to the tagged routes, form login and CSRF/session flow. Two mocked client tests pass. Live authentication and LDR-to-SearXNG connectivity remain unverified until an operator starts and configures the service.
- P2: isolated environment has DSPy 3.5.0 / GEPA 0.1.4. Official release and versioned documentation match; `.tmp/review/dspy-research-freshness-20261218.json` records the 3-month window. The historical 3.1 snapshot is preserved. SearXNG discovery returned irrelevant results, so official pinned URLs supplied the corpus. The 3.5 snapshot has 168 fetched pages; it remains locally unadmitted.
- P3/P5: added freshness assessment to the existing documentation-demand owner and a bounded, pinned EG2 proposal iterator to the existing OKF pipeline. `.tmp/review/dspy-eg2-proposal-stream-20261218.json` records four unique 768D CPU-Q8 proposals, with input and vector digests. Vectors are transient. No canonical writes, outbox publication or Qdrant upsert occurred. Projection admission remains separate.
- P7: existing Graphify report replay has 13 stage observations, two partial. Added checksum-bound observations to the existing external-doc pipeline. Live daily Graphify remains unproven. `.tmp/atlas/dspy-gepa-atlas-resume-proof-20261218/proof.json` proves actual synthetic GEPA execution and checkpoint load under the Atlas wrapper, with equal candidate hashes. Reviewed production evaluation and promotion remain open.
- P8: `.tmp/review/external-doc-readback-research-20261218.json` reads 852/852 Qdrant points with cosine mean 1 against PG; 864 canonical rows exist, 12 have no point and none of those have embeddings. The readback does not establish model revision admission. Earlier bounded mixed lexical ACE replay remains diagnostic.
- Verification: 34 focused Python tests, 4 Node tests, 2 LDR client Vitest tests passed. Native frontend check passed 2,198 files with zero errors/warnings before the final client source-resource mapping change. Git diff check passed with existing line-ending warnings.
- Next: verify authenticated LDR after authorized startup, repair SearXNG discovery relevance, qualify source/embedding/outbox and both Turbo8 mappings through existing gates, then run authenticated mixed retrieval and ACE readback. Task 6 and 53 remain open pending their full acceptance criteria.
### Additional verification — 2026-12-18

- Fresh root workboard: 8,260/14,500 complete (56.97%), 6,240 open. Compared with the December 1 snapshot, 1,198 tasks were removed and 195 added. Changes in scope do not establish task completion. See `.tmp/review/goal-scope-root-20261218.json` and `goal-program-current-20261218.json`.
- Live ATLASDOM classifier canary: 5/5 semantic and independently sealed receipt checks passed, including mapped retrieval and testing. Exact receipt parity is false because host/container metadata differs. See `.tmp/review/atlasdom-live-controls-20261218.json`. No ontology promotion occurred.
- The existing ACE V3 classification composer now copies a revision-matched domain prediction into the semantic section as a HINT, preserving CURRENT sections. The structural composer also binds independently supplied source bytes to the packet digest and validates UTF-8 byte spans. Focused bridge and HyperRAG tests passed 19/19 after building the parent-atlas package; packet and structural tests passed 18/18. These are contract tests. Keywords, concepts, source summaries and current symbol joins still require independently qualified producers.
- Read-only EG2 inventory: 123,062 screened rows, 47,306 exact source-binding matches, 75,756 unmatched or invalid. This is a scoped inventory, not current workspace admission. See `.tmp/review/goal-eg2-inventory-20261218.json`.
- External document readback again matched 852/852 points against PostgreSQL, cosine mean 1.0. Twelve of 864 rows have no point or embedding. This is EG1 identity/vector readback only; no EG2 promotion or store writes.
- Full SearchRuntime-to-ACE, GPU execution, reviewed training and production admission remain open. No acceptance checkboxes were closed.
- Live OAK technology lookup checked both existing profiles against local file digests. The codebase profile returned PostgreSQL, pgvector and Valkey; the configured profile returned CUDA platform/language identifiers. Neither returned PyTorch, cuBLAS or CUTLASS. These are proposal-only results, recorded in `.tmp/review/technology-ontology-live-20261218.json`. No terms were created.

### Ordinal epoch and CPU tournament verification — 2026-12-18

- Added a local, checksummed ordinal-epoch replay projection using the existing workspace event and ordinal bitset owners. Duplicate delivery, gaps, stale heads, graph changes, checkpoint tampering and retired-candidate exclusion are covered. A CPU scorer test excludes the retired candidate even when it has the highest cosine. The projection requires independently observed current head/watermark and admitted events. Live outbox and retrieval integration remain unproven.
- Focused frontend Vitest: 3 files, 21 passed from the frontend directory. A prior root invocation discovered archived suites and failed; use the frontend working directory. Native type check passed 2,198 files, zero errors/warnings before the final scorer test.
- PFB1 CPU reference: 512 rows, 768 dimensions, 16 queries from the pinned experimental matrix. Reconstructed INT4 recall@10 versus FP32 0.75625, max absolute cosine error 0.0708244. Packet 245,864 bytes plus 2,048 scale bytes versus 1,572,864 FP32 bytes. zlib readback passed. Native masked cosine export and Python MessagePack codec are unavailable in this environment. No judged relevance or GPU proof.
- CPU representation tournament: 6,524 rows, 256 queries. FP16 and INT8 prefilter plus FP32 rescore reached 1.0 recall@10 against exact; sign Hamming reached 0.975. See .tmp/atlas/eg2-cpu-representation-tournament-20261218T064656657756Z/receipt.json and .tmp/atlas/pfb1-eg2-cpu-20261218T173244264085Z.json.
- Optional Unix gRPC listener added to the existing Go service, requiring an operator-provisioned endpoint/worker/epoch/expiry lease and existing authentication. Windows refuses Unix listener; Unix-host live transport remains untested. Go test and vet passed on Windows.
- Live read-only probes still refused scoped Turbo8 projection binding. Registry records lack required representation and projection lineage fields and the requested workspace has no matching mappings. See .tmp/review/ordinal-turbo8-registry-20261218.json and .tmp/review/ordinal-go-binding-20261218.json. GPU worker :18094 unavailable; no GPU lease or profiling performed. No canonical writes, service restarts, training or promotion. Keep completion gates open.

### Go Retrieval data plane gap matrix — 2026-12-18

| Existing owner | Target and missing behavior | Minimal patch and verification | Authority boundary |
|---|---|---|---|
| `services/go-retrieval-service/main.go`, `service_auth.go`, `grpc_uds.go` | HTTP/gRPC bearer checks, UDS lease checks, bounded contexts; verify request and stream fences | Reuse interceptors and test cancellation/reconnect | UDS lease must be operator provisioned |
| `eg2_turbo8_binding.go`, `scripts/atlas/audit-eg2-turbo8-serving-registry-v1.mjs` | Eight missing binding fields and no matching current workspace mapping | Read-only field proposal and independent source-bound readback | Registry writes require approval |
| `main.go`, `proto/active/retrieval.proto`, `lanes.go` | Canonical hydration, lane scores and spans partly available; epoch/watermark/snapshot/fence incomplete | Extend existing contracts only with proven values; test stale and denied candidates | ACL and canonical readback required |
| `workspace/ordinal-epoch-replay-v1.ts`, `workspace/workspace-event-head-postgres-adapter-v1.ts`, `identity/packet-write-transaction-v1.ts` under frontend Atlas | Reducer and transactional outbox exist; Go scoring boundary lacks verified synchronization | Bridge only independently verified epoch snapshots; test duplicate, gap, retirement and stale head | No new outbox or canonical writer |
| `services/go-retrieval-service/pnb1_lb21_codec.go`, existing PFB1/Arrow owners | Binary validation exists; cross-language bounds and identity need proof | Extend focused adversarial tests | Derived transport only |
| `scripts/atlas/bench-eg2-cpu-representation-tournament-v1.py` | Frozen CPU comparisons exist; GPU execution requires lease | Run bounded FP16/INT8 + FP32 reference and mask tests | No GPU authorization |
| `sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts`, `canonical-rerank-executor.ts`, ACE ContextManifest owners | Cross-lane fusion and ACE require shared qualified snapshot and read fence; Go also has Qdrant RRF | Preserve one semantic vote and replay only after admission; verify serialized token budget | Live replay and production promotion remain separate |

This matrix records source inspection before the synchronization patch. MCP source lookup was incomplete and is discovery evidence only.

Linux-host verification follow-up — 2026-12-18: Cross-compiled the Go test binary and ran the Unix socket authentication, lease revocation, existing-path preservation and lease validation tests in Ubuntu WSL. All three tests passed. This is an isolated local gRPC test, not a deployed retrieval endpoint.

### Turbo8 producer identity repair — 2026-12-18

A source audit found the batch payload writer assigning the projection digest to the representation revision, and the older canary replacing its representation revision with a cohort digest. The shared payload builder now carries these fields separately, rejects collisions, and refuses serving qualification without a representation revision. The legacy canary fails closed on apply until a verified registry binding is supplied. The Go binding rejects collisions and duplicate representation revisions across the 768/512 pair. The batch producer still lacks the verified representation revision owner, so it remains unqualified.

Read-only source-bound canary rerun: 8/8 vector parity in each collection, 0 admitted. Receipt .tmp/review/source-bound-turbo8-contract-fixed-20261218.json SHA-256 dc3035d97a1fc5bd81758345dde69dbb2d0b44762e7c589317e122f8a6ac1430. Node focused tests 26/26 passed; Go tests and vet passed. No PG/Qdrant writes or deployments. Next resolve the authoritative per-representation revision and approved point-level projection binding before any write.

Registry identity follow-up — 2026-12-18: Added a proposal digest over the existing representation registry metadata and matching Go verification against the current registry row. The two live registry rows have all 16 identity fields and matching model/tokenizer artifacts. Proposed revisions: 768 sha256:80eb11f6eac7eef6f05fea22b523ce42c7afee6527360427504cdfaad906a1e7, 512 sha256:5ea8405923184ab7b6ef3aaae0eece60be3adc8b8a7429b805f6a0e3c2b592ad. These are proposed metadata identities. Historical point provenance and workspace binding remain unqualified. Read-only plan .tmp/review/turbo8-binding-plan-registry-final-20261218.json SHA-256 33cca04770f4f5599b05e822fef867655a713edaab1773f1e993b4118f1b0f3d. Node tests 16/16, Go tests/vet passed. No datastore writes.
### Source-bound Turbo8 and workboard verification — 2026-12-18

- Read-only point proposal `.tmp/review/source-bound-turbo8-point-proposal-20261218.json` SHA-256 `993b9c8f40f3a772c367d51d04484f931a038d45e40f00eb50f8a35c9e1d1206` records canonical, reconstructed projection and point readback hashes for 8/8 points in each collection. Minimum cosine is 0.9999576574 for 768D and 0.9999733182 for 512D. All 16 remain proposals with workspace and projection metadata missing. Numerical parity does not establish historical projection provenance.
- Rebuilt the current workboard program into `.tmp/review/goal-program-recheck-20261218.json`. All 6,240 open tasks accounted for, 1,710 packages, zero duplicate, missing or foreign assignments, zero selected. Feasibility count matches the builder. Focused tests 25/25 and Turbo8 contract tests 16/16 passed.
- Live read-only OAK search with the existing `codebase_semantic_proposal` profile resolves PostgreSQL, pgvector and Valkey to `ATLASTECH:postgresql_truth_store`, `ATLASTECH:pgvector` and `ATLASTECH:valkey`. Default profile returned no matches. Live classification returned `ATLASDOM:retrieval` as a sealed proposal. Neither result grants ontology authority.
- No datastore writes, service lifecycle changes or training. Workspace binding and authorized projection admission remain open.
- External-document EG2 follow-up — 2026-12-18. The existing proposal stream now carries the prepared input digest, chunk evidence revision and UTF-8 byte spans, and rejects inconsistent spans. A live read-only two-chunk CPU Q8 probe passed with 2×768 outputs, pinned worker and tokenizer identities, and no datastore writes. Receipt `.tmp/review/external-doc-eg2-probe-20261218.json` SHA-256 `03d2422dea19fd261d90e4fcfc30c93f02768af807710d2224c494539b37a2a9`. This is a separate EG2 probe and does not establish parity with the historical 852 EG1 vectors. Expanded pipeline and contract tests: 47 passed, 2 skipped.
- Mixed lexical replay follow-up — 2026-12-18. `mixed-lexical-ace-followup-20261218.json` records a read-only PostgreSQL FTS replay with four verified document chunks and one current task binding. Cross-corpus fusion and ContextManifest validation passed. The historical task workspace remains unproven and 1,311 stale task cards were excluded. This does not prove dense retrieval, graph admission or production ACE execution.

### Go Retrieval data plane verification — 2026-12-18

- CREATED/WIRED locally: ordered candidate snapshot digest binds canonical IDs, revisions, ordinal, score and lineage status; HTTP and gRPC return the same receipt fields. Client checks receipt identity and digest, refusing tampering without HTTP fallback. This checksum is integrity evidence, not authentication or an authoritative source-byte proof.
- WIRED locally: optional ordinal fence reuses the existing epoch reducer, narrows by currently authorized source/packet bindings, and rechecks current head, authorization, canonical IDs and representation after retrieval. Callers must supply the real current-head and authorization readers. Live outbox delivery, read-fence acquisition and production caller integration remain unproven.
- Go source scope now pairs source refs with their revisions in Qdrant filters and checks canonical readback for both transports. Lane fanout returns on cancellation even if an adapter stalls; cache keys preserve exact query case and whitespace.
- PROVEN for bounded read-only audit only: registry receipt .tmp/review/go-data-plane-registry-20261218.json, SHA-256 d363fe34088f77b68b6eb32952d8f0376c75f24398e531ba9db575033b9a2fe1. Both collections lack the eight binding fields and have zero matching workspace mappings for the requested revision.
- Source canary .tmp/review/go-data-plane-source-canary-20261218.json, SHA-256 993b9c8f40f3a772c367d51d04484f931a038d45e40f00eb50f8a35c9e1d1206, matched 8/8 per collection with zero admissions. Proposal .tmp/review/go-data-plane-binding-proposal-20261218.json, SHA-256 03d5eff4dc16f0fab0525b504d989803c600525cb564ec6ae1953a6af1285f60, requires point-level provenance and workspace admission.
- Authenticated read-only probe .tmp/review/go-data-plane-live-probe-20261218.json, SHA-256 dc02be65f95af2693aa1b11871b5f046f552078e5bb4fc89970490ca9d2f9856, returned 503 for both unscoped and scoped requests. Scoped failure EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED. No live hybrid or ACE proof.
- Existing 6,524-row CPU tournament remains a diagnostic reference. No GPU lease acquired, no production promotion, canonical writes, service restarts, or task closures. PFB/PNB transport and ordinal fixtures do not establish live authorization or deployed SIMD dispatch.
- Next: review and authorize source-bound projection/workspace binding and its scoped writer; connect current authorization and outbox head readers at the SearchRuntime caller. Then replay authenticated lanes through the shared 13D snapshot and ACE, counting the exact serialized bytes with the selected model tokenizer. Live 4096-token proof remains open.
- Follow-up: the optional fence now checks candidate-level authorization before and after retrieval and returns the run, map, epoch, watermark, sequence and response checksum. Tests cover revocation. Production callers still need authoritative readers and fence propagation.
- Added a Go PFB1 reader for the existing 104-byte format, with Python-generated golden bytes and malformed packet tests. Arrow integration and live feature transport remain open.
- Focused frontend tests passed 34/34. Root-wide diff checking reports existing trailing whitespace in simd-bridge/cpp/build-x64-cuda/CMakeFiles/CMakeConfigureLog.yaml.
### Script-first workspace admission review — 2026-12-18

- Inspected the existing `scripts/atlas` capture, hygiene, selection, derivation, preflight and admission owners before package consumers. The old 33,879-source snapshot had 21 changed source byte bindings on independent readback. It is stale.
- Refreshed scratch capture `scratch-snapshot-20261218T195406Z` read back 33,887/33,887 sources; 33,625 selected. The candidate is `sha256:8d1032f3d19ed4895e8ab94382f18c3570007a1c2944f26d6cce7b7534a70295`. The existing preflight refused the scratch manifest because it is outside the canonical admission store.
- `scripts/atlas/plan-workspace-admission-review-v1.mjs` binds the preflight, selection, manifest and readback hashes in `.tmp/review/workspace-admission-refreshed-review-20261218.json` (SHA-256 `44b6e3de46b607f79d8133ef1b71a977a3caa51f2ef2b5e49a1ec93492293bd2`). Status is `SNAPSHOT_SEAL_REVIEW_REQUIRED`. Subsequent edits, including this ledger, change source bytes and require a fresh readback before approval.
- Review planner tests 3/3; Go tests and vet passed; ordinal/Go client/PFB1/ARPC frontend tests 23/23. Go candidate checks and client-side ordinal fences are covered by fixtures. Live server-side PFB1/ARPC transport, source hydration and authenticated ACE replay remain unproven.
- Canonical snapshot sealing, workspace admission, Graphify execution and Turbo8 registry mutation require separate scoped authorization. No canonical writes, service restarts or GPU work occurred.

### 2026-12-18 — Scoped candidate ARPC transport verification

- Added opt-in Go candidate ARPC serialization and frontend verification behind the existing ordinal/authorization fence. Existing default transport remains unchanged. The frontend supports none/zlib; Go/Python interop also verifies LZ4. This is fixture-level integration and does not establish live serving admission.
- `go test -count=1 ./...` and `go vet ./...` passed. Go-to-Python ARPC readback passed for none/zlib/LZ4. Four focused frontend test files passed 19/19; `npm run check:native` reported 2,198 files, zero errors/warnings.
- Receipt `.tmp/review/candidate-arpc-integration-review-20261218.json` SHA-256 `1129e59f13c0d4d16f971a69e6d883de1aa9dced4bdb25becbe166c09675fb3f` records source hashes and proof scope.
- The fresh workspace admission and Turbo8 projection binding remain unqualified. Live authenticated retrieval, independent source readback and ACE remain open. No canonical writes, deployment, GPU execution or task closures were performed.

### 2026-12-18 — External document readback and lexical context

- Read-only PostgreSQL/Qdrant audit verified 852/852 EG1 vectors and identities, with 12 missing embeddings tracked. No EG2 equivalence is asserted. Receipt `.tmp/review/external-doc-qdrant-readback-20261218-fresh.json` SHA-256 `0c0dccfa03cbbdc3df6e8fe71381be5f582d1450508e4557d8cf2736311cb97f`.
- Live PostgreSQL FTS → verified citation readback → candidate snapshot → ContextManifest produced four citations. The serialized manifest counted 881 tokens with the live synthesis tokenizer. Receipt `.tmp/review/doc-lexical-ace-tokenized-20261218.json` SHA-256 `7520b34a694e3e9d2266f62384a645d7672c7777cf522fa25f1cd005080498a8`. This covers the manifest, excluding surrounding prompt and generation reserve.
- A separate EG2 CPU query/document canary used the same worker artifact and tokenizer for two documents; one matched the live citation set. Binding audit `.tmp/review/external-doc-eg2-query-binding-20261218.json` SHA-256 `c994e18a5b2b25c863b1f6474ec20441f1d642f4b5b3349517ea1ba041e1b823`. Scores remain diagnostic and are never attributed to the historical EG1 vectors.
- Tool discovery now uses identifier-aware local BM25 and exact-name priority. Tool ranking loads observed success counts independently of utility; live `tool_call_stats` has zero rows, so historical success is unknown. Focused frontend tests 12/12 and Node binding tests 8/8 passed; native check 2198 files, zero errors/warnings.
- Full mixed code/external semantic serving and ACE promotion remain unproven. Turbo8 workspace admission remains unresolved. No datastore writes, service restarts, GPU changes, training or task closures.

### 2026-12-18 — Mixed lexical context and tool discovery readback

- `replay-mixed-lexical-ace-readonly-v1.mts` replayed four verified external citations and one current OpenSpec task through SearchRuntime fusion and ContextManifest V2. Serialized manifest measured 1,596 tokens on the live tokenizer. Receipt `.tmp/review/mixed-lexical-ace-tokenized-20261218.json` SHA-256 `aa57ab283dc102ef834053f6662ef3ee5dce9bc0601240aa50f4ee2931c7f818`.
- The task workspace remains unproven; 1,311 stale task candidates were excluded. This is lexical documentation/task replay, not qualified code/EG2 hybrid serving.
- Fresh FTS coverage: 24/24 scores across eight queries. EG2 query canary byte-check also validates prompt configuration against the worker artifact, exact prepared query/document hashes, page digest, chunk spans and revisions. One of four retrieved citations matched the two-document canary. Receipt `.tmp/review/external-doc-eg2-query-binding-final-20261218.json` SHA-256 `c994e18a5b2b25c863b1f6474ec20441f1d642f4b5b3349517ea1ba041e1b823`.
- No canonical writes, deployment, GPU changes or task closures. Qualified mixed code/semantic retrieval and fresh workspace admission remain open.

### 2026-12-18 — Mixed code, document and task lexical replay

Extended `scripts/atlas/replay-mixed-lexical-ace-readonly-v1.mts` to read exact code chunk lineage through the existing reader, verify local source hashes, exclude backup paths, and include the resulting packet universe in SearchRuntime fusion and ContextManifest. Live `pgvector HNSW` returned 15 code candidates, 8 lineage-qualified, 5 local-byte-verified after exclusions; 4 document citations and 1 task were also selected. Serialized manifest counted 3,164 tokens with the live synthesis tokenizer. Receipt `.tmp/review/mixed-code-doc-task-active-20261218.json` SHA256 `06bc8269538ad8d12aee3f9181b662a4f4ea0b7fbe5ee655f20efbb0b00a24df`. Workspace currentness remains unproven. This lexical-only replay does not prove admitted EG2 hybrid retrieval, graph expansion or production ACE. No datastore writes or promotion.

### 2026-12-18 — Scoped Turbo8 admission recheck

Rechecked the pinned source canary workspace against both live registry mappings using `audit-eg2-turbo8-serving-registry-v1.mjs`. Both collections exist, but each has zero matching workspace mappings and one other-workspace mapping. The eight required binding fields remain missing. Source-bound canary rerun verified 8/8 numerical matches per collection, with 0 admitted. The registry receipt is `.tmp/review/turbo8-scoped-registry-recheck-20261218.json` (SHA256 `872e237d56df76bb09c0570a979149dace64ef78e8fce13f530f4043446b999f`). The two focused Node contract suites passed 16/16. No registry or point mutation was authorized or performed.

### 2026-12-18 — Chunk planner boundary hardening

The existing EG2 replacement planner now rejects invalid token/window/overlap budgets before tokenization and computes UTF-8 offsets once per source, rejecting offsets inside surrogate pairs. Added invalid-budget and multibyte regression tests. `node --test scripts/atlas/lib/eg2-rechunk-plan-v1.test.mjs` passed 10/10. This changes proposal planning only; no chunks were indexed or embedded.

### 2026-12-18 — AST and EG2 boundary canary

The existing read-only boundary probe now validates the pinned readmit-r5 admission, preflight and manifest digests before accepting source bytes. The prior hardcoded planner source changed after capture and was correctly refused; two unchanged sources were selected. Live Tree-sitter returned 24/24 and 23/23 valid byte spans. Two sampled JavaScript named spans exceeded 512 tokens, demonstrating why token-aware windowing is needed. Planned windows stayed below 512 tokens (6 and 18 windows, maxima 296 and 322). Receipt `.tmp/review/ast-eg2-boundaries-authority-20261218.json` SHA256 `da036661f40ca9bf312f2496002fb65bbcef2bbdaa5b89ea06eeda21d16f493a`. Diagnostic only, no embedding or index writes.

### 2026-12-18 — Oversized structural span repair canary

Extended the existing read-only AST/EG2 probe to split oversized named spans using the token-aware planner, retaining parent evidence keys and translating child offsets back to exact full-source UTF-8 ranges. The live tokenizer counted 1,014 and 540 tokens for two parents; the plan produced 4 and 3 children respectively, maximum 286 tokens. All child spans matched the original source bytes and IDs use the full source revision. Receipt `.tmp/review/ast-eg2-structural-repair-20261218.json` SHA256 `cffb2bc528a2da0ea410fdf51cd0defa299902aa28923d11ee44b36f88353ab2`. This is a proposal, with no indexing or embedding writes.

### 2026-12-18 — Native symbol workspace binding

The existing native AST alignment validator now rejects missing or mismatched workspace revisions even when source bytes match. The audit sends the workspace identity to the sidecar. Six focused tests passed. A live read-only audit of `symbol-version:03f64d797f5787ed1ee6de9c83f11d224190edb0e187111bbc68954ec23edbe1` returned `SOURCE_NATIVE_AST_ALIGNED` with exact source bytes and a native span digest. Another sampled symbol correctly refused changed local bytes. See `.tmp/review/function-native-exact-20261218.log` and `function-native-workspace-20261218.log`. ContextManifest admission remains false.


### Frozen symbol and sparse spectral verification — 2026-12-18

- Rebuilt the local implementation program from its current workboard: 14,319 tasks, 8,104 checked, 6,215 open, 1,739 packages, 656 review tasks. No task selection or completion was inferred. See .tmp/review/goal-program-check.json.
- The historical 5,000-row symbol/OAK inventory has 20 missing symbol versions / invalid spans, 4,929 missing packet keys, and no workspace revisions or concept references. It is diagnostic material, not an admitted training corpus. See .tmp/review/goal-frozen-symbol-coverage-v1.json.
- The checksum-pinned seven-candidate fixture now exercises source-checked symbol lookup, BM25, taxonomy resolution and relation-incidence PageRank against shared ordinals. CPU sparse spectral propagation used one cross-candidate relation and four seeds; zero of three held-out candidates were covered. Accuracy is unavailable. No graph or domain authority was promoted.
- Focused Node tests passed 30/30; CPU Python tests passed 28/28 plus 2/2 graph diagnostic tests. The graph diagnostic rejects modified artifacts and bounds materialized adjacency to 512 candidates.
- Live Go health reports query-worker-only readiness; codebase search still reports EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. The read-only registry audit found both mappings missing eight binding fields. Receipt .tmp/review/goal-serving-registry-current-20261218-b.json, SHA-256 0b86aaa813d0913cd8b8da804dd60912a9464c963b660f2ab1f1daf5e9c24376. CPU worker health is not GPU execution proof.
- Remaining gates include an admitted current source/symbol snapshot, reviewed relation evidence, qualified projection bindings, 500 real query traces and 200 reviewed labels, and independent live retrieval-to-ACE readback. No datastore mutation, GPU lifecycle change, training or task closure was performed.

### Current readback and contract tests — 2026-12-18

- HEAD `0f03b757535d55bd57611b253558a1782c305af1`; workspace candidate `sha256:2df4129852c65fb81b49fd1bd9690735a96199018d7da761522309f0d1a80fc8` is preflight only. Ledger edits change current bytes.
- Read-only EG2 inventory `.tmp/review/goal-eg2-inventory-current-20261218-c.json` SHA-256 `aa4d568236f4c814980e53c411ea120fd448199c62b7c1a878d926e967e89e39`: 123,062 screened, 47,306 exact source-binding matches, 75,756 unmatched/invalid, zero ambiguous. These are screening counts, not embedding admissions. Of 10,851 nonempty rows without the canonical semantic vector, 8,150 have target-representation rows and none has an exact current workspace binding in this screen.
- Independent PG18/Qdrant external-document readback `.tmp/review/goal-external-doc-readback-20261218-c.json` SHA-256 `958df6a282ea6ca98ac60a0a95fb5fa19d0f9a3e261410aeacde206e33014696` verified 852 unique EG1 points against 864 canonical rows; 12 lack points, zero embedded rows without points, minimum cosine approximately 1. Stored PG point IDs remain zero. EG1 is isolated from EG2.
- CPU contract suites passed 29/29 Python tests and 31/31 focused frontend tests. These are fixture checks for topology, RFF, HMM, feature snapshots, cache identity, routing, tournament and ACE source adapters.
- GPU readback showed 364 MiB free on RTX 3060 Ti, :18094 unreachable, and the local generation-111 lease file expired 2026-12-17 23:56 UTC. No live GPU execution was proven or requested. Go :8100 is healthy at query-worker scope, with codebase search refused for missing Turbo8 binding.
- Next executable read-only operation `node scripts/atlas/audit-eg2-turbo8-serving-registry-v1.mjs .tmp/review/<new-report-name>.json`. Canonical binding admission, authorized GPU lease/execution and a current live ACE replay remain open. No task checkboxes changed.

### Evaluation evidence and coverage readback — 2026-12-18

- `.tmp/review/goal-retrieval-evidence-census-20261218-v1.json` SHA-256 `8f5d6cc33c1bde3abd695914ea7b27a0cd563c3c99540c6e86387f1d50c0ad45` reports 11 query-log rows, 7 distinct hashes, zero representation-bound rows, 60 proposed review queries and 1,287 proposed pairs. No independently authenticated reviews were established. These counts do not satisfy the 500-trace / 200-reviewed-label gate.
- Focused frontend tests passed 19/19 for presence-mask coverage and paired, graded tournament evaluation. In-memory benchmark approval cannot promote a model. Census tests passed 2/2.
- The eight-query ranking rerun refused before database access because the receipt references missing `D:/goal-eg2-source-byte-full-v3.jsonl`. Existing numerical receipts remain historical. Authenticated Go canaries returned 503 `EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING`; the mixed lexical ACE replay remains diagnostic.
- No canonical writes, GPU lifecycle changes, training, promotion or task closures occurred.

### Portable EG2 ranking readback — 2026-12-18

- Regenerated the read-only byte evidence at `.tmp/review/goal-eg2-source-byte-portable-20261218-v1.jsonl` with SHA-256 `b13d933f08d086309a49888780216d779a10675190c0efe51c8f5c60104cd36d`. The current run verified 94,261 / 94,400, rejecting 139. This differs from the historical 94,273 count; the new receipt is bound to its own bytes.
- `.tmp/review/goal-eg2-portable-ranking-20261218-v3.json` SHA-256 `ad1f9950cd8899a14478080df3b3ac09def732bb0cd75294a011880b629d8b67` compares eight self-excluded queries to exact per-dimension search over the verified cohort. Recall@5/10/100: 768D 1/1/0.9825, 512D 0.975/0.9875/0.97125. Latencies and scores are included per query.
- These measurements do not establish judged relevance, a serving binding or production admission. The previous missing-file obstacle is resolved for this new receipt.

### Sparse hypergraph PPR CPU integration — 2026-12-18

- Extended the existing verified role-incidence owner with bounded sparse personalized PageRank. It binds graph revision, incidence checksum, selected roles, fact weights and seed identities; outputs remain diagnostic.
- Dense-oracle parity, isolated seed handling, invalid seeds, identity failures and deterministic receipt tests passed (24/24 across n-ary and operator suites). No graph admission or datastore write occurred. Live role-qualified graph input remains unproven.
- Fresh `.tmp/review/goal-hypergraph-arity-20261218-v1.json` census found 62,802 binary and 25 four-member edges. A separate read-only lifecycle query found all 62,827 `OBSERVED`, including the 25; none were `ADMITTED`. Ontology tuple count is zero. These rows cannot yet supply production graph evidence.

### P5/P7 bounded Svelte clustering and RFF — 2026-12-18

- Source-verified Svelte batch: 128 vectors. RFF CPU diagnostic mean cosine-neighbor Recall@10 across three seeds was 0.4849 / 0.6234 / 0.7180 / 0.7703 at 128 / 256 / 512 / 1024 dimensions. Fixed sigma 1; no relevance judgments.
- KMeans and diagonal GMM ran on a file-grouped 63/65 train/test split (20/19 files). GMM converged at 4, 8 and 16 clusters. This restricted diagnostic has no production admission.
- Receipts: .tmp/review/workstation-svelte-rff-v2-20261218.json SHA-256 ee6c6b8e92ff56a73aa1da5cbc10a498627ee2cecf3c9571b186da8d8eb3ca11, and .tmp/review/workstation-svelte-clusters-20261218.json SHA-256 b394a715e40bd18d0b4f1640708b54d4d2d60704a79305ae83508322250c364e. No canonical writes or GPU work.

- Extended the same grouped holdout with cluster-routing Recall@10 versus exact train cosine and candidate fraction. At k=16, top 8 clusters retained 0.9615 of neighbors while scanning 0.6071 of candidates. Receipt .tmp/review/workstation-svelte-cluster-routing-20261218.json SHA-256 76a54916540b3c70a2052a12a984ec1cc562d72574d6aa8937d33b1db44d4fa0. Focused CPU suites: 38 passed.

- Mixed lexical replay now records same-snapshot docs/task/code ablations through SearchRuntime. Receipt .tmp/review/goal-mixed-lexical-ace-20261218-v5.json SHA-256 163eea1143383830b6ba6e6fa65ae40f3883965932231597f6b025ef4595cc4d. The serialized manifest counted 3,162 tokens on the live tokenizer. This remains diagnostic: workspace currentness and semantic/graph admission are unproven; the ablation measures coverage, not judged relevance.

### Registry assessment and dashboard verification — 2026-12-18

- Read-only serving-registry assessment now checks both exact registry identities and workspace fences. Receipt: .tmp/review/goal-serving-registry-fenced-20261218-v5.json, SHA-256 19c9c5e9d3a1c4f074d44ec431eb402b16a5a8d0fa7531e3742c01e2396f31df. Both mappings belong to another workspace; zero qualify.
- Review-only registry field proposal: .tmp/review/goal-turbo8-registry-review-20261218-v1.json, SHA-256 fc756d099d4e018bdb5102dc34024290ae1f33cafa8683d8fee96c05d1d580da. Point lineage and workspace admission remain unresolved.
- Admin retrieval diagnostics rendered in Chromium with HTTP 200 and no console or page errors. PCA4 Recall@10 48.20%, spectral4 50.39%, file-grouped holdout 63/65. These are diagnostic measurements. Browser session did not independently establish production authentication.
- Focused Vitest: 3 files, 24 tests passed. Serving-assessment Node tests: 4 passed. Frontend native check: 2199 files, 0 errors or warnings. No production promotion or task closure.

### P1 token-window comparison — 2026-12-18

- Added exact UTF-8 token-offset window diagnostics using the pinned EG2 tokenizer and formatted input counts including special tokens. Eight source-hash-verified Svelte files, 12 window/overlap configurations, no embedding or datastore writes.
- Receipt .tmp/review/goal-eg2-token-windows-20261218-v1.json SHA-256 15d652bbd4ddb3043047e462fd6fd8d5738ebc73246e70d45127a578340fe9fa. At overlap 0, 128/256/384/512 windows yielded 364/184/123/97 chunks; maximum formatted inputs 156/284/412/512 tokens.
- Five focused Python tests passed. Token-window coverage is diagnostic. Retrieval relevance, parent-child comparison and production admission remain open.

### P1 structural BM25 and P11 evaluation inventory — 2026-12-18

- Collected exact-byte Tree-sitter and Svelte compiler spans for the same eight pinned Svelte files. Tree-sitter reported one recovered parse; the compiler extracted all eight. Structural observations remain proposals.
- Compared 12 EG2-token windows with Tree-sitter and compiler parent-child chunks, with and without residual source spans. BM25 source lookup used eight filename-derived queries. Tree-sitter + residual: 357 chunks, source Hit@1 0.875, Hit@5 1.0; compiler + residual: 330 chunks, 0.875/1.0. Window 512/64: 111 chunks, 1.0/1.0. These biased queries do not establish judged relevance.
- Receipts: .tmp/review/goal-eg2-structural-windows-20261218-v3.json SHA-256 ac9ead86390025c9823866077a1f4a1739bd8b448ce47674a2b8022afde7b6d0; .tmp/review/goal-svelte-window-bm25-20261218-v2.json SHA-256 5198958ae5970ee7dc234bf71fcee2b9e7a826eacda6088166209d4d69f7d128.
- Read-only PG18 inventory found 67 evaluation timing rows, 15 distinct query hashes, 25 rows with results, and 112 distinct evaluation query texts. These are not verified real-query traces. Receipt .tmp/review/goal-retrieval-evaluation-inventory-20261218-v1.json SHA-256 80e7529e58e909928fe8a9af1ca0764f13b10918f36845141ff7c5c2641c45b0.
- Existing review validators found 0/313 and 0/1287 completed judgments in the two 60-query queues; both fail closed. The 500 real traces and 200 independently reviewed labels remain open.
- Node structural/BM25 tests 11/11; Python token span tests 5/5. No canonical writes, training, or task closure.

### P1 structural coverage and ParadeDB readback — 2026-12-18

- Compared 12 pinned EG2 token windows and Tree-sitter/Svelte compiler parent-child variants with and without residual source coverage on eight Svelte files. BM25 filename lookup is diagnostic only. Receipt .tmp/review/goal-svelte-window-bm25-20261218-v2.json SHA-256 5198958ae5970ee7dc234bf71fcee2b9e7a826eacda6088166209d4d69f7d128.
- Read-only PG18 ParadeDB source lookup found 123 rows across the eight paths, 60 exact source-revision rows covering six files. One of eight queries returned a revision-qualified hit in the bounded top 100. This is not a relevance evaluation. Receipt .tmp/review/goal-pgsearch-svelte-source-lookup-20261218-v1.json SHA-256 7c58c673fe22e825187d428037615c520255357496683ac45cb45770475cd1af.
- PG18 has pg_search 0.25.1, pgvector 0.8.3 and a codebase BM25 index. Current revision coverage needs reconciliation before treating live and local BM25 as equivalent.
- No datastore writes, training, task closure, or production promotion.

### P0 Svelte workspace reuse diagnostics — 2026-12-18

- Reconciled the frozen 64-file cohort against the checksum-verified r5 manifest and live workspace bindings. 63 sources match; temp.svelte differs and is excluded. Read-only PG18 lookup found 638 historical chunks for matched sources.
- 518 are byte-match bind proposals under the target workspace, all with matching prepared EG2 input digests and 768D FP32 dimensions. 120 require review: 71 source span unproven, 3 source remap review, 46 missing or ambiguous EG2 rows. Historical chunk revisions remain unchanged.
- Receipt .tmp/review/goal-svelte-workspace-reuse-64-20261218-v4.json SHA-256 0a697b9c57037de1ecace66118bf3b9f31bc196807b15cf0b7ffb3ad4ed44714. Target binding checksums were independently checked. Proposals require full membership and embedding receipt admission before any write.
- Focused source reuse tests 3/3 and existing packet rebind tests 7/7 passed. No canonical writes or promotion.


### Historical Svelte binding receipt reconciliation — 2026-12-18

- Frozen whole-packet membership audit: 9 of 518 proposed rows match the frozen membership, 508 require frozen membership review, 1 lacks unique live membership. Receipt .tmp/review/goal-svelte-binding-membership-20261218-v2.json SHA-256 59feb460b84a8adc4bb8344350d0ef4e81cee4bc968cde8e21faccd0fa9d082d.
- Historical EG2 receipt audit: 47 lack unique matching receipt/vector identity, 467 fail exact FP32 digest comparison, 4 lack accepted GPU profile. None qualify for rebinding. All 9 frozen membership matches also fail FP32 digest comparison. Receipt .tmp/review/goal-svelte-binding-eg2-receipts-20261218-v6.json SHA-256 7ec295c678a566d720d8f0dfbffb66762250eb2bc9b1dee5b07063fa5c9ba7dd.
- Corrected the inventory to validate the recipe revision when present, with a regression test. Historical numerical or membership evidence does not authorize target workspace admission. No canonical writes or task closures.

- Additional readback: all 471 unique stored vectors cast to the exact stored halfvec wire value; maximum FP32/halfvec cosine distance 2.383571e-7. This does not recover the original FP32 digest. The v7 receipt adds this diagnostic, SHA-256 a303916b3a5bad394c3ea9f6a12c87c09abb49807c538e4803375c68b3dd7171. The inventory-wide revision comparison is also aligned with the receipt validator. Regression tests: 8/8. The v8 receipt adds identity cardinalities, SHA-256 12a8952d1ae3689fd96ba70c2e58441c29aad7ca66b0927e0a4f85f99d74cdc4. Of 47 identity failures, 46 have no matching receipt and one has two.
- Final v9 receipt SHA-256 8585208313415b46ac779c526cbbd8b7f58a6c7ed03720b060a187c8d88aa64f also confirms none of the 471 FP32 values is an exact halfvec expansion. The original FP32 digest still differs. Keep these rows in review pending original output recovery or separately authorized re-embedding.

- Combined identity- and checksum-pinned reconciliation: 518/518 REVIEW, zero target admission candidates. Receipt .tmp/review/goal-svelte-binding-reconciliation-20261218-v1.json SHA-256 c0f3764b6abbe93f90287755aa123c27ec759c7712f29754e8fc5d4906200f66. Reconciliation tests 2/2. No task closure.
- Final receipt identity census across all EG2 representations: 46 have no row claim, one has two matching claims, all 47 have one stored vector. Receipt v10 SHA-256 dac0e6a9c2812b271c86228318135c8cb2908b6bcb5f5dac93eafe6e0de147eb. No other-representation claims were found for those 47.


### P3 observed n-ary sparse replay — 2026-12-18

- Read-only PG18 export of 25 observed four-role edges, bound to graph and workspace revisions. Input .tmp/review/goal-observed-nary-input-20261218-v1.json SHA-256 256f63b8e9d9673325ba8a4966720279c4c9b63071bc962089c09646119dddaf.
- Existing sparse hypergraph PPR converged with residual 2.2981e-7 for a deterministic source-chunk seed. Role-preserving traversal returned 0/3/27 witnesses at hop limits 0/1/2. 25 chunk-score proposals are diagnostic only. Receipt .tmp/review/goal-observed-nary-chunks-20261218-v1.json SHA-256 c53167dfcee5aa8ca357448620e55044312c9460c413cf0053f50bf8642dc4c9.
- Existing task-evidence readback independently found all 25 lifecycle/provenance conflicts, unqualified report, unresolved symbols and missing task revisions. Receipt .tmp/review/goal-nary-task-evidence-readback-20261218-v1.json SHA-256 96b52c17d263c4260e62e267e8cc2e1033030939e50d67cee5ef8630f67ee197. No graph admission or production feature publication.
- Focused Python suites: 26 passed. Current graph authority remains unproven.

- Sparse hypergraph spectral follow-up: four modes on the 25 observed edges have eigenvalues approximately 0.75, residual 1.52e-16, orthogonality error 3.11e-16. The boundary gap is zero, so the four-dimensional basis is unstable and is ineligible for promotion. No dense adjacency was constructed. Dense-oracle parity and rejection tests passed (28/28). Receipt .tmp/review/goal-observed-nary-spectral-20261218-v2.json SHA-256 64ae128b2074d6d12bd13cf89ffaf024a94ca8ee47a6f52329154e0f1a324d1c.

### 2026-12-18 — Graph feature snapshot join (fixture verified)

- Extended the existing candidate snapshot adapter to join current graph rows by packet, workspace, graph revision and ordinal-map checksum. Personalized scores require a matching converged PageRank receipt, seed checksum, projection and node/edge hashes when using the graph admission path. Missing scores remain null.
- Focused Vitest: 2 files, 10 passed. This is fixture-level coverage; a live query-bound graph receipt and authoritative current graph admission remain unproven. Existing legacy router path is unchanged.
- ACE composition now accepts the scoped graph admission and converged PageRank receipt and checks graph revision agreement. Three focused test files passed (15 tests), including the existing source adapter fixtures. Live query-seed derivation and production graph admission remain unverified.
- Follow-up: unbound historical personalized PageRank is now masked even on the legacy router path. The query-bound receipt path and ACE composition passed 16/16 focused tests. No live GPU or graph admission was performed.

### P4–P7 bounded CPU numerical follow-up — 2026-12-18

- P4 pinned 6,524-row EG2 diagnostic, 6,000 fit rows / 256 disjoint query rows. PCA/SVD/MRL Recall@10 vs full vectors at 256D: 0.7176/0.8770/0.6957. Basis artifacts are saved with checksums. No independent relevance labels. Receipt .tmp/review/goal-frozen-eg2-pca-svd-20261218-v1/report.json SHA-256 86d01c57341b4c16c8b96d10501b06ecfbe49b342c1a98a8970d8a3be4dfb8ef.
- Sparse lexical SVD projected frozen queries through the fitted vocabulary and basis; 7-candidate manual fixture only. Receipt .tmp/review/goal-frozen-lexical-svd-report-v1.json SHA-256 dca84c060f059f53f7fbbe2130c822bb98716dcc3f2a4b2d7f9869905b0fd215.
- CPU cluster routing swept 25 k/probe settings and three diagonal GMM sizes on PCA64. At four probes, Recall@10 ranged 0.535–0.665. Receipt .tmp/review/goal-frozen-eg2-cluster-routing-20261218-v1.json SHA-256 6c02f989cbf0bae6eae600f0bcf0a8bbdd464841e91e5e6679a7ccee6beb3876. MiniBatchKMeans uses normalized centroids; global fallback remains necessary.
- RFF CPU approximation evaluated 16,384 held-out pairs at 12 bandwidth/dimension settings. Receipt .tmp/review/goal-frozen-eg2-rff-20261218-v1.json SHA-256 764d90bd9d9a9081a00e5583d8d90681df024eef1844dd3095036c8acfebd4aa. RBF inner products are diagnostic.
- Focused Python tests: PCA/SVD and sparse lexical 10/10, diagonal GMM 1/1, RFF 5/5. No canonical writes, GPU work or task closure.
- Additional P4 topology diagnostic on 512 pinned EG2 rows: PCA4/spectral4/diffusion4 Recall@10 0.136/0.175/0.177; spectral residual 1.69e-10, boundary gap 0.0435. Geometry test passed 1/1. Receipt .tmp/review/goal-frozen-eg2-topology-20261218-v1.json SHA-256 926b4d6e1c488002af9b869b53100cb82ebbe5e9632a039b5a7539e789ef71fb. Transductive geometry only; UMAP, AE4, community labels and serving admission remain unproven.

### P5/P6/P10/P11 CPU diagnostics — 2026-12-18

- Spherical Lloyd KMeans uses the existing owner with seeded kmeans++ on 6,000 fit / 256 disjoint ordinal queries. Receipt .tmp/review/goal-frozen-eg2-spherical-routing-20261218-v2.json SHA-256 daf71a17abc8c3590212fe9c2142b35f822d71c0674eee994b15a55bd853a055. At 64 clusters / 4 probes Recall@10 is 0.6781, with 418 mean candidates. Global fallback remains necessary. Diagonal GMMs converged at 32/64/128 components. No independent relevance labels or group-qualified split.
- Existing historical AE checkpoint and matrix match the training receipt's model, matrix and receipt checksums. CPU 128-query diagnostic gives AE256/128/64 Recall@10 0.8938/0.8297/0.7430; MRL prefixes 0.8438/0.7742/0.6344. Receipt .tmp/review/goal-legacy-ae-cpu-bound-receipt-20261218-v2.json SHA-256 ff137accb652129f88e07cb690f13cbaa7cb827b319263873ae14ea91907d0de. Historical training overlap is possible, and this matrix lacks current per-row revision qualification. No training or promotion performed.
- Existing eight-state HMM now supports offline forward-backward and fixed-emission Baum-Welch transition estimation. Enumerated-path and monotonic-likelihood fixture checks passed. Online FSM remains the authorization owner. Paired query bootstrap and strict 13D availability checks are fixture-verified. The 500 real traces / 200 independently reviewed labels and live replay gates remain open.
- The admin retrieval diagnostics page displayed the separate 512-row EG2 topology report, metrics and checksum in a browser. Focused readback test passed; full Svelte check passed with seven existing CSS warnings. This verifies diagnostic rendering only. Live :8100 still reports EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING.
- P10/P11/P12 follow-up — the existing context DAG now passes cancellation, deterministic revision-scoped idempotency keys and attempt numbers to handlers, bounds outstanding work and retries explicitly transient failures within a shared budget and node limit. Uncooperative handlers retain their slot until settled. ACE card selection supports optional dependency ordering and evidence novelty. These are fixture proofs; handler cancellation and idempotent effects require owner cooperation.
- P11 lane ablation now reports added relevant, non-relevant and unjudged evidence separately using paired query metrics. Focused workflow, ACE selection and tournament tests passed. The 500 real traces, 200 independent labels and live production replay remain unproven.
- P12 prompt bridge now checks receipt snapshot, ordinal map, feature, representation and graph identities, plus exact packet/evidence and source-revision bindings. Focused bridge/brief tests passed 28/28. Whole-prompt tokenizer validation supports dropping optional evidence and fails on mandatory overflow. The read-only mixed lexical replay produced a 3,162-token manifest; ambiguous source matches were rejected. Receipt `.tmp/review/goal-mixed-lexical-ace-binding-20261218.json` SHA-256 `018ed3da6560c0c6224731bdd1fd85a453e5e7b6aa9cf63103426618233b0027`. The replay does not prove live prompt-bridge integration or admitted hybrid retrieval. No production admission or datastore writes.
- Refreshed read-only Turbo8 registry and source canary checks. Both 768D and 512D passed 8/8 numerical comparisons, with zero admitted; neither mapping matches the target workspace. Corrected the audit to include the required `modelRevision` field and avoid reporting a digest collision when the pair is absent. Five focused assessment tests passed. `.tmp/review/goal-serving-registry-pair-corrected-20261218.json` SHA-256 `2ad895362e901fcfe9df5f86b28e4ec64350920ba4e281a1330ed50523b2ba95`. The read-only field proposal remains blocked on point-level projection and workspace admission; no store writes.
- P3/P9: PPR feature joins now require the admitted graph projection revision, node/edge hashes and exact graph-node-to-packet binding. Duplicate node keys and missing bindings fail closed. 27 focused tests passed, 1 skipped. The live graph snapshot loader does not yet supply these bindings; PPR remains unavailable without a sealed projection readback. No GPU execution or graph promotion.
### Feature registry and structural PPR readback — 2026-12-18

- PostgreSQL 18.4 catalog readback confirms `public.feature_registry` exists with its primary key and unique `feature_key` index. The four feature identity/crosswalk/label tables are absent. The existing proposed migration is `sveltekit-frontend/drizzle/manual/20261021_feature_identity_v2.sql`, SHA-256 `0c0b317cd4d2c73afb5c569cde0d112a43acaae1fd711856e5ede94822c653ae`. No migration was applied. Role privileges do not authorize migration or admission.
- Feature identity follow-up — `node --import tsx scripts/atlas/rehearse-feature-identity-pg18-v1.mjs` with `ATLAS_PG18_BIN` set to the local PostgreSQL 18 bin directory passed on isolated 18.4. Migration replay, index names, Drizzle column/nullability and constraint/index names, immutable identity, review evidence, withdrawal, guarded rollback and empty rollback readback passed. This checks names and nullability, not full expression equivalence. The isolated server was stopped; live writes: false.
- The read-only feature evidence composition now uses the existing signed registry validator, task-scoped PostgreSQL grant reader, source binding resolver and independent workspace reader. The signed fixture and changed-byte rejection passed. No live reviewer trust anchor, scoped grant or source admission was supplied for a production request. Migration, crosswalk review, runtime admission and task completion remain open.
- Context DAG regression: 22/22 passed including cancellation, timeout and retry cases. `node scripts/atlas/plan-feature-identity-migration-v1.mjs` returned a proposal for `legal_ai_db/public` (database OID 16384), SHA-256 `543851873bf038d2ba86b3291ec4cedde265e7d8c77f1a187de0fc3a627c5f80`. It proposes four empty tables and no backfill. The proposal grants no migration or dispatch permission. Database OID alone does not identify a server; recheck the intended connection before any authorized application.
- Proposal workflow fixture — existing synthesis, taxonomy and timeline owners now compose with independent original-byte and extracted-text readback. Changed bytes, stale span bytes and altered UTF-8 offsets are rejected. Five focused Vitest files passed 19/19. Semantic truth and extraction provenance remain unverified; live trusted readers, reviewed crosswalk and independent authorization remain open. No dispatch, store write, promotion or task completion was performed.
- Migration proposal superseded after adding immutable reviewed crosswalk and label decisions. Current migration SHA-256 `d0ec461f2e78f7f8f1ebe51ea5479d8a41719e95f5f120e3460e508687c88f7a`, proposal SHA-256 `8df3044b75f6b318da932f8f0c207ce17519013d8cd7f2faf4f544f92e571f44`. Isolated PG18.4 rehearsal passed including rejected edits to reviewed decisions. Sparse snapshot validation now rejects inconsistent identities and malformed hex revisions across TypeScript/Python. Cross-language fixture and 7 Python tests passed; live qualified feature inputs remain absent.
- The proposal DAG now propagates cancellation to extraction, summary, ontology and independent read providers. Three focused suites passed 13/13, including cancellation during an in-flight provider. Providers must honor the supplied signal. Scoped TypeScript checking passed. Live trusted provider admission and independent semantic review remain open.
- The isolated PostgreSQL 18.4 rehearsal additionally verified composite index key order, descending flags and partial-index presence against Drizzle. Predicate expression equivalence and live query plans remain unverified. Nine scoped rehearsal checks passed; live writes were false.
- P1/P11: the frozen structural/lexical evaluator now verifies reversed-shard BM25 reduction against single-pass vocabulary, weighting, sparse matrix and all query scores. The seven-candidate/eight-query regression passed with four shards. Receipt `.tmp/review/goal-frozen-lexical-regression-20261218-v4.json` SHA-256 `35bd136dc6f5dd607fcfbe7a8dc469790c0f0c84db20e7f200faa873e93dce6f`. Fixture expectations remain unreviewed. Paired ablation now respects the requested K. Tournament/columnar suites passed 21/21 and BM25/structural suites 6/6.
- Golden review readback recomputes revision-qualified judgment and grade counts and rejects inflated receipt counts. Pooled live review file readback has 60 queries, 1,287 blank judgments, zero qualified judgments; reviewer authentication unverified. Golden review suites passed 25/25. The 500 real traces and 200 independent labels remain unproven.
- P11/P12 follow-up: feature coverage now independently rehashes candidate row identity and rejects substituted source revisions. Chromium reached `/admin/parents-atlas` after hydration, diagnostics API returned 200, the 512-row topology and checksum were visible, and no page errors were observed. Receipt `.tmp/review/goal-browser-diagnostics-20261218-v2.json` SHA-256 `5ea966d0d640da02650d89f1220683d1fcb9f140017bff7bd6ba24a8dba39758`. This proves diagnostic display only. Live :8100 reports `READY_EG2` for the query worker while `codebase_search.ready=false` with `EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING`.
- The registry reader now accepts additive columns while retaining required-column and exact source-reference checks. Its output remains proposal-only. Source bytes, reviewed crosswalk and authorization remain unproven. Catalog receipt: `.tmp/review/goal-feature-registry-catalog-20261218.json`, SHA-256 `3faf9ab1f05b086508490c875ac4c7a7e79e86ef46b514ce7f9242322660e323`.
- Historical structural graph JSON lacks the source fields included in its current checksum contract. A separate scratch rebuild from the checksummed source plan passed the existing graph validator and CPU NetworkX PPR on 23 nodes and 12 edges. This uses graph ordinals for diagnostics only. It does not qualify a live retrieval candidate map or current graph admission. Receipt: `.tmp/review/goal-structural-ppr-cpu-20261218.json`, SHA-256 `675e912daf7c7c59cf720eab5734bfd2ae67414bef9291ae29bd85e553e9ba9e`.
### Graph candidate identity and sparse spectral diagnostics — 2026-12-18

- The checksum-valid ACE golden map joins 23/23 verified structural graph nodes to seven distinct packets by exact source reference, source revision and workspace. All 23 candidate graph revisions differ from the rebuilt graph revision. This is a diagnostic crosswalk, not graph admission. Receipt `.tmp/review/goal-graph-candidate-source-crosswalk-v2-20261218.json`, SHA-256 `2cd6b008fad6174a2292d68105b54359b7d1c6570f285784f7060ab628fb96bf`.
- Feature materialization now rejects mismatched source identities for admitted graph scores and drops unqualified router-only PageRank. Focused adapter tests passed. No graph revision was fabricated.
- Sparse hypergraph spectral diagnostic used 19 active nodes, four isolates and seven components. The four selected eigenvalues are degenerate at the boundary, so the basis remains unqualified. Receipt `.tmp/review/goal-structural-hypergraph-spectral-20261218.json`, SHA-256 `a4c10604321ce4b244beb0b935305a2ddb6a31ce1e58e3d64172f491ccdc0d9b`. Seven focused Python tests and two crosswalk tests passed.
- Mixed lexical ACE read-only replay passed with 3,162 actual tokenizer tokens, SHA-256 `6573bddaa6813c5df3430c65c39b415e3c63890c999de22042ade9ac14131512`. Qualified semantic/graph serving remains open. The current evaluation inventory has 67 trace rows, 15 distinct query hashes, and no verified independent label count. Receipt `.tmp/review/goal-eval-inventory-20261218-v2.json`.
- Full frontend check was interrupted after sustained memory growth above 6 GiB and low host free memory. Focused tests passed, but full typecheck is unverified in this run.
- The v3 crosswalk explicitly reports `BLOCKED_GRAPH_REVISION_BINDING`. The candidate map pins the historical graph while the scratch rebuild has a different graph identity. Receipt `.tmp/review/goal-graph-candidate-source-crosswalk-v3-20261218.json`, SHA-256 `4cc5aeb6bde71b6a4265d1c41da55add44d9cfec731de7a8ab927a1ca7c5d320`.

### 2026-12-18 — Cache and evaluation integrity follow-up

- Context-prefix BitFrost admission recomputes manifest, prompt-plan and ordered evidence checksums. Scoped request identity includes a required server-supplied authority-scope revision and filter digest. Fixture tests prove scope/filter isolation and reject tampering. The live authority-scope reader and authorized cache writer remain unverified.
- Candidate columnar coverage verifies row identity and mask/value consistency. Paired tournament and lane-ablation metrics honor the requested K. Three focused suites passed with 30 tests and scoped TypeScript checking passed.
- These checks establish local contract behavior only. Live projection admission, authenticated retrieval-to-ACE replay and reviewed evaluation labels remain open.

### 2026-12-18 — Authorization and Hermes handoff follow-up

- PostgreSQL grant identity now binds exact source permissions, actor type and tenant. Mixed-tenant grants at the user-only boundary and future-issued grants are refused.
- Verified context re-reads the grant after retrieval and rejects changes or unavailable authorization before releasing evidence. Runtime wiring preserves the live reader for that second check.
- Hermes now uses the existing one-use packet hydrator and pinned model preflight. Forged packets are refused; model failure returns a failure response. Focused route and authorization tests passed, and scoped TypeScript checking passed.
- Model invocation was mocked in the route test. The live grant, projection, tokenizer and end-to-end production replay gates remain unproven. No live database writes or model inference were performed.

### 2026-12-19 — Workboard and frozen corpus verification

- Fresh scratch workboard: 112 changes, 14,499 tasks, 6,239 open. Its 1,710 unique packages and 754 review entries account for every open task once. The tracked December 12 board has 14,318 tasks; the difference is not completion evidence. Scratch reports are in the OS temporary directory.
- The shared grouping identity already includes wave, change, program, mutation and gate. Added a stable task-key tie-break for equal source coordinates and regression coverage. The scratch implementation-program builder passed its feasibility and accounting assertions.
- Frozen symbol/domain release verified at manifest SHA-256 `e21c259731bdb9b8995a572db3ba8c63fe8abaeb723e3550e9d8c59e937ea416`: 7 candidates, 8 queries, 10 symbols, 8 entities, 1 mapped and 4 unresolved concepts, 1 arity-three relation. This is fixture evidence, with training and production admission disabled.
- The workboard, frozen symbol and lexical suites passed 38/38. Live serving, reviewed relevance labels, source-qualified graph membership and full hybrid ACE replay remain open. No task was closed.

### Next corpus and retrieval work

- [ ] Expand the existing symbol/domain fixture with independently reviewed hard negatives, unknown concepts, cross-repository names, stale spans and abstention cases. Freeze a new immutable release and preserve prior releases.
- [ ] Compare actual :8095 structural receipts with exact source bytes and symbol versions; keep unresolved domain and ontology fields null.
- [ ] Run BM25 and dense lanes against the same admitted ordinal map, then bounded graph expansion and SearchRuntime fusion. Preserve missing-lane masks and independent source readback.
- [ ] Measure per-stratum relevance and latency on reviewed queries before qualifying topology, learned ranking or ACE production replay.
- The existing frozen evaluator now validates hard-negative IDs against the same ordinal map, rejects duplicate or positive-overlapping IDs, and reports top-K negative hits per lane. Both AST-bound releases ran successfully with 18 query/negative pairs and 15 lexical top-five hits. These manual fixture expectations do not establish production relevance.
- Fresh :8095 fixture crosswalk verified 7/7 files and 10/10 unique symbol containers across 20 AST chunks. New immutable release manifest SHA-256 `191704424bac04af2015309c105a0c7dbdbc7a1d6d1bdef09bb8f068db993204`. Excluding zero-score ties, BM25 had 9 hard-negative top-five hits and the structural lane had 1 across 18 query/negative pairs. These are fixture diagnostics. Four focused suites passed 42/42.
- Current health readback: :8094 CPU ONNX and :8095 healthy; :18094 refused connection. :8100 reports READY_EG2 but codebase search is unready with `EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING`. No GPU lifecycle changes or datastore writes.
- Expanded the fixture by three SQL-index, Svelte-handler and cross-repository exact-symbol queries. The new immutable AST-bound release has 7 candidates, 11 queries and 23 hard-negative pairs, manifest SHA-256 `8785dfb2df50d099bce661b0288836e6775f212f599474499b0a85f99d0009fb`. Scored top-five negative hits were 12 lexical and 2 structural. Earlier releases remain intact. Four focused suites passed 42/42 after updating fixture counts.
- Shared feature-bundle verification now binds each row to the ordinal map and recomputes source, graph and semantic revision-set checksums. Four focused suites passed 33/33, including rechecksummed identity substitution. Live hybrid serving and ACE admission remain unproven.
- TRACE dev-context retrieval now aborts its HTTP request at the five-second deadline and propagates HTTP refusals. Source-level boundary and ranker regressions passed 13/13. Live MCP execution remains unverified.
- Frozen P1 chunk ablation now measures non-whitespace byte coverage and compares AST-only with AST plus source-only residuals. Coverage rose from 1,073/1,203 to 1,203/1,203 bytes across seven candidates. Receipt `.tmp/review/goal-frozen-source-coverage-20261219-v2.json` SHA-256 `a50bfe519b4f84ea8dd2637211f2b043481a36fe0df5f3068b19b8bdb5467d18`. Surface windows report model token budget as unmeasured. Node regressions passed 14/14.
- Added diagnostic abstention operating points to chunk ablations. At score > 0, both AST variants answered 10 positive queries, with 9 correct top hits and one false answer. No threshold was selected. Receipt `.tmp/review/goal-frozen-source-coverage-20261219-v3.json` SHA-256 `4a0a7235f50871952db423a3f09b8c528ec79d41434352df66e3f0e775d1235f`. Reviewed calibration data remains missing.
- Fresh read-only mixed lexical replay produced 3,162 serialized manifest tokens and five locally byte-verified code candidates; workspace currentness and semantic serving remain unproven. `.tmp/review/goal-mixed-lexical-ace-20261219-v1.json` SHA-256 `5772890685b74c793aabe4d8dc575d8eccf3244f7635a04d2b61773ee4fa35b2`.
- Fixed the Turbo8 source canary's unbounded workspace join by resolving only requested source references through the existing binding validator. The prior run timed out; the bounded read passed 8/8 numerical comparisons per collection, zero admitted. `.tmp/review/goal-turbo8-source-bound-20261219-v3.json` SHA-256 `993b9c8f40f3a772c367d51d04484f931a038d45e40f00eb50f8a35c9e1d1206`. Registry readback still lacks eight binding fields for both mappings; no metadata was changed.
### 2026-12-19 — Registry and read-fence follow-up

The TypeScript Turbo8 pair validator now rejects unknown paired recipe digests, colliding representation revisions, and representation/projection identity substitution. The read-only PostgreSQL head adapter can compose a separately supplied qualified projection reader and detect head changes during the read. Scoped tests passed 28/28. The adapter remains injectable and has no proven live projection authority or serving caller. The workspace-scoped registry audit remains unqualified with eight required fields missing on each mapping. No registry writes, admission, or live replay were performed.

### 2026-12-19 — HTTP ordinal fence and projection envelope

HTTP and gRPC now share ordinal scope checks and receipt verification. SearchRuntime accepts an injected qualified fence and receipt packet scope. The HTTP adapter rechecks current authorization and head, validates the Go candidate receipt, and rejects substituted chunk identities. The Go HTTP envelope now carries the qualified projection revision per result. Scoped Vitest passed 65/65, the HTTP suite passed 14/14 after an additional substitution assertion, native check passed 2,199 files with zero errors or warnings, and focused Go tests passed. No live deployment or projection admission occurred. The authoritative live projection and grant readers still need to be supplied by the caller.


### 2026-12-19 — Scoped grant and representation identity follow-up

The task-scoped retrieval adapter now rereads the task grant before and after source hydration and supports an injected ordinal fence with independently reread authorization. The live route still lacks a proven authoritative projection/epoch reader. The Turbo8 registry resolver now returns the full collection's representation digest separately from the numeric SearchRuntime revision, and the HTTP adapter checks the digest when supplied. Tests cover digest substitution and head changes during an in-flight request. Four scoped suites passed 66/66, and check:native passed 2,199 files with zero errors or warnings. These results do not establish live projection admission, deployment, or end-to-end ACE readiness. No canonical writes or task closure.


### 2026-12-19 — P1 structural residual and BM25 evaluation

The existing pinned EG2 tokenizer study now compares fitting AST spans plus bounded source-only residual windows. On 12 unchanged files, each 128/256/384/512 variant covered 78,958/78,958 UTF-8 bytes within its formatted token cap. Twelve stale files were rejected. Receipt `.tmp/review/goal-eg2-structural-residual-20261219-v1.json` SHA-256 `e437d8e8754e682c64660fc7ec40a8c51600083c48ba071e83f92ad9fe3bc440`. The existing sparse BM25 owner evaluated 21 variants in `.tmp/review/goal-eg2-structural-bm25-20261219-v1.json` SHA-256 `9069e031eaa3948d30bb97c31a5c14e285cbcc732298eb6521c10f1e96484120`. Whole-source, 512-token windows, and AST variants each scored 0.75 source hit@1 on 12 filename-derived queries. These diagnostic queries cannot establish reviewed relevance or production chunk choice. Python 5/5 and Node 6/6 tests passed. No canonical writes or task closure.


### 2026-12-19 — P1 parent-child structural comparison

The pinned-tokenizer study now records containment hierarchies and fitting leaf spans, with a separate complete residual variant. All four caps covered 78,958/78,958 bytes on 12 current files. The 29-variant sparse BM25 diagnostic gave 512-cap parent-child source hit@1 0.67 and parent-child plus residual 0.75, matching the 512-window baseline on filename queries. These queries are unreviewed. Receipts `.tmp/review/goal-eg2-structural-parent-child-20261219-v1.json` SHA-256 `66191c2905c6985908421b8d2c95315bcb468d09f7ff87f3f611a11f646b48db` and `.tmp/review/goal-eg2-parent-child-bm25-20261219-v1.json` SHA-256 `d0c1551b8d4c01859daa87c23d6bb1979026917b0a79beec5e85d7e2b7982a5c`. Seven Python tests passed. No production chunk selection or writes.

### 2026-12-19 — P11 frozen SearchRuntime fusion diagnostic

- The actual SearchRuntime fusion function was exercised on 11 frozen manual fixture queries using lexical and AST evidence. Across 10 answer queries, lexical and fused each achieved top-1 9/10 and MRR@5 0.95. The no-answer query returned one candidate in both modes. This does not establish abstention, reviewed relevance, EG2 or graph serving admission.
- Receipt .tmp/review/goal-frozen-search-runtime-fusion-20261219-v2.json SHA-256 2470655aa723f2560d5de040bd3317d68bbd674bd90f0057972f0fd01f81d5d9. Frozen evaluator test passed 1/1, tournament tests passed 15/15, native check passed 2199 files with zero errors. Lane ablation now reports displaced relevant and unjudged evidence. P11/P12 remain open pending reviewed labels, live traces and admitted hybrid replay.

- Follow-up receipt .tmp/review/goal-frozen-search-runtime-fusion-20261219-v3.json SHA-256 a9b09f7ac4e2ba295d9525137dde0e2397d42bd7baf7527d6bf1d06a2116268e adds diagnostic abstention curves. The no-answer case shares the highest lexical score, so a lexical threshold alone cannot separate it without rejecting all answer cases. Fusion threshold tradeoffs remain uncalibrated and no threshold was selected.

- Exact repository/path/symbol diagnostic added to frozen SearchRuntime fusion. The explicit repository collision now resolves in the fixture, improving top-1 from 9/10 to 10/10. Two Node tests passed. Receipt .tmp/review/goal-frozen-search-runtime-fusion-20261219-v5.json records the checksum and abstention curves. This matching policy is fixture-only, and live symbol admission remains unproven.

### 2026-12-19 — P8/P10 RLM cache authority repair

The RLM search adapter previously serialized entire search responses through its legacy cache interface without descriptor admission or a current authorization check. It now bypasses that interface and reports BYPASS. Qualified ACE/BitFrost descriptor caching remains under its existing owner. No live cache writes were performed. Focused frontend tests passed 37/37 and native check passed 2199 files with zero errors. This does not prove live cache reauthorization or the P12 replay.

### 2026-12-19 — P12 live mixed lexical readback

Read-only mixed replay returned 4 documents, 1 task and 5 locally byte-verified code rows from 15 retrieved. The serialized diagnostic manifest counted 3,162 tokens. The replay now consults the trusted workspace authority directly; it returned UNAVAILABLE / NO_OPERATOR_PIN, so code and task workspace currentness remain UNPROVEN. Receipt .tmp/review/goal-mixed-lexical-live-20261219-v7.json SHA-256 55b51c37a2662afa8bc9954c3d01b2f80dffc458474f756b160611a241dbb350. Production admission and hybrid replay remain open. No datastore writes.

### 2026-12-19 — P1 live FTS identity proof hardening

The Go FTS proof now rejects empty or unqualified results and uses the existing service credential without logging it. Authenticated live search returned HTTP 200 with 3 rows, 0 qualified, all PROVEN_LINEAGE_MISSING_OR_AMBIGUOUS. The endpoint uses PostgreSQL ts_rank_cd, so this is FTS evidence and does not prove BM25. Focused proof test passed 1/1. Receipt .tmp/review/goal-go-fts-identity-20261219-v3.json SHA-256 f9e1f828cfe851693c9ab69335d2c85de4845d0e6fcc65396305cfaa3b845ee8. No canonical writes.

### 2026-12-19 — P1 qualified FTS candidate selection

Read-only PostgreSQL inspection of the three authenticated FTS results found zero packet-lineage rows for each; two also lacked workspace revisions. Receipt .tmp/review/goal-go-fts-lineage-blockers-20261219-v1.json SHA-256 2f2bfbcc12d60ecb545b1fbce4725eb6080f7f610dfcd9fcec78ab27f071a428. Go now supports an optional qualified-only FTS request with an explicit workspace digest, exact packet/source joins and checksum binding. Empty results report REVIEW_REQUIRED. Go tests passed. Live read-only SQL returned zero qualified rows for both checked queries. The service was not redeployed and no lineage was created.

### 2026-12-19 — P1 qualified lexical SearchRuntime adapter

SearchRuntime now selects the Go PostgreSQL FTS lane for validated actor grants with a complete per-source revision scope. Missing scope blocks the lane without falling back to unqualified BM25. Go requires a bounded exact source/revision map and filters it in SQL before ranking. The adapter rejects old response contracts, mismatched revisions, duplicate packet identities and nonfinite scores. The legacy unscoped path remains for compatibility. This is PostgreSQL ts_rank_cd, not BM25.

Verification: Go `go test ./...` passed. Focused Vitest 23/23 passed. Native workspace check passed 2,199 files, zero errors after retry with GOMAXPROCS=2 and GOMEMLIMIT=2500MiB. No service deployment or canonical writes occurred. Live qualified retrieval remains unproven until the updated Go service is authorized for deployment and current source/packet lineage exists. Existing unrelated CUDA build-log whitespace prevents a clean repository-wide diff check.
- Additional authenticated adapter fixture tests passed 2/2, covering request scope, source identity, HTTP 503 and legacy response refusal.

### 2026-12-19 — P1 qualified ParadeDB BM25 and independent hydration

Added an explicit ParadeDB BM25 scorer to the existing Go lexical route and selected it for qualified SearchRuntime requests. The FTS compatibility scorer remains distinct. PostgreSQL read-only catalog confirmed pg_search 0.25.1 and idx_codebase_chunk_pgsearch_bm25. The exact Go SQL was exercised in a read-only transaction, returning 20 baseline rows with finite scores and zero qualified rows for the sampled scope. Receipt `.tmp/review/goal-go-qualified-paradedb-sql-20261219-v1.json`, SHA-256 FC99ABBC1298C94CF3FF61222F566869F245C0B37CCF41C0261B6A0F1B054547.

Qualified candidates now retain physical row, canonical chunk, content hash and lineage identity through fusion. Hydration independently reads packet membership and checks the source, workspace, checksum and producer. Focused Vitest 32/32 passed, Go tests and vet passed, native check 2,199 files zero errors before final hydration changes. No deployment or canonical writes. Live nonempty qualified retrieval and ACE remain unproven.
### 2026-12-19 — P1 namespaced chunk hash and ParadeDB readback

The full-repo writer hashes `source_ref:ordinal:content`. Ten sampled rows matched that recipe. Go and independent hydration now verify the declared chunk/sha256/v1 recipe and exact bytes, rejecting unsupported identities. The ParadeDB score must be computed in a materialized base-table query before joining lineage; the prior query shape was rejected by pg_search.

Read-only SQL proof `.tmp/review/goal-go-qualified-paradedb-sql-20261219-v2.json` SHA-256 7CB9370DB25E9D84BD5021AE71F850FC6B75FE9C0E0FBF92790A8C8AB9404B6D returned 20 baseline rows and two qualified rows with matching content hashes. Go tests and vet passed, focused Vitest 32/32 passed, native check 2,199 files zero errors. This establishes SQL and fixture behavior, with live Go deployment and authenticated ACE replay still unproven. No canonical writes or service changes.
### 2026-12-19 — Qualified Go lexical hydration diagnostic

The in-process Go handler passed authenticated and stale-scope checks against read-only PostgreSQL. Four results independently hydrated, matched local source bytes, and passed lineage readback. ContextManifest V2 selection verified at 1,513 serialized tokens. Receipt: .tmp/review/goal-qualified-go-hydration-replay-v1.json. This diagnostic uses an in-process handler and a discovered scope. Deployment, trusted workspace admission, dense retrieval, and production ACE remain unproven. No canonical writes or service changes. Go tests and vet passed, focused Vitest 59/59 passed, native check 2,199 files with zero errors.

Diagnostic workspace currentness remains UNPROVEN. Receipt SHA-256 0820D5A635C65D0911F22055CC778448BE14ED74469327751806BC104945906A. The 1,513-token measurement covers serialized manifest only; whole-prompt budget and production authorization remain open.

### 2026-12-19 — OpenSpec workboard scope reconciliation

Scratch program build passed with 1,739 unique packages, 6,215 accounted open tasks, zero missing, duplicate or foreign assignments, zero invented dependencies and zero selections. Program SHA-256 31B31474AA7C3715D1DCEC89B8B7FEFC133B6B461C0E8B76096FDA6DDF12C6E8. Archived pre-regeneration board has 15,188 tasks across 126 files; current board has 14,319 across 114. Removed 14 files / 1,198 tasks, added 2 files / 97 tasks, shared-source task count delta +232. This is scope and source drift, with no inferred completion. Scope receipt .tmp/review/goal-workboard-scope-delta-v1.json. Source binding audit is PARTIAL, 10,178 current and 4,141 revision mismatches. No tracked report replacement or task completion.

Fresh scratch workboard on 2026-12-19 contains 14,499 tasks, 8,260 checked, 6,239 open. All 14,499 source references verified. Scratch program has 1,710 unique packages and accounts for all 6,239 open tasks with zero duplicate, missing or foreign assignments, invented dependencies or selections. SHA-256 9C7B1412C01FB2DD63F124733DD4B81720D3D85175337F89D748C4F37CFF8535. Historical scope comparison and current source drift are recorded in .tmp/review/goal-workboard-scope-delta-v1.json and .tmp/review/goal-fresh-scope-delta-v1.json. Tracked workboard unchanged.

The diagnostic now independently read four source-bound chunk bodies and measured the complete diagnostic prompt at 2,485 tokens using the live tokenizer. Receipt SHA-256 63FABEFACF2862A0AF74DDE1837362A3C7BDF497C39B7AD19549C944F92C7392. Workspace currentness remains UNPROVEN. This prompt is a diagnostic serialization and does not prove production dispatch or admission.

### 2026-12-19 — AST and BM25 chunk canary

Read-only two-file canary evaluated 128/256/384/512 token windows with overlap 0/32/64 against code-aware BM25 and named Tree-sitter roots. Structural sample: 15 spans, 2 oversized excluded, 7,077 bytes covered. Full source and window rankings are in .tmp/review/goal-ast-bm25-chunk-canary-v1.json, SHA-256 3A368F6B90377DC22D89FF349E6AD67509C4D82EFE1977B81DAFCF10D746353F. Structural chunk coverage differs from windows; no reviewed relevance or embedding quality claim. Existing chunk tests 18/18 passed.

### 2026-12-19 — Bounded CPU retrieval and graph canaries

CPU EG2 canary used four local source prefixes and four manually written queries at 768/512/256/128 dimensions, verifying worker identity and input digests. All dimensions matched the 768D top-1 and top-3 on this tiny sample. Receipt .tmp/review/goal-eg2-mrl-local-canary-v1.json SHA-256 B6912EE6DF279005E5421354EC5591A7247AFE4A5D6355D7BDBDF5750E58B620. This is numerical agreement without reviewed relevance or serving admission. Observed graph traversal tested 0/1/2 hops and five path caps on 25 observed edges, one task seed. Receipt .tmp/review/goal-observed-hypergraph-bounds-v1.json SHA-256 F76809002561C044D22C0974F74EF332B99FD7F5172AA6C80BB66F1FC87C5ADA. Existing graph/spectral tests 12/12 passed. Graph admission and per-node fanout remain unproven.

### 2026-12-19 — CPU graph, classifier and ontology readback

Observed-graph traversal now supports deterministic per-entity fanout 8/16/32, hops 0/1/2 and a 512-path cap. Nine cases on 25 observed edges and one seed are recorded in .tmp/review/goal-observed-hypergraph-fanout-v1.json SHA-256 6bacbbdfac425b9b3c253b54ccccbae8444f06493593f0461bd4651f09e57663. Seven focused graph tests passed. Sparse PPR parity is recorded in .tmp/review/goal-observed-hypergraph-parity-v1.json SHA-256 37fb09cc17a6abfcfa2290e005a517479d9ee4b11a3df01d94664efd326f0f18. Observed relations remain unadmitted.

Live :8095 classifier readback verified two exact mappings and one proposal-only result with independently checked projection hashes. Receipt .tmp/review/goal-live-classification-crosswalk-v1.json SHA-256 2baa1deabc1f314f0ba24e132f4d308af7738927032d787e68810792d6162f12. Live OAK profile lookup verified source digests for seven terms across two profiles. Receipt .tmp/review/goal-live-technology-ontology-v1.json SHA-256 fb2868237a2252682e2c48062d2162647747a70a3dfccc78d768c2d5a533f327. Existing proposal profile resolves PostgreSQL, pgvector and Valkey; CUDA resolves in configured profile. Unresolved terms remain unresolved.

Eight focused CPU numerical/HMM suites passed 42 tests with three warnings. No production promotion, live graph admission, GPU work or canonical writes occurred. These checks do not establish held-out relevance or production replay.

### 2026-12-19 — bounded retrieval verification and remaining gates

The actual in-process Go handler passed its opt-in read-only qualified FTS test. Independent SearchRuntime hydration read back four source-matched candidates and produced a diagnostic ACE manifest of 1,513 tokens and whole prompt of 2,485 tokens. Receipt .tmp/review/goal-qualified-go-hydration-replay-v1.json SHA-256 63fabefacf2862a0af74dde1837362a3c7bdf497c39b7ad19549c944f92c7392. Workspace currentness and deployed production admission remain unproven. Live :8100 health still reports EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING for codebase search. No service was restarted.

Fresh workboard counted 14,499 tasks, 8,260 checked, 6,239 open. Fresh program has 1,710 packages and accounts for all 6,239 open tasks including 754 requiring review, with zero missing, foreign or duplicate assignments and zero automatic selections. Receipt .tmp/review/goal-fresh-program-v1.json SHA-256 9c7b1412c01fb2dd63f124733dd4b81720d3d85175337f89d748c4f37cff8535. Source binding was checked for all 14,499 tasks. The tracked workboard was preserved. These counts are snapshot-specific.

Scoped verification also passed 59 frontend retrieval tests, 20 cache/ordinal/prefill tests, 26 program grouping tests, 13 graph tests, 42 CPU numerical/HMM tests and 18 chunk tests. Native typecheck passed for 2,199 files. Repository-wide diff check reports pre-existing generated CMake whitespace; scoped source diff check passed. Live GPU worker :18094 was unreachable and the recorded GPU lease expired. No GPU lifecycle changes, canonical writes or production promotion were performed.

### 2026-12-19 — independent PG18 and Qdrant readback

Fresh read-only inventory screened 123,062 EG2 rows, with 47,306 exact source-binding matches and 75,756 unmatched or invalid. Of 10,851 nonempty rows without canonical semantic vectors, 8,150 have target-representation rows and none has an exact source binding in this screen. Receipt .tmp/review/goal-eg2-inventory-final-v1.json SHA-256 e78a047ad34fba300cdb227347036ceca2076997ecf6055d266686af21b96c2a. Source bytes were not independently read by this inventory.

Independent external-document readback verified 852 unique EG1 points against 864 rows with no detected issues, 12 without points and zero stored point IDs. Receipt .tmp/review/goal-external-doc-readback-final-v1.json SHA-256 0c0dccfa03cbbdc3df6e8fe71381be5f582d1450508e4557d8cf2736311cb97f. PG and Qdrant reads are not atomic. EG1 remains isolated.

Both Turbo8 registry mappings still lack eight required binding fields. Registry receipt .tmp/review/goal-turbo8-registry-final-v1.json SHA-256 f431c633d8f40d0655a712f06c8cb6ff76a11a66ff358450e6f0e7bc58956e82. The frozen source canary returned 8/8 numerical matches per collection and zero admitted, receipt .tmp/review/goal-turbo8-source-bound-final-v1.json SHA-256 993b9c8f40f3a772c367d51d04484f931a038d45e40f00eb50f8a35c9e1d1206. No registry mutation or serving promotion occurred.

### P11 paired fixture uncertainty

A paired query bootstrap on the frozen 10 answer queries used 2,000 resamples and seed 42. Top-1 mean change was +0.10 with percentile interval [0, 0.30], MRR@5 change +0.05 with interval [0, 0.15]. Receipt .tmp/review/goal-frozen-fusion-paired-intervals-v1.json SHA-256 e41f994a0183d1d038e31da1da1fcbff3736807e8a15af3db613aa6cebad6e15. Two bootstrap unit tests passed. Small manually specified fixture only. Reviewed production labels and live traces remain required.

### P0 historical 10,440-row cohort readback

The frozen 10,440 IDs all remain present with unchanged source/path/chunk/file identity fields. Zero have a workspace binding; 8,150 have EG2 representation rows. Read-only receipt .tmp/review/goal-historical-eg2-cohort-final-v1.json SHA-256 5e7044688054c45f68a644618055ed5f11c15f909c2d77c2a7ca5e5d6c8f54fe. This SQL identity comparison does not independently verify source bytes or qualify embeddings. This cohort is separate from the current 123,062-row inventory and may overlap it.

### P0 historical source-byte screening

Independent local byte screening of the 10,440 historical rows read 1,042 files. 9,937 chunks matched uniquely, 499 were absent and 4 ambiguous. 9,133 also matched stored whole-file hash, source revision and source reference. Zero workspace bindings were present. Receipt .tmp/review/goal-historical-eg2-source-bytes-final-v1.json SHA-256 10648dae323cf503ddbdadef710e531ae156214f0fda12980371abe0a52b9bd4. Files were read individually from the mutable workspace; this screen does not authorize embedding or establish an immutable workspace snapshot.

### 2026-12-19 — Qualified lexical feature snapshot diagnostic

The in-process Go ParadeDB response was independently checked against PostgreSQL read-only rows and current source bytes. The existing CandidateOrdinalMap and CandidateFeatureSnapshot were materialized and their binding verified. Four rows reached the existing 13D assembler with three measured features per row (CSR BM25, byte n-gram and byte span length). Ten features remain unavailable. This is diagnostic evidence, with workspace authority and serving admission unproven. The deployed :8100 probe returned PG_TS_RANK_CD for an explicit ParadeDB request and zero qualified rows. Deployment and authenticated production replay remain open.

Receipt `.tmp/review/goal-qualified-lexical-13d-v3.json` SHA-256 94545885be478097eb2e23880561c623e803151e1024471640af7fcd78b45124. Python scoped tests 3/3 passed. No canonical writes or service lifecycle changes.
### 2026-12-19 — Lexical feature and fusion follow-up

The read-only 13D diagnostic now also uses the existing weighted user-term planner and binds its candidate feature snapshot to the ordinal map. Four source-byte-checked rows have four available features each, with nine unavailable. CSR BM25 normalization is cohort-relative. The report is diagnostic and does not establish serving or workspace authority. Receipt `.tmp/review/goal-qualified-lexical-13d-v4.json` SHA-256 46b50cb67901ef135a3bfb91499d664736ea371265de4efd7289078ed226e395. Python projection and token-window tests passed 8/8. Frontend snapshot and qualified FTS tests passed 19/19 from the frontend directory. An initial root-level Vitest invocation also discovered archived copies and failed; the scoped invocation passed.

The hydration replay now feeds actual Go BM25 scores into the existing fusion selection. Four rows independently hydrated and matched current source bytes; tokenizer readback counted 1,509 manifest tokens and 2,481 whole-prompt tokens. Workspace authority remains UNPROVEN. The deployed Go probe returned no qualified ParadeDB rows. No deployment, canonical writes or promotion occurred.
### 2026-12-19 — Structural and exact-symbol diagnostics

The bounded four-row lexical replay now reads the :8095 Tree-sitter response, verifies source/workspace echoes and UTF-8 spans, and records overlap evidence. The parser returned 2, 9, 2, 1 overlapping observations. These are syntax observations without compiler symbol or depth admission. The registry join returned no rows for this cohort. Receipt `.tmp/review/goal-qualified-lexical-13d-v8.json` SHA-256 91d72e6e0f0aeed5c1100a143ea6ee7b2b01bea4f0bbc5b351be67c24f3ba588.

A separate read-only PacketReaderOptions preflight found one exact symbol-to-chunk containment among six normalized source matches. It verified CRLF-to-LF readback with raw source coordinates and dual digests. The current Go gate refused the historical rows because hash scope/algorithm/version metadata is absent. No metadata was restamped. Preflight `.tmp/review/goal-symbol-replay-preflight-v2.json` SHA-256 aaf88fdc1423d6fa201b14b2a98a25ba76be3f73c621e260b7164d0a4d1d4954. Source-span and exact-symbol tests passed 16/16; Python projection tests passed 4/4. Production symbol retrieval remains unproven.
### 2026-12-19 — P12 bounded symbol-to-ACE diagnostic

`scripts/atlas/replay-qualified-symbol-ace-v1.mts` independently read back one registered symbol, its current source and normalized chunk bytes in a read-only transaction. It assembled the existing candidate snapshot, SearchRuntime selection, 13D projection and ContextManifest V2. The real tokenizer reported 690 manifest tokens. The receipt `.tmp/review/goal-symbol-ace-diagnostic-v4.json` has SHA-256 d30ac3e2872567600d0fe360efe4b0cc3a6c3b54e4fdd1fd3ceee24d6d393e1a. Workspace admission and the deployed Go legacy chunk contract remain unproven, so production admission is false. This is a direct registry diagnostic, not an authenticated Go production replay. The 4-row lexical projection replay was rerun with `tsx` and reproduced SHA-256 91d72e6e0f0aeed5c1100a143ea6ee7b2b01bea4f0bbc5b351be67c24f3ba588. No task is closed.
Follow-up: The same symbol diagnostic now uses the existing whole-prompt tokenizer gate with the source-bound item. `.tmp/review/goal-symbol-ace-diagnostic-v5.json` SHA-256 cbc10ae9687a3da93b46618445643b3eb88e6f36bbf78f909edcc421415b3c35 reports 916 whole-prompt tokens, one selected item and 5/13 features available. Scoped projection tests 5/5 and exact-symbol tests 2/2 passed. Production admission remains false.
Symbol coordinate follow-up: raw and CRLF-normalized registry offsets are now evaluated separately, with a declaration-start check and rejection of ambiguous ranges. This bounded lexical check covers common TypeScript declaration forms and does not establish compiler resolution. Three symbol tests passed and the live read-only replay reproduced the 916-token prompt in `.tmp/review/goal-symbol-ace-diagnostic-v7.json` (SHA-256 cbc10ae9687a3da93b46618445643b3eb88e6f36bbf78f909edcc421415b3c35). Other language forms remain unqualified by this helper.
The symbol replay additionally checks the actual TypeScript/TSX Tree-sitter declaration and name, converting parser offsets to UTF-8. `.tmp/review/goal-symbol-ace-diagnostic-v8.json` SHA-256 05b45e92eacedb58ab9cae07ada73d778141d694c2f412afc6ba5e85a3dc8f46 records an interface declaration at raw bytes 851–1057, parser 0.25.1 and grammar 0.23.2. Whole-prompt token count remains 916. This structural observation is not compiler symbol admission. The helper rejects ambiguous coordinate interpretations.
### 2026-12-19 — P1 Go normalized source-span interoperability

The Go semantic AST reader now independently verifies the existing `crlf_to_lf_v1` descriptor, raw source-span digest, normalized chunk digest, source identity and bounds. Exact-byte descriptors retain their previous checks. The TypeScript-produced fixture `scripts/atlas/fixtures/semantic-ast-normalized-span-v1.json` has SHA-256 009f5111f661c1c7e2fc60ea22840a7e55d8b17029232314c293cf5f982d660f. `go test ./...` and `go vet ./...` passed, including negative descriptor and normalized binding tests. This applies to source code only. Serving still requires authoritative packet/workspace admission, AST node binding and authorized deployment. No services or canonical records changed.
The scoped TypeScript Go gRPC adapter now verifies the semantic AST response identity, Go JSON output checksum and tool receipt checksum, with cancellation and service authentication. Focused Vitest passed 2/2. Read-only `PacketReaderOptions` gate inventory `.tmp/review/goal-symbol-go-gates-v1.json` SHA-256 079b8cbb180bc691199dd49dfce31d9c4278ab1a5ba587915234b6a44d62f5e9 screened eight joined rows. None had packet admission, authoritative execution, matching AST node or stored source-span descriptor. These are presence checks only. The Go query now also requires active symbol registry and equal chunk workspace revision. Full frontend check pending. No live admission is claimed.
The frontend semantic AST adapter passed the full `npm run check` with 0 errors and 7 existing unused-CSS warnings. A Go wire encoding test pins the same packet JSON ordering and escaping used by the TypeScript verifier. Go tests and vet passed again. The adapter is available for scoped calls and is not yet proven against a deployed admitted response.
### Semantic AST source integration verification

The Go reader verifies raw and CRLF-normalized spans and requires active symbol, chunk, workspace and packet admission. The frontend verifies the Go wire receipt and binds independently supplied source bytes, packet revision and workspace identity before SearchRuntime fusion. The bounded source factory supports cancellation and propagates refusals. Focused Vitest passed 39/39 for runtime, candidate and receipt tests, plus 7/7 for source, candidate and receipt tests. Frontend check passed with 0 errors and 7 existing CSS warnings. Go tests and vet passed in the preceding verification. The source resolver remains a required trusted server integration. The eight-row read-only gate inventory found no packet admissions or matching AST nodes. No live semantic AST admission, service deployment, canonical writes or task closure is claimed.

### Bounded PostgreSQL semantic AST source verification

Added an opt-in exact-symbol PostgreSQL resolver using the existing packet revision derivation, workspace source bindings, Graphify execution authority, active symbol and chunk lineage. It uses a read-only repeatable-read transaction, bounded rows, source-root containment, source and span hashes, and the existing Go receipt verifier. It requires a trusted server connection and source root; it has not been enabled by default. Focused tests passed 10/10, SearchRuntime tests 35/35, and frontend check reported 0 errors and 7 existing CSS warnings. A live read-only query for PacketReaderOptions returned 0 admitted joined rows. Receipt .tmp/review/goal-semantic-ast-postgres-readback-v1.json SHA-256 f1a7d0525438345b9962eff11aa64a3f51c6ea8f61552d0b39f5339bc8574557. No live Go semantic AST proof, deployment, canonical writes or task closure.

### Svelte source proposals and ordinal fence regression

Read-only Svelte compiler/source binding audit found 0 canonical registry rows for the frozen source refs. The historical fullrepo chunk hash recipe was verified and the proposal-only join produced 7,175 unique source/chunk proposals from 8,214 observations across 58 files. Receipt .tmp/review/goal-svelte-compiler-registry-join-v4.json SHA-256 deb8dcb7e65f651300ffba63790d8d4186bf95516bc7b9dafe2b4e91208f0587. No canonical symbol identity or admission was inferred. Go tests and vet passed, semantic AST adapter tests passed 12/12, ordinal/read-fence regression tests passed 47/47, and svelte-check passed with 0 errors and 7 existing CSS warnings. The live projection epoch reader remains unbound pending an authoritative projection receipt. No canonical writes, deployment or task closure occurred.

### Svelte reference-to-declaration chunk proposals

The compiler proposal now records a target chunk only when the referenced declaration is uniquely observed and its original bytes fall in exactly one verified chunk. Read-only receipt .tmp/review/goal-svelte-compiler-registry-join-v5.json SHA-256 1ba071dabefbfb0d2e6c4b6f1114b7a018e386e1690b29ff65569b76e9649feb has 8,214 observations, 2,751 uniquely bound local targets, 292 ambiguous targets and 1,642 cross-chunk bindings. These are proposals without canonical symbol IDs. Eight focused Node tests passed. No live admission or writes.

### External compiler declaration source bindings

The bounded read-only audit now checks compiler-resolved external declaration spans against independent source bytes and historical chunk hash recipes. Of 40 references from the verified source cohort, 18 have unique historical chunk proposals, 18 have no verified chunk and 4 have unverified targets. No canonical symbol identity is established. Receipt .tmp/review/goal-svelte-compiler-registry-join-v8.json SHA-256 9fdbb5f2ae50f87ed2ddb29921ec23c082f16afc80a96f31d45f883f4ca0c145. Three focused external binding tests passed. No canonical writes or admission.

### Multi-chunk compiler declaration coverage

The source-bound external declaration audit now recognizes verified spans crossing chunk boundaries. Of 40 references, 18 have one chunk, 17 have a covering multi-chunk proposal, 4 have unverified source targets and 1 has no verified coverage. Receipt .tmp/review/goal-svelte-compiler-registry-join-v10.json SHA-256 c826047ddf8d9a5b8db59b3ea8aa954e9bcf385c8ff9b560575da22d1cee1198. Two focused tests passed. Chunk covers do not establish canonical identity or admission.

### External source revision refusal and reference binding

The v11 audit requires a uniquely verified reference chunk before proposing external target links. Of 40 references, 18 target one chunk, 17 span multiple chunks, 4 target generated files without verified source and 1 has stale target chunk revisions (50 historical rows). Receipt .tmp/review/goal-svelte-compiler-registry-join-v11.json SHA-256 83658f6dee047b09d730294d2b18052b1e7905f448c81a3c7ee77036524ff3e1. Nine scoped tests passed. No canonical identity or graph admission inferred.

### External proposal receipt identity

The v12 external proposal receipt carries source, target and workspace revisions, original reference and declaration spans, and verified source chunk identity. All 40 reference records have revision fields. Receipt .tmp/review/goal-svelte-compiler-registry-join-v12.json SHA-256 e64b5b9b04b50a35a514b7df5713bdab3babb1a8cb9d94362235cf95baa4b9e5. Target outcomes remain 18 single-chunk, 17 multi-chunk, 4 generated/unverified, 1 stale. No canonical identities or writes.

### Read-only SearchRuntime scoring bundle composition

The existing live feature join now returns its own ordinal map with the snapshot. A server-owned adapter composes the existing revision authority and feature bundle owners for the existing XGBoost score-source interface, refusing non-read-only calls and mismatched repository/workspace scope. The evidence reader and reviewed projection manifest remain required server inputs and are not enabled by default. Focused runtime, join, bundle and score tests passed 61/61, with a subsequent 12/12 join run after refusal tests. Frontend check passed with 0 errors and 7 existing CSS warnings. No model execution, canonical writes or serving promotion was performed.

Source-qualified score adapter verification (2026-12-19). The read-only score adapter composes the existing source-byte, chunk membership, profile and supplement verifier with the SearchRuntime feature bundle. The adapter checks the independently loaded ordinal-map checksum and workspace and representation identity. Focused source-provider and live-join fixtures passed 25/25, including stale workspace refusal. Frontend check passed with 0 errors and 7 existing CSS warnings. The actor-scoped live evidence reader and reviewed model projection manifest remain unconfigured, so learned serving and production ACE remain unproven. No datastore writes or model execution occurred.

Expanded score-source regression passed 39/39 across four suites, including tampered ordinal-map and representation refusal. The source audit found a pure profile hydrator and canonical EG2 reader, but no established complete actor-scoped live profile/supplement producer. No default serving activation.

Ordinal-map preservation follow-up (2026-12-19). The existing QAS feature materializer accepts and verifies the independently supplied ordinal map, retains representation bindings, and rejects mismatched source, packet, symbol, workspace and representation identities. The read-only score adapter passes the verified map through. Focused regression passed 34/34 across three suites, including a substituted source revision and retained representation binding. Live scoring admission remains unproven.

Graph and ordinal binding follow-up (2026-12-19). The existing QAS materializer preserves independently verified ordinal bindings and accepts optional graph admission with workspace, graph, packet, source, projection and algorithm checks. The server-owned scoring adapter can resolve graph admission for the same map. Missing graph evidence remains unavailable and personalized PageRank still requires its separate receipt. Four focused suites passed 37/37. Frontend check passed with 0 errors and 7 existing CSS warnings. Live graph authority and serving integration remain unproven. No canonical writes or promotion.

Read-only readiness refresh (2026-12-19). HEAD 0f03b757535d55bd57611b253558a1782c305af1. Workspace origin probe observed sha256:7c5a85a1a9917278797e2488aec1b65a32387d8767544613f57332cb199acad2, 32,969 bindings and 85 skipped, dirty. This is an observation and not an admission. EG2 inventory .tmp/review/goal-eg2-inventory-alignment-20261219-final.json SHA-256 e0f5d9d7ba1d06d35e911480f37ab78f391bd69b262cb4aa3ce789baf465a9e0 reports 123,062 stored target rows, 47,306 exact catalog binding matches and 75,756 unmatched or invalid, with 0 ambiguous exact matches. Source bytes and embedding admission were not independently verified by this inventory. Go health is READY_EG2 for the query worker only and codebase_search refuses EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. RTX :18094 refused connection; GPU execution and lease remain unproven. External readback independently verified 852 EG1 points with mean cosine 1 and 12 canonical rows without points, no embedded rows without points, checksum bb7153675c57851886e86e9e7792f95aedd1755cf985117af8e707949d0bd5fe. The PostgreSQL snapshot and Qdrant scroll are not atomic. No promotion or task closure.

Turbo8 source-bound follow-up (2026-12-19). The existing bounded canary now independently checks current full source bytes, normalized chunk spans and exact formatted input digests. Eight of eight pass each check in both collections. Minimum cosine 0.9999576574 and 0.9999733182. The historical workspace stamp remains different and point projection metadata is missing. Both registry mappings have zero matches for the observed workspace. The authenticated Go probe returned HTTP 503 with EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED for the historical scoped workspace. The frozen self-excluded eight-point ranking test reports Recall@5 1.0 in both collections, without full-corpus relevance proof. Go test -count=1 and vet passed; focused Node tests passed 12/12. Review receipt .tmp/review/goal-turbo8-review-boundary-20261219-v1.json SHA-256 a4c45c9742213a04a2424403ade643959cddedec625841ec207d97ef0a4c6c64 binds the canary, plan, probe and ranking artifacts. No workspace admission or scoped write grant was inferred; no database or Qdrant writes occurred. Workspace observation predates these ledger edits and requires fresh sealing before admission.

### Structural chunk canary v2 — diagnostic only

Existing structural selector now descends oversized declarations and reports uncovered non-whitespace ranges. Two files, 23 selected spans, 2 oversized leaves excluded, 12 tokenizer-bound window configurations. Non-whitespace coverage 1,123/3,246 and 5,609/9,553 bytes. No embeddings or relevance labels were produced. Receipt: .tmp/review/goal-ast-bm25-chunk-canary-v2.json SHA-256 8d74e165883d81ce4f38f6ff13a4eefc704d2ca2be6a1122780194fef09d8e8a. Structural unit tests 8/8; no canonical writes or task closure.

### OpenSpec task organization — advisory local projection

Export SHA-256 4b05baff25e39dcbff03cab16f8bf96b9c0261a9488241b6f7a25ddd3ba72301 contains 14,482 tasks. Existing CPU KMeans/E-means produces 24 advisory clusters, 8 unclustered rows. Source readback verified 14,130 task lines; 352 rows from the active convergence ledger have stale source hashes. Exact OBO vocabulary matching produced 9,082 proposed tuples; 7,855 verified rows have no exact domain. Local artifacts are in .tmp/review/openspec-task-clusters-v2/. The :8095 classification canary returned 48 proposals, 24 without an ATLASDOM candidate. BM25 and CPU EG2 canaries ran on 48 and 17 source-verified candidates respectively. Markdown section bindings succeeded for 37/37 canary tasks; sidecar AST returned partial scans and zero syntax nodes for those Markdown files. Live PG18 catalog contains ParadeDB BM25, GIN FTS and HNSW indexes on codebase_chunk_index. No index changes, canonical writes, task closure, deployment, or production admission occurred. Focused Python tests 5/5 and taxonomy tests 14/14 passed. The broader AST sidecar span suite had 7 failures with local Tree-sitter dependencies absent. Source fixes to Python 3.11 sidecar import are local and require an authorized deployment to affect :8095.

### Shared-cohort retrieval and tool inventory diagnostics

BM25 and CPU EG2 scored the same 48 source-verified OpenSpec task candidates for four queries. Diagnostic fusion used the existing RF7 core with duplicate-lane checks. Top-five overlap was 2, 3, 4 and 3 respectively. This is ranking agreement without reviewed relevance labels or production admission. Receipt .tmp/review/openspec-task-clusters-v2/hybrid-canary-v1.json SHA-256 225820ef49fc86a0c8a428662d6c8f09b4dbe33a2f4379bfc6e3b3437a33da56.

Static MCP registry audit found 122 unknown-primary tools, nine with existing secondary layer hints and 113 unresolved. Forty-nine read-only declarations also list write targets and require handler review. No permissions changed. Receipt .tmp/review/mcp-unknown-layer-proposals-v1.json SHA-256 8b33ab2bfef3b7fec29f43fe2cb90f0de9b80f690d10b73e0d50c7647b69781d.

### Read-only convergence recheck — 2026-12-19

PG18 repeatable-read read-only census found 274,428 populated 768D columns, 10,851 nonempty missing, 37 empty missing. Model labels are mixed and do not establish EG2 admission. The inventory audit again found 123,062 EG2 inventory rows, 47,306 exact catalog matches, 75,756 unmatched or invalid. None of the 10,851 missing rows has an exact source binding in that audit. Receipt .tmp/review/goal-parent-atlas-readonly-20261219-v1.json SHA-256 79bca48fdc2a90c51d19a7d61b37a86d489c27e291388dd482e1e8d3b533dc78.

Authenticated Go readback returned 503 EG2_WORKSPACE_BINDING_REQUIRED unscoped and 503 EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED scoped. Health READY_EG2 is query-worker readiness only. GPU status reported busy Ornith and expired generation 111, with less than 200 MiB free. No GPU lifecycle action occurred. External documentation readback matched 852/852 EG1 points, 12 canonical rows without points or embeddings, zero stored point IDs. Receipt checksum bb7153675c57851886e86e9e7792f95aedd1755cf985117af8e707949d0bd5fe.

Shared-task diagnostic hypergraph used 31 proposed facts and 66 entities, excluding 17 tasks without exact domain tuples. Four PPR runs converged and all 20 expanded results have bounded role witnesses. Receipt .tmp/review/openspec-task-clusters-v2/hypergraph-canary-v2.json SHA-256 411925961ef833e8100c9e0cd3aa0e4f3bb92f5dced10ba04c96fc8238614518. No relevance labels or graph admission. Focused Python tests 11 passed. SearchRuntime/ACE fixture tests 12 passed, 1 skipped; enabling the existing live Ornith tokenizer test passed 9/9. This is fixture evidence with a live tokenizer, not production retrieval. Reviewed holdout remains UNREVIEWED_EVAL_SET for 12 held-out rows, with zero labels.

Frozen 6,524-row EG2 PCA/SVD and cluster routing rechecked on CPU. PCA4 Recall@10 0.02266, SVD256 0.87695 against full vectors on the ordinal split. At 128 clusters, 4 probes achieved 0.5910 recall with 215 mean candidates; 16 probes achieved 0.8297 with 830 mean candidates. These measure neighbor agreement, not relevance. See .tmp/review/goal-eg2-pca-svd-recheck-20261219/report.json and .tmp/review/goal-eg2-cluster-routing-recheck-20261219.json. No task closures, canonical writes or promotion.

Additional CPU checks passed five HMM belief/smoothing tests and five RFF tests. The existing online HMM belief update now rejects nonfinite priors and nonfinite or zero-sum transition rows. RFF ran 12 diagnostic cases, receipt .tmp/review/goal-eg2-rff-recheck-20261219.json SHA-256 764d90bd9d9a9081a00e5583d8d90681df024eef1844dd3095036c8acfebd4aa. No learned promotion or training admission.

### 2026-12-19 — EG2 mixed-corpus diagnostic and Turbo8 provenance

The full read-only Turbo8 mapping dry run found 135,287 points in each collection without projection revision, representation revision or FP32 projection-input evidence. The MRL512 transform and parent fields are also missing throughout. PostgreSQL has 27,554 null revisions versus 3,325 per projection. Receipt .tmp/review/goal-turbo8-mapping-dryrun-20261219-v1.json SHA-256 29c5a7256862fb934c2f6ad009237bfa2da33395b426f2e85345f99ad10439b6. No mapping was applied.

A separate CPU Q8 EG2 query/document canary for pgvector HNSW matched one independently verified citation out of four. The mixed read-only SearchRuntime replay assembled 4 document, 1 task and 5 source-byte-verified code candidates. ContextManifest serialization counted 3,212 tokens with the live tokenizer. Receipt .tmp/review/goal-mixed-eg2-ace-20261219-v4.json SHA-256 4e4761e5e6446b07b51404e974940c61a5eb3eb24a2e8d0c4ce8b94d8750cd97. This is diagnostic, with workspace authority NO_OPERATOR_PIN and no production admission. The canary does not qualify the historical EG1 projection or the Turbo8 collections.

Cross-corpus context assembly now permits distinct explicitly named lexical and semantic lanes to reference the same verified parent identity, while rejecting duplicate lane identities and conflicting parent bindings. Focused Vitest passed 21/21; Node codec, BM25 and canary suites passed 12/12. The frontend-wide check was interrupted at approximately 6.3 GB resident memory and did not finish. No canonical writes, service lifecycle changes, task closures or training occurred.

P11 live evidence census (2026-12-19). The read-only repeatable-read census found 1,937 recommendation events, 23 distinct query hashes, all exposed, zero ranked-list IDs and zero outcome receipts. This is insufficient for the 500 real query trace / 200 reviewed label gate. Receipt .tmp/review/goal-parent-atlas-readonly-20261219-v2.json SHA-256 6e94c70e41fdf091637f1592d13e45bf3ad8e6482d481c282778ff2fd430c92a. The existing golden-review validator found 60 queries, 313 blank judgments and zero qualified reviewed labels. Receipt .tmp/review/goal-golden-review-recheck-20261219-v1.json SHA-256 6c52f4242f08a4578bab1dcaf464c1aae5259d34fd0e6435b0857a754e0fd3b4. No task closure or fabricated labels.

Whole-prompt diagnostic follow-up (2026-12-19). The mixed replay now checks source text readback and the existing live-tokenizer prompt selection gate. Seven evidence items were selected at 4,025 tokens, with zero rejected code bodies. Receipt .tmp/review/goal-mixed-eg2-ace-20261219-v5.json SHA-256 94311316c0ac28a7172a509b7072616f0652f3133a6374203eae01816a2bfb85. This is a diagnostic prompt serialization, not production dispatch or an admitted Go hybrid replay.

### 2026-12-19 — Frozen projection and current replay verification

The guarded frozen PostgreSQL documentation dry run verified 852 existing Qdrant points with zero vector delta and no writes. The independent read-only scroll found 852 matching chunks, zero identity issues and cosine mean 1. The 12 later chunks remain outside this legacy EG1 cohort. Receipt .tmp/review/goal-eg1-doc-projection-dryrun-20261219-v1.json SHA-256 70877587e9ee662219d445ec5decc5716fca3b5199477be52869cfd6c5baaa2d. The legacy Ollama write entry point now refuses --write; the frozen PG path remains separate. Ten Node tests passed.

Fresh CPU EG2 query canary .tmp/review/goal-pgvector-hnsw-eg2-canary-20261219-v1.json SHA-256 81ec1c384fa7d9281793fa2c38388287f0312e863f2a3e3af75a0789cf9ae35a bound to the same query in the mixed read-only replay. Receipt .tmp/review/goal-mixed-eg2-ace-20261219-v6.json SHA-256 e8b145fe22ffccd8067333a413d7c412f78233e96b0d831664646ab43771b526 reports a diagnostic mixed context and 4,033 actual whole-prompt tokens. Production admission remains false. The Go health endpoint reports query-worker readiness with code search blocked by EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. :8095 returned a sealed proposal-only ATLASDOM retrieval mapping; four crosswalk tests passed. GPU has about 202 MiB free, :18094 unavailable and lease generation 111 expired. No services changed.

Fresh scratch OpenSpec program rebuild .tmp/review/goal-program-rebuild-20261219-v1.json SHA-256 90b03fb2b948689e62ed122f3404b0f40e6ce76a2d7642da5a66f6fb65773a59 accounts for all 6,239 current open tasks across 1,710 packages and 754 review items, with zero duplicate, missing or foreign assignments and zero scheduler selections. The current input differs from the historical 6,215-task snapshot. No task completion or live promotion is asserted.

Authenticated Go refusal verification (2026-12-19). The existing read-only probe returned HTTP 503 for both requests: EG2_WORKSPACE_BINDING_REQUIRED unscoped and EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED scoped. Receipt .tmp/review/goal-go-binding-probe-20261219-v1.json SHA-256 f68567c88c9f017dde2dfbdab2f3cdcdebb134da09d343ccb2098c30ea2feef7. The semantic workflow focused suite passed 8/8 from the frontend root; the OpenSpec program planner suite passed 26/26. These tests do not establish authenticated production retrieval-to-ACE success. No service or datastore mutation was performed.

2026-12-19 P12 diagnostic UI follow-up. The existing EG2 SOM scratch receipt is validated for dense ordinal uniqueness, 20×20 cell bounds, BMU consistency and occupancy before display. The separate 128-row cohort has 93 occupied cells; receipt SHA-256 f1aeb8bf2aeb723eba51d68cc69e1e0ec9f98af3d34571151946b4b27cb1217e. The dashboard no longer automatically invokes simulated actions on mount or asserts live GPU telemetry. Chromium observed HTTP 200, diagnostics 200, 400 grid cells, zero page errors and zero action requests. Browser receipt .tmp/review/goal-browser-som-20261219-v2.json SHA-256 82a72e1187e23a5b913995812a0dfa652171f91f85c6cda8ec32ccf5db17fbf4. Scoped diagnostic tests passed and native check passed 2199 files. Production retrieval-to-ACE remains unproven.

2026-12-19 P0/P12 follow-up. The Turbo8 read-only registry assessment now checks native dimensions, L2 normalization and artifact/tokenizer digest formats used by the Go registry gate. 13 focused Node tests passed; live audit still rejects both mappings. Receipt .tmp/review/goal-serving-registry-20261220-v2.json SHA-256 bcae2f411176ec6d803cb8ec0e9c1314f5ee7db04871cbac98e713b2140a51b7. Mixed replay now binds verified prompt bodies by namespaced identity to SearchRuntime RRF scores, with graph and quality measurements unavailable. Two binding tests passed. Receipt .tmp/review/goal-mixed-eg2-ace-fused-score-20261219-v3.json SHA-256 f3804a18f10e99a39a6631a927a401fc1070bf42ab9f4796150ffe378d8c7fe8 records 10 bound candidates, 7 selected, 4033 actual prompt tokens. Workspace authority and production hybrid admission remain unproven. No canonical writes or service changes.

2026-12-20 P12 source-span diagnostic: mixed replay reuses the existing raw/CRLF normalization owner, independently verifies descriptors and checks recorded line windows. 15 source-span tests passed. Receipt .tmp/review/goal-mixed-eg2-ace-normalized-spans-20261220-v2.json SHA-256 55485c9eb921ddc0f4be39dc616835bd8acba8e1dc56a35cdf40abbd1c5ca2ec records 5 code spans, 7 selected items and 3,973 live-tokenizer tokens. Production admission remains false; no datastore writes.

2026-12-20 P12 diagnostic: tokenizer-selected mixed evidence now has a separate ContextManifest V2 bound to original fusion ordinals, ordered keys and selected source revisions. Eight cross-corpus tests passed. Live selected manifest plus evidence measured 3,413 tokens. Receipt .tmp/review/goal-mixed-selected-manifest-20261220-v2.json SHA-256 84d4abc9d4038314b7e63b4e4b085c8352c1f36a7b1b631fdd96a2d954f2a48c. Workspace and production admission remain unproven; no datastore writes.

P12 selected-manifest follow-up: cross-corpus subset and order checks passed 8/8; native check passed 2,199 files. Selected manifest plus evidence measured 3,413 tokens. Receipt .tmp/review/goal-mixed-selected-manifest-20261220-v2.json SHA-256 84d4abc9d4038314b7e63b4e4b085c8352c1f36a7b1b631fdd96a2d954f2a48c. This is diagnostic; production admission remains false.

2026-12-20 P12: mixed replay now builds the existing manifest-bound PromptPlan. Live replay exposed repeated evidence refs across chunks; the cross-corpus manifest now deduplicates them in stable order. 12/12 focused tests passed. Selected prompt measured 3,337 tokens. Receipt .tmp/review/goal-mixed-prompt-plan-20261220-v3.json SHA-256 ee6a9062f751ab9202b1389d3f6450902de99c763032ec677c6744253cbda5ce. Runtime-props identity is diagnostic, tokenizer artifact attestation and production admission remain unproven. No datastore writes.

2026-12-20 P9/P12 diagnostic: the mixed replay binds CPU lexical 13D rows by canonical candidate, source and workspace revision and verifies the existing ordered feature schema digest. Node binding tests 2/2 and Python projection tests 5/5 passed. Live read-only receipt .tmp/review/goal-mixed-13d-20261220-v3.json SHA-256 b0e67b2f7013933969ff31039d8bd59c361ac77cae420ad4a7eed0f4417ede87 records five rows with four available features each. Dense, graph and other missing features remain masked. No learned ranker admission, production replay or datastore writes.

2026-12-20 P12 structural follow-up: the live mixed replay observed seven overlapping clean SQL syntax spans for one of five code candidates. Three SQL sources returned recovered syntax and one JSON source is unsupported. A UTF-8 BOM was preserved for exact source-revision correlation. Structural observations remain unadmitted and do not establish symbols or depth scores. Four Node binding tests passed and native check passed 2,199 files. Receipt .tmp/review/goal-mixed-ast-13d-20261220-v10.json SHA-256 c68bc696438cc6e55445af0a8490edb72cfdfda79afcd9b9179191b0b17fd4c1. Selected prompt measured 3,337 tokens. Production admission and writes remain false.

2026-12-20 P10/P12 diagnostic: existing CPU HMM receives the mixed replay's candidate count with authorization and workspace validity unproven. It returned STALE_SOURCE and an advisory refresh recommendation; executionAuthorized remains false. Eight Python tests passed. Receipt .tmp/review/goal-mixed-hmm-20261220-v1.json SHA-256 7bcba59cb67952b6866cc78a53c6f070424a06948b7a56892ea255536820ec0f. Prompt remains 3,337 tokens. No execution, training or datastore writes.

P10/P12 follow-up: the existing Atlas FSM policy independently returns RECOVER with mutation disabled for the unproven workspace. Receipt .tmp/review/goal-mixed-fsm-20261220-v2.json SHA-256 47ee17f59527e18e621928bc0962fd7d8532a7488914f81af6230cf8172efd41. The first tokenizer attempt encountered ECONNRESET; the retry succeeded. Production remains unproven.

P9/P12 follow-up: the mixed diagnostic records the existing prefill DAG receipt for fusion, lexical features, state policy, diagnostic context and prompt planning. It is BLOCKED_LINEAGE. Feature coverage is 4/13 (30.8%) with zero complete rows, below the 80% challenger gate. Receipt .tmp/review/goal-mixed-dag-20261220-v2.json SHA-256 7e7362813dfbc073f933e28ae10110a8c8e57fa2fd351e0eeaeecad35c4891d9. Five Node tests passed. No learned scoring or production promotion.

The DAG receipt now independently verifies its checksum and duplicate node identities; focused Vitest passed 9/9 from the frontend directory and native check passed 2,199 files. The fresh read-only registry audit .tmp/review/goal-serving-registry-20261220-v3.json SHA-256 cedf55279084364901db2a1ae451615e14073dc54da0c5819cedde066d92391 rejects both mappings with eight missing fields. Authenticated :8100 code search returned HTTP 503 / EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. :8094 is healthy, :18094 refused connection. Workspace admission remains unproven. No service or datastore changes.

P11 readback: 1,937 events, 23 distinct query hashes, zero ranked-list IDs and zero outcome receipts. Golden review has 60 queries and 313 blank judgments with missing revision bindings. The 500-trace and 200-reviewed-label gates remain open. Receipts .tmp/review/goal-parent-atlas-readonly-20261220-v3.json SHA-256 561e9174fdc10ac3b1ed2723de59bcd1d051d3302ab233322b03b16425117f35 and .tmp/review/goal-golden-review-20261220-v2.json SHA-256 be65a88c6f1d4c11b99433903c86b297e703f3f8c9e5f16.

2026-12-20 P10/P12 and P2 diagnostic follow-up. The existing Viterbi decoder now accepts explicit fitted start and transition probabilities, checked against exhaustive paths. 26 focused Python tests passed. Mixed read-only replay remains BLOCKED_LINEAGE, 4/13 features, FSM RECOVER with mutation disabled, 3337 tokenizer-counted tokens. Receipt .tmp/review/goal-mixed-hmm-symbol-v3-20261220.json SHA-256 5aad4b2f2d901242a91cea6e22f611b21e0532059d1264fe421e5584f08acb13. First tokenizer attempt reset; retry passed.
Fresh bounded Turbo8 readback: 8/8 source-byte matches per collection, 0 exact FP32 vector digests and 0 admitted. Maximum absolute error 0.0011281 (768D), 0.0011613 (512D). Workspace and projection metadata remain missing. Receipt .tmp/review/goal-source-bound-turbo8-numeric-20261220-v2.json SHA-256 4cd2c9f49de8d0b8e0edd4e0de5c18f08a5b7dd2e386e2da61036f590fa8d8a8. Fifteen scoped Node tests passed. No registry or datastore writes.

2026-12-20 P9/P10/P12 follow-up: mixed replay now resolves exact query identifiers through active symbol versions, proven packet/chunk lineage, workspace bindings and source-byte declaration spans. Ambiguous matches remain masked. Nine Node and 17 Python tests passed. Receipt .tmp/review/goal-mixed-symbol-join-20261220-v6.json SHA-256 b284a67b3d6fa69873d9f9c1a6b5d19d7f13eecfbc0ad9ee351e72d25c8ba7e2. The pgvector HNSW cohort yielded no qualified symbol feature, 4/13 coverage, and 3337 tokenizer-counted tokens. The HMM supports independent cognitive and execution-policy observations. Frontend :5173 initially returned HTTP 200 and ACE health reported semantic timeout; subsequent probes returned ECONNRESET then ECONNREFUSED. Authenticated frontend replay remains unproven. No service restart, datastore writes or promotion.


### 2026-12-20 — bounded ranking and replay evidence

- Frozen fixture ranking receipt: .tmp/review/goal-frozen-ranking-metrics-20261220-v1.json, SHA-256 aca6bea2dc1af0c8e716f50e7aa5d85309cc198488e79f5eff3739f79d3abeb5. Ten answer queries and one no-answer query. Lexical MRR@5 0.95, structural MRR@5 0.55; exact-symbol stratum 0.9167 for both. Labels are manual fixture expectations and lack reviewed human relevance.
- Brier/ECE cognitive HMM calibration evaluation and structural observation tests passed. Mixed replay v8 (.tmp/review/goal-mixed-depth-20261220-v8.json, SHA-256 4fb0c2709192ded5a228cfa3bc69ad7ba9b0f76b3ea5a6ad8865597e3e86b5fb) reports unavailable tokenizer and incomplete feature coverage. No token-budget proof or live admission is claimed.
- Live serving projection, independent source-qualified replay, reviewed labels and frontend availability remain open. No task checkboxes changed.


### 2026-12-20 — procedural outcome estimate

- Extended the existing temporal action recommendation owner with exact execution-key, proven revision, checksum, deduplication and pre-decision cutoff checks. The bounded Beta(1,1) estimate is observational; no history returns null. Existing action feature row receives the estimate.
- Wired the Svelte temporal alternative boundary through the existing package selector using the concrete candidate descriptors. Failed keys remain excluded and no tool is dispatched.
- Scoped package Vitest: 4 files / 20 tests passed. Svelte boundary: 1 file / 4 tests passed. Package TypeScript noEmit passed. Commands used node node_modules/vitest/vitest.mjs run --dir packages/parent-atlas/src/core temporal-action-recommendation-runtime.spec.ts temporal-action-alternative-runtime.spec.ts temporal-recommendation-feature-runtime.spec.ts temporal-recommendation-history-runtime.spec.ts --reporter=dot; boundary test used --dir sveltekit-frontend/src/lib/server/atlas/temporal.
- CREATED/WIRED and fixture-tested. Live independent outcome receipts, reviewed sequence sufficiency, GPU profiling and production retrieval-to-ACE remain unproven. No task closed.


### 2026-12-20 — prefix token and runtime identity checks

- Extended existing prefill identity and artifact contracts with exact token-prefix comparison, runtime KV layout/precision/RoPE and authorization-scope checks. Comparison returns a descriptor checksum and common-token count. No KV state is stored or claimed resident.
- Frontend Vitest from sveltekit-frontend with its Vite configuration: 4 files / 37 tests passed, including token drift, runtime and scope mismatch and tampered artifacts. Root-config attempts failed to resolve Svelte aliases; the frontend-config run passed.
- Real tokenizer/runtime telemetry and live KV reuse remain unproven for this change. No GPU lifecycle or task status changes.


### 2026-12-20 — grounded evidence verification

- Added independent source-byte, UTF-8 span, digest, workspace, task and evidence-card checks to the existing Python grounded fact contract, shared by the Pydantic adapter. Fixture tests reject substituted bytes, stale scope and altered span digests. Byte offsets tested with multibyte UTF-8.
- Removed the external hypergraph compatibility fallback that computed a missing expected capture digest from supplied bytes. Missing capture digest now refuses the proposal.
- Python scoped suite: 39 passed, 1 deselected, 12 subtests passed with PYTHONPATH=python and exclusion of real_oak_fixture_binds_subject_object_and_relationship. Full run reported 40 passed but emitted a native Windows torch access-violation diagnostic during the optional real OAK import; live OAK proof remains unverified.
- Added procedural descriptor validity-time enforcement; package focused tests 13 passed and TypeScript noEmit passed.
- Source SHA256: atlas_grounded_nlp_fact_v1.py 0dcacda58620961c4f75919dbff331c5b80adc7511fc71f3ee0732bdeaaa171c; atlas_external_doc_hypergraph.py cf9b6c0605cedf664918d7e4e06857eb0ed339627fd742d1c202fbf1ae3ac59a.
- Health readback: :8100 missing MRL512 projection binding, :8094 CPU healthy, :5173 and :18094 refused. Live ACE replay remains unproven. No task closures.


### 2026-12-20 — GEPA split integrity

- Existing frozen corpus builder now groups identical captured source bytes across aliases. The independent frozen-view validator also rejects identical chunk text across partitions and checks source-content digest shape. This protects train/validation/held-out boundaries.
- Python 3.13 reports DSPy 3.5.0 and GEPA 0.1.4. Scoped pytest for test_gepa_frozen_corpus_adapter_v1.py, test_atlas_oak_gepa_alignment_v1.py and test_frozen_learning_views_v1.py passed 33 tests. Fixture SIMBA DummyLM execution is included; live GEPA optimization and checkpoint resumption remain unproven.

2026-12-19 P0 read-only registry fence audit: .tmp/review/eg2-serving-fenced-audit-20261219-011915.json SHA-256 ad8af1cc2c0db19356b86f4ded9c44e8048cd4f0d89b3cd8bf71e0d6ede02441. PostgreSQL read_only=on; one mapping per collection at requested workspace, zero qualified. Missing projectionRevision, representationRevision, embeddingModelId, embeddingModelRevision, mrlTransformRevision, mrlParentRepresentationId, projectionInputOwner, projectionInputPrecision. Registry metadata cannot attest historical point generation. Node assessment tests 6/6 passed. No datastore writes or admission.

2026-12-19 ACP cancellation follow-up: the ACP batch adapter now forwards its AbortSignal to the executor and checks cancellation around authorization. Scoped executor and ACP tests passed 11/11, including timeout propagation. The current ACP dispatch remains a mock; live MCP transport cancellation still requires its own readback. No service lifecycle or datastore changes.

2026-12-19 TRACE embedding boundary: removed raw-vector Valkey reads/writes in the MCP helper. Unscoped search.hybrid now returns lexical results with explicit EG2_WORKSPACE_AND_PROJECTION_ADMISSION_REQUIRED for the semantic lane. Other legacy callers still need qualified workspace/representation routing. Focused TRACE registration and embedding tests passed 10/10; these are source-bound tests, and live MCP/EG2 admission remains unverified. No datastore writes or service changes.

2026-12-19 P11 evaluator correction: independently labeled no-answer queries are now accepted and excluded from retrieval quality averages while retaining latency and memory measurements. Conflicting labels are rejected. Abstention calibration remains a separate labeled evaluation. Tournament and columnar tests passed 23/23; live 500-trace and 200-label gates remain open.

P11 tournament now accepts checksum-verified columnar feature evidence per fighter, reports minimum observed coverage, and excludes explicitly designated challengers below 80% from winner selection. Missing evidence is ineligible; stale workspace is rejected. Focused tests 24/24 passed. Query-to-snapshot provenance and 500 real traces / 200 independently reviewed labels remain unproven; no production promotion.

P11 paired bootstrap now excludes independently labeled no-answer queries from nDCG intervals and reports their count; all-no-answer cohorts fail explicitly. Tournament regression 18/18 passed.

### P11 query-bound challenger evidence — 2026-12-20

- Challenger eligibility now requires a checksum-verified feature snapshot for each fighter/query, matching the query fingerprint, workspace and returned candidate IDs. The lexical baseline remains fixed and promotion remains blocked.
- Query and lexical fingerprints are verified before feature joining. Tampered evidence, missing query coverage and swapped query bindings have regression tests.
- Four focused Vitest files passed 28/28. Frontend native check passed 2,199 files with zero errors or warnings. These are fixture/source checks; live admission and reviewed-label gates remain open.

### P12 diagnostic display freshness — 2026-12-20

- Existing admin diagnostic reader now prefers the normalized-span v2 mixed replay, falling back to the historical v6 report only when the new artifact is absent. Invalid new reports fail closed.
- Local reader returned DIAGNOSTIC_ONLY, 15 retrieved code candidates, 8 lineage qualified, 5 byte verified, workspace UNPROVEN, 3,973 tokenizer-counted tokens. Report SHA-256 55485c9eb921ddc0f4be39dc616835bd8acba8e1dc56a35cdf40abbd1c5ca2ec.
- Diagnostic reader regression passed 1/1. Browser interaction and production replay remain unverified.

### OpenSpec taxonomy active-cluster correction — 2026-12-20

- Actual organizer had mixed reserved/active indices and initialized basis dimensions 1..9 in a 0..8 array. The shared clustering helper now excludes zero signatures, checks finite score widths and scatters labels by original ordinal. Fitted centers can move.
- Frozen export: 14,482 unique tasks, 7,959 unclassified, 6,523 active, nine reachable clusters. E-means converged in 18 iterations. Node 3/3 and NumPy basis parity 1/1 passed. OKF concept schema 9/9 passed. NDJSON repeat SHA-256 152bc49012918577eff3120c58af1b1e1a662ea2e035228e4296ba24eeadf8a6.
- Review outputs live in .tmp/review/openspec-taxonomy-v2/. The 128-task sidecar input is staged 64/32/32 without invoking :8095. Semantic and structural lanes remain unavailable per task.
- Read-only mixed replay .tmp/review/goal-mixed-taxonomy-20261220-v2.json bound 87 current cards to proposed taxonomy; one nominated task joined em:06. No taxonomy vote or promotion was added. Rank coverage remains 4/13, ineligible. Tokenizer measured 3,878 tokens on this run. Production admission remains false.

P6 follow-up. Existing TF-IDF/SVD64 task clustering is now independently checksum-bound to the same 14,482 task identities in the read-only mixed replay. The nominated S512-11 card joins domain em:06 and text cluster 19 (cosine 0.5509). These are advisory representations, with no extra fusion vote. Receipt .tmp/review/goal-mixed-taxonomy-20261220-v3.json SHA-256 9c6a0f2c540c8e8940572406efc4e2d8c4d7a3bf1be298ab58646c16a005f0d8. Node regression 4/4 passed. This run's tokenizer was unavailable, so its prompt budget remains unproven. The prior v2 run measured 3,878 tokens.

P6 structural follow-up. The existing bounded AST canary is checksum and source-revision bound alongside domain and text clustering. Unobserved tasks retain null structural evidence; recovered syntax and Markdown sections do not establish symbols. Replay v4 .tmp/review/goal-mixed-taxonomy-20261220-v4.json SHA-256 78c512f7b30e66c2b27a687a26256306784c814560fb028f178036436a68b610. Five Node tests passed. The nominated S512-11 has no structural canary binding. No production promotion.

### P3/P6 bounded query graph replay — 2026-12-20

- Existing role-incidence/PPR evaluator now accepts bounded query-specific task seeds from the read-only mixed replay. Frozen source-qualified neighbors remain proposal-only. No graph vote or canonical mutation was added.
- Replay `.tmp/review/goal-mixed-query-graph-20261220-v3.json` SHA-256 `861cdd6f26eb73368a7d527e42a762c97914af312cd1ce3f42265feab37bcc90` used 4 verified docs, 1 task, and 5 role-preserving two-hop expansions. The selected prompt measured 3,337 tokens. Expansion is diagnostic and has not been admitted to production ranking.
- Scoped tests passed 4/4 Node and 7/7 Python. The first Python invocation lacked `PYTHONPATH`; the corrected invocation passed. Rank coverage remains 4/13, below the 0.8 gate. Workspace authority and semantic serving admission remain unproven.

P3/P6 source-current graph follow-up. Restrict query graph expansion to currently verified task cards before building the diagnostic incidence snapshot. Replay `.tmp/review/goal-mixed-query-graph-20261220-v5.json` SHA-256 `daf6c56996f7e3ebd6792bfb85ef18e4c1e0509a84e8728ebcdfd0641f5d6e27` reports 5 current two-hop witnesses, 0 historical-only, converged PPR, 3,337 selected-prompt tokens. Earlier v4 had 0 current and 5 historical-only, so those results were excluded. Graph evidence remains proposal-only; learned ranking and production admission remain blocked.

### 2026-12-20 — corrected task taxonomy export

- Published the three proposal exports after two byte-identical runs. NDJSON SHA-256 `87f4b08eef57634386b89e6c584c1d441c01b7eb29195c9db836f4295741b21a`; manifest `9386a3d029e2c2d2a06bb06b35e67e78ee63c207363ab5038830436ed709bd10`; report `de5a77b86baa52353864c9b8caa961ccca2d3fd713ceae89c399b44e5ed49850`. Previous files archived in `.tmp/review/openspec-taxonomy-before-v5/`.
- NumPy independently recomputed final-center cosine, penalty and adjusted score; Arrow parity passed for 14,482 rows, 7,959 unclassified and 6,523 active. Node regression tests passed 8/8. Graph-only fixed basis is em:07 at 1.0; learned centers may move.
- Exact source bytes verified for 14,130 blocks; 352 stale rows remain blocked. The 128-task canary is staged 64/32/32 with 5 blocked source entries. No sidecar request, training, canonical write or production promotion occurred. Existing historical semantic/structural receipts require rebinding to the new export revision before reuse.

### 2026-12-20 — final-centroid score and task-block export correction

- Published corrected proposal exports. NDJSON SHA-256 `87f4b08eef57634386b89e6c584c1d441c01b7eb29195c9db836f4295741b21a` (v7 staged output), YAML `49886806d4c3869d6b76454497450ddefbfae09d18505e87e7cb5d38ac8432b2`, report `095936b3c7e5c61e1a2eabb592881d5838628db768e03164dfe569b48642e670`. Earlier versions archived in `.tmp/review/openspec-taxonomy-before-v7/`.
- NumPy independently checked every active final centroid cosine, penalty and adjusted score; Arrow round-trip passed. 14,482 unique tasks, 7,959 unclassified, 6,523 active; 14,130 source blocks verified, 352 stale. Fixed basis and learned scores are separate. Eight Node tests passed, 9 concept schemas validated, two full runs byte-identical.
- Published-revision read-only mixed replay `.tmp/review/goal-mixed-taxonomy-published-20261220.json` bound 87 cards and 5 current graph witnesses. Rank coverage 4/13 remains below gate. Whole-prompt tokenizer unavailable on this run; serialized manifest alone measured 3,065 tokens. No production admission or sidecar invocation.

- Follow-up published v8 NDJSON `87e9def2cfe9930ee29b32fae2c1783fa37462e7bece7a7c83dc72baed57b33c`, report `efd526710a9d40538a20e0a45856777d14da0d4b26cb87d9dd507cdc7016ec44`. Source-bound lexical mentions are proposals. Read-only replay `.tmp/review/goal-mixed-taxonomy-v8-20261220.json` SHA-256 `0d0db3ef5b2b39cf834babef7cf294df863bfd9b5debb5ca59f13880d2d4c0a` bound centroid summaries, lexical mentions and five current graph witnesses. Selected prompt passed tokenizer budget; learned ranking remains ineligible at 4/13 coverage. Domain array receipt in `.tmp/review/openspec-taxonomy-v8/domain-array-receipt-v1.json` binds Arrow checksums and ordinal map. No sidecar invocation or production admission.

- Frozen ranking diagnostic `.tmp/review/goal-frozen-paired-ranking-20261220-v2.json` SHA-256 `f34a861a3c41cc5fd30a8b10ae58c440b1f5ef30dfc76e70bd9750867cf27fb2` reports seven answer queries, structural minus BM25 nDCG@5 delta −0.4724 with paired bootstrap interval [−0.8113, −0.1429]. Labels are fixture expectations. The topology route reads checksum-pinned diagnostic artifacts for the graph witnesses, lane timings, scree and 20×20 SOM. Memory remains unmeasured and authenticated browser replay unproven.
- Read-only P11 evidence census `.tmp/review/goal-evidence-census-20261220-v2.json` SHA-256 `8f5d6cc33c1bde3abd695914ea7b27a0cd563c3c99540c6e86387f1d50c0ad45` found 11 log rows, 7 distinct hashes, 0 representation-bound rows and 0 declared review pairs. Independently authenticated reviews remain unverified. Targets remain 500 real traces and 200 verified labels.
- Explicit nDCG@10 receipt `.tmp/review/goal-frozen-paired-ranking-20261220-v3.json` SHA-256 `0d2c589e57fbe7f2fcb682ac41acedd702af62fd9836b285487b3cdef672204e` preserves the same delta and interval on this seven-candidate fixture. The topology view uses this receipt.
- P1/P2 local EG2 tokenizer receipt `.tmp/review/goal-chunk-eg2-tokens-20261220-v5.json` SHA-256 `0b5dad3615a642d4b5c9d71051823702011eb8d2b1e4451ecd114f4329473b2c` measures 15 variants with tokenizer `4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4`, matching the current CPU worker. The 12 model-token windows include recipe overhead when enforcing limits. BM25 receipt `.tmp/review/goal-eg2-window-bm25-20261220-v4.json` SHA-256 `bb6958b4fa789856c966fa32fa131b9cd93799ecd368508ee7c3df8634ae33e5` compares 13 baseline/window variants. All score 0.9885 nDCG@10 on seven fixture answer queries. This small corpus cannot establish a winning window.
- PostgreSQL 18.4 read-only repeatable-read FTS/ParadeDB comparison `.tmp/review/goal-pgsearch-bm25-20261220-v1.json` SHA-256 `49c88acc75e57f200e456d5810680efd79935731d74bdc266d262d2e0195c4e4` ran eight queries. Single-trial timings and overlap are descriptive, with no relevance labels or controlled cache order.
- Fresh mixed replay `.tmp/review/goal-mixed-current-20261220-v1.json` SHA-256 `b751a66ad5480492e00f13da63a40431f862ecf48dac4330127e5d853e650341` ran read-only from the repository root. Five local source byte matches, four documents and one task reached the diagnostic context. Workspace authority returned NO_OPERATOR_PIN, rank coverage was 4/13, and whole-prompt tokenization failed. The DAG remains BLOCKED_LINEAGE. No production replay is claimed.

## Taxonomy reconciliation and 128-task NLP canary checkpoint (2026-12-19)

Scope: read-only. No DB, Qdrant, graph or canonical writes; no training, commits, service restarts or task closures. Receipts: `.tmp/review/openspec-taxonomy-versioned-20261219/` and `.tmp/review/nlp-canary-20261219/`.

| Item | Result |
|---|---|
| Frozen export (unchanged) | `docs/reports/openspec-all-tasks-export-v1.ndjson`, sha256 `4b05baff25e39dcbff03cab16f8bf96b9c0261a9488241b6f7a25ddd3ba72301`, 14,482 rows |
| Versioned candidate export | `candidate-export-v1.ndjson`, sha256 `93819d14c1eb730c39c4cc7de8dcbb01f8859dd8d1def6703891be3b7a8bd9c3`, 14,482 rows, 114 root task files |
| Task IDs | 0 added, 0 removed, 0 text changed, 0 status changed |
| Source bytes | 14,482 / 14,482 SOURCE_BYTES_VERIFIED against current bytes |
| Revision crosswalk | 14,130 unchanged; 240 BLOCK_EQUIVALENT (rebind proposal only); 112 BLOCK_CHANGED (new sub-bullets under existing tasks) |
| 7,959 vs 6,523 | Exact: rows with empty vs non-empty `proposedDomains`; 0 unclustered |
| 14,499 / 14,483 | Historical, unverified. 14,499 is a workboard snapshot from 2026-12-18 18:52; not reproduced in the current root scope. 14,483 not reproduced. No tasks fabricated |
| NLP canary | 128 unique tasks (64 unclassified, 32 proposed, 16 rebind candidates diagnostic-only, 16 multi-domain hard negatives); `/classify` 128/128, `/analyze` passes structural/lexical/linguistic; p50 17 ms, p95 38 ms; writesPerformed false |
| Canary admission | ADMITTED 103, BELOW_CONFIDENCE 24, UNMAPPED 1; trained challenger NOT_REQUESTED (no domain checkpoint present) |
| Agreement | 33 of 58 tasks with an existing proposal match the rule domain (57%) |

Limits and caveats:
- The 17-row historical gap is not reproducible from this repo. The 14,499 origin is the 2026-12-18 workboard snapshot, which is older than the export.
- `openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md` is being edited by another session. Its hash changed during this run (`2cdd01e3…` → `99c9da52…`). Every artifact above is bound to `99c9da52…`. Re-run the build before citing anything newer.
- The sidecar's entity output uses spaCy NER labels (for example `ORG`), not the 10 requested task entity types. Those types remain not extracted. The canary summary counted 393 entities under an empty `kind` key, so entity counts by label were not recorded.
- The rule classifier emits `testing`, `model_runtime` and `documentation`, which are outside the 9-domain OpenSpec vocabulary. This vocabulary mismatch is open.

Owners found (not run as writers):
- Rule classifier: `python/atlas_nlp_classification_helper_v1.py` (`classify_request`); sidecar `/classify` in `python/miniforge_nlp_sidecar.py`.
- Trained challenger (shadow only): `_classify_domain_pass` (EG2 ONNX checkpoint `/models/domain-classifier/eg2-onnx-checkpoint.joblib`, or `checkpoint.joblib`). Neither checkpoint is present in `/health`.
- NB + LR offline trainer: `python/train_domain_classifier.py`; also `python/atlas_graph_runtime/unknown_path_nb_logreg_classifier_v1.py` and `python/atlas_symbol_nb_lane_v1.py`.
- GraphSAGE: `python/atlas_graph_runtime/gnn04_graphsage_challenger_v1.py` and `real_graph_sage_fusion_v3.py`.
- PPR: `python/atlas_compute/cugraph_ppr.py` and `python/atlas_graph_runtime/tree_node_ppr_hmm_multihead_ranker_v1.py`.

Not performed (needs separate authorization): P2 graph repair, P3 13D alignment and P4 numerical substrate. Owner search only; the canonical 13D ABI path is not confirmed yet. Next authorization needed: adopt or retire the 112 BLOCK_CHANGED rows, resolve the 9-domain vs rule-vocabulary mismatch, and agree who owns the concurrent edits to the ml-graph tasks file.

## Query-graph gate replay, CPU stdin mode (2026-12-19) — FAIL

| Item | Result |
|---|---|
| Command | `.venv/Scripts/python.exe scripts/atlas/evaluate-openspec-task-hypergraph-canary-v1.py --query-seeds-stdin` (per query, CPU, stdout only) |
| Queries | 4 of 4 converged; 5 seeds each; 5 witnessed top-5 each (20/20); paths capped at 512 on every query |
| Scratch receipt | `C:/Users/james/AppData/Local/Temp/claude/s/926890321771/scratchpad/query-graph-replay-receipt.json`, self-checksum `d638e9ded91838348d36fc672df7c1b2df3c1097998ca6721446fd717a63b3cf` |
| Rank coverage | Unchanged at 4/13 (0.308) against the 0.8 gate. This evaluator does not compute it; the mixed replay's `assessReadonlyRankCoverageV1` does. |
| Gate | FAIL. LangGraph loop not started. |
| Remaining blockers | EG2 features need a bound canary for repo-file chunks; `obo_overlap`, `ppr_score`, `tree_graphsage_cos` need candidate-level domain/edge inputs; `explicit_symbol_hit` is null for non-symbol queries; `ast_depth_norm` blocked by SQL/JSON source types. |
| Caveat | Stdin mode builds a different snapshot from the default run; not comparable to the 2026-12-18 receipt `hypergraph-canary-v2.json`. |
- P2/P9 CPU diagnostic replay `.tmp/review/goal-mixed-code-eg2-20261220-v2.json` SHA-256 `6573300a169c5d59dddf1d261061b46e1fa6ecd96b422c313fbbc3c6d34c851e` bound five exact source spans to the pinned CPU EG2 artifact and tokenizer. Independently normalized 768/512/256/128 prefix cosines raised diagnostic feature coverage to 63.08% (41/65). The 80% gate remains closed, no reviewed ranker was executed, and the DAG remains `BLOCKED_LINEAGE`. The 3,878-token selected prompt passed the diagnostic budget; workspace authority remains `NO_OPERATOR_PIN`. These transient vectors and prefix scores do not establish canonical projection or serving admission. Node 6/6 and Python 12/12 tests passed.
- P3/P9 read-only OBO replay `.tmp/review/goal-mixed-obo-20261220-v2.json` SHA-256 `2df94fc77fc952b99b9c940890442da68591e371cd761cec624bb7639ae30141` bound the codebase and domain OBO snapshots. Query terms `ATLASALG:hnsw` and `ATLASTECH:pgvector` matched source spans for five candidates; diagnostic coverage reached 46/65 (70.77%). The revision-matched hyperedge probe `.tmp/review/goal-mixed-graph-probe-20261220-v1.json` SHA-256 `f2e409b294d52bc66f85470790effe6a42868b78ba12c83cf87037155acf4489` found zero matching edges. The separate source-only GraphSAGE/PPR probe `.tmp/review/goal-source-tree-rank-20261220-v3.json` SHA-256 `6f6b6270cdbe02df41e195b03d5b6631a4749ee45daaf6f11aa7a0cbaf3f95dd` exercised 25 nodes and 11 resolved parser edges, with one exact seed. Its single-source maxima are diagnostic and do not establish cross-candidate graph relevance. The mixed replay remains below the 80% gate and `BLOCKED_LINEAGE`. Python 15/15 and structural Node 4/4 tests passed.

## Pinned EG2 and ontology replay (2026-12-19) — still FAIL

- Coverage 46/65 = 0.708 (from 0.308). EG2 4 features 5/5 via pinned CPU worker; obo_overlap 5/5. Receipt `.tmp/review/goal-mixed-eg2-pinned-20261219-v1.json` SHA-256 `ae381874a3867babfbc1d3ee82c8f27b7d1b0a3f81eff64c7804677a90b23c6d`.
- Gate 0.8 not met; graph features (`tree_graphsage_cos`, `ppr_score`) still 0/5; `rankEligibility.eligible` remains hard-coded false. LangGraph not started.
- P10/P12 read-only execution `.tmp/review/goal-mixed-dag-exec-20261220-v2.json` SHA-256 `a296211dbfd34696fbabb6eb4b01614c2890bd7150b4af7dd34f9c4f1613503d` ran five existing DAG nodes with artifact, feature, policy, manifest and prompt lineage checks. All five returned OK. This verifies diagnostic stage validation, not a production execution. Rank coverage remains 46/65 and the authoritative workspace pin is absent. Focused frontend tests passed 31/31; an earlier root-level invocation also collected archived snapshots and failed 24 unrelated suites on missing generated Svelte configs. The scoped invocation excluded those copies. Parser edge IDs now resolve through upstream node/chunk/symbol identities; ambiguous IDs are excluded. The source-only structural probe excludes self seeds from candidate scores.
- P9/P12 diagnostic fallback replay `.tmp/review/goal-mixed-rank-fallback-20261220-v1.json` SHA-256 `f28d0160fab4c90f1b29e2922e6fa73c9f77a4e3e77c8f5d3874c2edd4ece988` exercised the canonical retrieval-order fallback on ten source-bound candidates. Identity and order were preserved; no learned scores were used. Four DAG stages passed. Feature coverage was 40% against the 80% gate, workspace authority remained `NO_OPERATOR_PIN`, and whole-prompt tokenization failed (`fetch failed`). A separate serialized manifest measured 3,065 tokens. This is diagnostic evidence only. The scoped reranker fallback tests passed 4/4 (22 skipped).
- P3/P5/P10 CPU cluster-to-recommendation replay `.tmp/review/goal-mixed-cluster-obo-hmm-20261220-v3.json` SHA-256 `41c10a3c130ec763e1109613658473265bdc0d80a8811b6b95285846095695b3` retained separate domain KMeans/E-means and TF-IDF/SVD text cluster observations. The bounded query produced five graph-witness recommendations, one cluster nomination and eleven deduplicated OBO-domain classification proposals. The HMM recommended `VERIFY_GRANT_OR_STOP`; all proposals remain non-authoritative. Scoped Node tests passed 10/10 and CPU clustering/HMM/OBO tests passed 24/24. No canonical writes or production promotion occurred.

- P12 admin diagnostics validate and display graph, cluster and OBO proposal counts and the HMM action. Independent file readback matched the v3 receipt checksum. Scoped diagnostic test passed 1/1; npm run check passed with 0 errors and 7 existing unused CSS warnings in the analysis-center page. Browser rendering and production admission remain unverified for this update.

- P11/P12 diagnostic trace replay .tmp/review/goal-mixed-trace-20261220-v1.json SHA-256 7ae223d5ee2df5c38ab83f36ecca824a92c46ab1e0e90303e359eaeaebcf1462 captures a verified query fingerprint, fusion and fallback checksums, ordered candidates and measured fusion latency. The diagnostic readback rejects tampered traces and displays the measured latency. This is one diagnostic execution, excluded from the 500 production-trace and 200 independently reviewed-label gates. Scoped readback test passed 1/1.

### 2026-12-20 — Qualified BM25 lineage boundary

- Read-only audit `.tmp/review/goal-qualified-bm25-scope-20261220-v2.json` SHA-256 `e8186b98cf4821534c5a8fd8de8acd82d1b1b5b4b463348ad1aa5a9c7831fb74`: 8/8 source bindings and exact memberships, 0/8 chunk workspace matches and 0/8 requested-workspace packet memberships. A bounded current-workspace join returned zero eligible rows.
- Deployed probe `.tmp/review/goal-go-bm25-20261220-v3.json` returned legacy PG_TS_RANK_CD and failed qualification. Local qualified Go handler returned no qualified rows. Focused response test 1/1 passed; Go scoped unit tests passed; opt-in live test failed because no qualified results were returned.
- Current source binding does not authorize restamping historical chunks or packets. A revision-qualified lineage reconciliation and authorized deployment remain required. No datastore writes, service restarts or task closures.

- P3/P9 mixed feature boundary replay `.tmp/review/goal-mixed-feature-boundary-20261220-v2.json` SHA-256 `d1051c8d694fd6f1ede902e8fee1c7acab4acd107d8bbe953e25fd50ad7845e8`: five CPU EG2 rows and five ontology observations bound to source spans; all five tree observations report NO_QUERY_SEEDS. Revision-matched database graph probe `.tmp/review/goal-mixed-graph-boundary-20261220-v2.json` SHA-256 `d46aa15c2c08e5934554cdad1dc19ca859389046635bede788924a0f371b736d` bound 5/5 candidates and found zero edges. Identifier-component matching is tested; unmatched graph scores remain null. Coverage 46/65 (70.77%), below 80%. 16 Python tests passed. No serving admission or writes.

- P11 SearchRuntime now passes a run/order/source-revision-bound ranked-list digest and actual reranker version to the existing exposure logger; actor identifiers use the existing pseudonymizer. Read-only calls still suppress writes. Ranked-list tests 2/2 passed; frontend check 0 errors, 7 existing warnings. This change has no live traffic readback and does not qualify historical logs or reviewed labels.

- P7 source-grouped RFF CPU evaluation `.tmp/review/goal-source-grouped-rff-20261220-v2.json` SHA-256 `b306f54b96e9faba489799b1c6b40a00b788c6bec26a049a0e8f3f94a57d649e`: 6,524 frozen EG2 rows joined through the checksum-pinned ordinal crosswalk and read-only source bindings. Split 3,294/3,230 rows, 2,120/2,116 files, zero file overlap; 128 held pairs, 12 dimension/seed cases. RFF128 MAE 0.0515–0.0630, RFF1024 0.0180–0.0222 against paired RBF. This measures kernel approximation only, not relevance. 13 CPU tests passed. Historical workspace binding remains diagnostic. No production admission.

- Frozen paired ranking receipt `.tmp/review/goal-frozen-paired-ranking-20261220-v4.json` SHA-256 `0c39073af940b8a7c5212c17d845df82b1898e1c8cd0b012489460a841a4387e` records ten answer queries and one no-answer query on the pinned fixture. Structural minus lexical nDCG@10 is −0.4307 with paired 95% interval [−0.7226, −0.1387]. Fixture expectations remain unreviewed. This does not establish the P11 real-trace or reviewed-label gates.
- The TopK caller now verifies the supplied physical feature matrix against the materialized logical snapshot before scoring. Tournament receipts include MRR, MAP, precision, judgment counts and latency percentiles. Focused tests passed 50/50. Frontend check passed with 0 errors and 7 existing CSS warnings. Live qualified feature production and P12 authenticated replay remain unproven.
- The task-to-ACE slice now requires candidate-bound graph evidence before admitting graph features. It validates the parent ordinal map, source and graph revisions, and selected cohort. The existing production caller does not yet supply that receipt. Graph, retrieval feature and task-to-ACE scoped tests passed 23/23. Live task probe returned BLOCKED_TASK_NOT_CURRENT.
- Additional graph binding tests cover stale maps, substituted sources and incomplete selected cohorts. The task-to-ACE result now labels its tool replay LOCAL_FIXTURE and its deterministic planner identity explicitly. It provides no live model or tool execution proof. The task-to-ACE suite passed 13/13.

P12 verified ACE stream follow-up: the authenticated stream now delegates to the existing verified-context service and one-use packet hydrator. It propagates refusals and streams only content deltas after the existing model identity and tokenizer checks. The former legacy packet/cache writes are no longer on this route. Four scoped suites passed 30 tests; the invocation delta regression and stream suite passed 8 tests. Frontend check passed with 0 errors and 7 existing CSS warnings. Runtime provider configuration and authenticated live retrieval remain unproven. No cache write, model execution, or production promotion was performed.

P12 query lineage: the new workstation-only EG2 provider checks the pinned compatibility receipt, worker source and artifact identity, exact formatted input digest, token limits, and normalized FP32 output. A live CPU request returned 768 values; the query vector SHA-256 was bc2f6f506a369e9349745ee83797d61ff4a9ec29b6b69813e06f8130ae95e453. The request-local composition checks vector bytes and requires feature rows to bind to the same query identity. 39 focused tests passed; frontend check passed with 0 errors and 7 existing CSS warnings. The qualified live candidate/feature producer and runtime provider wiring remain open. No production admission or datastore writes.

P12 candidate scoring follow-up: the existing task-to-ACE slice can now score independently read-back FP32 vectors against the request-local verified query, checking source, workspace, model, tokenizer and vector digests. The workstation admin route binds the existing compile receipt and compatibility receipt when configured. Five focused suites passed 52/52, including identity substitution and ordinal-alignment fixtures. Live probes still returned `BLOCKED_NO_ADMITTED_SOURCE_CHUNKS` and `BLOCKED_TASK_NOT_CURRENT`; a successful authenticated end-to-end replay remains unproven. No production promotion or datastore writes.

P12 read-only document join follow-up: the request-local EG2 composition independently recomputes semantic scores from canonical FP32 proofs. The document reader resolves bounded exact candidate identities through existing packet lineage, verifies source bytes and UTF-8 spans under configured repository roots, and checks inference receipt span coordinates. Focused suites passed 43/43. Frontend check passed with 0 errors and 7 existing CSS warnings. Runtime provider wiring and a qualified live candidate/feature cohort remain open. No datastore writes or production admission.
### 2026-12-20 — fresh workboard and external cohort verification

- Scratch workboard `.tmp/review/goal-fresh-workboard-1797732978444.json` has 14,499 tasks across 112 changes. All 14,499 task source references passed the current-byte audit. The archived December 12 board had 14,318 tasks, with the same 114 source-file hash keys and 18 changed hashes. The difference does not represent completed tasks.
- Scratch program `.tmp/review/goal-fresh-program-1797732978444.json` accounts for 6,239 open tasks, with 1,710 actual and estimated packages and zero duplicate, missing, foreign or selected tasks.
- `.tmp/review/goal-external-qualified-readback-1797733098207.json` verified 852 Qdrant points against the frozen PostgreSQL cohort and its representation metadata. Twelve of 864 chunks lack embeddings and points. Legacy EG1 remains isolated.
- `.tmp/review/goal-external-doc-cpu-1797732882980.json` separately scored two exact source chunks with EG2 CPU. Canonical EG2 parity and serving admission remain unproven. No canonical writes or task closures occurred.
### 2026-12-19 — projection evidence and runtime boundary

- The source-bound Turbo8 proposal `.tmp/review/goal-binding-point-proposal-1797733700000.json` has SHA-256 `f7cb57417ff49f7f8e8c4ac6fe780aec38419e6ba9bd2fda0036d03a9851e021`. Eight source-qualified rows were checked in each collection. Numerical agreement does not prove historical generation or authorize metadata updates.
- Seven scoped Node tests and 21 CPU spectral/hypergraph Python tests passed. The external-document readback verified 852 legacy EG1 points, with 12 unembedded rows.
- Authenticated Go search remains blocked by Turbo8 binding admission. The RTX reports 207 MiB free, generation 111 is expired, and :18094 is unavailable. :8090 reports the Ornith artifact. No lease or service lifecycle changes were made.
- Live production replay and GPU qualification remain open. The proposal requires historical generation provenance, collection coverage and an authorized workspace admission before any write.
### 2026-12-19 — task-scoped DSPy and index evidence

- Follow-up: isolated DSPy 3.5.0 / GEPA 0.1.4 passed 74 Python tests, including a two-stage local dummy-LM program test. Scoped TypeScript tests passed 24/24. No external model or optimizer was invoked.
- PostgreSQL read-only EXPLAIN on one unbound sample selected the existing language/path/hash B-tree, path B-tree, HNSW and ParadeDB custom scan for their respective probes. The FTS probe selected a sequential scan. These are estimates without execution timing or admission proof.
- Receipt `.tmp/review/goal-task-dspy-plan-final-1797735326976.json` SHA-256 `b0a2a21dde4c5e6008ec55d7e6f0639ded58ca4f67e079f47d5f719b262d52e2`. Live qualified retrieval and authorized promotion remain open.

- Existing DSPy worker now receives the same manifest-bound inputs as offline evaluation. Task prompts carry the workspace and retrieval-policy revisions through the existing ACE identity. The verified context service rejects mismatched task workspace scope.
- 73 Python and 76 TypeScript tests passed. PostgreSQL 18.4 read-only catalog inspection found 59 valid/ready indexes in three matching tables, including B-tree, GIN, HNSW and BM25.
- Receipt `.tmp/review/goal-task-scoped-dspy-boundary-1797734300000.json` SHA-256 `ae791acbbdfead9009f1d236fbe6c6aa3b7f45220834b60fb03852ea037a7a02`. Scope is source/fixture validation and catalog readback. No model invocation, optimizer run, database writes or production promotion occurred.
### 2026-12-20 — cross-corpus workspace boundary

- Task-bound cross-corpus manifests now bind the parent workspace revision and reject mixed revisions. The read-only replay omits task-bound promotion when workspace authority is unavailable.
- Mixed lexical replay for `pgvector HNSW` returned 5 byte-verified code rows, 4 document citations and 1 task. The pinned EG2 canary matched 1/4 citations. Workspace authority returned `NO_OPERATOR_PIN`; production admission remains false.
- 30 scoped TypeScript tests passed. Frontend check returned 0 errors and 7 existing CSS warnings. Receipt `.tmp/review/goal-cross-corpus-live-receipt-1797736267737.json` SHA-256 `0a7e9ac6d1983826e3beae0746e2a5b2e628e82fedfbcc02087d5c44dfca80d5`. No canonical writes.

2026-12-20 DOC14 workspace boundary: task-scoped document context now resolves the existing trusted workspace authority before retrieval and binds its revision into the manifest. The API refuses unavailable authority. The Python validator verifies task prompt and source-binding checksums. Focused Vitest 29/29 and Python 8/8 passed; TypeScript-to-Python checksum parity passed. Frontend check returned 0 errors and 7 existing CSS warnings. The local Python lacks DSPy, and live workspace authority remains NO_OPERATOR_PIN. No canonical writes or task closures. Diagnostic receipt .tmp/review/goal-doc14-workspace-parity-20261220-v1.json SHA-256 5eee249b210f6738a6b94aae18b50dba006df080cd89814612e4e398a0307d52.
2026-12-20 objective audit continuation. Fresh scratch OpenSpec build: 14,499 root tasks, 6,239 open, 1,710 packages and 754 review-required; zero duplicate, missing or foreign assignments. Including frontend and Legal-AI roots gives 16,783 tasks. December 1 comparison identifies 10 byte-identical relocations to legal/openspec and four changed relocated files. These differences are not completion evidence. Receipt .tmp/review/goal-program-current/dec01-secondary-census-delta-v2.json SHA-256 be1f3893fd6f5c97b40c1a04c7b3c77a472cc442d06b48a06307b02eeda550e0.

Live read-only external-document audit confirmed 852 unique EG1 points with no identity/vector readback issues and 12 unembedded rows. The :8095 classification canary passed three cases; live ontology profile digests matched. Receipts under .tmp/review/goal-program-current/. Go health still reports EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. Workspace admission and production ACE replay remain open. No task completion or datastore mutation.
2026-12-20 mixed replay follow-up: pinned CPU EG2 scored five byte-verified code candidates with external citations and task cards. Diagnostic ContextManifest passed; the whole prompt measured 3,839 tokens. Coverage 46/65 (70.77%) is below 80%, with zero complete rows. Workspace authority returned NO_OPERATOR_PIN and productionAdmission=false. An exact-symbol-only query had no document hits and correctly refused. Receipt .tmp/review/goal-program-current-mixed-replay-v1.json SHA-256 bec3a2aee0b8715d6b1c95a919c3181f990e932e0df048db7390a790a50b3e83. Focused Node 14/14 and Python 15/15 passed. No task completion, canonical writes or promotion.
Relocation correction: 283 matching task blocks in 10 byte-identical moved files, from .tmp/review/goal-program-current/dec01-relocation-proof-v2.json SHA-256 a2ae5ebd7ff8f530f499bb2511e14ee7a17bdc0077babeb50a740cd2ced75fb7. Authenticated Go BM25 returned HTTP 200 with unqualified FTS and zero qualified results. Scope audit found 8/8 exact packet memberships and 0/8 stored workspace matches. Focused Go tests passed; deployed runtime remains unchanged.
## Workstation / Legal AI boundary review — 2026-12-20

The refreshed Git-index inventory contains 42,090 unique paths. Proposals are 9,437 Parent Atlas, 164 Legal AI, 6,888 shared review, 286 archive review and 25,315 unclassified. These are review assignments. No physical split or canonical admission was performed.

The [ownership receipt](../../.tmp/review/workstation-ownership-refined-20261220-v3/receipt.json) and [edge receipt](../../.tmp/review/workstation-qualified-20261220-v2/receipt.json) bind the input manifest and observed source hashes. The TypeScript scanner resolved 26,764 import observations; 5,675 cross proposed owners. Python, dynamic nonliteral imports, service injection and ambiguous ownership still need qualification.

The [Docker mount readback](../../.tmp/review/docker-mount-readback-20261220-v1.json) inspected 27 containers and 61 volumes. Preserve the 35 volumes not mounted by inspected containers. PostgreSQL uses `deeds-web-app_postgres_data` at `/var/lib/postgresql` with PGDATA `/var/lib/postgresql/18/docker`; Valkey uses `deeds-web-app_valkey_data`; Qdrant uses `deeds_qdrant_production_data` and `deeds_qdrant_snapshots`. Compose declarations still need reconciliation before any split.

The [directory tiers](../../.tmp/review/workstation-directory-tiers-20261220-v1/receipt.json) are proposal-only. The [stratified Markdown review](../../.tmp/review/markdown-fabric-stratified-20261220-v2.json) covered 256 files and 3,492 byte spans with zero checksum failures. [Extraction DAG](../../.tmp/review/workstation-extraction-dag-20261220-v2.json) covers a limited static package graph.

The [bounded scratch review](../../.tmp/review/scratch-duplicates-bounded-20261220-v1.json) reached its 5,000-file limit with zero duplicate groups in the hashed subset. It establishes no reclaimable space. The prior CPU comparison remains silver-label diagnostic evidence; SOM checkpoint quality, trained GAN inference, Turbo8 admission and live qualified ranking remain open. No GPU, service lifecycle, canonical writes or task closure occurred.
### Boundary refinement follow-up — 2026-12-20

The [document ownership receipt](../../.tmp/review/workstation-document-ownership-20261220-v2/receipt.json) accounts for 42,090 paths. Proposals now include 9,648 Atlas, 167 Legal AI, 6,888 shared, 286 archive and 25,101 unclassified. Package declarations, source imports, test consumers and explicit document metadata remain review evidence only.

The [Python import receipt](../../.tmp/review/workstation-python-ownership-20261220-v1/receipt.json) records 926 local observations. The [package entrypoint receipt](../../.tmp/review/workstation-package-ownership-20261220-v3/receipt.json) covers 12 packages and 149 declared targets. The [static extraction DAG](../../.tmp/review/workstation-extraction-dag-20261220-v4.json) contains a cycle between root and frontend package manifests. Resolve package alias and runtime boundaries before proposing extraction order.

The remaining unclassified paths are predominantly frontend tests, documentation and historical evidence. Test-consumer and document-owner proposals require review. No files or volumes were moved.
The [alias-corrected edge review](../../.tmp/review/workstation-qualified-20261220-v5/receipt.json) excludes 110 unresolved cross-project Svelte aliases. Its [DAG](../../.tmp/review/workstation-extraction-dag-20261220-v5.json) is a static proposal and still contains a cycle.

### 2026-12-20 — MRL distance reference check

- CPU synthetic tests passed 6/6 for 768/512/256/128 unit normalization, cosine versus squared-L2 ranking, and invalid-input reference rejection. Receipt: .tmp/review/goal-mrl-distance-reference-20261220-v1.json. This does not prove native or live retrieval parity.
- Both live Turbo8 collections use Cosine and turbo8 storage. Workspace and projection admission remain blocked; no datastore changes or task closures.

### 2026-12-20 — Exact-symbol and RLM scope check

- Read-only source/AST discovery: .tmp/atlas/goal-symbol-discovery-20261220-v1.json matched ACEAssemblerRecommendations in scripts/agent/ace-assembler-recommendations.mjs at bytes 502–3446. Historical workspace authority remains unproven; 15 other span mismatches were reported.
- Exact-symbol mixed replay for buildContextManifestV2 stopped with MIXED_LEXICAL_COHORT_EMPTY:docs=0:citations=0:tasks=5:eligible=87:mode=POSTGRES_FTS. No successful mixed receipt was produced.
- RLM adapter now requires a trusted scope resolver and checks policy, taxonomy, ontology, ordinal membership and scope again after retrieval. Resolver wiring remains required. Scoped Vitest: 14/14 passed, including substituted candidate and revoked scope refusals. No live DSPy or authenticated hybrid proof, canonical writes or task closures.


2026-12-20 exact-symbol chunk follow-up: Read-only screening of eight linked chunks for ACEAssemblerRecommendations found two absent source contents, four byte matches with line-window disagreement, and two byte/line matches outside the declaration. No individual chunk contains the full declaration (bytes 502–3446). All eight lack representation_revision. The diagnostic projection for chunk :7 has only bm25_csr_norm, byte_ngram_csr_norm, user_term_weight_norm and byte_span_log_norm available; it is outside the declaration and cannot establish an exact-symbol hit. Workspace resolver returned NO_OPERATOR_PIN. No serving or workspace admission, canonical writes, or task closure. Receipts: .tmp/review/goal-symbol-chunk-screen-20261220-v1.json (SHA-256 9a3db95f94591a044fe2661f11293718d5e7077c929bb5f0587e891feeb4e193) and .tmp/review/goal-symbol-chunk-features-20261220-v1.json (SHA-256 cfe6701605a23b74ed0b3974b57788c5bc6e32ae147f3301f5b705ab3b46619f). Existing chunk span tests 15/15 passed. Next: verify multi-chunk declaration coverage from actual source-bound chunks and obtain trusted workspace admission before serving.

2026-12-20 multi-chunk symbol readback: Existing classifySymbolChunkCoverageV1 returned PARTIAL for ACEAssemblerRecommendations. Eight linked rows were inspected in a read-only repeatable-read transaction. Chunks :1–:3 cover 2,210 of 2,944 declaration bytes, leaving [502,744) and [2954,3446) uncovered. Chunks :0 and :4 did not match source content. Workspace authority remains unverified; no graph or serving admission follows from byte overlap. Receipt .tmp/review/goal-symbol-multichunk-coverage-20261220-v1.json SHA-256 b4e091119561696d6734ecb0c7a946c6ecf660193c8677d96520b8e4013ea672. Next inspect source transformation and chunk coordinate provenance before proposing reconstruction. No canonical writes or task closure.

2026-12-20 source-bound reconstruction proposal: ACEAssemblerRecommendations bytes [502,3446) were extracted from the exact SHA-256-verified local source and independently reread using the existing chunk-span verifier. The proposed 2,944-byte span has SINGLE_CHUNK diagnostic coverage and tampered source is rejected. This is a proposed byte slice, not an existing canonical chunk or admitted workspace. Receipt .tmp/review/goal-symbol-reconstruction-proposal-20261220-v1.json SHA-256 795b542848bb0c9e6bf6c752e7b32aedbcb5cc2ed43855aa36c2b7c099ae3fa4. NO_OPERATOR_PIN and missing representation revision remain blockers. No canonical writes or task closure.

### 2026-12-20 — Goal P0–P12 current verification and structural residual integration
- HEAD 817c43d784921339b7709779488d23d8752dbf34. Read-only inventory .tmp/review/goal-current-eg2-alignment-20261220-v1.json SHA-256 f014f386851050914077799eff31261ac40137282a0c5f58b5d23357e4020dd2: 123,062 target inventory rows, 47,306 exact source-binding matches, 75,756 unmatched/invalid; 10,851 nonempty rows without canonical semantic vector, none with a unique exact binding in this screen. No admission proven.
- P1 structural selection now plans bounded source-only residuals using existing rechunk owner; no symbol or canonical identity is assigned to residual text. Live CPU tokenizer/Tree-sitter canary .tmp/review/goal-ast-bm25-residual-20261220-v1.json SHA-256 dbbd8cf854252a566fec099da091ed106fb713d1e016ca9b506fda51a4577939 covers 3,246/3,246 and 9,553/9,553 non-whitespace bytes in two files. 44 focused Node tests passed.
- P2 CPU tournament .tmp/atlas/goal-cpu-eg2-tournament-20261220-v1/receipt.json SHA-256 9a563d20b45933d144cc69a82dd0f560ecbe480f0b8fd7cce8ab31a7833229e3: 6,524 frozen rows, 256 self-excluded queries, FP16/INT8 prefilter plus FP32 rescore Recall@10 1.0 against FP32. Diagnostic cohort, not relevance or GPU qualification.
- P0/P2 external-doc readback: PostgreSQL 18.4 read-only, 864 rows, 852 legacy EG1 points read and matched, 12 null-vector rows excluded, zero stored point IDs. Readback digest bb7153675c57851886e86e9e7792f95aedd1755cf985117af8e707949d0bd5fe. No EG2 promotion.
- P0/P2 Turbo8 registry audit .tmp/review/goal-current-turbo8-registry-20261220-v1.json SHA-256 2bfe00de633f407e5e06d6ba6abdd559e42a7ec2ede1dc18bf764b31c6e29125. Scoped read-only proposal .tmp/review/goal-current-turbo8-binding-proposal-20261220-v1.json SHA-256 d78329a2d47a85cc2ab333abe2fb3ccd23a9fe4cba4971d9391e40446ea62f67 leaves point provenance and workspace admission unresolved.
- P9/P10/P12 mixed diagnostic .tmp/review/goal-current-mixed-replay-20261220-v1.json SHA-256 e0b5af899e58703ecbc68340af78785ee69854275c78a4cbed8fda3e8d192061: 5 local byte-verified code candidates, 4 document citations, 1 task; selected prompt 3,564 tokens. Feature coverage 40%, 0 complete rows, NO_OPERATOR_PIN, productionAdmission=false.
- Authenticated probe .tmp/review/goal-authenticated-retrieval-20261220-v1.json SHA-256 462d9c52ee3f849fdf4049c48df06a1c6f5b81c2e16eb1c381e8fcf23ee91c2c: codebase HTTP 503 EG2_TURBO8_PROJECTION_BINDING_UNQUALIFIED; lexical HTTP 200 used PG_TS_RANK_CD, so ParadeDB BM25 unproven.
- P3/P4/P10 focused Python hypergraph/spectral tests 24 passed, Go go test ./... passed, RLM 8/8 passed, frontend npm run check 0 errors/7 existing CSS warnings. GPU status: :8090 Ornith running idle, 247 MiB free, generation 111 expired, lifecycle release unsupported; :18094 unavailable. No lease changes.
- P5–P8 and P11–P12 remain subject to qualified cohort, offline evaluation, reviewed labels, resource authorization and live serving evidence. No model training, canonical writes, service restarts or task closure. Next: resolve trusted workspace and point-generation provenance through existing admission owner; validate a qualified ParadeDB and Go replay after scoped authorization.
- P4 source-grouped CPU PCA/SVD comparison `.tmp/review/goal-source-grouped-pca-svd-20261220-v1-artifacts/report.json` SHA-256 `66ed1698a4276352f97e716e50c70b94baacf18001cda0296041e6cc9df74b1c`. Fit 3,294 rows from 2,120 files; 256 queries from 245 disjoint files. SVD256/PCA256/prefix256 Recall@10 against full-vector neighbors 0.8930/0.7316/0.6875. Historical workspace lineage only; no reviewed relevance labels or serving admission.
- P1 AST plus residual source-only chunks now exercise the existing BM25 shard map/reduce and match single-pass CSR/CSC exactly. Receipt `.tmp/review/goal-ast-bm25-map-reduce-20261220-v1.json` SHA-256 `1028cdd3fbd7c7f26debb3885ba6e6c3abee24224634dacc48403945e53a36ee`. Two-file canary, 12 token-window configurations; 15 focused Node tests and 8 source-split Python tests passed.
- P1 live PostgreSQL FTS versus ParadeDB comparison succeeded in one checked-out repeatable-read, read-only transaction on PG18.4. Eight queries, actual plans recorded, top-10 overlaps 0–9. Receipt `.tmp/review/goal-live-fts-parade-20261220-v1.json` SHA-256 `e3715d687fdbd6f45230fc2950fb69889dd2b1ff7c8301d946340ad8152f1486`. Results are unjudged and not a relevance comparison. The separate authenticated Go qualified lane still reports PostgreSQL FTS.
- P1/P9 source Go handler passed a read-only live PG18 ParadeDB test with 4 qualified results, authentication and stale-scope refusal. Receipt `.tmp/review/goal-go-parade-handler-20261220-v1.json` SHA-256 `8df7f26242dc6e52675aa8f5784a6406410cefd43f649f993428dc65d042367f`; 13D diagnostic `.tmp/review/goal-go-parade-13d-20261220-v1.json` SHA-256 `7487783c679f5097649fc465333b4036dcedac1edc2f62cbf162c79c1aa096c7` has 4 available features per row. Deployed :8100 independently failed qualified contract in `.tmp/review/goal-deployed-parade-20261220-v2.json`, returning unscoped PG_TS_RANK_CD. No restart or promotion performed.
- P9/P10/P12 source-handler response independently hydrated 4/4 current byte-matched candidates; stale source rejected. ACE manifest and tokenizer diagnostic passed with 2,006 serialized tokens, generation reservation zero. Receipt `.tmp/review/goal-go-parade-hydration-20261220-v1.json` SHA-256 `f1b6dd959390dc7fcd3c1563f41bc88ca0d61f34473bfa0952fac0ee3c786bdf`. Workspace authority remains UNPROVEN; this is an in-process diagnostic, not a deployed replay.
- Qualified lexical client now binds responses to the requested query checksum. Six focused Vitest tests passed and the captured response replay passed. The subsequent full frontend check was interrupted after memory pressure (under 1 GiB physical memory free); its result is unverified. Earlier full check evidence remains historical.
- P3 directed role-pair hypergraph PPR now preserves permitted transitions without clique materialization. The task canary restricts traversal to Task ↔ ProposedDomain, excluding shared source/cluster hubs. The initial 50-iteration run failed its residual gate; the bounded 200-iteration run converged in 90 iterations (8.89e-7), yielding 5 advisory recommendations. `.tmp/review/goal-directed-task-replay-20261220-v2.json` SHA-256 `653e34428367dd6af1a4b1223e28958dfd86bc2852af2d6cd3e18f35ea3a26c4`. Directed sparse/dense parity and existing graph tests passed 20/20. Observed n-ary graph canary also passed; no graph admission or relevance labels established.

2026-12-20 P11 paired review bridge: existing tournament metrics now accept a bounded independent review reader with matching workspace, source revisions and candidate snapshot identities. Missing review authority, stale snapshots and unaligned scores refuse evaluation. Focused Vitest 23/23 passed. The current golden queue has 313 blank judgments and zero revision-qualified reviews; no trusted reviewer reader or live tournament is established. Promotion remains false.

2026-12-20 P1 declaration known-item chunk tournament: 19 parser-qualified declarations across two current source files, BM25 top-5 complete-span recall 1.000 for structural units versus 0.158–0.842 for token windows; best window was 512 tokens / 64 overlap. Structural plus residual recall 1.000, MRR 0.905. This is exact-name known-item evidence on a tiny canary, not reviewed relevance or a general corpus result. All 12 window configurations used the pinned tokenizer. Receipt .tmp/review/goal-declaration-chunk-recall-20261220-v1.json SHA-256 6739d8247fb2d77c3c247d283e6a20cd76c51299ca937e10c8400f2e6c4d4345. Node tests 12/12 passed.

2026-12-20 P6 bounded CPU exact-neighbor oracle: latent autoencoder evaluation now scores in bounded blocks with stable ordinal ties and self exclusion, rejecting nonfinite vectors. Dense-reference parity, one-row blocks and invalid inputs passed with existing latent tests 20/20. No training or checkpoint promotion occurred. Score-block budget excludes sorting workspace and input/output arrays.

2026-12-20 P8/P12 read-only facet replay: existing aligned bitset codec and ordinal gates materialized all 11 requested facet slots, with known masks distinct from empty membership. Five current byte-verified candidates had concept and language hints and pinned CPU EG2 model revision; one had clean AST evidence. Unqualified domain, feature label, cluster, graph membership, source family and current/qualified authority remain unavailable. Mask payloads total 2,176 bytes. Receipt .tmp/review/goal-facet-replay-20261220-v3.json SHA-256 650c98d4e5004ba12ada6873da2b1dde27cfda8cb97c02dba460165308ea479d. Workspace NO_OPERATOR_PIN; production false. Focused bitset/epoch tests 13/13 passed. No cache writes or GPU execution.

2026-12-20 P12 frontend boundary: ACE SSE now propagates client cancellation to the inference fetch, applies a deadline through streaming, and rejects incomplete bound streams. Focused route/invoker tests 10/10 and protocol probe tests 3/3 passed. Public live probe .tmp/review/goal-live-ace-boundary-20261220-v1.json SHA-256 1945441bc376e02ecba38b13b771b8884a2435d97c06c0e12ae5b91028b8f5dd: Go READY_EG2 with EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING, frontend returned TRUSTED_WORKSPACE_AUTHORITY_UNAVAILABLE, /props reported ornith-1.5-9b. No authenticated replay or generation was proven. Client cancellation does not yet cancel the upstream verified-context computation.

2026-12-20 P12 cancellation follow-up: client cancellation now propagates through verified context, EG2 query fetch and document hydration ports; cancelled requests refuse before further stages. Existing authority/database reads may finish if their provider does not support cancellation. Focused verified-context/EG2 tests 34/34 and ACE route/invoker tests 10/10 passed. The live workspace and Turbo8 binding blockers remain as recorded in the public boundary receipt. No authenticated generation proof or production admission.


2026-12-20 P12 validation: npm run check passed with 0 errors and 7 existing unused-CSS warnings in analysis-center/+page.svelte. Cancellation regression tests passed 34/34 for verified context and EG2, 10/10 for ACE streaming/invocation. Live authority and projection blockers remain open.


2026-12-20 P2/P12 query-vector binding: added optional SHA-256 of the 768D FP32-LE query vector to the existing Go HTTP/gRPC contract. Go independently embeds, checks the digest before Qdrant, and echoes it only on success; the TypeScript adapter and SearchRuntime refuse missing or mismatched Go evidence when requested. The verified EG2 context provider passes the expected digest to its retrieval port. Legacy requests remain compatible. Go tests ./... passed; scoped TS contract suites 61/61 and SearchRuntime 36/36 passed. Frontend check passed with 0 errors and 7 existing CSS warnings. Production composition and live matching CPU/Go vector parity remain unproven; no deployment or registry writes.


2026-12-20 P12 receipt propagation: SearchRuntime now requires a successful or empty Go lane receipt carrying the exact verified query-vector SHA-256. Missing or substituted digests fail closed. Go adapter and runtime suites passed 17/17 and 38/38; frontend check passed with 0 errors and 7 existing CSS warnings. Live composition, current workspace admission and Turbo8 serving binding remain unproven. No production promotion or task closure.

P12 regression follow-up: SearchRuntime suite now 39/39, including matching digest acceptance and missing/substituted digest rejection.

P12 repository/source scope: PostgreSQL grants now retain repository/source pairs. Canonical EG2 document and exact-symbol AST reads constrain and recheck those pairs; final scope identity detects pair changes. Scoped suites passed 47/47 and 13/13 (overlapping tests). Frontend check passed with 0 errors and 7 existing CSS warnings. Live composition and workspace/projection admission remain unproven.

P12 live authority recheck: trusted workspace resolver returned NO_OPERATOR_PIN. Read-only Turbo8 audit .tmp/review/eg2-serving-registry-current-bf06c4f4e91041fbb09a94bc94ac3d47.json SHA256 98379d23dede301a7b569a6c5a01773780357c21739b9d42514e4cef19a910cc found both mappings unqualified with eight missing fields each. Go /health reports READY_EG2 for query worker only and codebase search not ready (EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING). SearchRuntime canonical hydration now enforces repository/source grant pairs and rejects missing scoped lineage. Hydration 22/22, SearchRuntime 39/39 and scoped adapter/authorizer/hydration 43/43 passed (overlap). No live replay or mutation authorized.

- ACE verified prompt budget: hydrated PromptPlan output reservation and context limit now reach streaming, Hermes and Mastra model invocation. Actual rendered prompt token preflight remains mandatory; generation is capped at the reservation. Scoped tests 41/41 and follow-up route tests 15/15 passed (overlapping). Frontend check 0 errors, 7 existing CSS warnings. Live authenticated replay remains blocked by workspace/projection admission; no live inference was run.

- EG2/ACE source-span handoff now binds final evidence selection to independently verified document byte spans and rehashes source bytes on read. Substituted retrieval spans are ignored. Inference preflight records a token-ID digest and checks streamed model/usage metadata when supplied. Focused tests 48/48; frontend check 0 errors, 7 existing CSS warnings. Live /props and /v1/models report ornith-1.5-9b, n_ctx 65536; template/tokenize readback succeeded on a synthetic prompt (28 tokens). Go health still reports EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. Live authenticated replay remains unproven.

P1 shared token-window planner: exact UTF-8 spans and formatted tokenizer budgets verified on two live source files across 12 configurations. Structural complete-span recall@5 1.000 versus 0.158–0.842 for token windows; 19 exact-name declarations only. Map/reduce parity passed. Receipt .tmp/review/goal-ast-bm25-chunk-canary-v3.json SHA-256 6739d8247fb2d77c3c247d283e6a20cd76c51299ca937e10c8400f2e6c4d4345. Node tests 12/12. No canonical admission or reviewed relevance established.

2026-12-20 P11 source-grouped uncertainty: paired bootstrap now resamples connected positive-source groups, including multi-file queries. Frozen release: 7 answer queries, 4 source groups, structural minus lexical MRR@10 -0.429 (95% interval -1.0 to -0.2). Manual fixture only; no reviewed relevance. Receipt .tmp/review/goal-source-grouped-ranking-20261220-v1.json SHA-256 2ab7644db6e84dc2e55e5df52301366a3e9f6be56229ea99b5ecf682b3bffed3. Focused tests 4/4. No promotion.

2026-12-20 P9/P12 feature quality: line position is retained as a diagnostic proxy and no longer marks AST depth available. Byte-span feature requires explicit source byte length. Live read-only mixed replay: 4 rows, 5/13 available per row (38.5%); learned ranking remains ineligible. Receipt .tmp/review/goal-mixed-feature-mask-20261220-v1.json SHA-256 c9ecc26c5832e65a3d61ddb120a1992e0a5f8fcb075c209d91c2a306d143c7ea. Python scoped tests 14/14. No canonical writes or promotion.

2026-12-20 P3/P9 bounded structural diagnostics: directed candidate reachability is limited to two hops with deterministic path witnesses; shared AST nodes and edges are deduplicated and conflicting definitions rejected. The feature projector computes tree scores from observations and rejects supplied scores. CPU pinned replay .tmp/review/goal-bounded-tree-rank-20261220-v1.json SHA-256 dcc6cef4f4e696bb40bac3cdd7fef8aa4516fd058dc54cacf0f79a2c432e5a0b: 4 candidates, 9/13 diagnostic features, no query seeds, 0 complete rows. Ranking gate remains closed. Python 29/29 and Node 7/7 tests passed. No graph admission or canonical writes.

2026-12-20 P9/P12 exact-symbol replay: expanded declaration recognition and TypeScript/JavaScript CST method checks. Scoped symbol tests 7/7 passed. Live ACEAssemblerRecommendations replay refused all 8 rows: 2 chunk source spans unverified, 6 registry declaration spans not contained in their chunks. Registry class span crosses chunk boundaries; no source authority or serving admission inferred. No canonical writes or task closure.

2026-12-20 P9/P12 cross-chunk symbol anchor: resolve the full registry declaration against source bytes and require the name anchor in the candidate chunk; cross-chunk retrieval also requires matching bound CST declaration evidence. PacketReaderOptions live read-only replay produced one source-bound diagnostic candidate and 916 whole-prompt tokens; workspace authority remains UNPROVEN. Receipt .tmp/review/goal-symbol-anchor-packet-reader-20261220-v2.json SHA-256 64186a2052812ae3497f1abc04392e1d61e14f010b1b07a975a4077564327009. Mixed pgvector HNSW replay passed diagnostic flow, with 4 docs and 1 task; learned ranking remains ineligible at 38.46% feature coverage. Receipt .tmp/review/goal-mixed-symbol-anchor-pgvector-20261220-v1.json SHA-256 b85584f4b4956bcfe652522a2a0932b15a36736d0ab823693aea14e716818d6e. Symbol tests 8/8 and structural tests 4/4 passed. No canonical writes or task closure.

2026-12-20 P9/P12 independent symbol readback: separate read-only verifier rejoined packet, chunk, symbol and workspace identities and checked source bytes, declaration CST, and spans for PacketReaderOptions. Input .tmp/review/goal-symbol-anchor-packet-reader-20261220-v3.json SHA-256 de30540e28372a776c6f3053c67f2d02e31a83b7067c13c99a12f295ec52dceb; readback .tmp/review/goal-symbol-independent-readback-20261220-v1.json SHA-256 83212b1680611bf4684ac59512260488c58498c6dd8f8e89b8121878e377facd. Frontend check passed with 0 errors and 7 existing CSS warnings. Workspace authority remains unproven. No task closure or canonical writes.

2026-12-20 P2/P9/P12 exact-symbol nomination: mixed replay now resolves bounded identifier terms through the existing registry, merges identities before lineage qualification, and binds DAG artifacts to the actual stage list. PacketReaderOptions pgvector: 8 nominations, 5 locally byte-verified code candidates, 5 docs, 3 tasks, 3946 tokenizer-counted tokens; diagnostic DAG passed. Feature coverage 40.38%, learned ranking ineligible; workspace NO_OPERATOR_PIN. Receipt .tmp/review/goal-mixed-packet-reader-nomination-20261220-v1.json SHA-256 b7bd75bb13bd2d2e8fb2c85124a491713f90221fe2ecf960f3b57be5592a17b1. SearchRuntime pgvector had zero qualified nominations; stage-list mismatch fixed and DAG passed on rerun. Focused nomination and symbol tests passed. No canonical writes or task closure.

2026-12-20 P9/P12 selected symbol evidence: bind source-verified CST declarations and symbol versions into candidate evidence before fusion and ACE selection. Independent verifier checked selected manifest checksum, ordered ordinals, source revision bindings, PostgreSQL lineage, bytes and CST. PacketReaderOptions pgvector receipt .tmp/review/goal-mixed-symbol-bound-20261220-v2.json SHA-256 05e25a63ebb9f3ecc3c2cd4a758259cdcf0201218ce29524ae70d64cdb1bb2c2; independent readback .tmp/review/goal-mixed-selected-symbol-readback-20261220-v1.json SHA-256 f3791289cd2d4dec733957b19770dae11b8f0042ba984b804d5011d917de8061. Tampered evidence rejected CM2_ORDERED_SELECTION_MISMATCH. 11 focused tests passed. Workspace authority and production serving remain unproven.

2026-12-20 P9/P12 symbol reconstruction proposal: current source scripts/agent/ace-assembler-recommendations.mjs declaration [502,3446) independently read back as 2944 exact bytes, including 734 previously uncovered bytes. Proposal .tmp/review/goal-symbol-rechunk-proposal-20261220-v1.json payload checksum 740a5e96fb232a9196654bb1d141c6c6223b5f23f74cd812f7b5aa9a26d80a11. Scoped tests 29/29; stale source, digest and UTF-8 cuts rejected. Historical chunks unchanged. Workspace and serving admission remain false; no canonical writes or task closure.

2026-12-20 P9/P12 EG2 diagnostic binding: replay PacketReaderOptions pgvector with pinned CPU worker and review-only documentation FTS produced 4 source-bound code rows, 37/52 available feature cells (71.15%), zero complete rows. Independent source/input and FP32 receipt readback passed for 4 rows; inference was not independently recomputed. Receipt .tmp/review/goal-mixed-eg2-bound-20261220-v1.json SHA-256 dce64e36d8814ac309ceceabd7f2a40fcc3382718b0f1cd3f5c0f1a872064ea2. Python 13/13 and Node 8/8 tests passed including substituted identity and score rejection. GraphSAGE, PPR and AST depth remain unavailable; workspace admission, Turbo8 serving and learned ranking remain blocked. No canonical writes or task closure.

2026-12-20 P9/P12 structural diagnostics: source-digest checked Tree-sitter observations now retain separately labeled strict byte-containment witnesses. Candidate-owned query seeds can carry observed PPR; enclosing declaration depth uses the existing tree encoder depth/16 scaling for diagnostic projection. PacketReaderOptions pgvector replay .tmp/review/goal-mixed-depth-ppr-20261220-v1.json SHA-256 91be5b4ad187ca443324b2e6f4d229f39bf8058ae07a0b5fc3bac64b2c4c4db8: 40/52 cells (76.92%), PPR 1/4, AST depth 2/4, GraphSAGE 0/4; diagnostic DAG passed. Python 19/19 and Node 5/5 tests passed. No complete rows; graph and workspace admission and production ranking remain unproven. No canonical writes or task closure.

2026-12-20 P9/P12 exact-symbol binding: Python requires matching candidate, source, workspace, query identifier and symbol version/span digest for positive hits. Mixed and symbol-only callers supply existing registry/CST evidence. Replay .tmp/review/goal-mixed-symbol-proof-20261220-v1.json SHA-256 ea18a4f1b5e4758a131d097fba2ab2fb6a1599f4f3c39bf914e52a38cd6d20f8: 40/52 cells (76.92%), diagnostic DAG passed; 19 Python and 14 Node tests passed. Stale source and unrelated query rejected. No additional feature availability claimed. Workspace, graph encoder and serving admission remain unproven. No canonical writes or task closure.

2026-12-20 P9/P12 compiler-reference diagnostic: source-bound same-file TypeScript references are recomputed independently; untrained GraphSAGE remains unavailable for canonical features. Replay .tmp/review/goal-mixed-compiler-refs-20261220-v2.json SHA-256 933b1224e8614171d7a3074e501197e87597fb802451b71443b72dc5681fef62. Two reference spans independently resolved; 42/52 diagnostic cells (80.77%), 0 complete rows, diagnostic DAG passed. Node 10/10 and Python 20/20 tests passed. Frontend check passed with 7 existing CSS warnings. Workspace/projection admission and reviewed checkpoint remain blocked; no canonical writes or task closure.

Independent sparse PPR readback verified all four candidate scores against the pinned query and 24-node / 37-edge diagnostic graph, including seed reconstruction and mass conservation. scripts/atlas/verify-mixed-ppr-readback-v1.py; adversarial test passed. This remains diagnostic graph evidence and grants no graph admission.

P12 frontend diagnostic readback: the admin diagnostics view now validates a bounded summary against the pinned mixed replay and displays all 13 availability counts and observed structural paths. Actual readback: 4 candidates, 0 complete rows, 4 paths; workspace unavailable. Source .tmp/review/goal-mixed-compiler-refs-20261220-v2.json SHA-256 933b1224e8614171d7a3074e501197e87597fb802451b71443b72dc5681fef62. SOM coordinate view reads 128 measured rows with missing dimensions explicit. Focused Node 2/2, frontend Vitest 1/1 passed; frontend check 0 errors, 7 existing CSS warnings before final path display changes. Live browser and authenticated serving remain unproven.

P12 current readback: Go health reports READY_EG2 for query worker only; codebase_search.ready=false, EG2_TURBO8_MRL512_PROJECTION_BINDING_MISSING. Existing admin diagnostics now validates the pinned replay summary against source bytes, displays feature counts and structural paths, and renders the separate SOM coordinate projection. Frontend check 0 errors / 7 existing CSS warnings; scoped verified-context and top-K suites 41/41 passed from frontend root. Diagnostic summary readback passed for 4 candidates and 128 SOM points. Authenticated live ACE and production serving remain unproven.

P0/P12 binding proposal readback: `.tmp/review/goal-turbo8-binding-source-evidence-v3.json` SHA-256 `68f26357a94afa36381274d20f946dc388dfebc0f113892468218e746e8e19d1` binds the registry audit and source-bound canary. Both collections show 8/8 numerical parity and 0 admitted. The canary's source workspace `47073e90…` differs from the observed mapping workspace `e24bb971…`. Proposed registry fields remain review-only. Point-level generation provenance and workspace admission/write authorization remain required. Scoped Node tests 9/9 passed. No datastore changes or task closure.

P9/P12 RLM scope hardening: capture the request and initial ordinal map before asynchronous retrieval so caller mutation and reused maps cannot expand or conceal changes to the admitted cohort. Scoped RLM tests 16/16 passed. Frontend check passed with 0 errors and 7 existing CSS warnings after correcting the diagnostic schema's Zod record signature. Live serving remains blocked.

P9/P12 RLM inspection hardening: propagate deadlines to retrieval and inspection owners, require scoped inspection permissions and grant checks before and after reads, and enforce tokenizer, byte, depth and candidate limits. The runtime now accepts the trusted search-scope resolver. Scoped RLM tests 23/23 passed; frontend check passed with 0 errors and 7 existing CSS warnings. Trusted live scope, inspection grants and serving tokenizer still require server wiring. No live admission or task closure.

# Parent Atlas Workstation Phase 133–134

**Status:** ACTIVE — DEV qualification and end-to-end integration, not production promotion  
**Updated:** December 17, 2026  
**Scope:** EG2/MRL retrieval, LangGraph checkpoint/replay, correlated observability, ACE synthesis, derived graph/topology, bounded numerical evaluation, and evidence-based task recommendations.  
**Companion:** `next_steps/active/END_TO_END_GAP_CHECKLIST.md` (December 17 revision). Existing OpenSpec ledgers, controllers, source admission and task-bound proof remain authoritative.

> Replace the July install-first plan with a verify-and-wire plan. A package being installed, a service replying HTTP 200, a passing unit test, and an admitted end-to-end capability are different states. This document is based on recent operator reports and previously inspected repository source; recheck the current local checkout and live services before changing anything.

---

## 1. Current Truth — December 17, 2026

| Component | Latest reported evidence | Remaining work |
|---|---|---|
| LangGraph + PG checkpointer | Installed/used per original phase document; verify current package versions and active callers | Scoped checkpoint restore, interrupt/resume, failure/retry and tool idempotency proof |
| OTel + Langfuse | OTel dependencies and existing `observability/opentelemetry.ts` bootstrap/spec were found in the repository; Langfuse exists | Enable the **existing** bootstrap through intended runtime configuration and prove correlated route/export spans; no duplicate SDK |
| PG18 | 285,316 code chunks; 159,516 EG2 rows (55.91% raw ratio); 274,428 historical EG1 rows | Qualify source eligibility, current revisions, original FP32 and projection bindings; separately measure packet coverage |
| EG2 CPU `:8094` / TRT RTX `:18094` | Latest handoff compared 132 real queries under two recipes and reran 1,000 exact-input chunk queries | Numerical gate narrowly missed; reviewed relevance outstanding; explicit CPU-query/RTX-document admission needed |
| Go `:8100` | Local commit `cefd270dcea` reports Go tests/vet pass; image not rebuilt or deployed | Harden receipt binding and admission, qualify actual live worker identities, approve deployment, then GPU-offline retrieval replay |
| Qdrant / TurboVec | Turbo8 historical frozen-cohort results measured; TurboVec `:8791` last reported offline | Current projection generation and CPU candidate-quality/end-to-end latency tournament |
| SvelteKit / ACE | 135/135 focused tests and clean Svelte check reported; definition-first ranking and whole-function evidence work in live ask sample | Restore app if down; authenticated route, SSE cancellation/reconnect, checkpoint and ContextManifest proof |
| Graphify / Neo4j / `:8098` | Superseded graph snapshots; imports-only CPU/GPU parity previously measured | Current admitted source snapshot, AST membership, dependency replay, qualified NetworkX/cuGraph parity |
| `:8095` parser | Svelte parse observed; tree-sitter failed valid TypeScript in search-runtime.ts | Use existing TS compiler extraction; align persistent symbol/chunk linking; verify Svelte symbol offsets |
| Synthesis `:8090` | Ornith/Gemma-based llama-server; latest GPU reference run required exclusive lease and Ornith stopped | Verify deployed model digest, intended 64K context, Q8_0 KV and service restore; do not assume the historical hforf.gguf still serves |
| Arrow / NVMe | Historical Arrow 21.1.0 and bounded IPC split/packet-key proof; check current lockfiles and contracts | Current EG2 provenance, ordinal/packet-key join, split leakage, null masks, checksum and streamed replay |
| Packet identity and enrichment | Historical packet-level tree_node_id, feature_id, title_id, domain_class completeness; chunk summaries 40,306/285,316 (14.13%) | Re-census packet-specific coverage and lineage; do not substitute chunk summary or EG2 coverage percentages |
| Neural learning | P4.17: 0/5 inspected checkpoints compatible; P4.15 training gate exits 78 | Keep AE, JEPA, QLoRA/SFT, DSPy optimization and learned ranking gated; prove owner-specific prerequisites |

The arithmetic gap of 125,800 EG2 rows is **not** an approved queue. Changed-file indexing, current source bindings, canonical embedding writes and Qdrant projection activation are distinct operations. Historical 384D, EG1/Nomic and old checkpoints are not fallback representations in the EG2 profile.

### Readiness terminology

- **IMPLEMENTED:** owner code exists.
- **MEASURED:** a specific cohort/test ran; not a serving or authority claim.
- **BLOCKED:** named dependency, permission, or quality gate failed/not satisfied.
- **ADMITTED:** current scoped receipt authorizes the defined action.
- **VERIFIED:** independent outcome/readback and task-bound evidence pass.
- Only the corresponding existing OpenSpec ledger may be updated based on its required proof.

---

## 2. Updated architecture and hardware boundaries

```text
SvelteKit SSE / ACE / research / OpenSpec workboard
  -> scope + source admission + thread_id / run_id
  -> exact cache / semantic context candidate / miss
  -> SearchRuntime [one fusion owner]
       |-- exact symbol, sourceRef, error code, BM25/PG18
       |-- EG2 CPU query :8094 -> eligible RTX document corpus
       |-- Qdrant Turbo8 / MRL and optional TurboVec candidate arms
  -> dedup + PG18 original EG2 FP32 rescore
  -> AST occurrence/symbol expansion :8095
  -> bounded graph PPR / KNN / KAG :8098 + Neo4j
  -> 13D query-dependent ranking ABI + separate static 5D utility
  -> deterministic selection / qualified shadow ranker
  -> HMM advisory -> FSM authorization
  -> ACE discovery / hardening / compression + ContextManifest
  -> <=4096 serialized evidence tokens
  -> llama-server :8090 (64K context baseline)
  -> cited SSE answer + llm_synthesis_events + recommendations
  -> reviewed task -> authorized DAG execution -> independent validation
  -> PG18 task proof/outbox -> checkpoint/readback -> selective invalidation

Separate asynchronous, leased RTX lane:
  immutable admitted source -> 512-token-aware EG2 document preparation
  -> :18094 TRT inference -> original 768D FP32 + provenance in PG18
  -> independently admitted projection build -> Qdrant / derived artifacts
```

### Execution lanes (do not collapse them)

| Lane | Runtime and purpose | Constraints |
|---|---|---|
| CPU query encoder | :8094 EG2 Q8 ONNX | Exact input recipe/fingerprint and compatibility receipt |
| RTX document encoder | :18094 TRT EG2 | Exclusive GPU lease, bounded writes, original FP32 retained |
| Server synthesis | :8090 llama-server | Keep intended 64K and Q8_0 KV; no concurrent GPU workload when VRAM unavailable |
| Numerical helpers | existing NumPy/BLAS, native C++ SIMD, LibTorch, PyTorch | CPU-first; independently measure CUDA; no automatic Triton installation |
| Graph compute | :8098 NetworkX oracle, optional nx-cuGraph/cuGraph backend | Same admitted snapshot; recorded dispatch, supported algorithms, CPU fallback explicit |
| Browser | existing Svelte/ONNX/WASM/WebGPU paths | Untrusted derived presentation/assistance; no canonical write authority |
| Storage | PG18 canonical, SeaweedFS original evidence objects, derived Qdrant/Neo4j/Valkey/Arrow/NVMe | Revision-qualified readback; legal evidence and codebase scopes separate |

**Benchmark envelope (proposed):** i7-11700F, RTX 3060 Ti 8 GB, Windows 10/WSL2 and Docker. At most four worker processes and six aggregate numerical compute threads for a benchmark, not four workers each with six BLAS threads. Use one BLAS process × six threads or four workers × one thread; confirm actual RSS/threads/disk headroom. Stop or queue GPU experiments if the active owner/lease disallows them. Measure CPU ISA dispatch; use AVX2 baseline, AVX-512 only if runtime supported and parity-tested. No unapproved global service configuration change.

---

# Phase 133 — Restore and prove the workstation execution path

## 133-A. P0: CPU EG2 to RTX document representation qualification

### Latest measured result

132 real text questions evaluated under two preparation recipes (the same queries, not 264 independent observations). Separately, 1,000 stored chunks were used as diagnostic queries. The initial 903/1,000 exact digest matches exposed a title/sourceRef mismatch; using the correct mapped sourceRef yielded 1,000 exact-input matches. This was a test-input correction, not a change to stored vectors.

| Diagnostic | Reported result | Original proposed numerical gate |
|---|---:|---|
| Real code-query recipe: tie-aware neighbor agreement@10 | 98.3% | 99.0% — missed by 0.7 percentage points |
| Real retrieval-query recipe: @10 | 98.7% | 99.0% — missed by 0.3 points |
| Stored chunks after digest repair: @10 | 98.6% | 99.0% — missed by 0.4 points |
| Stored chunks: cosine mean / min | 0.99992 / 0.9938 | Numerical diagnostic only |

High cosine and numerical neighbor agreement are not reviewed relevance. Freeze the original margin; do not retrospectively label a miss as PASS. A DEV-only exception must be explicitly authorized, scoped, recorded and revocable. G5 reviewed relevance remains outstanding; evaluate paired Recall@10, nDCG@10, MRR, known-item and per-query/category results with a predeclared non-inferiority margin and confidence intervals.

### Tasks

- [ ] Inspect local HEAD, working tree, `cefd270dcea` and original test evidence. Preserve unrelated edits on `session/2026-12-16-eg2-convergence`.
- [ ] Verify the frozen queries, complete prepared-input hashes and compatibility evidence. Reported files: `.tmp/review/eg2-real-text-queries-frozen-v1.jsonl` and `.tmp/review/eg2-cpu-query-compat-receipt-v1.json`; retain durable checksummed artifact ownership without committing sensitive queries.
- [ ] In the existing Go qualification owner, require exact match of CPU artifact/manifest/encoder/tokenizer/recipe, RTX document producer revision and representation, cohort/projection generation, scope and admission state. A hardcoded receipt checksum plus a syntactically valid digest is insufficient to prove those identities. Validate artifact integrity/currentness, authorization and revocation.
- [ ] Add wrong-but-well-formed digest, wrong recipe, wrong RTX producer, missing/modified/unadmitted receipt, stale binding and wrong live worker negative tests. Maintain fail-closed health/readiness and explicit refusal; do not introduce silent fallback.
- [ ] Keep Qdrant document filter matched to the **TRT RTX document** model revision, not the CPU query model revision. Canonical document representation: `semantic_768_eg2_trt_rtx_v1`.
- [ ] Only after qualification or explicitly admitted DEV exception, obtain deployment approval; rebuild/recreate the scoped Go service, verify HTTP/gRPC and actual query path, and demonstrate CPU retrieval while `:18094` is offline. Rollback to prior image/config if qualification or replay fails.
- [ ] Verify the reference corpus, Qdrant projection bindings and SearchRuntime exact/BM25/dense/hybrid behavior independently. Do not count Turbo8 and TurboVec as separate dense votes.

**Exit gate:** Verified profile and live retrieval, including negative tests, GPU-offline operation, explicit quality status, unchanged source authority and rollback evidence. No deployment while receipt identity binding is unproven.

**Owners:** `services/go-retrieval-service/main.go`, `eg2_health_qualification_test.go`, existing projection and receipt owners; EG2 OpenSpec G4/G5 and P5.20.

## 133-B. P0/P1: LangGraph persistence and scoped conversation state

Reuse the installed Postgres checkpointer rather than create a parallel session store. LangGraph checkpoints are workflow execution state; they are not canonical case evidence, task completion, authorization, or the chat transcript.

- [ ] Inspect lockfiles, runtime callers, existing DB migrations and schemas for checkpoint state, `admin_ai_chat_sessions`, `ai_chat_sessions`, `yorha_chat_sessions`, cases/evidence and their actual relationships. Do not assume three chat tables are interchangeable or create a fourth without evidence.
- [ ] Define a stable authorized mapping between session, thread_id, tenant/actor, case/workspace, graph version and run_id; check permission **before** checkpoint lookup and resume. A guessed thread_id must not grant access. Explicitly bind checkpoint namespace/scope.
- [ ] Propagate `configurable.thread_id` through real checkpoint-enabled invocations. Persist bounded workflow state and immutable artifact refs rather than raw oversized evidence, private reasoning, credentials or duplicate full transcripts.
- [ ] Test fresh thread -> checkpoint -> new process/session restore -> deterministic next step. Add interrupt/review/resume, duplicate request, concurrent resume, changed permission, changed source revision, stale graph/checkpoint version, cancellation and database unavailable cases.
- [ ] Use existing attempt/outbox/idempotency owners for tool actions and mutation DAGs; replay of a checkpoint must not execute a completed side effect again. Durable task proof lives in existing PG18 owners, not a checkpoint flag.
- [ ] Prove source/ContextManifest compatibility at resume. Re-retrieve if a referenced source or ranking policy changed; no stale citation reuse.

**Candidate file targets inherited from July (locate real implementations before editing):**
- `sveltekit-frontend/src/lib/server/agent/supervisor.ts`
- `sveltekit-frontend/src/lib/server/ai/langgraph-client.ts`
- `sveltekit-frontend/src/routes/api/agent/investigate/+server.ts`
- `sveltekit-frontend/src/routes/api/research/concurrent-deep/+server.ts`
- Existing DB/schema, session authentication and LangGraph checkpointer owners.

**Exit gate:** Cross-process restore proof, scoped access denial tests, exactly-once-equivalent tool behavior under retry, durable receipt references and a real route replay.

## 133-C. P1: OpenTelemetry, Langfuse and execution evidence

**Do not reinstall OTel by default.** Repository inspection already found an SDK/bootstrap. Audit actual startup, installed dependency declarations, exporter configuration and runtime flags first.

- [ ] Locate `sveltekit-frontend/src/lib/server/observability/opentelemetry.ts`, its spec and application bootstrap. Confirm a single instrumented lifecycle; keep existing Langfuse application traces.
- [ ] Correlate frontend request -> graph/run -> cache outcome -> EG2 query -> Go HTTP/gRPC -> fusion -> exact rescore -> AST/graph -> ACE passes -> model synthesis -> `llm_synthesis_events` -> recommendations/validation. Propagate trace context across process and async boundaries; use bounded attributes and receipt IDs rather than raw payloads.
- [ ] Emit spans for ACP/tool dispatch, HMM state/FSM guard, materializer, checkpoint restore, queue/outbox attempts, cancellation, rejected source and degraded fallback.
- [ ] Verify a real exported trace and corresponding PG18 event readback; test exporter disabled/unreachable, timeout and sensitive-field redaction. Trace failure must not falsify a successful or failed application action.
- [ ] Track p50/p95, encoder and corpus revision, candidate count/fanout, cache hit/near/reject/miss, actual evidence tokens, and end-to-end latency. No raw privileged content or hidden reasoning in telemetry.

**Exit gate:** One trace correlates a completed or explicitly declined real request across the active services. OTel is execution evidence, Langfuse is an application tracing surface, and neither grants canonical authority.

## 133-D. P0/P1: Current graph, source and AST evidence

- [ ] Read current Graphify admission/snapshot, terminal execution, source binding and eligibility reports. Resolve drift through existing admission owners; no bypass or silent revision restamping.
- [ ] Reconcile changed-file indexing and missing-exact-source manifests separately, including the two reported 2,735-file populations. Audit disk, storage backups and S3 credential rotation before large writes.
- [ ] Re-run the 411-chunk two-file canary (main.go, search-runtime.ts) as dry-run: exact source revision, byte spans, full/partial/multi-chunk symbol occurrence and missing coverage. Align TypeScript compiler and Go AST extraction with persistent linking; validate Svelte compiler/sidecar provenance. A successful Svelte parse is not complete symbol extraction.
- [ ] Use current graph edges only after source eligibility and observed relation provenance. Keep CALLS/IMPORTS distinct from similarity KNN or inferred ontology facts.
- [ ] Verify NetworkX CPU oracle, then optional GPU backend dispatch with identical graph, weights, direction, seeds and convergence settings. Measure transfer/dispatch overhead, tolerance and top-k/PageRank/Louvain agreement where supported. Verify actual dispatch; a responding `:8098` alone does not establish CUDA execution.
- [ ] Restore `find_dependencies` on known current symbols and demonstrate truthful abstention on stale/missing sources. Scale 2 -> 10 -> 100 -> 1,000 files only after scoped review and granted writes.

**Owners:** Existing Graphify admission/execution ledger, `scripts/atlas/lib/chunk-source-span-v1.mjs`, `scripts/graphify/lib/ts-ast-extractor.mjs`, existing NLP/graph bridge, Neo4j derived projection. Do not rewrite NetworkX algorithms merely to enable a backend.

## 133-E. P1: Real ACE, runtime cache, browser and synthesis replay

- [ ] Reuse runtime-cache contracts, SOM-neighbor and packet LOD helpers. Exact cache hit can be reused only after scope and version checks; near hit nominates context, not automatic answer reuse. Explicit rejected/miss outcomes; no health-check writes.
- [ ] Verify real route -> `recordPromotionDecision` -> canonical durable decision readback. The policy already attempts persistence; test failures, duplicates, authorization and replay rather than introducing a competing table.
- [ ] Run ACE discovery -> hardening -> compression and produce a scoped ContextManifest with source refs, exact spans, evidence IDs and qualification status. Count complete serialized JSON with the actual synthesis tokenizer, enforcing <=4096 evidence tokens independently of the model's 64K context. Preserve definitions and relevant branches; when functions are long, select source-backed spans rather than expanding without bound.
- [ ] Connect the existing `llm_synthesis_events` owner to the outcome: ANSWERED, PARTIAL, ABSTAINED, BLOCKED or FAILED, source/manifest refs, model and policy identity, query/run/actor scope, cache/latency, validation and reviewed recommendation status. Inspect actual schema first; do not store hidden reasoning.
- [ ] Verify authenticated route and browser SSE rendering, cancellation, reconnect, duplicate event IDs, permissions, partial answer and error states. Confirm `:5173`/`:5178` if used. Browser ONNX/WASM/WebGPU is bounded optional assistance; it cannot change canonical data or silently impersonate the server encoder.
- [ ] Keep local IndexedDB/Valkey/Bifrost cache scope explicit: actor/case/workspace, source/representation/model/ranking/template revision, checkpoint namespace. TTL is not freshness; test stale, wrong scope, wrong encoder and eviction.
- [ ] Keep NVMe warm KV cache as later isolated measurement: only same compatible model, tokenizer, context/rope, KV representation, runtime and prefix identity; verify restore before claiming saved prefill. Not a Phase 133 blocker.

**Exit gate:** Actual authenticated cold/warm/repeat SSE or ACE replay, citations checked against current source, bounded context, checkpoint restore, denied stale/cross-scope negative tests, correlated trace and durable synthesis/promotion readback.

---

# Phase 134 — EG2 representation tournament and derived intelligence

Phase 134 CPU experiments may proceed read-only on a frozen admitted cohort in parallel with unresolved GPU/service gates, subject to the total workstation resource cap. Canonical backfill, training, writeback and promotion remain independently gated.

## 134-A. Representation contract and memory-efficient evaluation

| Representation | Width | Purpose |
|---|---|---|
| Original EG2 `semantic_768_eg2_trt_rtx_v1` | 768 FP32 | Exact reference; preserve original producer precision |
| Halfvec | 768 FP16 | Derived precision challenger |
| MRL | 512, 256, 128; 64 experimental | L2-normalized prefixes of admitted EG2 768; not an independent model |
| Qdrant Turbo8 | 768/512 current design | Quantized candidate discovery, exact FP32 refinement |
| TurboVec | 128/64 INT4 or lower-bit experiment | CPU candidate prefilter, independent memory/latency benchmark |
| PCA / SVD | 512/256/128/64 | Training-only fitted reduction; same preprocessing/transform for query/docs |
| Nested AE | 768→512→256→128; 64 qualified prefix | Learned latent challenger; actual decoder/normalization from checkpoint contract |
| JEPA | EG2 768 input, checkpoint-defined output | Experimental predicted-representation signal |
| 13D / static 5D / topology 4D | Separate ABIs | Ranking, utility and topology respectively; not embedding substitutes |

Pin prepared input bytes, producer and artifact identities, source revision, transform and normalization, dataset/split hashes and row ordinals. EG2 document/query recipes must match actual encoder contracts and respect the model's complete 512-token prepared input bound. In particular use mapped sourceRef in the document title; avoid accidental double prefixes.

### Existing benchmark evidence, not promotion

P4.14/P4.16 historical frozen 131,697 FP32 rows, 18,126 source refs, 1,000 stored-vector queries; report same-file exclusion and ties, confirm cohort independently. Turbo8 768 direct @10 .9786 -> .9964 with Top200+FP32; MRL512 Turbo8 .8901 -> .9950; exact MRL512/256/128 candidate Top200+FP32 1.0000/.9991/.9685. These are reference-neighbor metrics, not reviewed real-query relevance or live end-to-end latency. Historical PCA4D/SOM16×16 had poor retrieval recall; keep visualization/topology out of mandatory dense gating.

### Proposed bounded tournament

- [ ] Reuse existing numerical owners. Freeze 512/2,048/8,192/16,384 admitted rows and stable train/validation/test splits (group by source/file/revision where needed to avoid leakage). Use the separately frozen real-query set and held-out reviewed labels. Do not tune on final test data.
- [ ] Compare original FP32, halfvec, MRL512/256/128, Turbo8, TurboVec128/64, PCA/SVD at matched widths. Fit PCA/SVD on train only; normalize according to the declared transform; apply same transform to queries/documents.
- [ ] Evaluate scalar and actual supported SIMD paths; optionally CUDA/cuVS or LibTorch on a permitted lease. TopK 50/100/200/500/1,000, exact FP32 refinement, deterministic ties, independent exact/BM25 nomination. Measure candidate recall separately from final recall and end-to-end p50/p95, RAM/RSS, page faults, CPU/GPU utilization and transfer/storage cost.
- [ ] Tile exact cosine: query batches 1/8/16/32; document tiles 2,048/4,096/8,192. Maintain running TopK. No full N×N similarity matrix: 131,697² FP32 would consume ~64.6 GiB before temporary buffers. A 32×8,192 FP32 score block is 1 MiB; 768D FP32 document tile is 24 MiB.
- [ ] Stream Arrow IPC/Parquet/CSR or checksummed NVMe mmap with bounded working buffers, ordinal maps, PFB1 availability masks and validated splits. At 16,384 rows, EG2 768 FP32 ≈48 MiB; MRL512/256/128 FP16 ≈16/8/4 MiB; TurboVec128 INT4 ≈1 MiB; 13D FP32 ≈0.81 MiB; static 5D ≈0.31 MiB. Numbers are raw payload only, not full-index or process memory.
- [ ] Reuse existing NES numerical LOD concept: 16B sign, 32B 2-bit, 64B INT4, 16B envelope per 128-byte block, ≈2 MiB at 16,384 rows. Validate checksum, scale, signed nibble decode, scalar/SIMD parity and exact-rescore quality. Keep texture streaming/visual layout separate from source truth and ACE packet LOD.

**Exit gate:** Reproducible cohort, original reference, quality/resource matrix, explicit winner or no-promotion decision. Full-corpus promotion/legacy retirement requires separate validation; a bounded CPU tournament can be useful before backfill completes.

## 134-B. Derived topology: KMeans, E-means, SOM and graph classification

- [ ] Reuse existing CPU KMeans/E-means and SOM 20×20 (400 cells); isolate environment and compare K=16/32/64/128 on same admitted vectors and ordinals. Evaluate 5/8/16 SOM epochs, stability across seeds, occupancy, quantization/topographic error, inertia/silhouette where appropriate, runtime/RSS, and effect on candidate recall.
- [ ] Start with MRL128/256 and fitted PCA/SVD challengers. Measure KNN TopK with bounded fanout (e.g. 8, 16, 32), exact verification, no N×N adjacency; distinguish KNN similarities from observed source graph edges.
- [ ] Derive PPR/centrality/cluster/SOM assignments from current admitted graph/vectors only. Benchmark NetworkX/cuGraph parity using same graph. Use PCA4D/2D topology and LOD for visual exploration; never use compact coordinates as sole retrieval gate.
- [ ] Map results to existing derived-metrics owner, with generation/source/representation/algorithm/seed/version and artifact receipt. Perform dry-run then authorized canary and readback; no raw runtime-packet write into canonical identity or ontology.
- [ ] Compare existing CPU reference with optional GPU only after lease and benchmark admission. Keep LibTorch, PyTorch, TensorRT, Triton, ONNX and browser lanes explicit.

**Candidate owners:** `scripts/atlas/run-som-on-chunks.mjs`, `gpu-kmeans-clustering.mts` (July targets, existence and actual callers to verify), `python/atlas_compute/unsupervised_topology_tang_pipeline_v1.py`, `python/atlas_corpus_lib/`, existing :8098 and graph projection owners.

## 134-C. Ranking ABI and recommendations before learned promotion

Canonical query-dependent 13D order (retain availability masks):
`eg2_768_cos`, `eg2_512_cos`, `eg2_256_cos`, `eg2_128_cos`, `bm25_csr_norm`, `byte_ngram_csr_norm`, `obo_overlap`, `tree_graphsage_cos`, `ppr_score`, `explicit_symbol_hit`, `user_term_weight_norm`, `ast_depth_norm`, `byte_span_log_norm`.

Independent static 5D ABI `atlas.feature-matrix-5.entropy-first.v2`:
`entropy_norm`, `ast_signal`, `domain_fit`, `authority_norm`, `execution_utility`.

- [ ] Keep 13D, static 5D and 4D topology separate. A PCA13→5 experiment is not the static 5D ABI. Do not zero-fill missing graph features as if measured; existing four-head ONNX 13D input has no mask input and reported XGBoost 16D contract differs; require a compatible owner-specific ABI before training/serving.
- [ ] Reuse SearchRuntime RRF/dedup and deterministic rank baseline. Preserve four-head intended outputs (relevance, domain, abstention, recommendation), HMM advisory state and FSM authorization guards. Compare any challenger on frozen reviewed labels and shadow-only traffic.
- [ ] Decode INT4/INT8 compressed features for existing compatible rankers. XGBoost histogram binning (e.g. max_bin=16) is not proof of native INT4 model inference. Report accuracy, calibration, latency and feature coverage.
- [ ] Link `llm_synthesis_events`, current OpenSpec task IDs, dependencies, known helper symbols/sourceRefs and execution receipts. Generate Top10 actionable tasks / Top100 evidence candidates / Top1,000 offline nominations (proposed ceilings), with blocker reason, next action, authority/gate and proof target. Exclude completed or superseded work from actionable suggestions.
- [ ] Prioritize deterministic recommendations before learning: unblock current source/Go/ACE gates, then high-evidence dependent tasks, then numerical research. Use BM25 plus admitted EG2 and symbol/graph match; no fabricated task ID, dependency or completion.
- [ ] Historical custom XGBoost gate: ≥500 traces, ≥200 reviewed reward labels, ≥80% feature coverage, held-out nDCG@10 no worse than baseline; verify current ledger and any stricter per-class/coverage requirements. Do not treat these counts alone as training authority.
- [ ] DSPy/GEPA optimize prompts/system behavior above retrieval using approved examples and metrics; they do not define canonical vector identity, bypass tool authorization or certify task completion.

## 134-D. AE, JEPA, QLoRA and GPU training gates

The July document used `GEPA` in file names for a section whose acceptance criteria concern **JEPA**. They are distinct: JEPA predicts representations; GEPA is a prompt/program optimization research lane. Locate actual owner scripts rather than renaming them or merging the goals.

- [ ] Confirm current `python/train_latent_autoencoder.py` and `python/atlas_compute/latent_autoencoder.py` contracts. Preserve `TRAINING_AUTHORITY_PROVEN=False` until existing controllers authorize training. AE64 is a derived prefix of the learned 128D code only where the actual checkpoint contract defines it. Never substitute the first 64 dimensions of untransformed EG2 for learned AE.
- [ ] Verify trainer/exporter/decoder identity and parity, loss/normalization contract, train-only dataset and held-out retrieval comparison. P4.15/P4.17 remain blocked pending authority and compatible checkpoint; do not promote historical checkpoints by width.
- [ ] Reuse `scripts/atlas/train-packet-jepa.py` (768D input already enforced), audit `export-packet-jepa-training-pairs.mjs` (legacy/historical-only at inspected revision) and `score-packet-jepa-similarity.mjs` for current EG2 provenance/write policy. Use reviewed pairs, masks and current eligible packet bindings; evaluate MRR/nDCG@10 and coverage. Keep JEPA out of live reranking until admitted.
- [ ] Treat QLoRA/SFT and reward/distillation as separate tasks requiring approved data, privacy review, compatible model/checkpoint, train/eval/test isolation, held-out evaluation and explicit training authority. Do not export private chat/case evidence or use unreviewed synthesis events as labels.
- [ ] Gradient checkpointing stays off by default; only test for real training workloads, not simple inference/clustering. With approved lease and comparable seeds, batch/effective batch and optimizer, benchmark off/on and relevant segment choices. Original proposed promotion criterion: ≥20% reduction in peak allocated VRAM and <1% validation-loss regression (state relative-loss formula and baseline). Record reserved/allocated VRAM, RSS, examples/s, step/epoch latency, gradient norms, NaN/Inf, OOM, checkpoint size, and held-out quality; report trade-offs. Full GPU lease and training permission still required.

**Exit gate:** Independent model/checkpoint/provenance admission and reproducible held-out quality above the applicable baseline. If not satisfied, keep research-only, with a recorded failure/blocked reason. Phase 133 production-style replay does not depend on promotion of experimental neural models.

---

## 3. Install versus reuse

| Component | Action now |
|---|---|
| LangGraph, PG checkpointer, Langfuse, OTel, AI SDK, MCP, Redis/Valkey, PG, Qdrant, RabbitMQ | Audit declared versions, lockfiles and actual callers. Reuse existing owners; install only a verified missing dependency needed by an approved test or workload. |
| Arrow IPC / Python numerical stack / LibTorch | Reuse existing implementations; validate actual version and binary/ABI compatibility. No broad upgrade just to satisfy an old plan. |
| nx-cuGraph / RAPIDS/cuVS | Optional backend/environment-specific dependencies only after supported-algorithm and environment/driver checks. Prove CPU path first. |
| Triton / new ONNX conversions / additional LLM models | Not required for this phase. No new hot-path model conversion or speculative runtime. |
| New DB schema | Not presumed. Inspect the current canonical tables, owners and migrations; propose only evidence-backed schema gap. |

---

## 4. Spec evaluation matrix (required before closure)

| Gate | Proof |
|---|---|
| G4 / G5 / P5.20 | Exact identity/admission negative tests, separate numerical and reviewed relevance receipts, live Go CPU-query/RTX-document profile after permitted deploy |
| Checkpoint/replay | Thread-scoped restore across process, replay idempotency, cross-actor/case deny, stale source handling, interrupt/resume |
| OTel/Langfuse | Correlated real retrieval/ACP/ACE/materializer/checkpoint spans, exporter/readback and redact/error tests |
| Runtime-cache | Real route exact/near/reject/miss, durable decision readback, wrong scope/currentness negative controls |
| AST / Graphify | Exact occurrence/chunk/revision join, current observed graph, dependency replay; CPU/GPU parity independently |
| ACE / SSE | <=4096 complete serialized evidence tokens, verified citations, cancel/reconnect and repeat behavior, durable synthesis event |
| Numerical | Fixed cohort, original FP32 reference, valid Arrow row/split/mask/float buffers, numerical and reviewed relevance, bounded fanout/RSS/p95 |
| Topology | Same-cohort KMeans/E-means/SOM20×20 benchmark, derived provenance and authorized writeback proof only |
| Learning | Failed gate prevents training/promotion; checkpoint compatibility, reproducible holdout, explicit authority; no hidden/private data export |
| Recommendations | Existing OpenSpec IDs, blockers/dependencies and proof, ranker ABI parity/shadow evaluation, independent execution validation |
| End-to-end proof | Authenticated query -> scoped retrieval -> original source -> ACE -> synthesis -> approved task -> validator -> admitted PG18 proof -> outbox/readback |

Rerun `npm run atlas:training:readiness` only after inspecting current script/flags; July's READY_WITH_BLOCKERS result is historical. Report current result with timestamp, denominators and artifacts. Do not pronounce new coverage or completion percentages without current measurements.

---

## 5. OpenSpec workboard priorities and next execution order

Map these work packages onto existing task IDs rather than create another authoritative ledger. Historical December 15 counts: governed compute 126/180 (70.0%), ML-graph convergence 88/296 (29.7%), combined 214/476 (45.0%). These are **two ledgers only**, not the entire OpenSpec workboard or current verified completion.

| Rank | Work package | Next bounded deliverable | Gate |
|---:|---|---|---|
| 1 | 133-A / P5.20 | Audit receipt against actual identities; wrong-valid-digest tests; numerical deviation and reviewed relevance decision | G4/G5 / admission |
| 2 | 133-D source/readiness | Current grants, leases, disk/backup, two-file AST/chunk dry-run; reconcile current Graphify | No writes without authority |
| 3 | 133-B checkpoint | Actual route restore + scope/duplicate safety smoke | PG checkpoint and authorization |
| 4 | 133-C telemetry | Existing bootstrap and correlated trace proof | Runtime config/export |
| 5 | 133-A deploy | Approved scoped Go deployment, CPU-only live retrieval with RTX offline | Receipt + operator approval |
| 6 | 133-D graph | Current admitted graph, dependency replay and qualified projection | Source snapshot / authorized writes |
| 7 | 133-E ACE/SSE | Real cache, ContextManifest, citation and durable synthesis replay | App and retrieval ready |
| 8 | 134-A P4.14/P4.16 | Read-only bounded CPU MRL/TurboVec/PCA/SVD tournament | Eligible frozen cohort |
| 9 | 134-B/C | KMeans/E-means/SOM, 13D/5D compatibility, deterministic recommendations and shadow ranking | Derived-metrics/feature proof |
| 10 | 134-D P4.15/P4.17 | AE/JEPA/QLoRA/GEPA owner-specific training plans | Training authority + held-out gates |

Read-only checkpoint/telemetry inspection and bounded numerical experiments may proceed while deployment/source gates are unresolved, if they do not compete with active worker capacity. Graph writes and full-corpus backfill must wait for existing approvals and storage checks. P2 NVMe KV warm cache and speculative GPU optimization follow core replay.

Reuse workboard census and evidence owners:
- Inspect flags and run `node scripts/atlas/build-openspec-workboard-v1.mjs --task-snapshot-stdout --include-secondary-roots` to produce current scoped task census (verify no write mode).
- Reuse `scripts/atlas/openspec-task-extract-v1.py` and `scripts/atlas/audit-openspec-task-evidence-scores-v1.mjs` for task discovery/proof; keep generated artifacts separate from canonical ledger.
- Existing change families: `parent-atlas-eg2-mrl-symbol-reranker-pipeline`, `parent-atlas-neural-prefill-encoder`, `parent-atlas-retrieval-logic-convergence`, `parent-atlas-graph-retrieval-proof`, `parent-atlas-governed-compute-fabric`, `parent-atlas-agentic-repair-fabric`; reconcile actual task IDs against live files.

---

## 6. Copy/paste continuation prompt for the repository agent

> Continue Parent Atlas workstation Phase 133–134 on the current local branch. Start read-only. Read `next_steps/active/END_TO_END_GAP_CHECKLIST.md`, this phase plan, current OpenSpec ledgers and the latest local EG2 qualification artifacts. Report Git HEAD/status and the current verified task census; distinguish checked tasks from receipt-proven completion.
>
> P0: inspect commit `cefd270dcea` and the CPU EG2 query/RTX document qualification path in Go. The 132 real queries under two recipes yielded 98.3% / 98.7% tie-aware agreement@10, and 1,000 digest-matched chunk queries yielded 98.6%; the original 99% numerical gate was missed. Do not downgrade the gate silently. Inspect the actual compatibility receipt and its admission authority; prove exact CPU artifact/recipe, RTX document model revision, projection binding and environment/scope. Add failing tests for correctly formatted wrong digests, wrong producer, missing/unadmitted/modified receipt and stale projection, then fix through the existing owner and rerun focused Go tests/vet. Do not recreate the service or claim production qualification. Return the G5 reviewed-relevance plan and any explicit DEV-only exception decision needed.
>
> While blocked, audit one actual LangGraph checkpoint caller and existing OTel bootstrap with read-only inventory. Locate the existing identity/session/authorization and ContextManifest/synthesis-event owners. Identify the smallest next smoke test, with exact existing OpenSpec task ID and exit receipt. Check Graphify source admission, disk headroom, current GPU lease, and two-file AST/chunk canary eligibility. No bulk index, DB writes, projection promotion, GPU stop/start, secret changes or training without the separate applicable approval and grants.
>
> Keep EG2 768 FP32 reference, MRL512/256/128, exact/BM25 independence, single SearchRuntime fusion, optional Turbo8/TurboVec and FP32 refinement. Later use bounded tiled CPU PCA/SVD and topology experiments (max four worker processes/six aggregate compute threads, no full N×N matrix); preserve AE/JEPA/QLoRA/GEPA training gates. ACE serialized manifest evidence <=4096 tokens, model context separate. Use durable `llm_synthesis_events` and existing task receipts for recommendations, not inferred completion.
>
> Stop after the focused qualification-hardening tests and audit. Return exact changed files, test commands/results, verified vs unverified claims, next task IDs, blockers, resource/approval needs and one recommended next implementation slice. Do not stage unrelated files or push.

---

## End-state rules

- PG18 canonical source/data/permissions and durable proof; original evidence objects preserved. Derived caches, projections, embeddings, topology and checkpoints are versioned, bounded and scoped.
- Keep checkpoint, trace, candidate, answer, recommendation, mutation authorization and completion proof distinct.
- Do not merge EG2 CPU query identity with the RTX document producer; do not adopt latent, quantized or browser-derived values as canonical semantic truth.
- No new competing OpenSpec authority. A task is verified only by its existing admitted proof contract.
- All reported service states and counts need local refresh; the current phase plan is not permission to deploy, mutate data, interrupt services or train.

**Source notes:** July 10 phase supplied by operator, December 17 revised end-to-end checklist, late December 17 CPU/RTX compatibility and Go handoff, previously inspected repository revision e956fa00280c3d8ef8d99a0617043af774bfc212. Resource limits, tournament ranges, execution order and Phase 133/134 partition above are proposed organizational choices; reconcile with existing approved runtime contracts and ledger IDs.

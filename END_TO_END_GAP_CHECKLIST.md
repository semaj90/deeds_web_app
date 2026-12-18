# End-To-End Gap Checklist

**Status**: ACTIVE — DEV, qualification and integration pending  
**Updated**: December 17, 2026  
**Scope**: EG2 768D/MRL retrieval, source and symbol lineage, runtime caching, numerical fanout, ACE synthesis, recommendations and verified execution.  
**Ownership**: Working implementation board; existing OpenSpec task IDs and admitted receipts remain the completion authority.

---

## Current Health Snapshot

Latest reported workstation measurements (not a new live census):

| Capability | Latest evidence | Remaining gap |
|---|---|---|
| ACE `/api/ace/ask` | Definition-first and whole-function evidence demonstrated; 135/135 focused tests, clean Svelte type check | Verify current checkout, route-level ContextManifest, streaming/cancel/reconnect |
| SvelteKit / Caddy | `:5173` last reported down; `:5178` 503 | Restore and test authenticated frontend |
| Go Retrieval `:8100` | 503; RTX-dependent qualification | Explicit admitted CPU-query/RTX-document lane; projection binding |
| CPU EG2 `:8094` | HTTP 200; 1,000-chunk diagnostic reported started, outcome unknown | Prepared-input digest parity; real-text-query qualification |
| RTX EG2 `:18094` | Offline in latest report | Operator-controlled GPU lease for reference queries and document indexing |
| LLM synthesis `:8090` | Ornith reported running; 7,752/8,192 MiB VRAM occupied | Keep active for ordinary CPU retrieval; verify actual model, context and KV settings |
| PG18 codebase | 285,316 chunks; 159,516 EG2 TRT rows (55.91% raw ratio) | Current admitted denominator, representation provenance and source eligibility |
| Historical EG1 | 274,428 rows | Preserve; no fallback into current EG2 profile |
| Qdrant Turbo8 | Frozen-cohort numerical benchmark measured | Current projection generation and independent serving admission outstanding |
| TurboVec `:8791` | Latest report: offline; 128D INT4 lane not qualified | CPU AVX2/AVX-512 candidate tournament |
| AST/NLP `:8095` | Svelte parse demonstrated; TypeScript finder reported 485 errors on `search-runtime.ts` | Compiler provider alignment, pinned grammar provenance, persistent symbol/chunk links |
| Graph `:8098` / Neo4j | Imports-only CPU/GPU parity measured; current dependency snapshots reported superseded | Current qualified graph and `find_dependencies` replay |
| Summaries | 40,306/285,316 chunks (14.13%); separate packet-summary figure previously 26% | Verify each denominator and enrich selectively |
| Valkey / Bifrost `:3040` | Available in latest infrastructure report | Validated exact/near/rejected cache behavior and readback |
| Neural decoder `:8121` | Reported degraded; no current compatible AE checkpoint in five-file audit | Training authority and checkpoint compatibility |
| SeaweedFS `:8333` | 4.36; filer metadata migrated to named volume; 11 buckets reported present | Authenticated object readback, object-data backup and credential rotation |
| OTel / Langfuse | OTel dependencies and bootstrap exist in repository | Verify runtime enablement, correlated traces and safe export |

Do not use the July estimates (97%, 95%, 60%, etc.) as current completion scores. HTTP health, numerical parity, test pass rate, raw row coverage, and admitted task proof are different measurements. The 125,800-row arithmetic gap is not an authorized embedding queue. Reconcile eligible current chunks first.

---

## Architecture Summary

```text
CLIENT: Svelte 5 / SvelteKit, authenticated SSE chat, case UI, OpenSpec workboard
  -> scoped request, permission and source admission
  -> Valkey exact cache / Bifrost semantic nomination / BitFrost context reuse
  -> SearchRuntime (single fusion owner)
       |-- exact symbol / error-code lookup + PG18 ParadeDB BM25 / FTS baseline
       |-- CPU EG2 query :8094 (compatibility admission required in Go :8100)
       |-- EG2 768D FP32 reference / MRL512, 256, 128 candidate discovery
       |-- Qdrant Turbo8 / TurboVec INT4 / PCA / SVD / AE (qualified challengers)
  -> deduplicate, qualify, exact PG18 FP32 refine
  -> AST / symbol / chunk evidence; NLP :8095
  -> bounded Neo4j / NetworkX :8098 PPR / KNN / KAG / HyperGraphRAG
  -> 13D retrieval features + independent 5D task utility + availability masks
  -> deterministic ranking baseline; optional qualified Four-head / XGBoost
  -> HMM advisory state -> FSM authorization guards
  -> ACE pass 1 discovery -> pass 2 hardening -> pass 3 compression
  -> ContextManifest + <=4096 serialized evidence tokens
  -> approved llama-server :8090 (preserve 64K context and Q8_0 baseline)
  -> cited answer, llm_synthesis_events, TopK task/helper recommendations
  -> validated mutation DAG -> independent tests -> PostgreSQL proof receipt
  -> transactional outbox -> selective indexing and cache invalidation

Separate execution: leased RTX EG2 :18094 -> document embeddings -> PG18 ->
qualified projection. Query serving must not require this worker to remain online.
```

PostgreSQL 18 (`:5434`, `legal_ai_db`) owns canonical metadata and admitted representations. Qdrant, Neo4j, caches, Arrow/Parquet, CSR and NVMe LUTs are derived artifacts. SeaweedFS owns original evidence objects. Workstation code and Legal AI evidence have separate data, ACL, cache and training scopes. Browser-local models and IndexedDB are optional UI capabilities, not canonical EG2 writers or authorization authorities.

---

## EG2 Representation and Memory Contract

| Representation | Width | Role |
|---|---:|---|
| `semantic_768_eg2_trt_rtx_v1` | 768 FP32 | Numerical reference: `codebase_chunk_eg2_embeddings.embedding_fp32` |
| EG2 halfvec | 768 FP16 | Derived precision challenger; never manufacture FP32 provenance by casting |
| MRL | 512 / 256 / 128 (64 experimental) | Prefix of admitted 768D vector, then L2 renormalize |
| Turbo8 | 768 / 512 in current design | Quantized candidate projection; exact FP32 refinement |
| TurboVec | 128 / 64 | INT4/2-bit CPU shortlist challenger; zero duplicate fusion vote |
| PCA / SVD | 512 / 256 / 128 / 64 | Fit on training partition; apply identical transform to query and document |
| Nested AE | 768 -> 512 -> 256 -> 128; 64 prefix | Learned 256/128/64 derived representation; training and checkpoint gates closed |
| Packet-JEPA | 768D input; learned output per checkpoint | Experimental predictive signal, not canonical evidence |
| 13D | 13 FP32 + mask | Query-dependent reranking ABI |
| Static 5D | 5 FP32 | Existing independent task/file feature layout, not truncated 13D |
| PCA4D / SOM 20x20 | 4 coordinates / 400 cells | Visualization and topology; not mandatory semantic gating |

Equal widths do not make representations compatible. Pin producer, model/artifact/tokenizer/processor, prepared-input recipe, transform, source revision, normalization, cohort and ordinal map. The historical 384D, EG1 and Nomic lanes are not active EG2 substitutes.

MRL derivation: `z_d = normalize(x[:d])`. Reject invalid/nonfinite/zero-norm vectors. Document recipe: `title: <source_ref> | text: <content.trim()>`; query recipe: `task: code retrieval | query: <query>`. Verify actual worker input bytes and complete 512-token EG2 prepared-input limit; do not silently normalize or duplicate prefixes.

### Existing numerical evidence (December 16, independent verification pending)

P4.14/P4.16: frozen 131,697 FP32 rows, 18,126 source refs, 1,000 stored-vector queries, same-file exclusion, tie-aware Recall@10 against exact FP32. This is numerical agreement, not reviewed text-query relevance.

| Arm | Direct Recall@10 | Top200 -> FP32 refinement |
|---|---:|---:|
| Halfvec 768 exact | .9997 | — |
| Turbo8 768 default | .9786 | .9964 (ef 256) |
| MRL512 Turbo8 | .8901 | .9950 |
| MRL512 exact | .8945 | 1.0000 |
| MRL256 exact | .7778 | .9991 |
| MRL128 exact | .5941 | .9685 |

Qdrant candidate latency excluded PG rescore. No promotion follows automatically. P2.3 file-level silver-label replay: PCA4D and SOM16x16 were poor retrieval gates; higher-dimensional PCA/SVD remain challengers. Imports-only GraphSAGE showed no demonstrated gain. P4.17 found no compatible current AE checkpoint among five inspected files; P4.15 training exits 78 with authority blocked.

### Workstation execution budget (proposed benchmark caps)

- Windows 10 + WSL2 + Docker; i7-11700F; RTX 3060 Ti 8 GB. At most four worker processes and six aggregate numerical compute threads in this experiment (e.g. one BLAS process x six threads or four extraction workers x one thread). Measure actual resource usage; do not change global service configuration.
- Use CPU scalar/AVX2 reference; verify actual AVX-512 runtime support and parity before use. Do not assume GPU availability from a responding `:8098` endpoint. No additional CUDA workload while Ornith owns the GPU absent an approved lease.
- Query batches 1/8/16/32; document tiles 2,048/4,096/8,192. For 32 x 8,192, the FP32 score tile is 1 MiB and the 768D document tile is 24 MiB. Merge running TopK; never materialize the full N x N matrix (~64.6 GiB at N=131,697).
- Start numerical experiments at 512/2,048/8,192/16,384 admitted rows. Target bounded working memory 512 MiB–1 GiB, subject to observed RAM/RSS and free disk. No need to wait for full corpus indexing to test clustering or compression.
- Use streamed Arrow/Parquet/CSR or checksummed binary mmap, immutable ordinal maps, PFB1 masks and existing NES 128-byte numerical LOD blocks (16B sign, 32B 2-bit, 64B INT4, 16B envelope). Packet LOD (identity/summary/context/full) is a separate application contract. GPU texture buffers are visual/derived, not source authority.
- Keep original FP32 references. At 159,516 rows, raw FP32 768 is ~467 MiB, MRL256 FP16 ~78 MiB, TurboVec128 INT4 ~9.74 MiB, 128-byte LOD blocks ~19.47 MiB, 13D FP32 ~7.91 MiB. Excludes indexes, masks, metadata and temporary buffers. Decode packed ranking features for existing models; histogram `max_bin=16` is not proof of INT4 model inference.

---

## What Is Already Wired (Implementation vs Proof)

- Runtime-cache contracts, SOM neighbor lookup, packet LOD and promotion policy code exist. `recordPromotionDecision()` already attempts an INSERT; successful live persistence, callers, idempotency and failure behavior need verification.
- OpenTelemetry dependencies and `observability/opentelemetry.ts` bootstrap/spec exist; do not install a second SDK or assume instrumentation is enabled.
- Packet-JEPA trainer already enforces 768D input; its older exporter is explicitly historical-only and can emit legacy 384D/latent data. Reuse only a sealed EG2 FP32 export with proven provenance. Width checks alone are insufficient.
- Native AVX2/TurboVec, PFB1, LOD and 20x20 SOM/E-means helpers exist; bounded results do not prove current full-corpus serving.
- Existing ACE ContextManifest/checkpoint, graph identity, synthesis event and OpenSpec receipt owners provide integration seams.
- Infrastructure commit `f0aa3601bfa` reported local and not pushed. Verify actual HEAD/staged diff and latest ACE commit before further edits.

---

## What Still Blocks End-To-End Completion

### 1. P0 — CPU EG2 / RTX document qualification and Go Retrieval

- [ ] Finish current 1,000-chunk CPU diagnostic; compare exact prepared-input digests and report cosine/neighbor agreement separately from relevance. Its completion is not confirmed.
- [ ] Freeze up to 1,000 real text queries and reviewed labels; verify P4.14 cohort and checksums. Predeclare the provisional absolute 1 percentage-point non-inferiority margin for Recall@10 and nDCG@10, use paired confidence intervals and per-class known-item tests. Numerical tie-aware neighbor agreement is a separate gate (proposed mean >=99%).
- [ ] Encode CPU queries before the operator-controlled RTX lease; encode identical queries on :18094; restore synthesis, then compare against the same admitted FP32 corpus. No GPU shutdown by bypassing the operator gate.
- [ ] Preserve `EG2_QUERY_DOCUMENT_RECIPE_UNQUALIFIED`, `EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED` and projection-binding safeguards. Add an explicitly admitted CPU-query/RTX-document profile through existing Go owners. Separate query encoder fingerprint from document-model revision; never filter RTX document payloads by CPU model revision.
- [ ] Verify existing authorized PG18 dense baseline, exact/BM25/semantic/hybrid paths, failure/cancellation, and GPU-offline serving. Qdrant activation is a separate gate. Restore :5173/:5178 and test actual ACE route.

### 2. P0 — Source admission, AST/symbol membership and current Graphify

- [ ] Reconcile two distinct 2,735-file manifests by repository/path/revision (changed-file indexing vs missing exact Graphify source refs); reconcile earlier 2,919/53,380 vs 2,735/49,091 proposals. No bulk insert until storage and grants are adequate.
- [ ] Reuse 411-row canary: main.go (241) and search-runtime.ts (170). Use TypeScript compiler/Go AST, exact UTF-8 byte spans, and `classifySymbolChunkCoverageV1`. Report complete single/multi, partial, zero overlap, ambiguous and unproven spans. Preserve CRLF and UTF-16 conversions; synthetic JSON chunks are derived text, not exact byte spans.
- [ ] Verify Svelte compiler and Python :8095 provenance; pinned WSL2 `.so` load was historically proven, but actual chunker grammar selection and native AST-grep remain separate checks. Do not block TS extraction on Svelte native parity.
- [ ] Prepare many-to-many source -> occurrence -> symbol version -> chunk -> EG2 membership dry run; inspect existing tables first. Use `planReplacementChunksV1` for token-bounded exact replacement fragments. Currentness comes from bindings, not restamping historical rows.
- [ ] Recover current Graphify snapshot using existing admission and execution owners. Reuse unchanged qualified edges; distinguish observed CALLS/IMPORTS from semantic KNN and proposed ontology relations. Prove `find_dependencies`, then scale 2 -> 10 -> 100 -> 1,000 files after review.

### 3. P0/P1 — Runtime cache orchestration and ACE context

- [ ] Audit existing route callers and reuse the single runtime-cache outcome contract: exact hit / near candidate / rejected / miss. Near hits nominate context; never reuse an old answer without current evidence and permission checks.
- [ ] Bind cache identity to environment, actor/case/ACL, workspace/source/task revisions, representation, model/template and ranking policy. Separate retrieval, ACE checkpoints and model KV caches. TTL does not establish freshness.
- [ ] Verify the actual route-level promotion test path; the July suggested `tests/integration/runtime-cache-promotion.test.ts` was not found at the inspected revision. Locate existing coverage or add it through the test owner, not a duplicate route.
- [ ] Run real ACE Pass 1 discovery, Pass 2 hardening, Pass 3 compression with ContextManifest and checkpoints. Count complete serialized evidence with active tokenizer (<=4096 tokens); preserve separate 64K model context. Long functions: signature, relevant branches and exact source excerpts rather than a blind character cap.
- [ ] Health probes must not mutate cache/promotion state. Test stale source, wrong model/representation, permission change, repeated delivery, eviction, reconnect and cross-scope negative controls.

### 4. P1 — Durable persistence, event-driven validation and synthesis

- [ ] Verify `retrieval_promotion_decisions` schema and actual INSERT/readback through existing `recordPromotionDecision`; inspect swallowed persistence errors. Require correct outcome, trace/candidate identity and replay semantics. Do not claim successful durable promotion from a log alone.
- [ ] Reuse existing `llm_synthesis_events` schema (run/session/user/query/profile/ACE packet/source refs/tool calls/cache/routing/model/validation). Bind source and ContextManifest receipts, outcome ANSWERED/PARTIAL/ABSTAINED/BLOCKED/FAILED and applicable recommendation evidence. Do not persist hidden reasoning or unreviewed private training data.
- [ ] Connect existing task/attempt/controller and PostgreSQL outbox owners. Task mutation authorization, execution receipt, completion proof and downstream projection state remain distinct. Award 100% and receipt-derived XP only for admitted current task proof; retries do not earn duplicate credit.

### 5. P1 — OTel and Langfuse runtime proof

- [ ] Inspect existing `observability/opentelemetry.ts`, spec, package dependencies and actual startup path. Verify SDK initialization and exporter availability; no duplicate bootstrap. Inspect existing Langfuse callers and runtime flags.
- [ ] Correlate spans across SSE/ACE, Go retrieval, encoder, fusion, FP32 refine, AST/graph, cache, ACP/tool dispatch, materializer and synthesis. Record duration, candidate counts, representation IDs, status, receipt refs; redact sensitive queries, evidence and credentials by policy.
- [ ] Run a real trace plus cancellation/error negative tests. Observability is execution evidence only, not source or completion authority.

### 6. P1 — MRL, PCA/SVD, TurboVec and topology tournament

- [ ] Independently verify P4.16 benchmark, projection IDs and current eligibility. Compare 768 FP32, halfvec, MRL512/256/128, Turbo8, TurboVec128/64 INT4 and PCA/SVD at matched widths. TopK 50/100/200/500/1,000; retain independent exact/BM25 nomination and FP32 refinement. Never force all search through a latent or SOM gate.
- [ ] Benchmark scalar/AVX2/available AVX-512 with CPU thread cap; report actual RSS, p50/p95, page faults, disk/transfer cost and tie-aware recall. Measure end-to-end latency including refinement and evidence hydration, not ANN alone.
- [ ] Reuse KMeans/E-means and 20x20 SOM helpers; test K=16/32/64/128 on bounded cohort, 5/8/16 SOM epochs. Keep cluster labels/4D visualization distinct from canonical identities. Compare NetworkX vs cuGraph only on identical qualified graph snapshot; no new graph authority.
- [ ] Use 13D retrieval ABI and separate static 5D (`atlas.feature-matrix-5.entropy-first.v2`: entropy_norm, ast_signal, domain_fit, authority_norm, execution_utility). PCA13->5 is a separate experiment, not a replacement. Store masks explicitly. Feed only compatible decoded features to existing rankers.
- [ ] Keep Four-head 13D ONNX (no mask input) vs existing 16D XGBoost incompatibility blocked until compatible feature contract and reviewed data exist.

Canonical 13D order: `eg2_768_cos`, `eg2_512_cos`, `eg2_256_cos`, `eg2_128_cos`, `bm25_csr_norm`, `byte_ngram_csr_norm`, `obo_overlap`, `tree_graphsage_cos`, `ppr_score`, `explicit_symbol_hit`, `user_term_weight_norm`, `ast_depth_norm`, `byte_span_log_norm`.

### 7. P2 — Nested autoencoder and Packet-JEPA promotion

- [ ] Preserve `TRAINING_AUTHORITY_PROVEN=False` until existing admitted provenance and training controller requirements pass. P4.15/P4.17 are blocked, not complete. Strictly validate checkpoint ABI; legacy decoder compatibility is not current EG2 proof.
- [ ] Use original PG18 EG2 768 FP32, not historical 384D exporter output or lossy Qdrant vectors, as input. Freeze source-grouped/chronological train/validation/test manifests; verify prepared inputs, checksums and permissions.
- [ ] Compare MRL and centered PCA/truncated or randomized SVD before learned AE/JEPA. Evaluate AE256/128/64, reconstruction cosine, pairwise/neighborhood preservation, real query nDCG/MRR, candidate recall and cost. MSE alone is insufficient.
- [ ] JEPA trainer already expects 768D; inspect historical exporter and scoring writer. Do not run legacy export or scoring writes without migration/provenance review. `packet_jepa_similarity` remains advisory until held-out relevance and latency gates pass. No automatic addition to 13D/XGBoost/MLP.
- [ ] Use optional HMM/Naive Bayes routing only after evaluation; deterministic FSM controls execution. DSPy/GEPA stays above retrieval; QLoRA/Colab training uses separately authorized reviewed datasets, never raw logs by default.

### 8. P2 — Plugins, recommendations and cache optimization

- [ ] Audit Headroom and other plugin adapters; only proposal/observation roles, scoped input/output, timeout, error isolation, no independent canonical writes. Plugin telemetry does not replace verification.
- [ ] Reuse current OpenSpec task cards, task dependency DAG and ranking helpers. Generate Top10/100/1000 from one frozen population; separate declared dependencies from SVD/EG2 affinity. Use sparse task-helper matrices for low-rank recommendations, not authoritative edges.
- [ ] Prove one repair hyperedge is retrievable in a subsequent ACE query: error, task, source revision, symbol, chunk, documentation, test and proof receipt.
- [ ] Benchmark NVMe inference-state restore separately after retrieval/context caches are proven. Preserve Q8_0 KV and 64K baseline; Turbo8/TurboVec vector quantization is not KV compression. Do not assume 25s -> 200ms restore or add a Redis cluster without measured need.

### 9. P0 — Storage and credential safety (parallel)

- [ ] Refresh C: and Docker storage, destination free bytes and backup headroom. Verify SeaweedFS named filer volume, authenticated object reads/checksums, and separate object-data backup before 4.46 upgrade. Preserve old volume and metadata archive.
- [ ] Audit tracked `docker/seaweedfs/s3.json` without printing keys. Prepare authorized replacement credentials and client migration, verify test object, revoke old keys after cutover. Do not rewrite Git history or delete volumes without separate review.

---

## Concrete Execution Order / OpenSpec Workboard

These are proposed priorities mapped to existing ledgers, not newly minted task IDs.

| Rank | Existing task family | Deliverable / stop gate |
|---:|---|---|
| 1 | EG2 P4.14/P5.20 | CPU diagnostic readback, frozen real query dataset and qualification plan |
| 2 | Governed compute / storage | Disk, S3 credential and backup review; operator GPU lease decision |
| 3 | EG2 P5.20 | Admitted CPU-to-RTX compatibility receipt, then review Go changes and deployment |
| 4 | Directory ingestion / symbol pipeline | Two-file exact membership dry run and manifest diff |
| 5 | Graph retrieval proof | Current qualified Graphify + Neo4j dependency replay |
| 6 | Retrieval logic convergence | Route-level cache admission, ACE 4096 ContextManifest/checkpoints |
| 7 | Governed compute / agentic repair | Promotion/synthesis event readback, correlated OTel, task proof |
| 8 | EG2 P4.16 / P2.3 | Bounded CPU MRL/TurboVec/PCA/SVD/LOD/SOM tournament |
| 9 | EG2 P4.15/P4.17 / neural prefill | Compatible AE training plan and authority; JEPA export migration |
| 10 | Agentic repair / recommendation owners | Verified repair feedback, task ranking, learned challenger review |

Steps 4 and 8 can run as bounded read-only CPU work while GPU qualification is blocked, but avoid competing numerical jobs with the live CPU diagnostic. No speculative bulk backfill. Summaries are selective enrichment, not a prerequisite for baseline search.

---

## File Targets — Reuse Existing Owners

| Area | Repository-relative targets |
|---|---|
| Go qualification | `services/go-retrieval-service/main.go`, `services/go-retrieval-service/eg2_health_qualification_test.go`, existing EG2 projection/receipt policies |
| Lexical/identity | `scripts/atlas/index-full-repo-for-search.mjs`, `scripts/atlas/lib/indexed-chunk-reuse-v1.mjs`, `scripts/atlas/lib/chunk-source-span-v1.mjs`, `scripts/atlas/lib/eg2-rechunk-plan-v1.mjs`, `scripts/graphify/lib/ts-ast-extractor.mjs` |
| Svelte/NLP | `scripts/atlas/svelte-dom-splitter-v1.mjs`, `packages/atlas-svelte-grammar/`, `python/miniforge_nlp_sidecar_v2.py` |
| Cache / LOD | `sveltekit-frontend/src/lib/runtime-cache/contracts.ts`, `som-neighbor-lookup.ts` in same directory, `sveltekit-frontend/src/lib/server/atlas/packet-lod-manifest.ts`, `retrieval-promotion-policy.ts` in same atlas directory |
| Observability | `sveltekit-frontend/src/lib/server/observability/opentelemetry.ts`, `opentelemetry.spec.ts` in same directory, existing Langfuse owners |
| AE / low-rank | `python/train_latent_autoencoder.py`, `python/atlas_compute/latent_autoencoder.py`, `python/atlas_compute/low_rank.py`, `python/atlas_neural_decoder_service.py` |
| JEPA | `scripts/atlas/train-packet-jepa.py`, `scripts/atlas/export-packet-jepa-training-pairs.mjs` (historical-only), `scripts/atlas/score-packet-jepa-similarity.mjs` (audit write policy first) |
| SIMD / topology | `packages/atlas-native-core/include/simd_executors.hpp`, `turbovec_pack.hpp`, `scripts/atlas/run-avx2-agentic-dense-retrieval-e2e-v1.mts`, `scripts/atlas/turbovec-ae-quantized-benchmark-v1.py`, `python/atlas_compute/unsupervised_topology_tang_pipeline_v1.py`, `python/atlas_corpus_lib/` |
| Feature layout | `python/atlas_graph_runtime/feature_matrix_5_layout_v1.py`, existing 13D/PFB1 and ranker admission owners |
| ACE / synthesis | Existing `/api/ace/ask` route, `ace-route-context-manifest-bridge-v1.ts`, `ace-context-manifest-admission-v1.ts`, `pass-checkpoint-v1.ts`, `sveltekit-frontend/src/lib/server/db/schema-postgres.ts` (`llm_synthesis_events`) |
| Workboard | `scripts/atlas/build-openspec-workboard-v1.mjs`, `scripts/atlas/openspec-task-extract-v1.py`, `scripts/atlas/audit-openspec-task-evidence-scores-v1.mjs` |

Refresh actual paths and callers against local HEAD before editing. The local branch and running services may differ from accessible GitHub source. Use `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md`, `parent-atlas-neural-prefill-encoder`, `parent-atlas-retrieval-logic-convergence`, `parent-atlas-graph-retrieval-proof`, `parent-atlas-governed-compute-fabric` and `parent-atlas-agentic-repair-fabric` as existing ledger owners.

---

## End-State Rules and Acceptance

- PG18 owns canonical identity, source and representation lineage, permissions and durable proof. Original bytes and factual claims remain authoritative over embedding similarity.
- SearchRuntime is the single fusion owner; equivalent EG2 backends are not independent votes. Compressed representations are optional candidate nomination; exact symbol and lexical discovery remain independent.
- Each derived artifact has a stable ordinal map, source/model/transform revision, checksums, scope and readback. Cache reuse is revision-qualified. Health checks are side-effect free.
- Use predeclared quality margins, numerical reference recall, reviewed relevance, per-class outcomes, resource usage and independent negative tests. A nonsignificant regression is not proof of non-inferiority.
- LLM synthesis is bounded by actual serialized ACE evidence tokens; HMM/JEPA/DSPy/XGBoost recommendations do not grant authority. Do not invent source refs, graph relationships or task completion.
- Report checked/open/partial and verified task completion separately. 100% requires applicable admitted task-bound proof, not a checked box or an experimental receipt. No new competing completion authority.
- No unauthorized bulk indexing, training, projection activation, credential mutation, GPU interruption or destructive storage cleanup.

**Next stop gate:** Return current CPU diagnostic result, real-query manifest and predeclared margins, worker fingerprints, storage headroom, two-file source/AST/chunk audit, and existing OpenSpec task IDs. Obtain the required GPU lease and Go deployment approvals separately. Only then proceed to current graph and ACE integration.

**End-to-end proof:** authenticated task/query -> admitted hybrid retrieval -> exact EG2 refinement -> qualified symbol/graph evidence -> ACE ContextManifest <=4096 tokens -> cited synthesis -> reviewed recommendation -> authorized mutation -> independent validation -> PG18 proof receipt -> outbox/readback -> future retrieval of verified repair knowledge.

---

## Source and Status Notes

Updated from July 10 checklist and December 16–17 workstation reports supplied by the operator. Source inspection used accessible GitHub revision `e956fa00280c3d8ef8d99a0617043af774bfc212`; live local services, branch, benchmark completion and new changes were not independently executed here.

- [EG2 OpenSpec ledger: P4.14–P4.17, P2.3, P5.20](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md)
- [Go query/document guard](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/services/go-retrieval-service/main.go#L1124-L1185)
- [Promotion policy](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/sveltekit-frontend/src/lib/server/atlas/retrieval-promotion-policy.ts)
- [OTel bootstrap](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/sveltekit-frontend/src/lib/server/observability/opentelemetry.ts)
- [JEPA trainer](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/scripts/atlas/train-packet-jepa.py) and [historical exporter](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/scripts/atlas/export-packet-jepa-training-pairs.mjs)
- [Nested autoencoder](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/python/atlas_compute/latent_autoencoder.py) and [LOD corpus library](https://github.com/semaj90/deeds_web_app/blob/e956fa00280c3d8ef8d99a0617043af774bfc212/python/atlas_corpus_lib/README.md)

The resource caps, candidate-recall targets, cohort ranges and execution order are proposed benchmark policies. Reconcile them with the existing controllers and approved limits before execution.

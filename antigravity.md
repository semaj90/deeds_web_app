# ANTIGRAVITY.md — Parent Atlas Operational Invariants & Live Receipts

> **Operational Order**: Run the validators first, inspect what each validator writes, and make documentation corrections only with verifiable citations to their generated receipt paths.

---

## 0. 2026-12-15 Session Verification & End-to-End Next Steps

- **Verified Receipts:**
  - `GAP-LIVE8090`: `.tmp/review/gap-live8090-receipt-v1.json` (`ornith-1.5-9b`, `totalSlots: 1`, `200 OK`)
  - `EG2 :8094 vs. TRT-RTX`: `.tmp/review/eg2-cpu-8094-real-64-recall-v1.json` (`64/64` digests, `Recall@5: 1.0`, `Recall@10: 0.99375`)
  - `Go Retrieval :8100 /search/bm25`: `SQLSTATE 42804` fixed (`services/go-retrieval-service/main.go`), `go test ./...` (`3.222s`), rebuilt container returning `200 OK` (`3` hits, `error: null`)
  - `Qdrant 1.20 code_text BM25`: `.tmp/review/qdrant-120-code-text-bm25-canary-v1.json` (`atlas_code_text_bm25_canary_v1`, `64` pts, `5` hits)
  - `PG18 N-ary arity=4`: `.tmp/review/nary-arity4-admission-receipt-v1.json` (`25` hyperedges, `100` members, `admitted_nary_edges: 25`)
  - `Taxonomy Producer Live Proof`: `scripts/atlas/kag-taxonomy-candidate-producer-live-proof-v1.mts` (`PROVEN`, `cleanup: VERIFIED_REMOVED`)
  - `5D ABI + SIMD + ATen + Radix/KMeans/OU + ACE`: `feature-extraction-v1.ts` (`24/24` Vitest, `npm run check` `0` errors), `tensorrt_bridge.node` (`maxAbsErr: 9.28e-8`), `.tmp/review/nary-13d-to-5d-aten-parity-v1.json` (`0.0` err), `.tmp/review/batch-radix-kmeans-emeans-som4-v1.json` (`ouResidualL2: 1.80e-15`), `.tmp/review/gap-p5-end-to-end-ace-replay-v1.json`, `.tmp/review/gap-p5-sft-qlora-proposal-v1.json`
  - `Repo Gates`: `services:health` `13/13` UP, `audit:drizzle` `10/11`, `audit:contracts` `high: 0`, `audit:canonical-projection-fabric` `NOT_SAFE_TO_PROJECT` (`nomination_resolution.clean: true` at `29,140/29,140`)
- **Next Steps:**
  1. Re-stage `graphify_files.workspace_revision` to `sha256:5fbcf543...` -> run `graphify-symbol-extractor-v1.mts --limit 250 --apply` (`MINIFORGE_SIDECAR_URL=http://127.0.0.1:8095`) -> `symbol-reconciliation-writer-v1.mts --allow-create --apply`.
  2. Configure `:8100` policy/artifact pins in `docker-compose.yml` (`READY_DEGRADED` -> `READY`) and wire `GetSemanticAstPackets`.
  3. Backfill `embedding_fp32` + workspace/source admission (`135,287` rows, `4` `fp32`) before `project-eg2-mrl-batch-v1.mjs --apply`.
  4. Keep `SearchRuntime` single-fusion RRF -> `ContextManifest` -> `FourHead`/`XGBoost` -> `DSPy` -> `ACE` -> `PENDING_REVIEW` SFT/QLoRA.

---

## 1. Verified Diagnostic & Validation Receipts

| Validation Gate | Receipt Path | Status | Verification Summary |
| :--- | :--- | :--- | :--- |
| **HISTORICAL CHUNK 01** | `docs/reports/historical-chunk-resolver-receipt-v2.json` | **PROVEN (Read-Only)** | [`scripts/atlas/historical-chunk-resolver-v2.mjs`](file:///C:/Users/james/Videos/deeds-web-app/scripts/atlas/historical-chunk-resolver-v2.mjs) passed 6/6 tests ([`historical-chunk-resolver-v2.spec.mjs`](file:///C:/Users/james/Videos/deeds-web-app/scripts/atlas/historical-chunk-resolver-v2.spec.mjs)). Evaluates Git history attribution without modifying database records. |
| **Containment Scan** | `.tmp/atlas/historical-chunk-receipt-v1.json` | **RECORDED** | [`scripts/atlas/historical-chunk-receipt-v1.mjs`](file:///C:/Users/james/Videos/deeds-web-app/scripts/atlas/historical-chunk-receipt-v1.mjs) scanned 2,000 live chunks: **1,613 contained in current line window**, **386 not contained** (stale/historical), **1 source missing**. |
| **DIGEST SCOPE 01** | `docs/reports/historical-chunk-resolver-receipt-v2.json` | **DECLARED** | Explicit scope: `SHA256` over normalized UTF-8 bytes (`\r\n` $\rightarrow$ `\n`, boundary trim). Byte spans distinguished from LSP UTF-16 code units. |
| **SOURCE JOIN 01** | `docs/reports/historical-chunk-resolver-receipt-v2.json` | **SPECIFIED** | 5 discrete states in `evaluateChunkHistoricalLineage`: `CURRENT_SOURCE_VERIFIED`, `HISTORICAL_SOURCE_MATCH`, `SOURCE_CONTENT_MISMATCH`, `AMBIGUOUS_SOURCE_MATCH`, `UNVERIFIED_DIGEST_SCOPE`. |
| **Label Taxonomy Reconciliation** | `src/lib/server/atlas/classification/label-taxonomy-reconciliation.spec.ts` | **PASSING (8 passed, 3 todo)** | Verified 8 passing test cases; 3 reserved todos for source-level split tests. |
| **Feature Identity Derivation** | `scripts/atlas/lib/derive-feature-identityv2.test.mjs` | **PASSING (11/11)** | Stored feature label can no longer self-confirm as `CANONICAL` without independent source evidence; requires review. |
| **Parent-Atlas Symbol Smoke** | `packages/parent-atlas/test/svelte-typescript-symbol-smoke.test.mjs` | **13 passed, 3 skipped** | 13 unit tests passing; 3 live `:8095` tests skipped when `ATLAS_8095_FIXTURE_URL` is unset. |

---

## 2. Unproven Boundaries & Explicit Gaps

> [!CAUTION]
> The following items are **NOT PROVEN** for production authority. Do not claim completion or trigger database mutations based on fixture-level passes.

1. **The 3 Skipped Live :8095 Tests (`NOT PROVEN LIVE`)**:
   - In `packages/parent-atlas`, 3 live 8095 tests are marked `# SKIP` unless `ATLAS_8095_FIXTURE_URL` is explicitly configured. Passing 13/16 does not prove live `:8095` end-to-end extraction against production SvelteKit source components.
2. **Stable-File UUID Minting (`0 ROWS IN DB`)**:
   - `atlas_stable_file_identity` currently contains **0 rows**. Per-file UUIDs are not yet minted.
   - `atlas_repository_identity` holds 1 row (`01a13137-1378-7df9-9968-53738dbf0e48`, `deeds-web-app`, UUIDv7).
   - Populating file UUIDs requires explicit approval and a validated dry-run script.
3. **HyperGraph in Neo4j (`NOT EVIDENCED`)**:
   - Live probe shows **0 hyper-labelled nodes** in Neo4j. The writer in `hypergraph-store.ts` exists on disk but has never executed against the live Neo4j database.
4. **HyperGraphRAG Retrieval (`CONTRACT ONLY`)**:
   - `sveltekit-frontend/src/lib/server/atlas/retrieval/hypergraph-retrieval-v1.ts` is a Zod schema contract; it does not connect to or query Neo4j.
5. **NetworkX Live Parity (`FIXTURE ONLY`)**:
   - Zero-hop, multi-hop, and cycle BFS parity is proven only against static fixtures (`atlas-resident-bfs-proof-2026-10-13.json`). Live parity requires an admitted graph snapshot (`atlas_graph_snapshots_v2`).
6. **Workspace Binding Disambiguation**:
   - `atlas_workspace_source_bindings` holds **24,253 rows** matching commit `c63620c4` (out of 93,500 total across 5 revisions). The workspace is bound, but stable-file identity remains unpopulated.

---

## 3. Standing Architectural Rules

- **No Index Rebuilds**: Evaluators run with `readOnly: true`, `writesPerformed: false`, and `canonicalAuthority: false`. Zero mutations sent to `codebase_chunk_index` or PostgreSQL tables.
- **Agent Stale Chunk Editing Block**: Non-contained and historical chunks are quarantined into `recommendedRebuildCohort` and marked `BLOCKED_FROM_REPAIR` to prevent agents from patching files against stale code bodies.
- **Immutability of Historical Evidence**: Historical chunk bodies preserve their original stored hashes; Git commit hashes (`currentGitRevision` vs parent commits) are linked as external metadata rather than rewriting canonical fields.
- **No Self-Confirmation**: A stored feature label can no longer validate itself as `CANONICAL` when it is the only evidence; independent source evidence is required.
- **Token Identification**: Token IDs come strictly from the model tokenizer, never from symbol hashes or candidate ordinals.
- **Separation of Concerns**: Dense search keeps its current behavior until a shadow comparison proves otherwise.

---

## 4. Live Environment Surfaces (Verified 2026-10-27)

```text
PostgreSQL 18.4 (Port :5434)  -->  legal-ai-postgres (Healthy, 24,253 c63620c4 bindings)
Neo4j Mirror   (Port :7474)  -->  legal-ai-neo4j (Healthy, 165k context nodes, 0 hyperedges)
Tree-sitter    (Port :8095)  -->  provenance-v2 (Healthy, Ornith-1.5-9b, AST-grep 0.45.3)
GPU Accelerator              -->  RTX 3060 Ti 8GB (CUDA 13.0, LibTorch cu130, RAPIDS cuVS)
```

## svelte-check upgrade and fast-check lanes (2026-11-03)

- `sveltekit-frontend` `svelte-check` upgraded 4.3.4 → 4.7.8; it now supports `--incremental` (disk cache of svelte2tsx output in `.svelte-kit`/`.svelte-check`) and `--tsgo`. 4.3.4 had neither flag.
- Lanes: `npm run check` stays the authoritative full gate. `npm run check:fast` (`svelte-check --incremental`, ~62 s warm / 344 s cold, covers `.svelte`, 0 errors) is the default smoke lane; `tsgo --noEmit` (`typecheck:native`, ~67 s) is TS/JS only in `scripts/verify/smoke-validation.mjs`; set `SMOKE_FULL_CHECK=1` for the full `svelte-check` (480 s timeout). Receipt lane values: `FAST_CHECK_PASSED` / `FULL_CHECK_PASSED`.
- Benchmark (full tsconfig): `--incremental` cold 344 s / warm 62 s; `--tsgo` 96 s; identical diagnostics. Upgrade surfaced 3 latent errors, fixed: Field.svelte (`Snippet<[{ id }]>`, `$props()` annotation), DetectiveBoard.svelte (installed `svelte-dnd-action`, store import path, replaced `.subscribe` with rune mirror).
- Evidence3DModal.svelte is unified with DepthReliefViewer.svelte (single renderer; displaced-surface raycasting, draggable pins, Orbit/Place/Undo/Clear toolbar, revision-matched depth guards; 20/20 unit tests, 0 svelte-check errors).
- Open items: Playwright E2E (`tests/e2e/evidence-relief-actions-diagnostic.spec.ts`) was blocked by a `localhost:5173` timeout; depth route still lacks byte-level SHA-256 verification against `depth_sha256`; 3D pins are session-local (temporary) and must not be persisted to Postgres/board state until the E2E diagnostic passes. Do not kill backend services (turbo, bifrost, llama-server) when recovering Vite.

---

## 5. Detective Mode Scene Assistance & Reusable 3D Composition (`DETECTIVE-SCENE-COMPOSER-V1`)

> [!IMPORTANT]
> **Operational Boundary**: We are building a scene-assistance system for Parent Atlas Detective Mode, **NOT** training an AI model. The user provides a photograph, optional GPS coordinates, and a description. Parent Atlas searches its existing object catalog, places reusable 3D assets, and provides 6-DoF transformation controls via Three.js and BVH raycasting.

### 5.1 Google Earth & 3D Tiles Licensing Invariant
* **Permitted Actions**: Viewing, annotating, and displaying attributed map context. Overlaying independently created 3D objects on photorealistic 3D Tiles is permitted by Google's 3D Tiles policies, provided those objects are not extracted or derived from the tiles.
* **Prohibited Actions (Hard Block)**:
  - Do **NOT** extract or scrape Google imagery to reconstruct, derive, or save competing GLB/SPZ models.
  - Do **NOT** train machine learning models or neural representations on Google Earth / Maps imagery.
* **Georeference Scope**: User-entered or EXIF GPS coordinates locate the scene geographically. They do **NOT** infer internal room dimensions, furniture placement, or camera calibration.

### 5.2 Storage Separation: PostgreSQL 18 vs SeaweedFS
The scene composition stores references and lightweight transforms, never duplicated geometry:

| Component | Authoritative Storage | Schema / Path |
| :--- | :--- | :--- |
| **Original Evidence Photograph** | Private evidence object in SeaweedFS | `legal-evidence/photos/{sha256}.jpg` |
| **Reusable Catalog Assets (chairs, doors, stairs, cameras)** | PostgreSQL catalog metadata; GLB bytes in SeaweedFS | PostgreSQL `scene_assets` / SeaweedFS `case-assets/catalog/` |
| **Optional GPS & Accuracy** | Case scene metadata JSONB | `location: { latitude, longitude, source, verified }` |
| **Object Transforms & Composition** | Scene revision JSONB | `atlas.detective-scene-composition.v1` (`scene_document_revisions`) |
| **Evidence Markers & Sightlines** | Revisioned annotations in PostgreSQL | `scene-markers` / `SurfaceMarkerV1` |
| **Background SPZ / Streamed SOG** | Immutable derived asset object in SeaweedFS | `legal-evidence/splats/{sha256}.spz` |
| **Scene BVH Collision Trees** | In-browser transient cache | `SpatialBvhManagerV1` (`ObjectBVH` + `MeshBVH`) |
| **Procedural Destruction Fragments** | Separate derived demonstrative GLBs | SeaweedFS `case-assets/fragments/{sha256}.glb` |

### 5.3 Reference-Based Composition Contract (`atlas.detective-scene-composition.v1`)
Validated via [`sveltekit-frontend/src/lib/types/detective-scene-composition.ts`](file:///c:/Users/james/Videos/deeds-web-app/sveltekit-frontend/src/lib/types/detective-scene-composition.ts):
```json
{
  "schema": "atlas.detective-scene-composition.v1",
  "classification": "DEMONSTRATIVE",
  "location": {
    "latitude": null,
    "longitude": null,
    "source": "USER_OPTIONAL",
    "verified": false
  },
  "objects": [
    {
      "objectId": "scene-chair-01",
      "catalogKey": "furniture.chair.standard",
      "assetRevision": "fixture-v1",
      "position": [1.2, 0, -2.4],
      "rotation": [0, 0, 0, 1],
      "scale": [1, 1, 1]
    }
  ],
  "calibration": "UNVERIFIED",
  "admission": "LOCAL_PREFLIGHT"
}
```

### 5.4 Blender Python RNA Memory Safety Invariant
> [!CAUTION]
> **RNA Pointer Reinterpretation Hazard**: Never treat `mesh.vertices[0].as_pointer()` as a contiguous `float*` XYZ buffer. Blender's RNA pointer is not guaranteed to be a flat, densely packed array; direct casting crashes Blender or corrupts geometry.
> **Mandatory Extraction Pattern**: Use `mesh.vertices.foreach_get("co", coords)`:
> ```python
> import bpy
> from array import array
>
> obj = bpy.context.active_object
> assert obj and obj.type == "MESH"
> mesh = obj.data
> coords = array("f", [0.0]) * (len(mesh.vertices) * 3)
> mesh.vertices.foreach_get("co", coords)
> ```
> Procedural bisecting (`bmesh.ops.bisect_plane()`) is an optional demonstrative helper and requires explicit cap generation and boundary validation before creating separate closed fragment meshes.

### 5.5 Implementation Matrix & Verified Components (`DETECTIVE-SCENE-COMPOSER-V1`)

| Capability | Current State | Verification Authority |
| :--- | :--- | :--- |
| **User photo → 2.5D relief → GLB** | **PROVEN** | `DepthReliefViewer.svelte` / Chromium preflight passed 1/1 |
| **SPZ v4 / Streamed SOG Rendering** | **PROVEN** | Synthetic 5-splat fixture & PlayCanvas LOD passed 1/1 |
| **MeshBVH / Skinned BVH Picking** | **PROVEN** | `SpatialBvhManagerV1` 4/4 Vitest + Chromium rigged pick 1/1 |
| **Blender MCP Primitives & Rigging** | **PROVEN** | `rubber_hose_character_v1.py` & procedural cube 3/3 passed |
| **PyTorch ATen Morton Radix Sort & AIO Bitset** | **PROVEN** | `pytorch_aten_spatial_keyframes.py` & 22/22 Vitest passed |
| **Pure Isomorphic SIMD & 30-Bit Morton Engine** | **PROVEN** | `src/lib/spatial/spatial-simd-morton.ts` 5/5 Vitest passed |
| **Server Route Spatial Enhancer & Valkey Cache** | **PROVEN** | `src/lib/server/api/route-spatial-enhancer.ts` 5/5 Vitest passed |
| **Reusable Object Catalog (5 Forensic Assets)** | **PROVEN** | `src/lib/scene-composer/detective-scene-composer.ts` 5/5 Vitest passed |
| **Keyframe Server Endpoint & Stable JSON Shape** | **PROVEN** | `/api/cases/[id]/scenes/[sceneId]/keyframes` HTTP 200/400 verified |
| **Authoritative Scene Persistence (Gate B)**| **BLOCKED (503)** | Guarded by feature gate pending isolated scratch DB approval |

### 5.6 Detective Scene Composer Architecture (`DETECTIVE-SCENE-COMPOSER-V1`)
1. **Catalog Primitives**: 5 calibrated assets (`catalog:stairwell-concrete`, `catalog:office-chair-mesh`, `catalog:security-door-heavy`, `catalog:surveillance-camera-cctv`, `catalog:evidence-marker-tent`).
2. **SIMD & Memory Alignment**:
   - `ALIGNED_KEYFRAME_CHUNK_SIZE = 64` bytes.
   - AVX2: 2 vector instructions (256-bit SIMD / 32 bytes) process 1 keyframe chunk.
   - AVX-512: 1 vector instruction (512-bit SIMD / 64 bytes) ingests 1 keyframe chunk in a single `__m512` register cycle.
   - 30-bit Morton Code: Radix sort along the Z-order curve ensures L1/L2 cache locality prior to SIMD copy.
3. **Storage Split**:
   - PostgreSQL 18: `atlas_spatial_keyframes_v1` owns `BIT(256)` active slot masks, `packed_transforms_blob` (bytea), and `jsonb` cluster metadata.
   - Valkey (`:6379`): Transient sub-millisecond packet caching (`setCachedSpatialPacket`).
   - SeaweedFS: Immutable multi-bucket S3 object store (`legal-evidence`, `legal-corpus`, `federal-law`, `state-law`, `local-law`).


## Parent Atlas End-to-End Alignment Update (2026-12-13)

- **EG2 FP32 Backfill & PG18 Canonical Authority (`legal_ai_db:5434`)**:
  - `scripts/atlas/build-eg2-index-batch-v1.mts` (`ON CONFLICT ... DO UPDATE SET embedding_fp32`) uses cosine-distance parity `(codebase_chunk_eg2_embeddings.embedding <=> EXCLUDED.embedding) <= 1e-4` (preserving `embedding` halfvec untouched; 44/44 passed in `build-eg2-index-batch-v1.apply-gate.test.mjs` + `eg2-reembed-batch-v1.test.mjs`).
  - `atlas_workspace_source_bindings` holds `27,120` content-reconciled `repo:root` bindings; `128,727` bound-eligible FP32 recovery rows exist (`4` `embedding_fp32` persisted so far, `135,287` `halfvec` intact); `18,437` `atlas_summary_layers`, `67,189` `atlas_topology_index`, `284,905` `codebase_chunk_index`.
  - `--apply` requires a quiet workspace (no concurrent edits during `readLatestLiveReadbackV1`) so `admSnap === scrSnap` holds. `:18094` GPU lease must be released via `scripts/manage-llama-8090-vram.ps1` when idle.
- **FlashAttention-2, SwiGLU MLP Chunking & Liger Kernel Alignment**:
  - FlashAttention-2 tiles `Q/K/V` in SRAM (`O(N^2)` attention matrix avoided), whereas Qwen2/Qwen4 **SwiGLU** MLPs expand hidden states (~`8/3 d` to `4d`) and spike activation VRAM during prefill and training.
  - **Inference**: use **Chunked Prefill** / bounded microbatching (`n_ubatch`) in `llama-server` / `Strata` to bound SwiGLU intermediate tensors on Colab L4/T4 and the local 8 GB RTX 3060 Ti.
  - **Training**: use **FlashAttention-2 + Liger Kernel** (fused RMSNorm/RoPE/SwiGLU + chunked linear cross-entropy) in the separate Qwen4 Unsloth Colab notebook; keep the GraphSAGE Colab notebook (`Parent_Atlas_EG2_Tree_PPR_MultiHead_Colab_v1.ipynb`) separate from Qwen4 serving/training.
- **cuTile, LoD, Nibble RPC, MRL AVX-512, gRPC & 13D/5D/4D Boundaries**:
  - `python/atlas_compute/cutile_kv_block_swap.py` maps chunked prefill/paged KV to `S2_MMAP_HOST_STAGE` (`LOD_1_5`/`LOD_6_14`/`LOD_15_20`) + `S3_CUTILE_BLOCK_INSERT`; `sveltekit-frontend/src/lib/server/atlas/contracts/gpu-runtime-abi-v1.ts` (`assertGpuRuntimeAbiPromotion`) gates any cuTile kernel on `real_target_execution` + `numerical_parity_passed` (`canonical_authority: false`).
  - `python/atlas_graph_runtime/step1_ast_obo_nibble_rpc_v1.py` packs 4-bit INT4 nibbles + `lsb0` bitmasks (`THV1` / PG18 `get_bit`) + Mode-7 LoD tiers into `ARPC` MsgPack/zlib BYTEA + Arrow IPC (`pg18_arrow_ipc_roundtrip_v1.py`). Outer gRPC/Protobuf (`:50053`) is transport framing only; `BYTEA` MRL (`768/512/256/128`), `ARPC`, and Arrow IPC remain separate versioned codecs.
  - `python/train_latent_autoencoder.py` (`atlas.latent-ae.768-512-256-128.v2`, `AVX512` CPU capability) remains `BLOCKED_FP32_NULL_VALUES` until PG18 `embedding_fp32` backfill completes. Keep the **13D retrieval ABI** unchanged (`FourHead` / `ContextManifest`) and keep Spearman $\rho$ + auxiliary 4D/5D topology coordinates in their own versioned topology envelope.
- **Qwen4 Colab / Distillation Discipline**:
  - Keep `Qwen4-35B-A3B` (Apache 2.0) teacher/challenger separate from `Ornith 1.5 35B` judge and `Gemma 4` student; repair the `resolve_model()` Ornith-only judge alias restriction with an explicit revision-bound registry; target a 300–500 reviewed gold evaluation corpus before SFT/on-policy KD; never insert raw Engram weights into PG18 `JSONB` or bypass `audit-p7-qlora-ppo-export.mjs` / `generate-qlora-data.mjs` gates.
- **Native C-ABI, GPU Residency, DuckDB/Parquet & LangGraph/EG2 Alignment (2026-12-14)**:
  - `packages/atlas-native-core/include/atlas_native_c_abi_v1.h` (`AtlasNativeCAbiV1`) isolates `CPU C11` (`atlas_backend_cpu_topk_v1.c`), `LibTorch cu128` (`atlas_backend_libtorch_v1.cpp`), and standalone `cuBLASLt cu128/cu130` (`atlas_backend_cublaslt_v1.cpp` + `atlas_cublaslt_kernels.cu` `nvcc` GPU L2-norm + canonical `score desc, ordinal asc` Top-K, `CUBLAS_COMPUTE_32F_PEDANTIC`, content-hashed `fnv1a_64` corpus cache). Verified `< 7.5e-8` 4-way parity (`docs/reports/native-cabi-parity-receipt-v1.json`); `CPU C11` wins below crossover (`1x100` `0.061ms`), `cuBLASLt cu130` hits `0.285ms` vs `458.061ms` CPU at `16x16384x768`.
  - `AtlasBufferDescriptorV1` (`atlas-buffer-descriptor-v1.ts`) enforces content-digest/generation/lease-bound GPU buffer lifecycles; `KERNEL_EXECUTOR_REGISTRY_V1` (`atlas-kernel-executor-registry.ts`) forbids silent `semantic_768_eg2_cpu_q8` <-> `semantic_768_eg2_trt_rtx_v1` substitution and keeps RAPIDS (`cuDF`/`cuML`/`cuVS`/`CAGRA`) in WSL2/Linux.
  - LangGraph (`:8091`) stays CPU-only orchestration: `embed_query()` verifies `EG2 :8094` `model_id` and `768`D dict output, and `resolve_persisted_checkpoint_binding` prefers server-side PG18 `langgraph_py` metadata (`AsyncPostgresSaver`).
  - `scripts/atlas/project-openspec-workboard-parquet-v1.py` projects `14,171` OpenSpec tasks to `677.7 KB` Zstd Parquet queried via `DuckDB v1.5.3`; `scripts/atlas/ast-chunk-keyed-map-v1.mjs` binds `--workspace-revision` and `--source-ref`; `LiteRT.js` (`@litertjs/core`) covers browser WebGPU/Wasm/XNNPack, while server CPU/sparse paths pair CSR postings with 128-bit SSE / 256-bit AVX2 / 512-bit AVX-512 alignment.

## Tuple Creation, Bitset/Nibble Synthesis, PyTorch, XGBoost-CUDA & Cosine/Dot Rules (2026-12-20)

- **Tuple creation & promotion (`OntologyLinkedTupleV1`):** KNN proximity, KMeans/E-means clusters, `20x20` SOM BMU collisions, 4D manifold coordinates, and spectral gaps produce **`PROPOSAL_ONLY`** hypotheses (`canonicalAuthority: false`). Promoting a tuple or `TaxonomyAssignmentCandidateV1` requires `labelKind='ontology'`, a resolvable `conceptId`, non-empty verified `evidenceRefs` with exact source/workspace revisions, and the admission gate (`grounded-ontology-linked-tuple-admission-v1.ts` / `taxonomy-candidate-producer-v1.ts`). Leave missing `community`/`graph`/`lexical` scores `null` rather than fabricating them.
- **Array building & `PFB1` bitset / bitmask / byte / nibble / LSB0 synthesis:** Use canonical `PFB1` (`104B` little-endian header, magic `PFB1`, `schema_version=1`, LSB0 bitset packing, 4-bit nibbles, **zeroed unused tail bits** in the final bitset byte, **zeroed high nibble** in the final nibble byte for odd candidate counts, verified SHA-256). Build CSR graph arrays via `fastJsonToCSR` (`simdjson-bridge.ts`, runtime dispatch `icelake` AVX-512 → `haswell` AVX2 → `westmere` SSE4.2 → `fallback` scalar) using **tuple edge arrays `[[u, v, weight?], ...]`** or adjacency lists `[[v1, v2], ...]` (never object-shaped `{src,dst}` edges, which silently yield `numEdges: 0`). Use cross-realm-safe `ArrayBuffer.isView` checks for `Uint32Array`/`Uint8Array` AST spans (`fastJsonValidateAstSpans`).
- **PyTorch, XGBoost-CUDA & cosine vs. dot-product relations:** Never treat raw dot product as cosine similarity — verify explicit unit L2 normalization (or compute exact FP64 cosine in the CPU oracle) before comparing `embedding <=> vector` or edge scores. Keep `FourHeadAtlasRankerV1(13)` as the primary ranking owner and **XGBoost-CUDA** (`atlas_xgboost_grouped_ranking_v1.py`) strictly as an isolated challenger until held-out evaluation proves gain. All PyTorch/CUDA/XGBoost-CUDA runs require an authorized GPU lease (idle `:8090` `/slots` on the 8 GiB card), pinned feature/model revisions, and CPU-vs-GPU numerical parity receipts; keep `cosine` `null` when vectors are unavailable rather than substituting PageRank or heuristic scores.

## Wave 16 Key Findings: OpenSpec Summary Fabric, DSPy/LDA, Identity & Prefill Tournament (2026-12-21)

- **EG2 `v3` & `:8100` restored (`16de695ff81`):** `eg2-cpu-query-compat-receipt-v3.json` (`sha256:201a005b...`) pins `:8094` `ddb23431...`/`7d7a1006...` across all 5 pin surfaces; `v2` (`b231e00c...`) preserved untouched; live `:8100/health` = `READY_EG2`.
- **Live PG18 `public.openspec_task_summary_v1` (`7,989` rows, `canonical_authority=false`):** `EXTRACTIVE: 7,788` (`120` distinct clusters; `emeans`/`som_x`/`topo_x_cosine`/`topo_z_som` populated, `topo_y_graph: 18`, `lsp_language: 789`, `topo_w_authority: NULL`), `ORNITH: 201` (`59` distinct clusters; `0/17` OAK-08 `termId` leaks, `0/201` biology drift after `ATLAS_GLOSSARY_HINT`, `sha256:4f90aa5f...`). `openspec_task_validation_receipt_v1` = `0` rows. Drizzle declarations live in `sveltekit-frontend/src/lib/server/db/schema/openspec-task-summary.ts` (`tsc --strict` clean; pending scratch `drizzle-kit pull`).
- **OAK-08 quarantine gotcha:** `oak08-duplicate-conflicts-review-v1.json` keys conflicts by **`termId`** (not `id`). Always fail closed if `len(conflicted) < conflictCount`.
- **`TASKSUM-IDENTITY-01` verified join (`BEGIN READ ONLY`):** `blockHash` **DOES** match `openspec_task_source_index_v1.task_hash` on **`6,632 / 7,788` (`85.2%`)** (`openspec`: `5,543/6,301`, `sveltekit-frontend/openspec`: `558/596`, `legal/openspec`: `531/830` hash / `0/830` ref, `other`: `0/61`). Normalizing `^legal/openspec/` → `openspec/` lifts `legal/openspec` `source_ref` matches **`0 → 483 / 830`** (`5,885/7,788 = 75.6%` total). `kanban_tasks.source_refs` LIKE matches `3,222 / 7,788` (`41.4%`).
- **DSPy / LDA owner (`python/parent_atlas_dspy_repair.py`, `90/90` pytest):** added `extract_cluster_subthemes_lda_v1()` (`DEFAULT_ATLAS_LDA_STOP_WORDS`: `45` terms), `build_cluster_subtheme_summary_program_v1()`, and `POST /v1/cluster-subthemes` (`<= 2 MB`, fail-closed `422`, `PROPOSAL_ONLY`; live `:8122` not restarted). All `120/120` clusters indexed read-only (`sha256:8125a272...`, `22` with Ornith sub-themes).
- **DAG prefill tournament (`cb447e0d345`, `writes: 0`):** MCP `recommend_kanban_dag_prefill_algorithm` returns `KAHN_STABLE_TOPOLOGICAL_ORDER` on `workboard-feature-utility-fabric` (`31` tasks) and fails closed (`COHORT_LIMIT_EXCEEDED`) on `>=204`-task cohorts. Active `atlas_symbol_registry` (`24,074` names `>=5` chars) hits **`6,682/7,788` (`85.8%`)** `EXTRACTIVE` & **`195/201` (`97.0%`)** `ORNITH`. `DAG_SAFE_FIRST` correlates negatively with lexical (`-0.3185`) and semantic (`-0.2325`) rankers; **`HYBRID_FUSED_RRF`** bridges both (`+0.6142` / `+0.2678`).
- **Symbol/OBO de-skew & compression:** stripping `sveltekit-frontend/` in `build-symbol-obo-domain-crosswalk-v1.py` rescued `8,127` symbols from `ATLASDOM:frontend` (`78.6% → 50.2%`). TF-IDF float32 → unsigned 4-bit nibbles: `703,904 B → 87,988 B` (`8.0×`, `cosine: 0.995976`); Polars ZSTD Parquet on Neo4j GraphRAG: `41.01×`.
- **VRAM gate (unchanged):** RTX 3060 Ti at **`7,681 / 8,192 MiB` used (`344 MiB` free)** while `:8090` is resident — keep QLoRA SFT, ATen CUDA, cuGraph/cuVS, and cuTile SIMT jobs gated behind operator-authorized `:8090` VRAM release or Colab offload.


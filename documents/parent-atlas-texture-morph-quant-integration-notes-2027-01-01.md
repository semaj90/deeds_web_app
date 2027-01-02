# Parent Atlas — Texture Compression, Morph Atlas, Quantization & GPU Retrieval Integration Notes

**Date:** 2027-01-01  
**Branch:** `session/2026-12-16-eg2-convergence`  
**Status:** Reference architecture & decision ledger for future integrations (no OpenSpec boxes checked off).

---

## 1. Texture Compression Decision (Gen 2 RDO+LZ vs. Gen 3 XUASTC / XUBC7)

**Decision:** **Defer both Gen 2 (`crunch` / `bc7enc_rdo`) and Gen 3 (Basis Universal v2.0 `XUASTC LDR` / v2.50 `XUBC7`).**

### Why Not Now
- **Scale mismatch:** Gen 3 transform-domain codecs target **20–100+ GB** texture downloads. Active Parent Atlas 3D assets are KB–MB scale (`jester-head.glb` = `75,300 B`, 4 retrieval scene GLBs, 24 CI4 sprites = `64.01 KiB`).
- **Transcoder compatibility:** `three@0.186.1`'s bundled offline transcoder (`sveltekit-frontend/static/libs/basis/basis_transcoder.{js,wasm}`) supports standard **ETC1S / UASTC** KTX2. Do **not** assume it decodes `XUASTC LDR` or `XUBC7` streams without an explicit upgrade and browser decode test.
- **Asset-class separation rule:**

| Asset Class | Format to Use | Owner / Status |
|---|---|---|
| Legal evidence images / video | Original immutable bytes (`SHA-256` pinned) | Never apply lossy RDO, DCT, or BasisU |
| Signed morph-target deltas (`Δpos`, `Δnormal`) | **Uncompressed `RGBA16F` `DataArrayTexture`** | `morph-delta-texture-packer-v1.ts` (`22a73ef93ae`, `maxErr < 1e-3`) |
| Retro 64×64 sprites & materials | **CI4 / `RetroMaterialTexelV1`** (`LOW_NIBBLE_FIRST`; `HIGH_NIBBLE_FIRST` only for N64 export) | `procedural-material-bank-v1.ts` (`8.125 KiB` per 64×64 material) |
| Large future PBR color / roughness / AO maps | Standard KTX2 **ETC1S / UASTC** | `scene-gltf-ktx2-loader-v1.ts` (already wired) |
| `XUASTC LDR` / `XUBC7` (Gen 3) | **Deferred** | Revisit only when total served PBR downloads exceed **~2+ GB** and transcoder support is proven |

**Takeaway to keep:** Distribution format ≠ GPU execution format. Cache decoded bytes under `SceneResidencyManagerV1` (`8 MiB` budget, `Pinned`/`Warm`/`Evictable`, commit `297639c5659`) and `texture-residency-cache-v1.ts`.

---

## 2. WebGPU Custom TSL Morph-Delta Atlas & `libktx` / Dawn / LibTorch Notes

### Existing Verified Modules (Do Not Duplicate)
- `sveltekit-frontend/src/lib/reconstruction/morph-delta-texture-packer-v1.ts` (`22a73ef93ae`) — packs `geometry.morphAttributes.position` (and optional `.normal`) into `THREE.DataArrayTexture` (`RGBAFormat`, `HalfFloatType`, `NearestFilter`, no mipmaps); layer `2*t` = `Δpos`, `2*t+1` = `Δnormal`, texel `(v % width, floor(v / width))`.
- `sveltekit-frontend/src/lib/reconstruction/morph-delta-tsl-material-v1.ts` (`26f8d94b769`) — `MeshStandardNodeMaterial` + `three/tsl` `positionNode` / `normalNode` using `uniformArray<'float'>` (zero-copy `setWeights()`).
- `sveltekit-frontend/src/lib/splat/spatial-bvh-manager-v1.ts` (`439fce20853`) — tracks `morphedMeshes[]` + `poseRevision` and refreshes `mesh.geometry.computeBoundingBox()/computeBoundingSphere()` on `refit()`.
- `sveltekit-frontend/src/lib/reconstruction/JesterMouthCurvePreview.svelte` (`8f6ad61c2c2`) — interactive `/demos/jester-mouth-curve` preview with Playwright E2E (`1 passed`).

### Integration Guardrails for Future Native Backends
1. **No lossy UASTC for vertex deltas:** Signed float displacements clip under 8-bit LDR block compression; keep uncompressed `RGBA16F` (or `RGBA32F` baseline when calibrating).
2. **CPU BVH sync invariant:** GPU-only `positionNode` / WGSL blending leaves `SpatialBvhManagerV1` stale unless `mesh.morphTargetInfluences` and `bvhManager.refit()` stay synced.
3. **3 distinct PyTorch/LibTorch ABIs on host:** Windows `py -3.13` (`2.8.0+cu128`), WSL2 `atlas-rapids-cu13` (`2.13.0+cu130`), Windows LibTorch (`2.9.0+cu130`). Never exchange raw `torch::jit` structs across boundaries — use SafeTensors, NumPy, Protobuf, or `atlas.*` codec bytes.
4. **Node-API `Napi::Buffer` lifetime:** If wrapping `tensor.data_ptr<float>()` zero-copy in C++, keep a `std::shared_ptr<torch::Tensor>` alive inside the finalizer. WebSocket/HTTP transport still copies bytes to the browser.
5. **Not installed in `src/` yet:** `libktx`, `dawn::native`, `wgslFn`. Already present: `C:\tools\protoc\bin\protoc.exe` and `tensorrt_bridge.node`.
6. **SOM authority boundary:** SOM BMU coordinates are non-canonical routing/proposal signals — never create identity, evidence, or override revisioned scene weights.

### WGSL Audit Snapshot (15 Files Checked)
- **Referenced (`9/15`):** `taau-resolve-v1.wgsl` (`6`), `mbvh4_traversal.wgsl` (`3`), `schema-encoder.wgsl` (`2`), `pagerank.wgsl` (`2`), `ps1-postprocess.wgsl` (`2`), `crt-postprocess.wgsl` (`2`), `crime-scene.wgsl` (`2`), `gaussian-rasterize.wgsl` (`1`), `gaussian-preprocess.wgsl` (`1`).
- **Unreferenced (`6/15`):** `bitset_ops.wgsl`, `rag-compute-shaders.wgsl`, `kernels.wgsl`, `particle-system.wgsl`, `cartridge-rerank.wgsl`, `topology-sprite.wgsl`. *(Do not assume `bitset_ops.wgsl` is active.)*

---

## 3. EG2 Quantization, PG18 Binary HNSW & RAPIDS/cuVS Benchmark Summary

### Live PG18 Schema Corrections (Verified Read-Only)
- Draft column `semantic_768_eg2` does **not** exist.
- Live canonical tables:
  - `public.codebase_chunk_index`: `399,533` rows, `274,428` non-null `content_embedding_768` (`vector`), `5,200 MB` total (`cci_fp32_hnsw` = `984 MB`).
  - `public.codebase_chunk_eg2_embeddings`: `250,570` rows, `249,382` non-null `embedding_fp32` (`vector`), `2,572 MB` total (`embedding` `halfvec` HNSW = `488 MB`).
  - `public.atlas_external_doc_chunks`: `13,457` rows, `1,700` embedded (`11,757` pending backfill via `sveltekit-frontend/scripts/atlas/populate-external-doc-embeddings-v1.mts`).
- Extensions live: `vector 0.8.7`, `pg_search 0.25.1` (ParadeDB BM25 already indexed), `pg_trgm 1.6`.
- Live PG18 `idx_codebase_chunk_eg2_binary_hnsw_v1` built via `CREATE INDEX CONCURRENTLY` (`drizzle/manual/20270102_eg2_binary_hnsw_challenger_v1.sql`, commit `955969cecdc`): **`indisvalid: true`, `indisready: true`, `94 MB`, `61.4s` build**.

### Measured Representation Comparison

| Method | Bytes/Vec | Recall@10 | Latency | Decision |
|---|---:|---:|---:|---|
| Exact FP32 cosine (`PG18` seq scan, 20q) | `3,072 B` | `1.000` (oracle) | `641.50 ms` | Oracle |
| `PG18` `halfvec` HNSW (`ef=100`, warm, `488 MB`) | `1,536 B` | `0.995` | `175.00 ms` | Existing |
| **`PG18` `binary_hnsw_v1` (`ef=200`, `LIMIT 200`, `94 MB`)** | **`96 B`** | **`0.965`** | **`5.25 ms`** | **CHALLENGER (live)** |
| **`PG18` `binary_hnsw_v1` (`ef=400`, `LIMIT 400`, `94 MB`)** | **`96 B`** | **`0.980`** | **`8.55 ms`** | **CHALLENGER (live)** |
| **Blockwise signed INT4 (`block=32`, 5k sample)** | **`480 B`** | **`1.000`** (rerank-50) / `0.844` (direct) | AVX2 dot **`7.65×`** | **KEEP (sidecar/RAM)** |
| **`cuVS` `CAGRA` (`d=32, itopk=128`, 25k/100q)** | `3,072 B` | **`0.996`** | **`0.049 ms/q`** | **GPU ANN winner** |
| **`cuVS` `IVF-Flat` (`lists=128, p=32`, 25k/100q)** | `3,072 B` | `0.979` | `0.067 ms/q` (`227 ms` build) | Fast-build GPU fallback |
| **`cuVS` `IVF-PQ` 8-bit (`m=96, p=32`, `786 KiB` cb)** | `96 B` | `0.589` direct / `0.954` rerank-100 | `0.095 ms/q` | Coarse GPU only |
| **`cuVS` `IVF-PQ` 4-bit (`m=96, p=32`, `49 KiB` cb)** | `48 B` | `0.404` direct / `0.793` rerank-100 | `0.045 ms/q` | Coarse prefetch only |
| UINT8 high/low-nibble 3-stage (min/max, 5k) | `768 B` | `0.668–0.766` | — | **REJECT** |

**Caveats:**
- PG18 `binary_hnsw_v1` benchmark used in-corpus vectors (`embedding_fp32`); run held-out natural-language query Recall@10 before promoting over any primary lane.
- Always set `hnsw.ef_search >= CTE LIMIT` in PG18 binary rerank queries (at `ef_search=100`, `LIMIT 200` returned only `100` rows).
- Signed INT8 high-nibble bucketing (if ever tested) requires order-preserving bias (`int8 ^ 0x80`).
- **QNT-02 Turbo8 lineage audit (2,000 rows, read-only):** `METADATA_MATCH_GENERATION_UNPROVEN=931`, `CANONICAL_INPUT_UNQUALIFIED=407`, `SOURCE_BINDING_UNVERIFIED=376`, `WORKSPACE_STAMP_MISMATCH=286`, `chunk_id` missing on `2,000/2,000` (`admitted=0`).

### Alignment & Endianness Contract
- Multibyte fields: Little-endian (`N64 RGBA16 TLUT` export is big-endian).
- EG2 signed INT4 / morph `UINT4` / CI4 sprites: `LOW_NIBBLE_FIRST` with explicit zero high tail nibble on odd counts (`N64 CI4` export is `HIGH_NIBBLE_FIRST`).
- Binary sign & NES bitsets: `LSB_FIRST`.
- PG `BYTEA` inputs: no alignment guarantee — use `memcpy` / unaligned AVX2 loads (`_mm256_loadu_si256`), as in `atlas_eg2_quant_v1.h` & `atlas_eg2_quant_avx2.h`.

---

## 4. Scene Editor Phases 1–4 Status & Deferred Queue

- **Landed today (local commits on `session/2026-12-16-eg2-convergence`, no push):**
  - `439fce20853` — `SpatialBvhManagerV1` `morphedMeshes`/`poseRevision` + `AtlasFacialMaterialV1` + golden WASM matrix
  - `8f6ad61c2c2` — `/demos/jester-mouth-curve` preview + Playwright E2E (`1 passed`)
  - `955969cecdc` — `atlas.eg2-quantized-codec.v1` (C++20/`wasm32`/Python/TS) + PG18 binary HNSW SQL
  - `acfd1ec3b42` — AVX2 Hamming (`16.26×`) / INT4 dot (`7.65×`) + `16 KiB` `wasm32` 768D parity
  - `5bfae68999b` — `SceneToolbar` tool modes + Undo/Redo wired in `DetectiveModeCanvas`
  - `297639c5659` — `evidence-event-rig-bridge-v1.ts` (Gap 2.3) + `8 MiB` `SceneResidencyManagerV1` (Gap 3.3)
  - `22a73ef93ae` — `morph-delta-texture-packer-v1.ts` (`RGBA16F` `DataArrayTexture`)
  - `26f8d94b769` — `morph-delta-tsl-material-v1.ts` (`three/webgpu` + `three/tsl`)

### Deferred / Next Integration Triggers
1. **Backfill `atlas_external_doc_chunks` (`11,757` un-embedded)** via `sveltekit-frontend/scripts/atlas/populate-external-doc-embeddings-v1.mts` (requires live EG2 embedder).
2. **Held-out NL query eval** on `idx_codebase_chunk_eg2_binary_hnsw_v1` (`ef=200/400`) before wiring into `SearchRuntime`.
3. **Live `CrimeSceneViewer3D.svelte` wiring** for `buildRigTracksFromVideoEventsV1`, `SceneResidencyManagerV1`, and `createMorphDeltaTslMaterialV1` (demonstrative assets only, keeping `SpatialBvhManagerV1.refit()` synced) + Playwright WebGPU/WebGL2 check.
4. **Register `drizzle/manual/20270102_eg2_binary_hnsw_challenger_v1.sql`** in `drizzle/sidecar-migrations.json` once concurrent edits finish.
5. **Staging Save → Reload → Verify E2E (4.2/4.3)** with `SCENE_PERSISTENCE_ENABLED=true` against `/api/cases/[id]/scenes/[sceneId]/revisions`.
6. **Revisit `XUASTC LDR` / `XUBC7`** only when PBR texture downloads exceed **~2+ GB** and transcoder support is verified.

---

## 5. Receipts Referenced
- `.tmp/review/eg2-quant-convergence-receipt-v1.json`
- `.tmp/review/pg18-binary-hnsw-receipt-v1.json`
- `.tmp/review/pg18-binary-hnsw-ef-sweep-v1.json`
- `.tmp/review/qnt13-real-eg2-recall-v1.json`
- `.tmp/review/cuvs-eg2-tournament-v1.json`
- `.tmp/review/codec-bvh-benchmark-v1.json`
- `.tmp/review/eg2-turbo8-lineage-v1.json`

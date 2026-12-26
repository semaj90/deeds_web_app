## Memory/agent reconciliation design — 2026-09-05

Keep persistent AtlasKernelWorker work under existing section 4 gates: revisioned
environment, one authenticated host bridge, admitted skills, lifecycle controls,
execution receipts and resource budgets. Kernel code composes bounded capabilities,
never bypasses mutation admission. ACP, MCP, A2A and internal child sessions are
different transports, not workflow identity.

WorkflowExecutionCoordinatesV1 already accepts mastra/mastra_engine/mastra_storage
and LangGraph values. Enum presence and callable tool shims are not live backend proof.
WorkflowActionEventV1 remains the event/identity owner across checkpoint backends.

Alternative evaluated by operator architecture comparison: LANGCHAIN_DEEP_AGENTS,
NOT_ADOPTED; no benchmark or installation claim. It duplicates existing agent hierarchy,
DAG/context, kernel and persistence ownership. Nested legacy E2E tasks are reference
material; root owners govern compatible tests and side effects.

## Architectural Invariants Freeze (Section 1.1–1.7) — 2026-12-14

1. **Composition vs. Transport vs. Authority (`1.1`)**:
   - `Python skills = internal composition API`
   - `MCP/ACP/A2A = governed external/action transports`
   - `ContextToolDagV1 / AceSynthesisGraphV1 = authority, ordering, mutation, and validation boundary`
2. **Independent Execution Identities (`1.2`)**:
   - `skill != logical lane != algorithm != executor != transport != representation`
   - `AlgorithmExecutionManifestV1` MUST preserve each of these six identities independently without conflation.
3. **Stable Contract vs. Swappable Native Implementation (`1.3`)**:
   - `operation contract != native implementation`
   - One stable Atlas operation (`AtlasNativeCAbiV1`) may be implemented by LibTorch, cuBLASLt, cuVS, cuTile, Triton, CPU C11/SIMD, or another admitted backend without changing the host contract.
4. **Nomination-Only Kernel Boundary (`1.4`)**:
   - Python kernel code may nominate candidates, claims, prefill plans, subtasks, and file-mutation plans, but MUST NEVER directly write canonical DB state, canonical graph state, repository files, or materialized artifacts.
5. **Canonical Mutation Gates (`1.5`)**:
   - Canonical mutation requires exact source evidence, revision CAS, host policy authorization, mutation lease/worktree isolation where applicable, validator success, and a materialization/rollback receipt.
6. **Logical Lane Voting Invariant (`1.6`)**:
   - `LANE != EXECUTOR` for all skill implementations: multiple semantic executors (e.g., pgvector, Qdrant, cuVS, cuBLASLt) do not create multiple semantic RRF votes; multiple graph algorithms (PageRank, PPR, Louvain, HyperGraph) are graph features/evidence, not automatic independent votes.
7. **Derived/Advisory Representations (`1.7`)**:
   - Low-rank, Hilbert, quaternion, spectral, learned, SOM/KMeans, and ANN outputs remain derived/routing/rerank/cache hints unless explicitly promoted by an exact/proven owner.

## LibTorch Stable ABI Inventory (`13.1`) — 2026-12-14

Inspected installed `torch 2.8.0+cu128` (`include/torch/csrc/stable/`):
- **Present stable headers**: `library.h` (`StableIValue` / custom-op registration) and `tensor.h` (`torch::stable::Tensor` metadata wrapper over `AtenTensorHandle` via `aoti_torch/c/shim.h`). No `ops.h` or `TORCH_TARGET_VERSION` ops surface exists in `2.8.0+cu128`.
- **Fits `torch::stable::*` in `2.8.0+cu128`**: Tensor metadata/handle bridging and custom-op registration only.
- **Requires version-specific ATen/LibTorch (or non-PyTorch C-ABI backend such as `cublaslt-13.0` / `cpu_topk_v1`)**:
  - `packages/atlas-native-core/src/atlas_backend_libtorch_v1.cpp`: `torch::from_blob`, `torch::nn::functional::normalize`, `torch::matmul`, `at::cuda::getDeviceProperties`, `c10::cuda::getCurrentCUDAStream`, `c10::InferenceMode`.
  - `simd-bridge/cpp/pytorch_graph.cc` & `pytorch_graph_fp16.cc`: `pageRankGPU`, `attentionScoreGPU*`, `rewardScoreGPU*`, `softmaxGPU`, `topKIndicesGPU`, `kmeansWithCentroids`, `trainSOM`, `autoencoderEncodeGPU`, `autoencoderDecodeGPU`, `graphCandidateGatherGPU`.
- **Policy**: Keep `AtlasNativeCAbiV1` (`atlas_native_c_abi_v1.h`) unchanged as the host ABI boundary and package LibTorch releases as versioned backend DLLs (`libtorch-2.8-cu128`); defer `13.2`/`13.3` until two compatible PyTorch releases exposing `torch::stable::*` ops are installed.

## Monolithic `simd-bridge/cpp/binding.cc` Export Classification (`20.5`) — 2026-12-15

Generated from `simd-bridge/cpp/binding.cc` (`sha256:0b5b7d8fcfc96917a22b4d69989ff74e37b4020be617af6c5f868027968c9102`, `63` `registerFn` exports; full manifest at `.tmp/atlas/simd-bridge-63-export-classification-v1.json`):
- **Retained Compatibility — C-ABI Routed (`7`)**: `batchCosineTopK`, `batchCosineTopKMasked`, `batchCosineSimilarity`, `mrlPrefixRenormF32`, `rotate4dQuaternions`, `hammingRangeFilter`, `nesLutFilterMask` (dispatch through `AtlasNativeCAbiV1` `v1.4` when `ATLAS_NATIVE_BACKEND_PATH` is set, with direct fallback).
- **Retained Compatibility — Direct (`51`)**: CUDA/LibTorch graph/clustering/SOM/PCA/autoencoder ops, `simdJson*`, explicit scalar/AVX2 NES LUT wrappers, `hilbert4dEncode`, `slerpEmbeddings`, `manifoldInterpolate4D`, `forestPredict`, `atlasPageRank`, and diagnostic/counter exports — retained pending per-op C-ABI migration and usage-trace verification (`20.4`).
- **Deprecated Compatibility (`3`)**: `attentionScoreGPU_fp16`, `rewardScoreGPU_fp16`, `batchCosineSimilarity_fp16` (FP16 convenience aliases; canonical EG2 policy forbids FP16 inference and they silently alias FP32 without LibTorch).
- **Removable Stubs (`2`)**: `bridgeSIMD`, `cuvsCompressEmbedding` (already classified `unavailable / implementation_missing_or_known_stub` in `binding.cc`; archive proof scripts rather than deleting evidence).

## Reconciliation 2026-12-26

`packages/atlas-orchestrator/package.json` declares `@langchain/langgraph`, `@mastra/core` and `deepagents`. A declared dependency is not adoption or runtime proof, so the `NOT_ADOPTED` decision above stands as an architecture choice, not as a statement that the package is absent.

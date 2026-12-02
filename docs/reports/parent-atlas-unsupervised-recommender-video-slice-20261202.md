# Parent Atlas — task-scoped unsupervised evidence + browser video slice (2026-12-02)

**Status: code-only / PROPOSAL_ONLY.** No canonical database, Qdrant, Valkey, Graphify, Kafka, GPU lease, inference model, or evidence upload is touched. The new modules are deliberately bounded reference adapters, not a claim of production end-to-end qualification.

## Existing owners (do not duplicate)

| Concern | Existing owner |
|---|---|
| Hybrid retrieval and exactly one fusion | `sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts` |
| Canonical candidate map | `src/lib/server/atlas/features/canonical-candidate-v1.ts` |
| Current source-byte readback | `src/lib/server/atlas/execution/topk-evidence-fetch-v1.ts` |
| Sealed runtime transport | `src/lib/server/atlas/execution/search-runtime-compute-bridge-v1.ts`; `packet-validator-v1.ts` |
| ACE context | existing `ContextManifestV2` owner |
| Persistent video analysis | `src/lib/server/features/evidence/video/durable-video-analysis-v1.ts` |
| Native dHash | `src/lib/server/evidence/video/dhash-keyframe-filter-v1.ts` |
| Learned domain / ranker shadow service | `python/atlas_graph_runtime/tree_node_ppr_hmm_multihead_ranker_v1.py`; `python/atlas_gemma_rank_service.py` |

## New code

- `src/lib/server/atlas/recommendations/unsupervised-evidence-brief-v1.ts`: validates task/revisions/ordinal map checksum/unique packet keys, raw UTF-8 span hashes and byte offsets, then produces a *verbatim* extractive downstream evidence brief. Bounded to 64 candidates, 256 KiB input, 8 excerpts; deterministic digest. `buildTaskEvidenceBriefFromQualifiedTopKV1` accepts only the existing qualified Top-K + admitted context result. All outputs remain `PROPOSAL_ONLY` and unsealed. They must never be used instead of `validatePacketAssemblyPlanV1({sealing:true,resolvedBuffer,...})`.
- `src/lib/evidence/video/browser-keyframe-proposals-v1.ts`: 9×8 grayscale dHash, Hamming scene-change/periodic selection, preserved timestamps, user-consented `HTMLVideoElement.requestVideoFrameCallback` sampling, explicit derived-memory budgeting, and an optional sequential vision adapter scheduler for YOLOX, SAM2, Depth Anything, OpenCV.js and VLM. It has no bundled model, network calls or persistence. Caller-supplied model implementations require their own model/dataset revision, compatibility and GPU admission. `dhashHex` is *not* a cryptographic hash of original source video.
- `scripts/atlas/atlas-hybrid-video-v1.test.mjs`: 13 isolated tests for byte offsets, hashes, stale revision refusal, selection determinism, keyframe PTS, bounded memory scheduling and model-adapter failure handling.

## Smoke

```bash
cd sveltekit-frontend
node --experimental-strip-types --test scripts/atlas/atlas-hybrid-video-v1.test.mjs
```

Node.js with TypeScript erasable-syntax support is required. 13 tests passed in the isolated implementation environment. Full `svelte-check-native`, Vitest, production server and browser Playwright are **not yet run**.

## Remaining end-to-end work and hard gates

1. **Current task admission:** real task-scoped caller/workspace pin, `CandidateOrdinalMapV1` and source-byte readback. Research Pass 3 ordinals and unreviewed KMeans clusters must not become canonical source references.
2. **SearchRuntime:** compare real MRL-512/256 candidate recall with BM25/BM42 and final 768-dimensional exact/int8-rescored results, using the same queries and sources. Do not add another fusion stage or treat MRL prefixes as model-weight remapping.
3. **Verified evidence:** execute `executeSearchRuntimeTopKV1`, independently check its source byte ranges, and use the new qualified-TopK-to-extractive adapter as a presentation/brief stage. Preserve source revisions and source spans.
4. **True sealed ACE packet:** require resolved bytes, checksum and revision readback via the existing `search-runtime-compute-bridge-v1.ts` and `validatePacketAssemblyPlanV1`. The brief itself does not seal, authorize or run patches.
5. **Batch repair DAG:** propose max 3 task-bound patches, stage in isolated Git worktrees, run independently specified tests, record receipts and human review. Never persist private chain-of-thought; show a user-facing evidence summary and explicit decisions instead. Train PyTorch/LogReg/XGBoost only after source-grouped reviewed labels.
6. **Video UI:** attach the browser sampler to an explicit upload/play/live WebRTC UI action; require consent and source owner identity. For original-video evidence, server-verify SHA-256 and stable timestamps independently of browser perceptual hashes. Route reviewed derivative frames through existing durable video owner; do not bypass authorization.
7. **Model adapters:** integrate compatible, pinned versions of YOLOX/SAM 2/Depth Anything only after checking runtime/precision, frame resize/crop transforms, masks/depth units, and measured VRAM. Never label derived depth as measured 3D evidence without calibration. SAM2 video tracking may need a different stateful adapter, not this still-frame candidate hook.
8. **Browser memory:** the module tracks its own bytes/queue sizes and closes frame handles. Chrome's optional `performance.measureUserAgentSpecificMemory()` requires browser support/cross-origin isolation and does not report free GPU VRAM. Avoid large live buffers; pause when tab hidden; cache only selected derivatives.
9. **Evaluation:** frozen task-grouped holdouts: recall@10, NDCG, source/citation precision, patch/test success, YOLOX AP and SAM mask IoU on reviewed labels, frame event recall, p95 latency and browser memory high-water. cuTile/SIMT/SGEMM only after a real GPU lease and CPU oracle parity.
10. **Projection:** PG18 commits and an idempotent outbox before Qdrant/Neo4j projection; neither the branch nor test fixtures grant canonical write authority.

## User-supplied benchmark (not reproduced by this patch)

Read-only 100-row canary / 20 queries: MRL-512 Recall@10 0.895; MRL-256 0.795; MRL-128 0.64; 768D Qdrant scalar int8 + rescore 1.0. Pass 3 lexical population 9,608 and Pass 6 EG2 6,524 refer to different reported populations and require exact-identity reconciliation. The user's SHA-256 receipts and 5,000-row manifest are not independently reread here. Existing graph, EG2, Qdrant and model-weight writes remain gated by separate explicit approval.
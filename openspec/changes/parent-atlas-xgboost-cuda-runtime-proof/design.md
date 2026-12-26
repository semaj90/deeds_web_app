# Design: Parent Atlas XGBoost CUDA Runtime Proof

## Objective & Scope Boundary

Decouple **GPU runtime capability** (`XGBOOST_GPU_RUNTIME_PROVEN` on RTX 3060 Ti / CUDA 13) from **canonical reranker promotion** (`XGBOOST_RERANKER_PRODUCTION_PROVEN`), and fix three verified bugs in `scripts/atlas/train-xgboost-reranker.py`.

- **In scope:** Bounded WSL synthetic-matrix CUDA proof protocol plus three trainer fixes: (a) `QuantileDMatrix` instead of `DMatrix`, (b) fail-closed `--device cpu|cuda:0` (no silent CPU fallback), and (c) explicit `trace_id`-sorted `qid` grouping for `rank:pairwise`/`rank:ndcg`.
- **Non-goals:** Promoting XGBoost to replace the Stage 4 Mixedbread CrossEncoder (`scripts/reranker-sidecar.py`, `:8099`), coupling XGBoost's CUDA version to PyTorch's, or modifying `packages/parent-atlas/src/core/xgboost-trace-label-bridge.ts`.

## Canonical Owners

- Trainer & exporter: `scripts/atlas/train-xgboost-reranker.py`, `scripts/atlas/export-xgboost-features.mjs`.
- Activation status surface: `sveltekit-frontend/src/lib/server/atlas/phase-lane-registry.ts:264-278` (phase 18, `partial`, mock-only).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Gate separation | Prove GPU execution on synthetic matrix independently | Blocking GPU proof on canonical trace-lineage corpus |
| Device selection | Fail closed when `--device cuda:0` is unavailable | Silent fallback to CPU (produced unverifiable report) |
| Ranking groups | Sort by `trace_id` and pass `qid` to `QuantileDMatrix` | Training `rank:pairwise`/`rank:ndcg` without `qid` |

## Constraints & Risks

- **No XGBoost sidecar exists:** `scripts/reranker-sidecar.py` (`:8099`) is a PyTorch CrossEncoder, not XGBoost.
- **Promotion remains blocked:** `LEGACY_TRACE_CANDIDATE_IDENTITY_BLOCKED` and `CANONICAL_TRAINING_CORPUS_BLOCKED` remain open.

## Verification

- Verify `save_config()` device dump and `nvidia-smi` correlation during the authorized WSL CUDA proof run.
- `openspec validate parent-atlas-xgboost-cuda-runtime-proof --type change --strict --no-interactive`.

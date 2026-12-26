# Design: Parent Atlas Best-Fit Score Fabric

## Objective & Scope Boundary

Separate hand-written heuristic fit scores from real ML/classifier probabilities, enforce `BlendWeightsSchema` validation at every public rerank boundary, and explicitly quarantine the inert XGBoost rerank path (`canonical-rerank-executor.ts`) before any calibrated `BestFitScoreV1` model is built.

- **In scope:** Rename heuristic OKF/HMM fields to `heuristic*`, preserve `classifyDomainTaxonomy()` confidence/version fields unclobbered, validate custom `blendWeights` at call boundaries, classify the live XGBoost path as `LEARNED_SCORE_OBSERVED_NOT_RANKING_ACTIVE`.
- **Non-goals:** Implementing calibrated `BestFitScoreV1` before reviewed `(query, candidate, relevant)` labels exist (`BEST-FIT-CALIBRATION-01`). Do not conflate this live executor path with `XGBOOST-RERANKER-EVAL-01` in `parent-atlas-retrieval-lineage-dag-convergence`.

## Canonical Owners

- Heuristic fit / taxonomy: `sveltekit-frontend/src/lib/server/atlas/okf-fit.ts`, `okf-topic-ingestion.ts`, `hmm-policy-bridge.ts`.
- Rerank weight blending: `sveltekit-frontend/src/lib/server/retrieval/runtime-reranker.ts`, `canonical-rerank-executor.ts`, `candidate-scorer.ts`, `post-process-reranker.ts`.
- Shared qualification receipt kernel (for promotion): `python/atlas_compute/validation_receipt_kernel_v1.py`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Heuristic naming | Rename to `heuristic*` with deprecated snake_case aliases | Hard rename (breaks downstream readers immediately) |
| XGBoost activation | Mark `LEARNED_SCORE_OBSERVED_NOT_RANKING_ACTIVE` until proven to alter rank order | Setting `fitScore = blendedScore` or silently enabling nonzero weight without replay |
| Weight validation | `BlendWeightsSchema.parse()` at every public entry (`scoreCandidates()`) | Constructor-only validation (allows unvalidated per-call overrides) |

## Constraints & Risks

- **Zero fake calibration:** Never label heuristic or uncalibrated softmax/blend outputs as calibrated probabilities.
- **No datastore writes required** by the audit/semantic renaming phase; PG18 taskboard summary (`openspec_task_summary_v1`, 15,651 rows as of `2026-12-24`) lags disk state and is not a promotion gate.

## Verification

- Focused Vitest specs covering `BlendWeightsSchema` rejection of invalid custom weights, `classifyDomainTaxonomy()` confidence preservation, and zero-weight XGBoost provenance honesty.
- `openspec validate parent-atlas-best-fit-score-fabric --type change --strict --no-interactive`.

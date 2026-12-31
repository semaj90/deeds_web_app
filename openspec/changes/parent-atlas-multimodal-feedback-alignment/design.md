## Context

The repository already has separate owners for task-scoped proposal review, retrieval and fusion, execution outcomes, image annotations, video observations, and task-policy sequence models. The admin proposal panel is currently a read-only evidence review surface; interaction feedback and execution outcomes have different meanings. The task-policy GRU is an offline challenger, while image and video analysis must remain grounded in captured evidence. This change aligns labels and review behavior without replacing those owners.

## Goals / Non-Goals

**Goals:**
- Provide one versioned, discriminated review envelope with lane-specific payloads for recommendation, image, and temporal/video review.
- Preserve exact task/case, source, revision, digest, span or frame/time identity, producer/model revision, reviewer, decision, and review timestamp.
- Make the admin review experience the first implementation slice and keep its actions separate from task completion and evidence admission.
- Define a frozen, grouped evaluation path with deterministic baselines before any model training or promotion.

**Non-Goals:**
- Training or promoting a CNN, RNN/GRU, HMM, logistic ranker, XGBoost model, or QLoRA adapter in this change.
- Treating click/like telemetry, synthetic rewards, model confidence, or generated text as reviewed ground truth.
- Replacing SearchRuntime fusion, scene/evidence identity, image/video analyzers, LearningOutcomeV1, or the task-policy GRU owner.
- Inferring unobserved events, legal conclusions, or off-camera activity from an image or video.

## Decisions

1. **One shared envelope, separate lane semantics.** Use a discriminated contract for `recommendation`, `image_observation`, and `temporal_observation`. A single envelope carries common provenance; each lane has a distinct label payload. This avoids three unrelated review stores while preventing one label meaning from being reused across tasks.
2. **Review labels are not execution outcomes.** Reuse existing evidence/review and LearningOutcome owners where their semantics fit. `LearningOutcomeV1` remains an observed tool/repair result; it does not encode a user's relevance judgment or a corrected image annotation. Weak telemetry remains separate.
3. **Review first, local and non-promotional.** Extend the existing admin review surface and owner APIs. The first slice may display and validate proposals; any durable write must use an already-authorized persistence owner, with independent readback. Do not add a new table or cache key until the owner census demonstrates a real gap and the migration is separately approved.
4. **Baseline before model choice.** For next-action ranking, compare deterministic ordering and current retrieval with a logistic baseline and existing grouped XGBoost only on reviewed, query-grouped labels. For image analysis, use the current detector/annotation baseline and reviewed box/mask metrics. For temporal prediction, compare deterministic transition counts or HMM against the existing GRU challenger on source-family-separated sequences. Backpropagation is an optimization method, not a reason to share labels or metrics across lanes.
5. **Evaluation splits prevent leakage.** Split by case/source family, source revision, and duplicate group before fitting transformations. Keep validation and held-out sets unavailable to fitting or prompt optimization. Require a lane-appropriate metric and abstention report before proposing model use.

## Risks / Trade-offs

- **[A shared schema may flatten different judgments]** → Make the lane discriminant required and validate lane-specific fields and allowed decisions.
- **[Interaction telemetry can be mistaken for a label]** → Persist provenance and review authority separately; never promote an unreviewed event to a reviewed label.
- **[A visual or temporal model can imply facts beyond captured evidence]** → Require source/frame/time citations and explicit abstention; mark predictions as proposals.
- **[No current reviewed cohort may exist]** → Ship the review workflow first and report a cohort shortfall; keep training disabled.
- **[Existing owners may overlap]** → Map every persistence and inference call to its current owner before implementation; fail closed rather than add a parallel store.

## Migration Plan

1. Inventory current review UI, feedback APIs, evidence persistence, image annotation, temporal observation, and model owners.
2. Add the shared validation contract and fixture-only parity tests.
3. Extend the existing admin panel with lane-aware review and explicit pending/accepted/rejected/abstained states.
4. Connect persistence only through an existing authorized owner and prove independent readback; otherwise keep the review artifact proposal-only.
5. Freeze a small cohort, report lane-specific label coverage, then run deterministic baselines and held-out evaluation.
6. Roll back by disabling the new review presentation path; do not delete historical review or outcome records.

## Open Questions

- Which existing persistence owner is authorized to store human relevance and image/temporal annotation judgments with exact source revisions? The feedback queue and LearningOutcome ledger are not interchangeable.
- What minimum independently reviewed sample size and reviewer agreement threshold is acceptable per lane?
- Which exact image and temporal metrics should be adopted after the current analyzer contracts are inventoried?

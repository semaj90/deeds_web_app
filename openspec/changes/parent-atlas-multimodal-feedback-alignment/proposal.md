## Why

The app has separate owners for task recommendations, image/video analysis, and temporal task-policy experiments, but no shared contract for turning human review into safe, revision-bound evaluation examples. Aligning these lanes now prevents unreviewed thumbs-up events or model-generated claims from becoming training labels and gives each lane a fair baseline before CNN, GRU/HMM, or learned-ranker work.

## What Changes

- Add one review contract for three distinct evidence lanes: next-action recommendations, image observations, and timestamped video/sequence observations.
- Bind every review item to stable task/case identity, source revision and digest, exact text/byte or frame/time span, producer/model revision, and a versioned annotation schema.
- Define lane-specific human judgments and keep weak interaction telemetry separate from reviewed labels.
- Require grouped held-out evaluation and a simple deterministic baseline before training or promoting probabilistic, convolutional, recurrent, or boosted models.
- Reuse existing review UI, evidence, feedback, task-policy, image/video, retrieval, and model owners; do not add another ranker, feedback store, or orchestration framework.

## Capabilities

### New Capabilities
- `multimodal-reviewed-feedback`: Human review and evaluation-data rules shared by task recommendations, image observations, and timestamped video observations.

### Modified Capabilities
- None. Existing capability owners remain authoritative; this change adds a cross-lane contract.

## Impact

- Admin review: `TaskScopedProposalReviewPanel.svelte` and the existing Parent Atlas admin route.
- Evidence and feedback: existing `LearningOutcomeV1`, reward/feedback, citation, and review owners.
- Recommendation: existing SearchRuntime, contextual recommendation, and task-policy GRU challenger owners.
- Image/video: existing reviewed-polygon, motion-classifier, video-analysis, and scene reconstruction owners.
- OpenSpec: coordinates with `parent-atlas-gpu-prellm-recommendation-v1`, `parent-atlas-gru-task-policy-integration`, and existing video/evidence changes without duplicating them.

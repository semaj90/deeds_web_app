## 1. Existing-owner alignment

- [x] 1.1 Inventory the current review panel, feedback API, evidence stores, task-policy model, image annotation, and temporal/video observation owners. Record owner paths, current callers, write semantics, and existing tests; identify one authorized review persistence owner or record that none is proven. Read-only owner census: `.tmp/review/multimodal-feedback-owner-census-20261230-v1.json` (SHA-256 `d2f98cbcd8091be16521ce520b4cef61b29bad45d1edb1629b676da7ff763aa9`). No single persistence owner is proven across all three lanes.
- [x] 1.2 Map the three lanes to their existing owners: next-action recommendations to SearchRuntime/task-policy; image observations to the existing image/scene annotation pipeline; temporal observations to the existing video/event and GRU/HMM challenger pipeline. Do not create a replacement ranker, analyzer, or store. Owner map and boundaries are recorded in `.tmp/review/multimodal-feedback-owner-census-20261230-v1.json`.

## 2. Review contract and evidence validation

- [x] 2.1 Define a versioned discriminated TypeScript/Zod review envelope with distinct recommendation, image-observation, and temporal-observation payloads and explicit reviewer decisions. Implemented in `sveltekit-frontend/src/lib/server/atlas/contracts/multimodal-review-envelope-v1.ts`; the envelope is observation-only, never training-eligible, and cannot mark tasks complete.
- [x] 2.2 Add cross-language fixture parity for the review envelope and negative cases for stale revisions, missing digests, invalid byte/frame ranges, non-finite scores, lane/label mismatch, and unreviewed telemetry. Shared fixture: `python/tests/fixtures/multimodal_review_envelopes_v1.json`; TypeScript 4/4 and Python 8/8 passed in focused runs. These are contract fixtures, not production review labels.
- [x] 2.3 Validate each displayed text citation from exact source bytes and each image/video reference from the pinned media digest plus exact frame/timestamp interval; reject stale or cross-case references. The taskboard uses the grant-scoped citation reread in `batch-error-fix/+server.ts` and the case-scoped image and frame readers through `media-review/+server.ts`. Live case-data replay remains open under 5.2.

## 3. Human review screen

- [x] 3.1 Extend the existing admin review panel to show lane, evidence provenance, producer revision, review status, loading/error/abstention states, and lane-specific review controls. Mounted on `/admin/atlas/taskboard`, covered by the page and panel tests.
- [x] 3.2 Add recommendation usefulness decisions, image class/box/mask correction review, and temporal event/track review without treating one lane's judgment as another lane's label. The panel supports in-memory drafts, with mask replacement limited to verified masks from the same image and video labels tied to the verified event and frames.
- [x] 3.3 Prove that accepting a proposal does not dispatch work, admit evidence, complete an OpenSpec task, or mark a model training-eligible. Judgment handlers only change component state. Panel tests exercise all three lanes and assert zero additional requests after verification.
- [ ] 3.4 Use an existing authorized persistence owner for durable review writes and independent readback. If no owner satisfies the contract, keep the UI proposal-only and prepare a separately scoped persistence proposal; do not add DDL or a new store here.

## 4. Frozen datasets and baselines

- [ ] 4.1 Build an immutable review-dataset manifest with row IDs, source/media digests, revision pins, review-schema revision, reviewer provenance, exclusions, and checksum. Keep unreviewed feedback and fixture rows outside the reviewed cohort.
- [ ] 4.2 Create leakage-separated train/validation/held-out manifests grouped by case/source family, revision, and duplicate identity; report per-lane reviewed-label coverage and shortfalls.
- [ ] 4.3 Establish deterministic per-lane baselines and metrics: recommendation ranking and abstention, image class/box/mask quality, and temporal event/track quality. Do not compare different lanes using a shared metric.

## 5. Model qualification and end-to-end review

- [ ] 5.1 Only when a lane has enough independently reviewed labels and a valid held-out split, compare its existing model challengers against its deterministic baseline. Keep logistic/XGBoost for recommendation ranking, existing detectors for images, and HMM/GRU challengers for temporal sequences; no shared training label or promoted model across lanes.
- [ ] 5.2 Produce one proposal-only end-to-end receipt covering all three review lanes, exact owner revisions, frozen dataset checksums, metrics, abstentions, rejection counts, and persistence readback status. Preserve `canonicalAuthority=false`, `productionAdmission=false`, and `trainingEligible=false` unless their separate gates pass.
- [ ] 5.3 Run focused contract/UI/action tests and strict OpenSpec validation. Do not mark implementation tasks complete from fixture tests alone; require the evidence stated by each task.

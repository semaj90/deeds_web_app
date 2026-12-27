# Video keyframe OCR second-pass plan v1

Status: PLAN_ONLY

This plan extends `scripts/atlas/video_keyframe_ocr_v1.py` and its tests. It does not authorize OCR corpus backfills, Qdrant writes, GPU execution, model installation, or UI changes.

## Current evidence and boundaries

- The first pass has a 28-frame Svelte Inspector comparison: RapidOCR reported 853 lines and 750 confident lines; Tesseract reported 568 lines and 283 confident lines. Confidence values are engine-specific and are not directly comparable.
- The local OCR regression suite passed 3 tests, including a real RapidOCR engine case.
- The reported SAM 2 CPU and GPU qualification is complete. Preserve its existing receipts; do not rerun it as part of this plan.
- D: is the durable local video vault. The latest operator-reported free space is 6.2 GB on D: and 72 GB on C:. Recheck before any artifact-producing run; do not place saved frames on C: or the Docker volume.
- Existing Three.js depth viewers are the viewer owner. This plan adds no replacement viewer or depth implementation.
- The prior retrieval-rag indexing run has a readback receipt. OCR `index.jsonl` was not found in the inspected output tree; indexing OCR metadata remains a separate local artifact task.

## Second-pass tasks

### P0 — Freeze a small reviewed OCR cohort

- Reuse the 28 existing keyframe outputs and bind every sample to video SHA-256, frame timestamp, source dimensions, OCR engine/version, and preprocessing revision.
- Create a compact human-reviewed transcription reference for text visible in the sampled frames. Keep OCR output and reference labels separate.
- Do not save new frame images by default. Any explicitly saved review images must stay under the D: vault and be checksum-addressed.

Acceptance: the frozen cohort manifest is deterministic, has exact source/frame identities, and contains no missing source hashes or duplicate frame identities.

### P1 — Compare in-memory pixel LUT variants

- Keep the original frame immutable and apply candidate transforms only to an in-memory copy.
- Compare identity, invert, and bounded contrast/gamma LUT variants. Do not use hard thresholding as a default.
- Record each transform's 256-entry LUT checksum, parameters, engine version, elapsed time, and OCR result.
- Select a transform only from reviewed text accuracy; do not compare RapidOCR and Tesseract confidence numbers as if calibrated to the same scale.

Acceptance: report character error rate, exact-token accuracy, false-positive rate, and latency for each transform on the same frozen frames. Keep identity as the default unless a variant improves the reviewed accuracy without breaching the predeclared latency budget.

### P1 — Bound small-text rereads

- Measure how many detected boxes per frame trigger enlargement.
- Merge nearby small boxes into at most three regional reread crops per frame, preserving the original-frame coordinate mapping.
- Keep the existing Lanczos enlargement for those regions and cap crop area and dimensions before inference.
- Add adversarial fixtures with many tiny adjacent boxes, isolated tiny boxes, no-text frames, and edge-of-frame boxes.

Acceptance: one frame cannot trigger unbounded OCR passes; merged results preserve source coordinates, and the reviewed text metrics do not regress against the current per-box baseline.

### P2 — Classify frame type before depth work

- Use a proposal-only frame classification gate for live-action, 2D screen/UI, and tile/sprite sheet.
- Route only eligible live-action frames to the existing depth path. Screen/UI and tile-sheet frames skip depth by default.
- Reuse the existing Three.js depth viewers for review and visualization; do not build a new viewer or depth model.
- Keep classification evidence and the decision revision attached to each frame proposal.

Acceptance: a fixture for each frame class verifies routing, and uncertain classifications abstain rather than invoking depth.

### P2 — Write the OCR checksum index

- Add or invoke the existing `index.jsonl` writer over already-produced OCR outputs; do not rerun OCR to create the index.
- Map video checksum to catalog title/path and OCR artifact checksum, engine/version, source revision, and frame count.
- Keep checksum-based directory names stable across title/path changes; treat title and path as display metadata.
- Validate duplicate checksums, missing catalog entries, malformed JSONL, and deterministic output ordering.

Acceptance: a read-only verification resolves every indexed artifact to one catalog identity, detects missing or duplicate entries, and reproduces the same index checksum from the same inputs.

## Execution order

1. Verify D: free space and current input checksums.
2. Freeze the small reviewed cohort and establish baseline OCR metrics.
3. Run CPU-only LUT and bounded-reread comparisons on that cohort.
4. Add frame-type routing fixtures against existing viewer/depth owners.
5. Generate and verify `index.jsonl` from existing OCR outputs.
6. Review measured quality and runtime before proposing any broader run.

## Explicitly out of scope

- Bulk OCR across the 1,199-video library.
- Re-running the completed SAM 2 CPU/GPU qualification.
- cuTile/GPU work, service restarts, embedding or Qdrant writes.
- Replacing the existing Three.js depth viewer.
- Treating OCR, frame classification, or generated summaries as canonical evidence without review.

## Verification record

No implementation or second-pass experiment is claimed by this plan. Attach exact commands, outputs, artifact hashes, and environment identity when each task is executed.

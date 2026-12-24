## Why

PostgreSQL holds 171,327 EG2 vectors (`semantic_768_eg2_trt_rtx_v1`), but the paired turbo8 collections hold 135,287. The other 36,040 already exist, so some can be added without embedding them again. A separate 42,127 stored points have no `workspace_id`, so workspace-scoped search can never return them.

## What Changes

- Add a read-only planner that recomputes from live data which stored vectors can be added, and verifies each one.
- Count points that need only new metadata separately from vectors that need an upload.
- Report how many planned points the Go service could return, because being in Qdrant is not enough.
- Define the approvals and order for any later write. This change contains no writer.

## Capabilities

### New Capabilities
- `eg2-turbo8-vector-reuse`: planning rules for adding stored EG2 vectors to the turbo8 pair, with exclusions, rollback list and serving checks.

### Modified Capabilities

None.

## Impact

- New: `scripts/atlas/plan-eg2-turbo8-vector-reuse-v1.mjs`, `scripts/atlas/lib/eg2-turbo8-vector-reuse-plan-v1.mjs` and its test.
- Reads PostgreSQL, Qdrant and the admitted snapshot reports. Writes only two files in `.tmp/review`.
- Related: `parent-atlas-eg2-mrl-symbol-reranker-pipeline` owns the turbo8 recall gate.

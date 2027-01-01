## Why

Vision inference, geometry indexing and packet codecs exist in the repository but nothing carries one evidence file through them into a revision-bound, persisted geometry record. Source: an operator-pasted plan (2027-01-01). Its size, weight and latency figures are illustrative, not measurements.

## Existing owners (reuse; do not duplicate)

| Capability | Owner |
|---|---|
| World packet, XYZ10, 32-byte building record | `parent-atlas-procedural-spatial-world-v1`, `sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-v1.ts` |
| BSP, BVH | `src/lib/spatial/bsp-tree-v1.ts`, `procedural-world-bvh-v1.ts` (box hits, not triangle intersection) |
| Depth | `python/atlas_depth_anything_v1.py`, `src/lib/server/evidence/depth-producer-v1.ts` (no caller) |
| Detection, segmentation | `python/atlas_yolox_nano_v1.py`, `atlas_sam2_silhouette_runner_v1.py` |
| Relief geometry | `src/lib/components/evidence/relief-grid.ts` |
| Track linking, Kalman | `server/features/evidence/video/` (another active writer) |
| GPU lease | `server/atlas/gpu/gpu-execution-lease-authority-v1.ts` |
| Patch tournament (code patches only) | `server/agent/patch-tournament.ts` |
| Fictional exploration | `src/lib/investigation/fictional-*` |

Paths without a prefix are under `sveltekit-frontend/src/lib/`.

Not found by text search: a spatial primitive registry, a parameter evolution loop, screen-space-error LOD, MapLibre. PostGIS is not available in the running PostgreSQL image.

## What Changes

- One spatial primitive record bound to evidence, source revision, frame revision, model revision, parameter revision and artifact SHA-256.
- One CPU vertical slice: image, depth, relief mesh, BVH and BSP checks, XYZ10 vertices, PostgreSQL readback.
- Later, in order: detection and segmentation binding, a viewer, geographic anchoring, a bounded parameter evaluator.

## Non-goals

- No second codec, tree, detector or retrieval owner. No change to global recommendation owners.
- No metric or forensic measurement claim: monocular depth is relative.
- No guilt score, identity inference or real-person location prediction. Roaming stays synthetic only.
- No writes to real case evidence files. No automatic promotion of parameters or code.

## Impact

One new derived table (`spatial_primitives_v1`), cascading with evidence. Database-side geography needs an image change that only the operator can make.

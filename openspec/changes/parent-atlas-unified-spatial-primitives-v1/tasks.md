## 1. Vertical slice (CPU)

- [ ] SP-01 Primitive contract with revision bindings, XYZ10 serialization, BVH parity and BSP coverage checks (`src/lib/spatial/spatial-primitive-v1.ts` and spec)
- [ ] SP-02 `spatial_primitives_v1` table and Drizzle declaration (`drizzle/manual/20270101_spatial_primitives_v1.sql`)
- [ ] SP-03 One real image through depth, mesh, index and database readback (`scripts/spatial-primitive-slice-v1.mts`, rehearsal by default)
- [ ] SP-04 Authorized API to create and read a primitive for one case; cross-case denial test
- [ ] SP-05 Viewer that renders the stored artifact, labelled as an estimate; Playwright save and reopen

## 2. Vision binding

- [ ] SP-06 Bind YOLOX detections to primitive triangles
- [ ] SP-07 Apply the SAM2 mask table migration and bind masks
- [ ] SP-08 Run vision stages one at a time under the GPU lease; record VRAM and latency

## 3. Geography (needs operator decisions)

- [ ] SP-09 PostGIS: operator chooses an image with the extension, or latitude and longitude stay plain columns
- [ ] SP-10 MapLibre and a tile source (a hosted basemap sends case locations outside)
- [ ] SP-11 WGS84, ECEF, ENU to Three.js conversion with error-bound tests, reusing the PSW-04 conversion first

## 4. Evaluation

- [ ] SP-12 Bounded parameter mutation and held-out comparison; no automatic promotion
- [ ] SP-13 Evidence gap recommendations in Case AI Analysis

- [ ] SP-14 Native ray-vs-AABB batch kernel (scalar, AVX2, AVX-512) with runtime dispatch. Kernel and parity check exist: `simd-bridge/cpp/ray_aabb_batch_v1.h`, `sveltekit-frontend/scripts/verify-ray-aabb-simd-v1.mts`, receipt `docs/reports/ray-aabb-simd-parity-2027-01-01.json`. Open: no Node-API binding or caller; decide whether BVH traversal or many-ray batches justify one.

- [ ] SP-15 Vertex registry view and retrieval packet. Done 2027-01-01: `drizzle/manual/20270101_spatial_primitive_vertices_v1.sql` applied (4,225 rows for the one primitive); `scripts/verify-spatial-registry-rpc-v1.mts` passed (view vs decoder max error 6e-8, gRPC bytes equal the artifact). Open: production server with case authorization, Go client, admitted spatial ontology terms, unit spec.

- [ ] SP-16 Saved-mesh route/viewer review (2027-01-01; built by another session, uncommitted). Checked: `spatial-primitive-access.spec.ts` 3/3 (live DB), browser render 4,225 vertices. Open: route `limit(1)` has no `orderBy` (a second revision may return a stale row and 409); mesh sent as JSON number arrays (wire rule: raw bytes); saved mesh replaces the textured relief view; status text contrast is low; e2e passes even if the mesh fails to load.
  - 2027-01-01 update: route now orders by newest `created_at` (3/3 access tests pass; two-revision case not exercised). Relief page has a Textured relief / Saved mesh switch for items with both; not browser-tested, no such item exists (the saved photo has no `ai_analysis.depthAnalysis`, so the "replaces the textured view" finding above was wrong for it).
  - 2027-01-01 later: route now returns the stored artifact bytes (descriptor in `x-spatial-*` headers); viewer decodes with `spatial-artifact-codec-v1.ts`; status text contrast fixed. Access spec 4/4 (includes newest-of-two-revisions inside a rolled-back transaction), `board-relief-subpage.spec.ts` 2/2 (the new test requires the mesh to load), `svelte-check-native` 0 errors. Open: Textured relief / Saved mesh switch untested; no validation receipt.

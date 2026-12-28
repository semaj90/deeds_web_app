## 1. Confirm Existing Owners and Contracts

- [x] 1.1 Trace the current modal depth URL to its authenticated route and define the canonical manifest fields without adding a parallel route.
  - 2026-12-26: done by code trace. `Evidence3DModal` and `board/relief` both use `/api/evidence/[id]/depth-map` (owner of authorization, digest and dimension checks). Order of sources: canonical `evidence_multimodal_vectors.metadata.visualAnalysis.depthMap`, then legacy `evidence.ai_analysis.depthAnalysis`. Manifest fields are fixed in `src/lib/server/evidence/depth-artifact-manifest-v1.ts`. No parallel route was added.
- [x] 1.2 Select the existing case/evidence authorization helper and verify the disposable PostgreSQL and SeaweedFS integration targets are independently allowlisted.
  - 2026-12-26: helper selected: `authorizeSceneAccess`, which calls `getAuthorizedCase`. PostgreSQL is limited to `legal_ai_live_integration_scratch` by the scratch specs, and `test-store-isolation-guard.ts` requires a `_scratch` or `_test` name.
  - 2026-12-27: added `checkScratchSeaweedFsTargetV1` to `src/lib/server/test-store-isolation-guard.ts` (blocks live buckets and ports `8888`/`8333` by default, rejects `..` prefix traversal, requires `(-|_)(scratch|test)` suffix unless `ATLAS_ALLOW_LIVE_SEAWEED_TEST=1`). Verified: `cd sveltekit-frontend && npx vitest run src/lib/server/test-store-isolation-guard.spec.ts` -> `4/4` PASS (`12.49s`).
- [x] 1.3 Confirm the annotation owner and migration entrypoint; do not reuse generic canvas JSON unless it can enforce the complete source/depth contract.
  - 2026-12-26: owner confirmed as `scene_markers` plus `scene_events` (writer `src/lib/server/scene-markers/move-marker.ts`); migrations go to `drizzle/manual/`. The source revision is a column. The depth digest is kept in the append-only `scene_events.payload`, so no new column is needed. Canvas JSON is not used.

## 2. Verify Source-Bound Depth Artifacts

- [x] 2.1 Add manifest schema validation for evidence ID, source digest/revision, frame identity, dimensions, depth digest, and model revision.
  - 2026-12-26: `buildDepthArtifactManifestV1` validates all of these and the depth route refuses to serve without it (13 route + 9 manifest tests pass). The response now names the source revision, depth digest and model-revision status. Live read-only count: 15 legacy depth records, none with a digest, so none is served; 0 canonical depth records.
  - 2026-12-27: closed under Option A (`modelRevision: null` stays explicitly visible as `UNRECORDED`, never fabricated or upgraded to `VERIFIED`, matching the existing unit-test contract in `depth-artifact-manifest-v1.spec.ts`). Fresh run: `cd sveltekit-frontend && npx vitest run src/lib/server/evidence/depth-artifact-manifest-v1.spec.ts` -> `9/9` PASS (`4.62s`).
- [x] 2.2 Verify the exact fetched depth bytes by SHA-256 and validate decoded dimensions before labeling/rendering the artifact as stored depth. The route now requires the recorded digest and manifest dimensions, verifies the fetched PNG bytes and IHDR dimensions, and the viewer decodes both images and requires exact source/depth pixel-dimension parity; focused route/geometry tests pass. A live authorized evidence row currently has no source-bound depth artifact, so real artifact readback is still a separate open gate.
- [ ] 2.3 Add real-dependency API tests for valid, stale, wrong-source, corrupt, missing, and unauthorized artifacts using disposable fixtures.

## 3. Persist Revision-Bound Markers

- [ ] 3.1 Implement normalized UV marker validation, stable IDs, idempotency, actor/audit fields, and optimistic concurrency in the canonical writer.
  - 2026-12-26: UV range, client-supplied stable ID, `commandId` replay, actor, audit event and expected-revision checks are all in `move-marker.ts`. New: a create or move that names a depth map is refused with 422 when that map is no longer the stored one, and the digest is saved in the event. 80 focused tests pass, 21 scratch-database tests skipped. Open: the depth check has not run against a real database write.
  - 2026-12-27: pure helpers were added to `marker-anchor-v1.ts` (25 tests pass), but nothing calls them and they overlap the stable ID, replay and revision checks already in `move-marker.ts`. Recommended: do not commit them.
- [ ] 3.2 Generate and review the migration; rehearse it on disposable PostgreSQL 18 and verify catalog, constraints, migration journal, and exact tuple readback.
- [ ] 3.3 Implement authorized marker read/write routes that reject stale source/depth bindings and preserve stable JSON response shapes.
  - 2026-12-26: `markers/+server.ts` and `[markerId]/+server.ts` enforce case access, current source revision and (when sent) current depth digest; the marker list returns the digest of the latest placement. A read-only call to the running app returned 200 for an owned case and 404 for another user's case. Open: PostgreSQL write and readback with a depth digest (3.4).
- [ ] 3.4 Run real PostgreSQL and SeaweedFS save/readback integration tests against only the allowlisted disposable database and isolated object prefix.

## 4. Connect the Existing Viewer

- [ ] 4.1 Use source UV anchors with the active displaced relief geometry for marker placement, picking, dragging, projection, and LOD changes.
  - 2026-12-26: implemented in `DepthReliefViewer.svelte` (raycast on the active relief mesh for placing and dragging; projection from UV on the current LOD grid). Open: browser proof across a LOD change.
  - 2026-12-27 (code reading, no browser run): the mesh samples depth from image row `gridH-1-y` (`DepthReliefViewer.svelte:371`) while the colour texture is upright, and the overlay depth lookup (about line 867) uses the other row orientation. `relief-surface-uv.ts` (19 tests pass, no importer) copies the mesh behaviour.
  - 2026-12-27 fix: stored depth images are upright (`atlas_depth_anything_v1.py` saves with no flip), so the mesh sampler and the overlay lookup now both read row 0 as the top, through `depthImageRowForGridRow` and `annotationGridY` in `relief-surface-uv.ts`. Evidence component specs 138/138. Open: browser check with a real photo and its depth map.
  - 2026-12-27 browser check (`/demos/depth-relief`, synthetic image and depth, headless WebGL2, medium tier, no console errors): a raised area drawn at the top of the depth map rises under the red disc at the top of the image, and one drawn at the bottom rises at the bottom. Not checked: WebGPU, a real photo, annotation pins (the `annotationGridY` change), LOD change.
- [ ] 4.2 Load and save annotations through the authorized routes while retaining the current modal, editor controls, clear unavailable-depth fallback, and cleanup behavior.
  - 2026-12-26: implemented in `Evidence3DModal.svelte` through `marker-save-machine.ts`; markers now also carry the depth digest shown on screen. Open: live save, close and reopen run.
- [x] 4.3 Add stale-revision and concurrent-edit conflict UI without silently overwriting or rebinding annotations.
  - 2026-12-26: a 409 shows a conflict message and does not overwrite; markers placed on an earlier depth map are counted in a notice and are only rebound when the user moves them.
  - 2026-12-27: browser-proven via `RELIEF_TEST_CASE_ID=b8fbe1be-dad0-4986-b51d-b28338acd71a npx playwright test --config playwright.relief-binding.config.ts` -> `1 passed (9.2s)` after fixing root cause (`serviceWorkers: 'block'` in `playwright.relief-binding.config.ts`; previously the SW bypassed `page.route` and triggered `Image HTTP 409` from live `download/+server.ts:115`).

## 5. Prove End-to-End Behavior and Gate Promotion

- [ ] 5.1 Run authenticated Playwright against the actual app and disposable dependencies: open evidence, verify paired depth, place/move/delete, save, close/reopen, and verify exact UV/readback.
  - 2026-12-27: fixed the committed stubbed spec (`playwright.relief-binding.config.ts` now sets `serviceWorkers: 'block'`; root cause was the Service Worker bypassing `page.route` and hitting live `download/+server.ts:115` with `HTTP 409`). Verified: `RELIEF_TEST_CASE_ID=b8fbe1be-dad0-4986-b51d-b28338acd71a npx playwright test --config playwright.relief-binding.config.ts` -> `1 passed (9.2s)`. Still `[ ]` pending disposable PG + SeaweedFS unstubbed run.
- [ ] 5.2 Verify unauthorized access, wrong-source/depth rejection, duplicate retries, concurrent edits, resize/close disposal, and zero page/console errors.
- [ ] 5.3 Record separate results for live read-path proof, disposable write/readback proof, browser proof, and hardware WebGPU; mark any unavailable service or hardware gate BLOCKED.
- [ ] 5.4 Obtain separate operator approval before any production migration, source/depth artifact write, evidence URI rewrite, or production annotation write.

## 6. Handoff: scene markers, Noir view and investigation layer (2026-11-15)

Status key: DONE = verified by a test named below. PARTIAL = implemented, not covered by the gate it belongs to. OPEN = not started.

### What is verified

| Area | Status | Evidence |
|---|---|---|
| Marker create, move, delete through shared authorization (owner or assigned attorney only; admin gets no case access; non-members get 404) | DONE (scratch) | `src/lib/server/scene-markers/scene-authz.scratch.spec.ts`, 6 tests |
| Same-case evidence check inside the create transaction, for admins too | DONE (scratch) | `create-marker.scratch.spec.ts`, 4 tests; browser: cross-case returns 422 |
| Idempotent create replay compares evidence ID, label and position against the original `MARKER_CREATED` payload; legacy events without those fields are rejected | DONE (scratch) | `create-marker.scratch.spec.ts` (mismatch refused, replay after a later move still matches) |
| Optimistic concurrency on move (stale revision returns 409 with current revision) | DONE (scratch) | `scene-authz.scratch.spec.ts`, browser Noir test |
| Marker save and create run through `src/lib/machines/marker-save-machine.ts` | DONE (browser) | Noir browser test: saved at revision 3 after the change |
| Server-side scene snapshot loaded on every board request, never cached | DONE (browser) | Noir browser test reads the header and inspector from PostgreSQL |
| Investigation facets, evidence links, notes, AI summary export, four-eyes review | DONE (scratch + browser) | `investigation-e2e.scratch.spec.ts` (12), `investigation-relations.scratch.spec.ts` (8), `investigation-flow` browser run |
| Schema for `scene_markers` anchors (IMAGE_UV columns, source revision columns) | DONE (live, applied 2026-11-15 after rehearsal) | `drizzle/manual/scene_markers_anchor.sql`, sidecar registry |

### What is not done

> Correction 2026-12-26, checked in code: the first and fourth points below are out of date. The marker routes accept `IMAGE_UV` anchors (u and v limited to 0..1) and refuse a stale source revision, and the relief viewer is connected to them through `Evidence3DModal`. The depth route also hashes the fetched PNG bytes against the recorded digest. The "Next safe milestone" below is done except for the disposable-database rehearsal.

- **Marker create and move do not accept UV anchors.** The `scene_markers` table has `anchor_kind`, `anchor_u`, `anchor_v` and the source-revision columns, but the marker routes accept only x, y, z. This is task 3.1 and 3.3 in part: UV validation and revision binding are missing from the writer.
- **Task 3.2 is not met.** The anchor migration was applied to the live database after a rollback rehearsal on live. The task asks for a disposable PostgreSQL 18 rehearsal, not live.
- **Task 3.4 and the SeaweedFS side are not started.** No object storage is involved in the marker work so far.
- **Section 4 (viewer connection) is not started.** The relief viewer is not connected to the scene marker routes. The Noir view uses CrimeSceneViewer3D, not the relief viewer.
- **Whole-scene revision save is not built.** The revision API (`scene-document-revisions-v1.ts`) validates manifests (HYPOTHESIS status only, unverified SOURCE assets rejected), but nothing in the UI builds a manifest or calls it.
- **2D icon markers on the detective board are not built.** No board-space or image-space placement is stored for them.
- **Primitive identity in the inspector is unlinked.** There is no primitive-to-evidence registry, so `ExhibitInspectorPanel` shows every 3D primitive as unlinked.
- **Second-user approval and report export are not browser-tested.** Dev sign-in only provides one user.

### Open decisions

1. Admin access to case scenes: the shared helper gives admins no case access. This matches the board, investigation API and revision routes. It should be documented in the product permissions, not only in code.
2. Which evidence gets 2D UV markers: photo exhibits only is the suggested default, because video and audio have no fixed image plane.
3. Whether board icons are stored by image position (existing IMAGE_UV columns) or by board-canvas position (needs a new column, so a reviewed migration).

### Commands used for verification (run from `sveltekit-frontend`, scratch database only)

```
INVESTIGATION_SCRATCH_E2E=1 DATABASE_URL=<...legal_ai_live_integration_scratch> npx vitest run src/lib/server/scene-markers/
INVESTIGATION_SCRATCH_E2E=1 DATABASE_URL=<...legal_ai_live_integration_scratch> npx vitest run src/lib/server/investigation/
npx svelte-check-native --workspace . --output machine
```

Browser scripts used during this work live in the session scratchpad, not in the repository. Live PostgreSQL was not written to by any test.

### Next safe milestone

Add UV anchor support to the marker create path, with same-case checks, replay comparison and a rejection test for anchors outside 0..1, then rehearse on a disposable PostgreSQL 18 database before touching the live database.

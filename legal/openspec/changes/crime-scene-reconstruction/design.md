# Design: Crime-scene reconstruction

## Objective and scope boundary (reconciled 2026-12-26)

- **Current slice:** Saved, source-bound 2D image chapter with explicit evidence revision/SHA-256 verification and demonstrative labeling on every browser view.
- **Deferred lanes:** Full multi-view 3D calibration (`Frame 2`), populated city/beach world streaming, RabbitMQ wake-up workers, and ML perception pipelines. Companion spatial-world spec: [`openspec/changes/parent-atlas-procedural-spatial-world-v1/design.md`](../../../openspec/changes/parent-atlas-procedural-spatial-world-v1/design.md).
- **Canonical owners (pinned):** `sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-v1.ts` (`BuildingDescriptor32B_v1`, `1_000_000` / `1_048_576` B), `sveltekit-frontend/src/lib/spatial/provenance-plane-v1.ts` (`packSourcePlane2BitV1`, `IndependentMemoryCountersV1`), `python/atlas_compute/validation_receipt_kernel_v1.py` (`QUAL_BITS_V1`, `OP_MASK_*_V1`).

## Objective and scope

- **Objective:** a reviewable, interactive browser reconstruction of a case scene that always shows what is observed, inferred, synthetic or unknown.
- **Current scope (built):** a saved, source-bound 2D image chapter.
- **Deferred lanes:** per-image label review, legal ContextManifest/DAG integration, cross-image 3D alignment, pose analysis, video reconstruction runs, proposal review routes.
- **Label:** every primary browser scene output, not only optional storyboards, shows "Demonstrative reconstruction — not original footage".
- **Task IDs** cited here (MAP, VR, AUD, REV, SCENE) are tracked in `tasks.md` of this change; several also appear in `legal/openspec/changes/courtroom-upload-story-pipeline/tasks.md`.

## Decisions

| ID | Decision | Status |
|---|---|---|
| DEC-A | Storyboard clip length is 20 s. The schema hard-codes it; a different length needs a new schema version. | Decided 2026-11-16 (operator) |
| DEC-B | The primary delivered scene is a browser-based, interactive HTML5 reconstruction experience in the existing SvelteKit app. A 2D storyboard remains an optional review/export view, not a prerequisite before interactive 3D. | Updated 2026-11-20 (operator direction) |
| DEC-C | Three.js is the primary browser renderer, using the existing scene and streaming owners. Unreal/Blender are optional authoring or native-export lanes; they are not required to build or run the web scene. | Decided 2026-11-20 (operator direction) |
| DEC-D | Pose format: COCO-17 (already in the repo) or MediaPipe / RTMPose. | Open |
| DEC-E | The 10 s pilot is a separate perception test, not a storyboard default. | Open (recommended) |
| DEC-F | Pose ownership (intended): `evidence_pose_*` will own pose analysis; reviewed authority stays in the evidence revision until a migration is designed. The tables are draft and absent from the live database (checked 2026-12-26), so they hold no active ownership yet. | Recorded (operator reply, read as acceptance) |

## Pipeline

1. **Gate:** verify the evidence ID, immutable source revision and SHA-256 before any work. Original bytes are never modified.
2. **Beats:** derive beats from the authorized timeline, transcript segments and summaries. Summaries are derived features; a beat that cites only a summary is marked hypothesis. The planner's output is validated against `SceneIntent` v1, and every uncited beat is rejected. Raw model output and rejected beats are kept for audit, after `hiddenThoughts`, `chainOfThought`, `kv_cache` and `tensor` fields are removed.
3. **Clip window:** a deterministic selector (policy `atlas.scene-clip-window.v1`) scores each 20 s window (the DEC-A storyboard length) by transcript words and scene cuts, with earliest-start tie-break. For the 3D pilot, the selector is replaced by a rule that requires a visible person and usable camera geometry. The DEC-E 10 s pilot is a perception test and does not change this length.
4. **Camera track:** keyframes `{t, position, lookAt, fov}` stored in the manifest. The renderer interpolates them; no runtime code chooses camera moves.
5. **Primitives:** `sveltekit-frontend/src/lib/splat/scene-primitive-registry-v1.ts` (box, sphere, cylinder, cone, torus, rectangle, circle, and the sword's polygon-prism parts). A courtroom kit is a parent/child tree with positions in meters. Each kit entry needs a measured or documented size before it is used as evidence.
6. **Anchors:** markers and evidence cards create anchors. An anchor is `measured` only when its source is a calibrated measurement; otherwise it is `hypothesis`. Placement never comes from FFT, cosine similarity, Hilbert transforms, PageRank or top-k ranking.
7. **Output:** the primary output is a revision-pinned browser scene and event timeline; **every** primary browser scene view and optional storyboard panel records source revisions, the SceneIntent SHA-256, render settings, and the persistent label `"Demonstrative reconstruction — not original footage"`.

## Browser scene experience and event model

The user-facing reconstruction target is a complete, interactive HTML5 scene experience hosted by the existing SvelteKit application. It may feel game-like through navigation, selection, scene controls, timeline playback, and event-triggered presentation; it is still an evidence-review visualization, not a game that turns allegations into established facts. The deliverable includes a populated environment, reusable actors/props, navigation and inspection controls, an event/timeline interface, and deterministic replay from a saved scene revision. It must work through the procedural Three.js path without Blender, Unreal, Ollama, or an AI call.

Scene generation is driven by a versioned, reviewable plan built from the case intake, explicitly selected evidence, reviewed observations, and source-clock intervals. The plan distinguishes authored blockout parameters, source-backed observations, hypotheses, and unknowns. Every visual event carries its source ID, clock domain, source interval, uncertainty, evidence references, review status, and scene revision. Events only appear or animate on their own source-time lane until a reviewer accepts an explicit clock mapping; a cross-clock comparison must fail closed when no reviewed mapping exists. `why` remains unknown unless a reviewer accepts a cited hypothesis; no model or procedural rule may infer motive.

The browser renderer streams a populated city, beach, or other user-selected environment through bounded spatial cells. Repeated buildings, vegetation, and props use shared geometry and per-cell instancing; the existing 256-slot primitive manager remains for actively edited objects. Timed effects (for example, a bonfire) are visible only for the matching event/source interval. The active authored-scene budget is reported separately from GPU textures, render targets, original evidence, decoded media, and inference memory. Unreal executable packaging and Blender optimization are optional derived outputs, never dependencies of the HTML5 experience.

## Tables and ownership

- Scene assets: `scene_assets`, `scene_asset_files` (declared in Drizzle; empty).
- Scene revisions and markers: `scene_markers`, `scene_document_revisions`, `scene_events`, `scene_event_outbox` (live; empty; declared in Drizzle). Owners: `sveltekit-frontend/src/lib/server/scene-document-revisions-v1.ts` and `sveltekit-frontend/src/lib/server/scene-markers/` (MAP-01 corrected).
- Timeline input: `timeline_events` (read only).
- Pose: `evidence_pose_tracks`, `evidence_pose_observations` (draft, not applied).
- Reconstruction runs: `video_reconstruction_runs` (draft, not created). Live catalog recheck (VR-10) is required first. It would record a video reconstruction computation; `scene_generation_jobs` records orchestration of a scene-generation request. Neither table is live, and no link between them is designed yet.

## Constraints

- The LLM never renders. It emits `SceneIntent` JSON only. `sveltekit-frontend/src/lib/server/reconstruction/scene-compiler.ts` compiles it deterministically into manifest and geometry bytes (same input and seed give the same bytes); Three.js draws the pixels, and pixel output may differ across GPUs.
- No GPU or 3D work runs in the upload request or on the Node main thread.
- GPU use stays under the VRAM rule (when loaded, `:8090` holds about 6.2–6.7 GiB of the 8 GiB card; check `nvidia-smi` and `GET :8090/props` before relying on this).
- Planned (open, SCENE-24): renderer frame hashes are tested under SwiftShader in CI; hardware GPU is checked separately.

## Open verification

- `SceneIntent` emission through the planner route, and evidence-revision readback (SCENE-16/17 partial).
- Clip window: budget check against the selected model's token budget (SCENE-18).
- Renderer and frame-hash determinism (SCENE-24).
- Browser run of upload → set the scene → job → artifact → Detective Mode load (SCENE-08).

## API contracts

All paths below are under `/api/cases/[id]`; route files are under `sveltekit-frontend/src/routes/api/cases/[id]/`.

### Generation jobs (implemented in code, not runnable)

Route `sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/jobs/+server.ts`. Envelope `{ ok, job, error }`. Gate `ENV.SCENE_GENERATION_JOBS_ENABLED` (default off; 503 when off). The tables are absent from the live database (checked 2026-12-26).

| Method | Behavior |
|---|---|
| `POST .../scene-reconstruction/jobs` | Admits a validated `SceneGenerationPlanV1` (body up to 512 KiB); 202, or 200 on replay. |
| `GET .../scene-reconstruction/jobs?jobId=<uuid>` | Status and progress. `view=recent` returns the caller's latest job; `view=recipe` returns the recipe of a completed job (409 if not ready or inputs changed). |
| `PATCH .../scene-reconstruction/jobs` | `{ action: 'cancel', jobId }`. |

Code: `sveltekit-frontend/src/lib/server/reconstruction/{enqueue-scene-generation-job-v1,scene-generation-job-lifecycle-v1,dispatch-scene-generation-jobs-v1,run-scene-generation-job-v1,scene-generation-worker-v1}.ts`, schema `sveltekit-frontend/src/lib/server/db/schema/scene-generation-jobs.ts`, SQL `sveltekit-frontend/drizzle/manual/scene_generation_jobs_v1.sql`.

Rules:
- Upload never creates a scene-generation job. Only an explicit user action can queue long-running work (SCENE-01).
- Bounded parameter preparation, deterministic plan validation and interactive procedural preview may remain request/response; they must not claim durable job state. `/api/cases/[id]/scene-reconstruction/parameters` and `/api/cases/[id]/scene-reconstruction/plans` are read-only and do not create jobs.
- Work that must continue after the request lives in the case-and-scene-scoped `scene_generation_jobs` owner (SCENE-02). Its input snapshot is `BLOCKOUT` with no evidence refs, or `EVIDENCE_BACKED` with exact authorized source revisions and hashes. Do not use `analysis_jobs` as the scene aggregate; its `evidence_id` is required and it remains owned by source analysis.
- A scene job stores status, retries, idempotency and references only. Final scene content goes through the `scene_document_revisions` writer; derived bytes through the scene asset registry. A completed job is not a reviewed or saved scene.
- The worker runs outside the request (SCENE-04). RabbitMQ is only a wake-up transport, not job state.
- Admit the SQL through the database migration and feature-gate process before enabling writes.

### Existing `scenes/` routes

Two dynamic segment names are live: `scenes/[sceneId]/…` (UUID) and `scenes/[sceneKey]/markers` (string, 1–200 characters). Proposed (not yet approved): new routes use `[sceneId]` (UUID), because proposals act on scene document revisions, which are keyed by `sceneId`. Existing routes are not renamed here.

Auth: `authorizeSceneAccess` (markers) and `getAuthorizedCase` (jobs, other scene routes) both allow the case owner or assigned attorney, and give the `admin` role no access. Marker routes are **not** gated by `ENV.SCENE_PERSISTENCE_ENABLED`; asset, revision and report routes are.

### Proposals and review (AUD-05, REV-06, VR-14; proposed, no code)

No table or owner stores proposals or review audit rows yet. That choice is open and comes before the routes.

- Envelope `{ success, data, message }`.
- Read predicate and reviewer predicate: `authorizeSceneAccess` (owner or assigned attorney). Whether review needs a narrower reviewer role is open.
- Gate: `ENV.SCENE_PERSISTENCE_ENABLED` for both routes.

```ts
const Params = z.object({ id: z.uuid(), sceneId: z.uuid() });
const ReviewParams = Params.extend({ proposalId: z.uuid() });
const ReviewBody = z.object({
  commandId: z.uuid(),                       // idempotency
  decision: z.enum(['accept', 'reject']),
  expectedRevision: z.number().int().min(0), // scene revision the reviewer saw
  sourceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  note: z.string().max(2000).nullable().default(null)
}).strict();                                 // the client never sends canonical state
```

| Method and path | Success | Errors |
|---|---|---|
| `GET /api/cases/[id]/scenes/[sceneId]/proposals` | 200 `{ proposals }`, each with `kind` and citations | 400, 401, 404, 503; a read failure returns 200 with `{ proposals: [] }` and `success: false` |
| `POST /api/cases/[id]/scenes/[sceneId]/proposals/[proposalId]/review` | 200 (also on replay of the same `commandId`) | 400 invalid, 401, 404 case or proposal, 409 stale `expectedRevision` or `sourceRevision` or reused `commandId`, 413, 503, 500 |

Files to **create**: `scenes/[sceneId]/proposals/+server.ts`, `scenes/[sceneId]/proposals/[proposalId]/review/+server.ts`, and one `*.route.spec.ts` beside each. None to modify.

Test cases: signed out (401); non-owner and admin non-owner (404); gate off (503); non-UUID ids (400); unknown body key (400); stale scene revision and stale source revision (409, no write); replayed `commandId` (one audit row); accepted proposal does not alter evidence bytes.

## Uploaded-image storybook to scene workflow

Reference images supplied by the operator (not stored in this change) illustrate separate capabilities (palette-indexed textures, dense detector/segmentation overlays, character UV/rigging, an exhibit/storyboard interface, and multi-view image reconstruction). They are design references, not evidence of Parent Atlas behavior or requirements to reproduce another product. One image and one detector pass cannot promise an exhaustive object inventory or a measured 3D reconstruction.

1. **Admit source.** Preserve the uploaded bytes and exact SHA-256 as canonical evidence. Read image dimensions/orientation and any capture metadata from original bytes. Derived crops, thumbnails, OCR inputs, masks, and depth maps get their own hashes and source-to-derivative transform; never overwrite or re-identify the original.
2. **Run bounded image analyses.** YOLOX proposes boxes/labels; SAM 2 proposes masks linked to their originating detections; the image-caption/VLM lane proposes scene context separately; OCR proposes text spans; monocular depth proposes relative depth only. Record per-stage model/revision, parameters, status, examined extent, omitted/failed items, and source revision in the observation/coverage manifest. A failed or unrun stage is not a negative finding.
3. **Review observations.** Show source image beside overlays, confidence and model, detection/mask links, context, OCR, and unknown/unreviewed regions. Let the reviewer correct labels, mark an area unknown or no-object-observed, or reject a proposal. Keep identity, legal role, event, causality, and crime/location conclusions out of visual prominence heuristics.
4. **Prepare grounded text.** 8095 NLP can extract entities/roles from OCR, transcript, or reviewer text with exact spans; it is not an image detector. For legal research, retrieve statutes/cases through the existing canonical search/ACE pathway, assemble and validate an admitted ContextManifest, and cite exact authority spans. If context admission, source revisions, jurisdiction, or citations are missing, return an unavailable/needs-review state. Do not send raw MCP/Qdrant hits to the model and do not present retrieval or generated text as a legal conclusion.
5. **Draft the storybook.** Build a bounded SceneIntent/story proposal from exact admitted observation IDs plus any separately admitted OCR/transcript/legal citations. Every beat labels whether it is a source observation, model hypothesis, reviewer statement, or legal research note. Zod validates shape; server-side source/revision, case membership, artifact, and citation checks establish admissibility. Reviewer edits/decisions remain explicit and append-only.
6. **Compile scene cells.** Keep detected boxes/marks in original-image pixel coordinates first. Render reviewed observations as selectable image-space cells/markers. A relative-depth relief is a separately labeled 2.5D estimate. Shared ground/world coordinates require accepted calibration and an explicit reviewed transform. Independent images stay in independent frames until a qualified multi-view alignment exists. Only then derive primitive/mesh or Gaussian-splat scene assets, each with source, transform, model/tool, hash, and review provenance.
7. **Persist and stream.** PostgreSQL owns evidence identity, analysis/review revisions, chapter/scene manifests, and scene objects. SeaweedFS stores larger immutable images, masks, depth, mesh, and splat artifacts. Redis/Valkey holds bounded progress/cache descriptors keyed by source and revision; it is not authoritative. The browser receives bounded JSON metadata and authorized binary artifact URLs, never base64-encoded large image/tensor/mesh payloads. SSR renders the dossier shell; Three.js/WebGL2 displays the scene; BVH handles scene picking/collision queries, not semantic search.
8. **Optimize only the measured bottleneck.** Reuse the existing 4bpp indexed-palette codec and tile cache for retro textures when their visual fidelity is acceptable. LUT entries represent palette colors, not scene labels or a scene database. Use bounded workers/transferable typed arrays for CPU work that blocks the UI. Keep YOLOX/SAM 2/depth GPU jobs under the existing VRAM scheduler. N-API/WASM/SIMD, BVH variants, and extra codecs require parity tests and representative profiling before adoption; a hex editor is a debugging tool for binary formats, not a runtime pipeline stage.

The current implementation reaches the saved, source-bound 2D image chapter. It does not yet provide a complete editable per-image label review, accepted legal ContextManifest/DAG integration, or cross-image 3D alignment. Those are the deferred lanes listed at the top; do not label the whole pipeline complete because one chapter round-trips.

## Timeline clocks

Source intervals without a reviewed clock mapping are drawn on their own timeline lanes, marked `UNMAPPED_CLOCK`, and are never ordered against other clocks.

## Scene-cell record and provenance

- Record: `BuildingDescriptor32B_v1`, little-endian `<IhhHHHBBHBBHHII`, `sourceClass` at byte 19 (`sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-v1.ts`).
- `BuildingDescriptorV1.sourceClass`: 0 synthetic, 1 inferred, 2 observed.
- Parallel 2-bit plane (`SourcePlaneCodeV1`, `sveltekit-frontend/src/lib/spatial/provenance-plane-v1.ts`): `00` unknown, `01` synthetic, `10` inferred, `11` observed-bound. `11` fails closed unless the ordinal resolves in the sparse evidence dictionary. The two code sets are different; do not copy one into the other.
- Budgets: `WORLD_PACKET_TARGET_BYTES_V1` = 1,000,000 (target); `WORLD_PACKET_MAX_BYTES_V1` = 1,048,576 (hard limit, 1 MiB). GPU textures, render targets, evidence, media and inference memory are counted separately.

## Validation receipts

`python/atlas_compute/validation_receipt_kernel_v1.py` builds the shared validation receipt. It does not authorize access or remove model-reasoning fields; the caller does both.

## Indexed-palette visual binding (2026-11-22)

Reuse `sveltekit-frontend/src/lib/splat/indexed-palette-texture-v1.ts`, `sveltekit-frontend/src/lib/splat/indexed-palette-artifact-v1.ts` (at most 256×256, 32,768 bytes of packed indices; hashes are `sha256:`-prefixed), and the existing WebGL2/TSL shader factories. A visual binding is a non-canonical sidecar keyed to the current case, scene revision, object ID, source revision, palette asset ID, and palette artifact SHA-256. The explicit `NORMALIZED_UV` affine belongs to that visual binding and is applied in the existing palette shader. Artifact authorization remains the server route's responsibility; the client additionally checks scope and content hash before material creation.

Do not merge representation meanings: 4bpp palette indices select colors; `CandidateOrdinal` bitsets select retrieval rows; TensorHandle INT4 nibbles quantize feature values. A later candidate-to-scene-cell projection must resolve stable IDs through the existing ordinal map and scene catalog. It must not reinterpret retrieval bits as image pixels. Use a Web Worker only if profiling shows CPU decode or mask preparation blocks the UI; use a Service Worker only for an explicit offline-cache requirement. SSR carries metadata and authorized references; CSR fetches and renders binary assets.

This slice provides the typed binding and shader API only. A case-page caller, worker-backed mask preparation, authorized browser proof, and stale-revision fallback still need to be demonstrated.

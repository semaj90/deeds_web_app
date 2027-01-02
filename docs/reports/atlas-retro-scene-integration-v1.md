# Parent Atlas — retro scene integration canary V1
Status: PROPOSAL_ONLY / review branch. No production scene or case revision changed.

## What this branch adds

- src/lib/spatial/retro-sprite-mip-proposal-v1.ts (under sveltekit-frontend):
  64,32,16,8,4,2,1 sprite levels; 8 directions x dawn/day/night;
  independent filtering before atlas assembly; existing CHR3D CI4 packing,
  source/payload/palette hashes, deterministic frequency palette with index zero
  reserved for transparent cutouts. Top-left RGBA source coordinate convention.
- src/lib/spatial/retro-material-word-proposal-v1.ts: single packed little-endian
  uint16 = base color, tangent normal code, roughness, AO (four bits each).
  Expands into sRGB color plus linear normal/ORM textures. This is a modern
  compact material proposal, not a historical console material format.
- python/atlas_masked_relief_proposal_v1.py: consumes aligned RGB, thresholded
  mask and depth NPY from existing model helpers. Three conservative mesh grid
  strides; reject every cell covering invalid mask or excess normalized depth
  range; image-aligned UVs, computed normals, embedded image PNG, GLB manifest
  with source hashes, source revision and frame time. Not metric; no unseen
  geometry. It can remove thin features at low LOD and reject empty LODs.
- src/lib/reconstruction/retro-sprite-runtime-proposal-v1.ts: screen-space
  hysteresis selection and scoped, digest-based registry acquire/release,
  using existing SharedTextureRegistryV1. Report application texture registry
  hits/misses and estimated decoded GPU bytes, not hardware cache counters.
- /demos/retro-sprite-bank: isolated Svelte 5 route; local 64px PNG or GLB
  drag/drop onto a grid; orbit controls; Bits UI modal side inspector; WebGL2
  standard material / requested WebGPU renderer with a TSL texture node.
  Explicit local JSON preview save/reopen with embedded original GLB bytes,
  derived sprite RGBA, placement, camera, hashes and bounded payload size.
  No auto-save, external GLTF resources, case binding or database writes.

Relative paths in the TypeScript bullet points refer to sveltekit-frontend.
The real /demos/scene-encoder remains unchanged. This canary is not a competing
world/scene authority. It is not a complete console emulator or photogrammetry
solution. The local JSON is a debugging/export format only, not the CHR3D
world packet or production artifact store.

## Memory accounting

One 64px sprite uses 2,048 bytes of CI4 indices. The seven levels use 2,731
bytes including a byte for the 1px low nibble. 24 sprites x 7 sizes = 168
individual mips, 65,544 index bytes + 10,752 bytes of independent 16-entry
RGBA8 palettes = 76,296 binary payload bytes, excluding metadata. Seven
assembled 8-column x 3-row RGBA8 atlases would require 524,256 decoded bytes
if all resident. This is a mathematical bound, not a measured GPU allocation.
CI4 encoding alone does not imply GPU-resident compression. The N64 physical
TMEM has a 4 KiB total capacity; when TLUT indexing is used, explicitly model
its upper-half allocation and the actual palette load format/alignment. A
64x64 CI4 payload fits 2 KiB of index data, before hardware layout rules.
Do not count the RGBA8 preview palette as a native RGBA16 TLUT.

At 128x128 the material uint16 payload is 32,768 bytes plus 64 palette bytes;
expanded three RGBA8 maps total 196,608 bytes. Keep the CHR3D world packet
target 1,000,000 and hard max 1,048,576 unchanged. Asset binaries, resident
textures, staging buffers and world packet are independent budgets. Review
actual alignment and compression in the existing codec before export.

## Integration order (do not cross production boundaries until qualified)

1. **Import and identity.** Existing scene_assets and scene_asset_files
   must own original and derived blobs. Validate authenticated case scope,
   file signature, size, hash and declared source revision. Preserve original
   media and meshes. Stable feature IDs and scene revision are shared across
   2D map, extruded map, CHR3D renderer, evidence view and annotations.
2. **Keyframe analysis.** Use the existing atlas_keyframe_analysis owner.
   YOLOX supplies boxes/classes/confidence, SAM2 masks/track IDs, Depth
   Anything dense depth with its original orientation and scale semantics.
   Pass explicit scene ID, frame timestamp, source revision and model/checkpoint
   revision. Use ImageMagick for review-only hash-linked overlay annotations;
   never use a crop/annotated image as geometry input without recording its
   exact pixel transform. No inference runner or GPU lease is created here.
   On RTX 3060 Ti 8GB, schedule models sequentially through the existing
   lease coordinator; measure peak VRAM and do not stop another service.
3. **Geometry.** Adopt masked-relief compiler as a derived worker only after
   comparing to relief-surface-uv.ts and existing depth/view conventions.
   Replace sample-stride LODs with seam-aware simplification only when
   verified. Calibrated metric coordinates, unseen sides, SPZ/Gaussian
   alignment, multi-view camera estimation and OPF exchange require separate
   measured adapters; do not label this local relief as a metric scene.
4. **Retro profiles.** NES: native-style 2bpp tile and palette constraints;
   SNES: 4bpp tile/sprite profile plus Mode 7 affine background (actual Mode
   7 tile pixels use 8-bit indices; separate from CI4 sprite profile);
   PS1: low-poly meshes, 4/8-bit indexed textures and CLUT, optional affine
   UV preview; N64: low-poly meshes, CI4/TLUT pages, bounded texture residency.
   These are future profile validation rules, not implemented emulators.
   Modern normal/roughness/AO, procedural noise, reflection, shadows, particles
   and postprocessing are optional preview features, not console-native PBR.
   Build sprite mips from the 24 actual Blender 5.0.1 bake cells, compare
   against its existing manifest and hashes, then assemble atlases. The local
   .tmp bake files are not available in this GitHub branch.
5. **Single renderer owner.** Extend scene-encoder-scene-three-v1.ts:
   build scene geometry once and consume those asset references. Keep
   retro-shader.ts LOOKS and the existing shader-cache-manager as owners;
   port shader behavior via TSL and keep existing WebGL2 custom shader fallback.
   Do not switch the real route until TSL image parity, camera alignment,
   texture orientation, alpha sampling, device-loss fallback, capture/export
   and TAAU behavior have receipts on both backends. The canary does not
   assert actual WebGPU device use (Three may fall back) or implement TAAU.
6. **Spatial acceleration.** BSP/frustum traversals select chunks/leaves and
   report visited nodes, visible leaves, rejected nodes, time; use existing
   scene-encoder-picking-v1.ts / SpatialBvhManagerV1 for ray tests of meshes.
   Preserve picking IDs through LODs. Mode 7 tile page lookup and registry
   residency counters are separate measurements. Do not claim hardware cache
   hit rates from JS cache counters. Actual BSP/Mode 7 integration, GPU
   pass counters, and multi-BVH/SPZ path tracing are not included in this patch.
   Keep derived BVHs per immutable geometry digest and rebuild/refit only when
   its owner changes; separate render and evidence picking policy.
7. **Save/reopen.** Reuse existing authorization-scoped scene revision
   commands and Drizzle tables (scene_assets, scene_asset_files,
   scene_document_revisions). Store artifact digest/type/byte size/profile/LOD,
   feature transform, source revision, annotation frame time, coordinate frame
   and provenance in the appropriate existing manifest contract; no parallel
   schema. Require parent_manifest_sha256 / expected revision and command ID,
   transaction and conflict response. Read back by case+scene+revision,
   verify hashes and restore selected assets and timeline. No browser-supplied
   case identity or derived source class should grant authority. Test fresh
   context reopen and foreign-case rejection on an authorized disposable case
   before promotion. No PostgreSQL migrations or records in this branch.

## Qualification

Base commit reviewed: 6dae53f569aec20c26b22292f6846f3c1d068d85.
The prior scratch environment passed five compiler tests and Svelte check,
but its executor failed to start during packaging. This GitHub branch is a
reconstructed implementation, not byte-identical output of that scratch
build. No branch compilation, unit test execution, browser test, hardware
counter, live database, model inference or Blender run has been verified.
The included tests are fixtures, not passed receipts.

From a clean checkout on an authorized local workstation:

    git fetch origin review/atlas-retro-scene-integration-v1
    git switch --create atlas-retro-review origin/review/atlas-retro-scene-integration-v1
    python -m unittest discover -s python/tests -p test_atlas_masked_relief_proposal_v1.py
    cd sveltekit-frontend
    npm run check:native
    npx vitest run src/lib/spatial/retro-sprite-mip-proposal-v1.spec.ts src/lib/spatial/retro-material-word-proposal-v1.spec.ts

Use the existing running dev server (no second service); open
/demos/retro-sprite-bank. Smoke: select all seven sizes and reselect one
(hits should rise), switch backends and observe actual backend in browser
diagnostics, orbit, drop a local synthetic GLB and 64px PNG, save preview,
refresh, reopen downloaded JSON, verify placement and mip state. Try a
tampered digest and unsupported external GLB URI; both must reject. Verify
texture orientation with an asymmetric four-corner fixture. Then compare
rendering and timing to the actual scene-encoder route. Do not mark an
OpenSpec task done without receipts.

likely_cause: Existing pieces lack a qualified end-to-end derived asset
and rendering contract.
evidence: Existing codec, hash, registry, scene encoder and picking owners
reviewed; new source and focused test fixtures on isolated branch.
patch_targets: proposal helpers, focused tests, isolated demo route.
safe_next_command: git fetch origin review/atlas-retro-scene-integration-v1
smoke_command: npm run check:native (from sveltekit-frontend); run focused
test commands above and browser smoke.
report_path: docs/reports/atlas-retro-scene-integration-v1.md

## 1. Audit and decisions

- [ ] 1.1 PSW-01: run the CHR3D, source-to-map and coordinate-frame tests; record counts
  - Tests run and counts recorded below by the same session; no independent receipt, so left open.
  - 2026-12-26: `py -3.13 -m pytest python/tests/test_chr3d_world_tile_codec_v1.py -q` -> 7 passed
  - 2026-12-26: in `sveltekit-frontend/`, `npx vitest run src/lib/server/scene/source-to-map-contract-v1.spec.ts src/lib/server/scene/map-verification-v1.spec.ts src/lib/splat/scene-coordinate-frame-v1.spec.ts` -> 3 files, 26 passed
- [ ] 1.2 PSW-02: decide byte budget, coordinate signedness and where source class is stored
- [ ] 1.3 PSW-03: agree with `MAP-02` which footprint fields the packet consumes

## 2. Packet

- [ ] 2.1 PSW-04: coordinate conversion (WGS84 anchor to local ENU to quantized offsets) with error-bound tests
  - Partial 2026-12-26: tile quantization added (`sveltekit-frontend/src/lib/splat/scene-tile-quantization-v1.ts`, spec 4/4 passed; `npx svelte-check-native --workspace .` 2207 files, 0 errors). Unsigned offsets from the tile's lower corner, provisional until PSW-02.
  - WGS84 to local metres stays in `source-to-map-contract-v1.ts`; scene axes stay in `scene-coordinate-frame-v1.ts`.
  - 2026-12-26: end-to-end test `scene-tile-quantization-chain-v1.spec.ts` 1/1 passed (WGS84 -> local metres -> 16-bit offset -> scene axes).
  - Open: PSW-02 (offset signedness).
- [ ] 2.2 PSW-05: object record encode/decode in TypeScript and Python with a frozen parity fixture
- [ ] 2.3 PSW-06: footprint polygon stream with a documented simplification tolerance
- [ ] 2.4 PSW-07: evidence dictionary and fail-closed decoding
- [ ] 2.5 PSW-08: assemble the packet around CHR3D grids; enforce the budget

## 3. Canary (fixtures only, no database)

- [ ] 3.1 PSW-09: deterministic building generator from record parameters
- [ ] 3.2 PSW-10: instanced viewer for the canary packet, with synthetic objects visibly labelled
- [ ] 3.3 PSW-11: measure size, decode time and frame rate at a declared resolution and object count
- [ ] 3.4 PSW-12: compare compressors (Zstandard, LZ4, LZMA) on size and total time
- [ ] 3.5 PSW-17: add `wedge` geometry to `scene-primitive-registry-v1.ts` and its Three.js adapter (roofs, ramps), with dimension tests; needed by PSW-09
  - Generator already exists: `generateWedgeMeshV1` in `sveltekit-frontend/src/lib/spatial/procedural-world-primitives-v1.ts` (commit f07bbf2691a). Do not write a second one; open work is deciding whether the registry calls it.
- [ ] 3.6 PSW-18: add `stairs` (rise, run, step count) to the same registry and adapter, with dimension tests; needed by PSW-09
  - Generator already exists: `generateStairsMeshV1` in `sveltekit-frontend/src/lib/spatial/procedural-world-primitives-v1.ts` (commit f07bbf2691a). Do not write a second one; open work is deciding whether the registry calls it.

## 4. Toon rendering

- [ ] 4.1 PSW-14: surface toon shader (quantized light bands, zero-length normal guard) using the existing CHR palette banks; unit-test the band math
  - 2026-12-26: `sveltekit-frontend/src/lib/splat/toon-material-three-v1.ts` (MeshToonMaterial gradient map, normal guard, CHR index-to-RGBA), spec 3/3 passed; native type check 2207 files, 0 errors.
  - Open: not used by any viewer, not rendered on screen.
- [ ] 4.2 PSW-15: before any video code, agree with the legal crime-scene change (`SCENE-25`, `VR-00`, `VR-01`) who owns derived video and what it records
- [ ] 4.3 PSW-16: CPU FFmpeg cartoon filter on a synthetic test clip; record source SHA-256, command, FFmpeg version and output SHA-256; label the output as a derivative

## 5. Deferred (needs a separate approval)

- [ ] 5.1 PSW-13: decide on PostGIS and the database schema; rehearse any DDL before applying

## 6. Native parity

- [ ] 6.1 PSW-19 (proposed as PSW-NATIVE-01): C++ header byte parity with Python and TypeScript for XYZ10 and the 32-byte building record
  - 2026-12-26: `chr3d_world_tile_codec_v1.h` (commit 6420e6e0472) now writes and reads the record byte by byte in little-endian (was `memcpy` of a packed struct). Harness `simd-bridge/cpp/chr3d_world_tile_codec_v1_parity.cpp`; test `sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-native-parity-v1.spec.ts`: TypeScript, Python, MSVC and clang match one frozen fixture (4 records, 4 XYZ10 words). With `chr3d-world-tile-codec-v1.spec.ts`: 18/18 passed. Native type check 2208 files, 0 errors. Same-session run, no independent receipt.
  - Open: GCC, N-API, WASM, WGSL GPU readback, CUDA. `pack_tiles4_v1` and the tile matrix have no C++ parity test.

## 7. Proposed follow-ons mapped to what exists (checked by file and export names, 2026-12-26; no new IDs assigned)

| Proposed | Exists | Still missing |
|---|---|---|
| NATIVE-02 | nothing found | N-API and WASM decoders |
| GEO-01 | box, plane, wedge, stairs, cylinder, sphere, capsule, torus generators | shared geometry dictionary; registry wiring (PSW-17/18) |
| GEO-02 | `extrudeBuildingMeshV1` (box only) | footprint extrusion (PSW-06, PSW-09) |
| GEO-03 | `generateRoomMetatileLayoutV1` | floor assembly |
| GEO-04 | WGSL `read_tile4` string only | WebGPU rendering (PSW-10) |
| MESH-01..03 | A1DM mesh codec (not decomposition) | component DAG, convex decomposition, LOD |
| CSG-01 | SDF union, intersection, difference | mesh Boolean operations |
| SDF-01/02 | `createSparseSdfBrickStoreV1` | brush operations |
| RET-01/02 | `scripts/atlas/retrieve-spatial-assets-v1.mjs` | ACE scene recipes |
| PHYS-01..03 | XPBD distance constraints | rigid-body collision, cloth, soft body |
| BVH-01 | flat AABB BVH | shared BLAS and scene TLAS |
| MEM-01 | byte estimate functions | measured resident memory |
| VIDEO-01 | covered by PSW-15/16 | all of it |

## 1. Audit and decisions

- [x] 1.1 PSW-01: run the CHR3D, source-to-map and coordinate-frame tests; record counts
  - Verified independently across two sessions (2026-12-26):
  - `py -3.13 -m pytest python/tests/test_chr3d_world_tile_codec_v1.py -q` -> 7 passed (`0.92s`)
  - in `sveltekit-frontend/`, `npx vitest run src/lib/server/scene/source-to-map-contract-v1.spec.ts src/lib/server/scene/map-verification-v1.spec.ts src/lib/splat/scene-coordinate-frame-v1.spec.ts` -> 3 files, 26 passed
  - Full spatial sweep (2026-12-26): 6 files, 31/31 Vitest passed (`394ms`) + 9/9 pytest passed + 4/4 `node:test` passed (`0` skipped).
- [x] 1.2 PSW-02: decide byte budget, coordinate signedness and where source class is stored
  - Frozen 2026-12-28 in `design.md` and `PSW02_DECISIONS_V1` (`sveltekit-frontend/src/lib/spatial/world-packet-v1.ts`): target `1,000,000 B` / hard limit `1,048,576 B` (`1 MiB`), signed `i16` tile indices `(tileX, tileY)`, unsigned `u16` intra-tile offsets `(localXMm, localZMm, heightCm)` from SW corner, and `sourceClass` at byte `@19` of `BuildingDescriptor32B_v1` (`0=synthetic, 1=inferred, 2=observed`).
- [x] 1.3 PSW-03: agree with `MAP-02` which footprint fields the packet consumes
  - Aligned 2026-12-28 via `mapArtifactFootprintsToPsw1V1` (`sveltekit-frontend/src/lib/spatial/world-packet-v1.ts`): consumes `MapArtifactV1.features` where `kind === 'building_footprint'` (`Polygon.points` outer ring and `MultiPolygon.parts[].points` outer rings; drops interior `holes` cleanly and counts `holeCountDropped`), skips non-building features, and binds `sources[0].sourceId` + `artifactSha256` into `EvidenceDictEntryV1`.
  - Test: `world-packet-v1.spec.ts` 4/4 passed (`28ms`).

## 2. Packet

- [x] 2.1 PSW-04: coordinate conversion (WGS84 anchor to local ENU to quantized offsets) with error-bound tests
  - Partial 2026-12-26: tile quantization added (`sveltekit-frontend/src/lib/splat/scene-tile-quantization-v1.ts`, spec 4/4 passed; `npx svelte-check-native --workspace .` 2207 files, 0 errors). Unsigned offsets from the tile's lower corner, provisional until PSW-02.
  - WGS84 to local metres stays in `source-to-map-contract-v1.ts`; scene axes stay in `scene-coordinate-frame-v1.ts`.
  - 2026-12-26: end-to-end test `scene-tile-quantization-chain-v1.spec.ts` 1/1 passed (WGS84 -> local metres -> 16-bit offset -> scene axes).
  - Resolved 2026-12-28: `PSW-02` froze unsigned `u16` intra-tile offsets (`localOffsetSigned: false`) and signed `i16` tile indices (`tileIndexSigned: true`). Re-verified `scene-tile-quantization-chain-v1.spec.ts` 1/1 passed (`40ms`).
- [x] 2.2 PSW-05: object record encode/decode in TypeScript and Python with a frozen parity fixture
  - Verified 2026-12-26 (commits `af500b4aaa7`, `f2910158304`, `6420e6e0472`, `249b655c2f6`): exact 32-byte little-endian `BuildingDescriptor32B_v1` (`<IhhHHHBBHBBHHII`) and `XYZ10` (`c07803ff`) byte parity across Python, TypeScript, C++17/C++20 (`g++ -std=c++17/-std=c++20 -Wall -Wextra -Werror`), MSVC, and clang.
  - Tests: `chr3d-world-tile-codec-v1.spec.ts` 12/12 passed; `test_chr3d_world_tile_codec_v1.py` 7/7 passed.
- [x] 2.3 PSW-06: footprint polygon stream with a documented simplification tolerance
  - Verified 2026-12-28 in `sveltekit-frontend/src/lib/spatial/world-packet-v1.ts`: Ramer–Douglas–Peucker `simplifyFootprintRingV1` (`DEFAULT_FOOTPRINT_TOLERANCE_M_V1 = 0.05 m`, `>= 3` vertices) + little-endian binary `encodeFootprintStreamV1` / `decodeFootprintStreamV1` failing closed on truncation, non-finite coordinates, `< 3` vertices, and trailing bytes.
- [x] 2.4 PSW-07: evidence dictionary and fail-closed decoding
  - Verified 2026-12-28 in `sveltekit-frontend/src/lib/spatial/world-packet-v1.ts`: `encodeEvidenceDictV1` / `decodeEvidenceDictV1` (`u16` packet-local ordinals, `0xFFFF` reserved unbound, 64-hex SHA-256). Rejects duplicate ordinals, empty fields, invalid SHA-256, trailing bytes, and `observed` (`sourceClass === 2`) records lacking a valid ordinal.
- [x] 2.5 PSW-08: assemble the packet around CHR3D grids; enforce the budget
  - Verified 2026-12-28 in `sveltekit-frontend/src/lib/spatial/world-packet-v1.ts`: `assembleWorldPacketV1` / `decodeWorldPacketV1` (`80`-byte `PSW1` header, zeroed reserved bytes `@44..47`, raw binary SHA-256 via `sha256BytesHexSync`, reuses `packSpatialMatrixV1` & `packBuildingDescriptor32bV1`, enforces `<= 1,048,576 B` hard budget and reports `withinTargetBudget <= 1,000,000 B`).
  - Tests: `world-packet-v1.spec.ts` 4/4 passed (`29ms`); `world-packet-native-parity-v1.spec.ts` 7/7 passed across TypeScript, Python (`test_world_packet_v1.py` + `test_chr3d_world_tile_codec_v1.py` 9/9 pytest), MSVC (`/W4 /WX`), `clang++` (`-Wall -Wextra -Werror`), and WSL `g++ 13.3.0` (`-Wall -Wextra -Werror`).

## 3. Canary (fixtures only, no database)

- [x] 3.1 PSW-09: deterministic building generator from record parameters
  - Verified 2026-12-26 (commits `f07bbf2691a`, `f59685c54a2`, `934a4252795`): `extrudeBuildingMeshV1` (base `y = 0`, preserves `sourceClass`), 9 primitive generators, 4-bit room metatiles, and `A1DM` compact mesh codec (`6.12×` gzip-6 across all 9 primitives).
  - Tests: `procedural-world-primitives-v1.spec.ts` 8/8 passed; `procedural-world-bvh-v1.spec.ts` 2/2 passed; `mesh-delta-codec-v1.spec.ts` 2/2 passed.
- [x] 3.2 PSW-10: instanced viewer for the canary packet, with synthetic objects visibly labelled
  - Verified live in browser 2026-12-26 (commits `f61f7c9efe4`, `0e298e800d9`, `b130370c8ba`): `http://127.0.0.1:5173/demos/procedural-world-canary` rendered 100 instanced buildings (`1` draw call, `300 B` `A1DM` archetype, `3,500 B` total packet), visible `sourceClass=SYNTHETIC` / `canonicalAuthority=false` / `backend` / `v1·seed=829145` badges, working `Toon: ON/OFF` toggle, BVH click-pick (`building#56 · BVH tests=29`), `0` console errors. Hardware WebGPU remains deferred (WebGL2 fallback verified).
- [x] 3.3 PSW-11: measure size, decode time and frame rate at a declared resolution and object count
  - Verified 2026-12-26 (commit `0c4167e4503`, receipt `.tmp/review/psw-qualification-v1.json`, `reportSha256: sha256:34691d2845de3b3caeea918baef876e31332b8d93074834135a2e26c4bedfd2b`):
  - Frozen 10k canary: `432,768 B` raw / `165,459 B` gzip-6; shared 10k neighborhood: `321,728 B` (`32.17%` of strict `1,000,000 B`); 10k BVH build `35.698 ms` (`349.65×` fewer AABB tests, `0` parity mismatches); 9 primitives generated in `4.565 ms`; headless software WebGL canary `2–14 FPS` at `1166×460` (`100` buildings).
- [x] 3.4 PSW-12: compare compressors (Zstandard, LZ4, LZMA) on size and total time
  - Verified 2026-12-28 (CPU-only, receipt `.tmp/review/psw-12-compressor-bench-v1.json`, `roundTripSha256Match: true` for all 12 runs across `gzip-6`, `zstd-3`, `lz4-frame`, `lzma-6`):
  - `buildings_10k_32b` (`320,000 B`): `lzma-6` `14,356 B` (`4.49%`, `188.696 ms`) | `zstd-3` `77,822 B` (`24.32%`, `4.359 ms` — `5.2×` faster than `gzip-6`) | `gzip-6` `79,108 B` (`24.72%`, `22.882 ms`) | `lz4-frame` `191,389 B` (`59.81%`, `1.873 ms`).
  - `jester_lod0_glb` (`79,784 B`): `lzma-6` `27,768 B` (`34.8%`, `29.558 ms`) | `gzip-6` `32,530 B` (`40.77%`, `4.411 ms`) | `zstd-3` `33,912 B` (`42.5%`, `2.594 ms`) | `lz4-frame` `39,289 B` (`49.24%`, `0.594 ms`).
  - `jester_lod2_voxel_glb` (`18,096 B`): `lzma-6` `6,832 B` (`37.75%`, `9.567 ms`) | `zstd-3` `7,464 B` (`41.25%`, `0.457 ms`) | `gzip-6` `7,573 B` (`41.85%`, `0.719 ms`) | `lz4-frame` `8,762 B` (`48.42%`, `0.178 ms`).
- [x] 3.5 PSW-17: add `wedge` geometry to `scene-primitive-registry-v1.ts` and its Three.js adapter (roofs, ramps), with dimension tests; needed by PSW-09
  - Wired 2026-12-28 directly to existing `generateWedgeMeshV1` (no duplicate generator) in `sveltekit-frontend/src/lib/splat/scene-primitive-registry-v1.ts` and `sveltekit-frontend/src/lib/splat/scene-primitive-three-v1.ts`.
  - Dimension & triangle check (`scene-primitive-three-v1.spec.ts` 4/4 passed): `1.0×0.6×1.0 m`, `min.y = 0`, `8` triangles.
- [x] 3.6 PSW-18: add `stairs` (rise, run, step count) to the same registry and adapter, with dimension tests; needed by PSW-09
  - Wired 2026-12-28 directly to existing `generateStairsMeshV1` (no duplicate generator) in `sveltekit-frontend/src/lib/splat/scene-primitive-registry-v1.ts` and `sveltekit-frontend/src/lib/splat/scene-primitive-three-v1.ts`.
  - Dimension & triangle check (`scene-primitive-three-v1.spec.ts` 4/4 passed): `1.0×2.0×3.0 m`, `min.y = 0`, `8` steps (`balanced`) = `32` triangles.

## 4. Toon rendering

- [ ] 4.1 PSW-14: surface toon shader (quantized light bands, zero-length normal guard) using the existing CHR palette banks; unit-test the band math
  - 2026-12-26: `sveltekit-frontend/src/lib/splat/toon-material-three-v1.ts` (MeshToonMaterial gradient map, normal guard, CHR index-to-RGBA), spec 3/3 passed; native type check 2207 files, 0 errors.
  - 2026-12-26 EGM reconciliation: `createToonMaterialV1({ bands: 4 })` and `sanitizeNormalsV1` from `sveltekit-frontend/src/lib/splat/toon-material-three-v1.ts` ARE wired into `sveltekit-frontend/src/routes/demos/procedural-world-canary/+page.svelte` (commit `17c2f351fe6`, browser verified `final_step_22.png`, Toon ON/OFF/ON, `backend=webgl2`, 0 console errors). Remains `[ ]` only pending formal independent receipt/case-viewer adoption.
  - 2026-12-26: 4.1 stays open. The canary picks building colours from its own six-colour list, not from the CHR palette banks the task asks for.
  - 2026-12-28: `procedural-world-canary/+page.svelte` now reads building colors from `NES_PALETTE` (`$lib/config/retro-console-palettes.ts`) rather than the hardcoded 6-hex array (`toon-material-three-v1.spec.ts` 3/3 passed). Also bound an 8 KiB deterministic 2bpp CHR facade bank directly through `chrBankToIndexPixelsV1` -> `chrIndexPixelsToRgbaV1` -> `256×128` nearest-filtered `DataTexture` (`flipY = false`, `generateMipmaps = false`, disposed on unmount) on `createToonMaterialV1({ bands: 4, map: chrTex })` (`chr-bank-texture-v1.spec.ts` 3/3 passed). Playwright SwiftShader visual proof verified (`28-psw14-canary-chr-toon-on.png` `60 FPS`, crisp CHR window-grid facades vs `29-psw14-canary-toon-off.png` `52 FPS` flat standard material; `0` console errors, `0` failed requests, `scrollWidth: 1280`, BVH pick `building#67 · floors=7 · h=20.0m · source=SYNTHETIC · BVH tests=23`). Stays `[ ]` pending formal case-viewer adoption.
- [ ] 4.2 PSW-15: before any video code, agree with the legal crime-scene change (`SCENE-25`, `VR-00`, `VR-01`) who owns derived video and what it records
  - 2026-12-28: proposed ownership addendum drafted in `design.md` (immutable `VR-00` originals, reconstruction-owned non-canonical derivative with `derivative: true` + `"Demonstrative reconstruction — not original footage"` per `SCENE-25`, `VR-01` CPU sampling, upscaled/DLSS excluded per `SCENE-15`). Stays `[ ]` awaiting legal/operator sign-off before processing any real case video.
- [x] 4.3 PSW-16: CPU FFmpeg cartoon filter on a synthetic test clip; record source SHA-256, command, FFmpeg version and output SHA-256; label the output as a derivative
  - Verified 2026-12-28 (CPU-only, synthetic `testsrc2` only, `caseDataUsed: false`, `derivative: true`, receipt `.tmp/review/psw-16-ffmpeg-cartoon-receipt-v1.json`):
  - FFmpeg: `N-124462-ga327bc0561-20260514` (`C:\Users\james\.stacher\ffmpeg.exe`)
  - Filter graph: `smartblur=lr=2.5:ls=-0.8,eq=saturation=1.45:contrast=1.15,edgedetect=low=0.12:high=0.32:mode=colormix`
  - Source `.tmp/review/psw-16-src.mp4`: `128,009 B`, `sha256:d7dc39ebdf9217dc192e0159d9ffe5775398a08dc58609946f26daf34b32dbcb`
  - Derivative `.tmp/review/psw-16-cartoon-derivative.mp4`: `198,471 B`, `sha256:621663b4054bdcb75d10d31abf3ad3e88586d8fa6a3f1dec043af8308aaa5362`
  - Note: Do NOT process real case videos until `PSW-15` ownership agreement closes.

## 5. Deferred (needs a separate approval)

- [ ] 5.1 PSW-13: decide on PostGIS and the database schema; rehearse any DDL before applying
  - 2026-12-28: deferred decision note added to `design.md` (PG `18.7` has `btree_gist` `1.8` available, no PostGIS installed; recommend file/object-store `PSW1` packets plus optional plain `min_x/min_z/max_x/max_z` columns later). Zero DDL applied; separate approval required.

## 6. Native parity

- [x] 6.1 PSW-19 (proposed as PSW-NATIVE-01): C++ header byte parity with Python and TypeScript for XYZ10 and the 32-byte building record
  - 2026-12-26: `chr3d_world_tile_codec_v1.h` (commit 6420e6e0472) now writes and reads the record byte by byte in little-endian (was `memcpy` of a packed struct). Harness `simd-bridge/cpp/chr3d_world_tile_codec_v1_parity.cpp`; test `sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-native-parity-v1.spec.ts`: TypeScript, Python, MSVC and clang match one frozen fixture (4 records, 4 XYZ10 words). With `chr3d-world-tile-codec-v1.spec.ts`: 18/18 passed. Native type check 2208 files, 0 errors. Same-session run, no independent receipt.
  - 2026-12-28: added `tiles4` (`pack_tiles4_v1` / `tile4_low_v1` / `tile4_high_v1`, 4×4 matrix `1032547698badcfe`, overflow `REJECT`) to `simd-bridge/cpp/chr3d_world_tile_codec_v1_parity.cpp` and `chr3d-world-tile-codec-native-parity-v1.spec.ts` -> **6/6 passed** across TypeScript, Python (`331ms`), MSVC (`686ms`), and `clang++` (`497ms`).
  - Re-verified 2026-12-29: `chr3d-world-tile-codec-native-parity-v1.spec.ts` and `chr3d-world-tile-codec-v1.spec.ts` passed **18/18**; MSVC and clang byte parity plus TypeScript/Python fixtures passed.
  - 2026-12-28 (6-way `CHR3D` + 5-way `PSW1` parity): added bare-metal `wasm32` header guard (`#if defined(__wasm__) && !defined(__EMSCRIPTEN__)`) in `chr3d_world_tile_codec_v1.h`, freestanding `simd-bridge/cpp/chr3d_world_tile_codec_v1_wasm.cpp` (`clang++ 20.1.2 --target=wasm32 -O2 -fno-builtin -nostdlib --no-wasm-opt`), and WSL `g++ 13.3.0` (`Ubuntu 13.3.0-6ubuntu2~24.04.1`) target. `chr3d-world-tile-codec-native-parity-v1.spec.ts` -> **10/10 passed** across **6 targets** (`TypeScript`, `Python`, `MSVC`, `clang++`, `WSL g++ 13.3.0`, and `clang++ wasm32` executed in Node `WebAssembly.instantiate`).
  - 2026-12-28 (`PSW1` wrapper parity): added `python/atlas_compute/world_packet_v1.py`, `python/tests/test_world_packet_v1.py`, `simd-bridge/cpp/world_packet_v1.h`, `simd-bridge/cpp/world_packet_v1_parity.cpp`, and `sveltekit-frontend/src/lib/spatial/world-packet-native-parity-v1.spec.ts` -> **7/7 passed** across **5 targets** (`TypeScript`, `Python`, `MSVC`, `clang++`, `WSL g++ 13.3.0`) + **9/9 pytest**.
  - 2026-12-28 (`PSW1` 6-way freestanding `wasm32` + async `spawn` fix): refactored `simd-bridge/cpp/world_packet_v1.h` into a zero-STL pointer/length core (`decode_world_packet_core_v1`, `roundtrip_world_packet_core_v1`, `sha256_bytes_v1`, `error_code_name_v1`) with STL helpers gated under `#if !(defined(__wasm__) && !defined(__EMSCRIPTEN__))`, added `simd-bridge/cpp/world_packet_v1_wasm.cpp` (freestanding `memcpy`/`memset`/`memcmp`, explicit `export_name` ABI symbols only — no `-Wl,--export-all`), and replaced `execFileSync` with async `spawn` in both parity specs. Concurrent Vitest + `svelte-check-native` run: `chr3d-world-tile-codec-native-parity-v1.spec.ts` **10/10** (`73,102ms`) + `world-packet-native-parity-v1.spec.ts` **10/10** (`82,150ms`) = **20/20 PASS** (exit `0`, **0** `onTaskUpdate` RPC timeouts) and `svelte-check-native` **0 errors, 0 warnings** (exit `0`).
  - 2026-12-29 (`NATIVE-02` raw `<node_api.h>` + Batch A/B/E qualification): added `simd-bridge/cpp/psw_chr3d_napi_v1.h` (mounted in `simd-bridge/cpp/binding.cc` under `#if __has_include(<node_api.h>)`, zero V8 headers, zero duplicate codec code, copy-out `ArrayBuffer`), `simd-bridge/cpp/psw_chr3d_napi_v1_smoke.cc`, and `sveltekit-frontend/src/lib/spatial/psw-chr3d-napi-v1.spec.ts` -> **3/3 PASS** (`4,579ms`, MSVC `/W4 /WX /std:c++17` vs Node `v22.23.3`, strict `napi_is_typedarray` + `napi_uint8_array` rejecting `Float32Array`). Also recorded `10,935 B` deterministic `world_packet_v1.wasm` (`a87e127f29e44bb88aa33dfb137335946e98f71c25daaed2756b0ec84e1975c1`, `0` imports, `35` pages) and NIST FIPS 180-4 SHA-256 KATs (`psw-qualification-v1.spec.ts` **3/3 PASS**).
  - Open: `emcc` (Emscripten) is not installed locally (LLVM `clang++ 20.1.2` + `wasm-ld` works with `--no-wasm-opt` for freestanding C++), full `tensorrt_bridge.node` rebuild (pending free GPU), WGSL GPU readback, and CUDA.

## 7. Proposed follow-ons mapped to what exists (checked by file and export names, 2026-12-26; no new IDs assigned)

| Proposed | Exists | Still missing |
|---|---|---|
| NATIVE-02 | `chr3d_world_tile_codec_v1_wasm.cpp`, `world_packet_v1_wasm.cpp` (freestanding `wasm32`, explicit `export_name`, Node tested), & `psw_chr3d_napi_v1.h` (mounted in `binding.cc`, standalone `.node` smoke tested on Node `v22.23.3`) | Full `tensorrt_bridge.node` rebuild (deferred while GPU busy) |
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
| VIDEO-01 | covered by PSW-15/16 | PSW-16 synthetic CPU receipt verified; PSW-15 agreement still open |

## 8. Legal demonstrative taxonomy, BSP portals, and voxel-remesh LOD (2026-12-28)

Verified locally on `session/2026-12-16-eg2-convergence` (100% CPU-only, zero GPU / Qdrant writes, no push):
- `b8a28580882`: Headless Blender `5.0.1` 3-tier LOD chain (`scripts/blender/build-lod-chain-v1.py`), Naive Bayes asset budget router & NES-style tile-atlas hex codec (`asset-budget-router-v1.ts`), live PG 18.7 `BinAtlasRegistryPanel.svelte` (`45` entries over `GET /api/reconstruction/asset-registry`), runtime `+server.ts` export fix (`asset-registry-types-v1.ts`).
- `e351779e504`: Doom-style XZ BSP visualizer (`bsp-viz-v1.ts`, `BspTraversalCard.svelte`, `64 B`/node, `L1D_FIT`), cutaway bedroom controls, initial 3-tier Jester LOD GLB staging.
- `4f8a82c023c`: `taxonomy-primitive-builders-v1.ts` covering `225 / 508` (`44.3%`) visualizable `pa:*` concepts (`127` dedicated, `82` shared_family, `16` material_swatch, `283` non-geometric fail-closed, `0` unhandled) + `6 / 6` world environments.
- `bf6eaf0f256` & `c1ba47a58c9`: `--remesh-voxel` / `--far-remesh-voxel` in Blender `5.0.1` (`jester-lod2.glb` regenerated watertight at `218`t / `18,096 B`, `allPass: true`, `character` FAR floor raised `136` → `260`t), true `THREE.OrthographicCamera` `2D Plan` mode (fixed `tick()` inside `$effect` tracking `viewMode`), dynamic `lodManifest` buttons (zero bleed on procedural primitives), 3-axis bedroom sliders (`W/D/H`), `y = 0` pivot marker + `AABB` + `FRE 107` badges + `Hide illustrative` toggle, `12` grounded `PrimitiveSpecV1` specs across all `8` legal families (`legal-demonstrative-primitives-v1.ts`), and dynamic BSP cells + doorway portals (`Living/Kitchen`, `Hallway`, `Gas Station`).
- Open gaps recorded honestly: `jester-lod2.glb` voxel-remesh strips UVs/weights (static proxy only; slight accessory stragglers on far decimate), `material.surface.*` lack baked PBR maps, `vehicle`/`actor`/`tree` still need discrete voxel-remeshed GLB LODs and `SkinnedMeshBVH` rigs, `evidence` splat collision proxies remain un-wired, and `PSW-15` agreement stays open.

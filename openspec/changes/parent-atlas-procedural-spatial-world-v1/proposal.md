## Why

A scene described by seeds, footprints, object records and palettes could be exported as a small portable packet and rebuilt at render time, instead of stored as meshes and textures. The pieces are partly present and unconnected. Status: proposal only; nothing here is built or measured.

Source: an operator-pasted design note (2026-12-26). Its size, latency and frame-rate figures are targets or hypotheses, not measurements.

## What exists (read-only file search, 2026-12-26; tests not run)

| Capability | Owner to extend |
|---|---|
| Bit-packed world tile grids, metatiles, evidence override layer, 1 MiB packet check | `python/atlas_compute/chr3d_world_tile_codec_v1.py` (imported only by its test) |
| Road, building-footprint, water, landmark inputs and outputs | `sveltekit-frontend/src/lib/server/scene/source-to-map-contract-v1.ts`, owned by `legal/openspec/changes/crime-scene-reconstruction` `MAP-02` |
| GPS capture location candidate | `sveltekit-frontend/src/lib/server/evidence/exif-capture-location-candidate-v1.ts` |
| Scene coordinate frame | `sveltekit-frontend/src/lib/splat/scene-coordinate-frame-v1.ts` |

Not found: procedural building generator, 10-bit vertex packing, spatial distance queries.

## What Changes

- Define one versioned world packet that reuses the CHR3D grid codec and takes geometry from the source-to-map contract.
- Define a fixed-width world object record with TypeScript and Python byte parity.
- Require every object to carry a source class (observed, inferred, synthetic).
- Add a surface toon shader that reuses the existing palette banks.
- Add a video cartoon filter whose output is a labelled derivative of an unchanged original.

Text search on 2026-12-26 found no toon shader on 3D surfaces and no video cartoon filter.

## Non-goals

- No database tables, indexes, extensions, image changes or installs.
- No change to the 13D ranking ABI or retrieval.
- No forensic measurement claim from quantized coordinates.
- No second footprint contract or tile codec.

## Capabilities

### New Capabilities
- `procedural-spatial-world`: portable, evidence-labelled scene packet.

## Impact

PostGIS is not available in the running PostgreSQL image (`pg_available_extensions`, 2026-12-26); `btree_gist` 1.8 is available and not installed. Database-side spatial storage is deferred to a separate decision.

## Reconciliation 2026-12-26

The statement above that no 3D toon shader exists is out of date: `sveltekit-frontend/src/lib/splat/toon-material-three-v1.ts` exists and `/demos/procedural-world-canary` uses it. No video cartoon filter was looked for again.

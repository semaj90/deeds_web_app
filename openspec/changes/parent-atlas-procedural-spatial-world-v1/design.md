## Decisions

- **Packet first, database later.** The first canary reads fixtures and writes files only. This avoids a PostGIS image change before the format is proven.
- **Extend, do not fork.** Grids use the CHR3D codec; footprints use the source-to-map contract.
- **Three coordinate forms.** WGS84 anchor, local east/north/up in metres, quantized tile offsets. The packet records anchor, tile width, bit depth and vertical datum.
- **Precision is stated, not implied.** Rounding error per axis is `L / (2 * (2^b - 1))`: about 0.76 mm for 100 m at 16 bits and 4.89 cm at 10 bits. It says nothing about GPS accuracy.
- **Evidence references are packet-local ordinals** resolved through a dictionary in the same packet to evidence id and revision.

## Object record (32 bytes, little-endian)

`BuildingDescriptor32B_v1`, `<IhhHHHBBHBBHHII`: `buildingId u32 @0, tileX tileY i16 @4, localXMm localZMm heightCm u16 @8, floors u8 @14, roofArchetype u8 @15, facadeDictId u16 @16, paletteId u8 @18, sourceClass u8 @19, yawQ16 u16 @20, roomTemplateId u16 @22, seed u32 @24, flags u32 @28`. Owner: `sveltekit-frontend/src/lib/spatial/chr3d-world-tile-codec-v1.ts`, with Python and C++ parity (PSW-05). It replaces the earlier unaccepted draft layout.

`sourceClass`: 0 synthetic, 1 inferred, 2 observed. The separate 2-bit plane in `provenance-plane-v1.ts` uses its own codes (`00` unknown to `11` observed-bound, which needs an evidence binding).

Footprint polygons are a separate variable-length stream.

## Byte budget & PSW-02 frozen decisions (2026-12-28)

- **Target / hard budget:** Target `1,000,000` bytes (`WORLD_PACKET_TARGET_BYTES_V1`); hard limit `1,048,576` bytes (`WORLD_PACKET_MAX_BYTES_V1`). Assembled `PSW1` packets fail closed above hard limit (`world-packet-v1.ts`).
- **Coordinate signedness:** Tile indices `(tileX, tileY)` are **signed `i16`** relative to world origin `(0, 0)`. Intra-tile quantized offsets `(localXMm, localZMm, heightCm)` are **unsigned `u16`** from the tile's SW corner (matching `BuildingDescriptor32B_v1` and `scene-tile-quantization-v1.ts`).
- **Source class storage:** Byte `@19` inside every `BuildingDescriptor32B_v1` record (`0` synthetic, `1` inferred, `2` observed). Every `observed` (`2`) record must bind a valid packet-local `evidenceOrdinal` in the `PSW1` evidence dictionary (`u16`, `0xFFFF` reserved for unbound).
- **Footprint simplification tolerance:** Ramer–Douglas–Peucker default `0.05 m` (`5 cm`), `>= 3` vertices per ring.

## Open questions

1. The codec's docstring names a proposed `atlas_world_tile_layers` table; the note proposes `atlas_world_tiles` and `atlas_world_objects`. One schema must be chosen before any DDL.
2. Is PostGIS wanted, or are bounding boxes in plain columns enough?

## Risks

- Synthetic geometry read as evidence: mitigated by the mandatory source class and fail-closed decoding.
- GPU output differs across hardware: verify packet decoding separately from rendering.

## Decisions

- **Packet first, database later.** The first canary reads fixtures and writes files only. This avoids a PostGIS image change before the format is proven.
- **Extend, do not fork.** Grids use the CHR3D codec; footprints use the source-to-map contract.
- **Three coordinate forms.** WGS84 anchor, local east/north/up in metres, quantized tile offsets. The packet records anchor, tile width, bit depth and vertical datum.
- **Precision is stated, not implied.** Rounding error per axis is `L / (2 * (2^b - 1))`: about 0.76 mm for 100 m at 16 bits and 4.89 cm at 10 bits. It says nothing about GPS accuracy.
- **Evidence references are packet-local ordinals** resolved through a dictionary in the same packet to evidence id and revision.

## Candidate object record (32 bytes, little-endian, not yet accepted)

`ordinal u32 @0, x y z u16 @4, width depth height u16 @10, rotation u16 @16, archetype u16 @18, material u8 @20, roof u8 @21, floors u8 @22, window u8 @23, seed u32 @24, features u16 @28, evidenceOrdinal u16 @30`

Footprint polygons are a separate variable-length stream. Source class needs a place in the record or the dictionary (open).

## Open questions

1. Byte budget: the CHR3D codec checks 1,048,576 bytes; the design note says 1,000,000.
2. The codec's docstring names a proposed `atlas_world_tile_layers` table; the note proposes `atlas_world_tiles` and `atlas_world_objects`. One schema must be chosen before any DDL.
3. Are x, y, z unsigned tile offsets (implies a tile origin at the minimum corner)?
4. Is PostGIS wanted, or are bounding boxes in plain columns enough?

## Risks

- Synthetic geometry read as evidence: mitigated by the mandatory source class and fail-closed decoding.
- GPU output differs across hardware: verify packet decoding separately from rendering.

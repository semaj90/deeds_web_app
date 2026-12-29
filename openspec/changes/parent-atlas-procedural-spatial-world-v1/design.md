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

## Open questions & proposed decisions (2026-12-28; awaiting separate approval)

1. **`PSW-13` (Deferred DB / PostGIS vs plain columns):** Live PostgreSQL `18.7` has `btree_gist` `1.8` available (not installed) and **no PostGIS** extension installed. Recommended path until a separate DB/image approval is granted: keep `PSW1` packets file/object-store backed, and if indexed in PG18 later, use plain `min_x/min_z/max_x/max_z` + `btree`/`btree_gist` box columns inside one unified table (`atlas_world_tiles` + `atlas_world_objects`, avoiding a second schema). **Status: deferred, zero DDL applied.**
2. **`PSW-15` (Proposed derived-video ownership contract — aligns `SCENE-25`, `VR-00`, `VR-01`):**
   - Original evidence video bytes stay immutable (`VR-00` `evidence` columns: `hash`, `file_url`, `video_codec`, `duration_seconds`, `frame_count`, decoder-verified `fps`).
   - Any cartoonized/stylized video output (`PSW-16`) is strictly a **non-canonical derivative**, owned by the reconstruction pipeline rather than `evidence`, MUST carry `derivative: true`, `sourceEvidenceId`, `sourceRevision`, `sourceSha256`, `filterGraph`, `ffmpegVersion`, `outputSha256`, and visible watermark/label **`"Demonstrative reconstruction — not original footage"`** (`SCENE-25`).
   - Frame sampling stays owned by `VR-01` CPU FFmpeg (`<= 2 FPS`), and upscaled/DLSS frames remain excluded from exports (`SCENE-15`). **Status: proposal drafted, awaiting legal/operator sign-off before processing any real case video.**

## Risks

- Synthetic geometry read as evidence: mitigated by the mandatory source class and fail-closed decoding.
- GPU output differs across hardware: verify packet decoding separately from rendering.

#!/usr/bin/env python3
"""CHR3D-01..12: NES-Style Hierarchical 2D/3D World Tile Matrix Codec & Metatile Dictionary.

Implements the deterministic, zero-dependency core for procedural 3D cities & room
reconstructions (matching the proposed `atlas_world_tile_layers` PostgreSQL 18 contract
and WebGPU `read_tile4` WGSL word layout, with zero DB writes):
  - `CHR3D-01`: Unified versioned asset-bank descriptor ABI (`canonicalAuthority: false`).
  - `CHR3D-02`: Strict 1/2/4/8/16-bit LSB0 packed spatial matrix encode/decode with exact
                `ceil(W*H*bits / 8)` byte length, zeroed tail bits, and overflow rejection.
  - `CHR3D-04`: Hierarchical metatile dictionary DAG (rejects self/indirect cycles).
  - `CHR3D-05`: WGSL `read_tile4` u32 word-layout parity verifier (8 nibbles per uint32 LE).
  - `CHR3D-07`: Sparse evidence override layer (`W = Generate(D, S, M) + O`).
  - `CHR3D-11` / `CHR3D-12`: 1 MiB packet & 4/8 MiB resident memory budget checks.
"""
from __future__ import annotations

import hashlib
import json
import struct
from typing import Any, Literal, Mapping, Sequence

SUPPORTED_BITS_PER_CELL_V1 = (1, 2, 4, 8, 16)
ONE_MIB_BYTES_V1 = 1024 * 1024
RESIDENT_BUDGET_4MIB_V1 = 4 * ONE_MIB_BYTES_V1
RESIDENT_BUDGET_8MIB_V1 = 8 * ONE_MIB_BYTES_V1

# Exact WebGPU WGSL shader snippet matching uint32 LE nibble packing (8 tiles/word)
WGSL_READ_TILE4_V1 = """
@group(0) @binding(0) var<storage, read> packed_tiles: array<u32>;
fn read_tile4(index: u32) -> u32 {
  let word = packed_tiles[index >> 3u];
  let shift = (index & 7u) * 4u;
  return (word >> shift) & 15u;
}
""".strip()


def _sha256_bytes(data: bytes) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"


def expected_packed_bytes_v1(width: int, height: int, bits_per_cell: int) -> int:
    if width <= 0 or height <= 0:
        raise ValueError(f"INVALID_GRID_DIMENSIONS:{width}x{height}")
    if bits_per_cell not in SUPPORTED_BITS_PER_CELL_V1:
        raise ValueError(f"UNSUPPORTED_BITS_PER_CELL:{bits_per_cell}")
    return (width * height * bits_per_cell + 7) // 8


def pack_spatial_matrix_v1(
    cells: Sequence[int],
    *,
    width: int,
    height: int,
    bits_per_cell: Literal[1, 2, 4, 8, 16],
) -> tuple[bytes, str]:
    """Pack a row-major W×H matrix into LSB0 bytes (`ceil(W*H*bits/8)`), rejecting overflows."""
    total_cells = width * height
    if len(cells) != total_cells:
        raise ValueError(f"CELL_COUNT_MISMATCH:expected={total_cells}:actual={len(cells)}")
    out_len = expected_packed_bytes_v1(width, height, bits_per_cell)
    max_val = (1 << bits_per_cell) - 1
    out = bytearray(out_len)

    if bits_per_cell == 16:
        for i, v in enumerate(cells):
            if isinstance(v, bool) or not isinstance(v, int) or not (0 <= v <= max_val):
                raise ValueError(f"CELL_VALUE_OUT_OF_RANGE:idx={i}:val={v}:max={max_val}")
            struct.pack_into("<H", out, i * 2, v)
    elif bits_per_cell == 8:
        for i, v in enumerate(cells):
            if isinstance(v, bool) or not isinstance(v, int) or not (0 <= v <= max_val):
                raise ValueError(f"CELL_VALUE_OUT_OF_RANGE:idx={i}:val={v}:max={max_val}")
            out[i] = v
    else:
        bit_pos = 0
        for i, v in enumerate(cells):
            if isinstance(v, bool) or not isinstance(v, int) or not (0 <= v <= max_val):
                raise ValueError(f"CELL_VALUE_OUT_OF_RANGE:idx={i}:val={v}:max={max_val}")
            byte_idx = bit_pos >> 3
            shift = bit_pos & 7
            out[byte_idx] |= (v << shift) & 0xFF
            bit_pos += bits_per_cell

    blob = bytes(out)
    return blob, _sha256_bytes(blob)


def unpack_spatial_matrix_v1(
    blob: bytes,
    *,
    width: int,
    height: int,
    bits_per_cell: Literal[1, 2, 4, 8, 16],
) -> list[int]:
    """Decode LSB0 packed spatial matrix bytes and assert zeroed unused tail bits."""
    expected_len = expected_packed_bytes_v1(width, height, bits_per_cell)
    if len(blob) != expected_len:
        raise ValueError(f"PACKED_LENGTH_MISMATCH:expected={expected_len}:actual={len(blob)}")
    total_cells = width * height
    mask = (1 << bits_per_cell) - 1

    if bits_per_cell == 16:
        return list(struct.unpack(f"<{total_cells}H", blob))
    if bits_per_cell == 8:
        return list(blob)

    used_bits = total_cells * bits_per_cell
    tail_bits = (expected_len * 8) - used_bits
    if tail_bits > 0:
        last_used_in_final_byte = 8 - tail_bits
        tail_mask = ((1 << tail_bits) - 1) << last_used_in_final_byte
        if blob[-1] & tail_mask:
            raise ValueError("NONZERO_TAIL_BITS_IN_PACKED_MATRIX")

    out: list[int] = []
    bit_pos = 0
    for _ in range(total_cells):
        byte_idx = bit_pos >> 3
        shift = bit_pos & 7
        out.append((blob[byte_idx] >> shift) & mask)
        bit_pos += bits_per_cell
    return out


def wgsl_read_tile4_u32_le_v1(blob: bytes, index: int) -> int:
    """Bit-exact Python mirror of WGSL `read_tile4(index)` over 4-byte padded uint32 LE words."""
    padded = blob + b"\x00" * ((4 - (len(blob) % 4)) % 4)
    word_idx = index >> 3
    word = struct.unpack_from("<I", padded, word_idx * 4)[0]
    shift = (index & 7) * 4
    return (word >> shift) & 0xF


def validate_metatile_dag_v1(
    metatiles: Mapping[int, Sequence[int]],
    *,
    primitive_tile_ids: set[int],
) -> dict[str, Any]:
    """Validate hierarchical metatile dictionary (CHR3D-04): rejects unknown refs & cycles."""
    visiting: set[int] = set()
    heights: dict[int, int] = {}

    def dfs(tid: int) -> int:
        if tid in visiting:
            raise ValueError(f"METATILE_CYCLE_DETECTED:{tid}")
        if tid in heights:
            return heights[tid]
        visiting.add(tid)
        best = 1
        for child in metatiles[tid]:
            if child in metatiles:
                best = max(best, 1 + dfs(child))
            elif child not in primitive_tile_ids:
                raise ValueError(f"METATILE_UNKNOWN_CHILD_TILE:{tid}->{child}")
        visiting.remove(tid)
        heights[tid] = best
        return best

    max_depth = max((dfs(mt_id) for mt_id in sorted(metatiles)), default=0)

    return {
        "schema": "atlas.chr3d-metatile-dag.v1",
        "metatileCount": len(metatiles),
        "primitiveTileCount": len(primitive_tile_ids),
        "maxHierarchyDepth": max_depth,
        "acyclic": True,
        "canonicalAuthority": False,
    }


def apply_sparse_evidence_overrides_v1(
    base_cells: Sequence[int],
    overrides: Sequence[Mapping[str, Any]],
    *,
    width: int,
    height: int,
    bits_per_cell: Literal[1, 2, 4, 8, 16],
) -> dict[str, Any]:
    """Apply evidence-bound sparse overrides (`W = Generate(D, S, M) + O`, CHR3D-07)."""
    max_val = (1 << bits_per_cell) - 1
    out = list(base_cells)
    applied = 0
    for ov in overrides:
        x = int(ov["x"])
        y = int(ov["y"])
        val = int(ov["tileId"])
        if not (0 <= x < width and 0 <= y < height):
            raise ValueError(f"OVERRIDE_OUT_OF_BOUNDS:{x},{y}")
        if not (0 <= val <= max_val):
            raise ValueError(f"OVERRIDE_TILE_OUT_OF_RANGE:{val}")
        if not str(ov.get("sourceRef") or "").strip() or not str(ov.get("sourceRevision") or "").strip():
            raise ValueError("OVERRIDE_MISSING_SOURCE_PROVENANCE")
        out[y * width + x] = val
        applied += 1

    packed, sha = pack_spatial_matrix_v1(out, width=width, height=height, bits_per_cell=bits_per_cell)
    return {
        "schema": "atlas.chr3d-world-tile-layer.v1",
        "width": width,
        "height": height,
        "bitsPerCell": bits_per_cell,
        "overridesApplied": applied,
        "packedBytes": len(packed),
        "payloadSha256": sha,
        "within1MiBPacketBudget": len(packed) <= ONE_MIB_BYTES_V1,
        "within4MiBResidentBudget": len(packed) <= RESIDENT_BUDGET_4MIB_V1,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "packedBlob": packed,
    }


def estimate_world_packet_budget_v1(
    *,
    grid_size: int,
    bits_per_cell: Literal[1, 2, 4, 8, 16],
    layer_count: int,
    shared_textures: int = 256,
    texture_dim: int = 16,
    mesh_library_bytes: int = 180_000,
    room_grammars_bytes: int = 32_000,
    metadata_bytes: int = 16_000,
) -> dict[str, Any]:
    """Deterministic memory budget calculator (CHR3D-11 / CHR3D-12)."""
    matrix_bytes = expected_packed_bytes_v1(grid_size, grid_size, bits_per_cell) * layer_count
    texture_4bpp_bytes = shared_textures * ((texture_dim * texture_dim * 4 + 7) // 8)
    total = matrix_bytes + texture_4bpp_bytes + mesh_library_bytes + room_grammars_bytes + metadata_bytes
    return {
        "matrixBytes": matrix_bytes,
        "texture4bppBytes": texture_4bpp_bytes,
        "meshLibraryBytes": mesh_library_bytes,
        "roomGrammarsBytes": room_grammars_bytes,
        "metadataBytes": metadata_bytes,
        "totalUncompressedBytes": total,
        "within1MiB": total <= ONE_MIB_BYTES_V1,
        "within4MiB": total <= RESIDENT_BUDGET_4MIB_V1,
        "within8MiB": total <= RESIDENT_BUDGET_8MIB_V1,
        "pctOf1MiB": round(100.0 * total / ONE_MIB_BYTES_V1, 2),
    }


# ---------------------------------------------------------------------------
# PSW-02: Strict decimal 1 MB target + 10-bit XYZ + 32-byte building record
# ---------------------------------------------------------------------------
WORLD_PACKET_TARGET_BYTES_V1 = 1_000_000
WORLD_PACKET_MAX_BYTES_V1 = ONE_MIB_BYTES_V1

SOURCE_CLASS_SYNTHETIC_V1 = 0
SOURCE_CLASS_INFERRED_V1 = 1
SOURCE_CLASS_OBSERVED_V1 = 2
VALID_SOURCE_CLASSES_V1 = (
    SOURCE_CLASS_SYNTHETIC_V1,
    SOURCE_CLASS_INFERRED_V1,
    SOURCE_CLASS_OBSERVED_V1,
)

BUILDING_DESCRIPTOR_BYTES_V1 = 32
_BUILDING_PACK_32B_V1 = struct.Struct("<IhhHHHBBHBBHHII")


def pack_xyz10_v1(x: int, y: int, z: int, flags: int = 0) -> int:
    """Pack mesh-relative 10-bit XYZ + 2-bit flags into one uint32 word (rejects overflow)."""
    for name, val, limit in (("x", x, 1023), ("y", y, 1023), ("z", z, 1023), ("flags", flags, 3)):
        if isinstance(val, bool) or not isinstance(val, int) or not (0 <= val <= limit):
            raise ValueError(f"XYZ10_OUT_OF_RANGE:{name}={val}:max={limit}")
    return (x & 0x3FF) | ((y & 0x3FF) << 10) | ((z & 0x3FF) << 20) | ((flags & 0x3) << 30)


def unpack_xyz10_v1(word: int) -> tuple[int, int, int, int]:
    """Unpack one uint32 XYZ10 word into `(x, y, z, flags)`."""
    if isinstance(word, bool) or not isinstance(word, int) or not (0 <= word <= 0xFFFFFFFF):
        raise ValueError(f"XYZ10_WORD_OUT_OF_RANGE:{word}")
    return (
        word & 0x3FF,
        (word >> 10) & 0x3FF,
        (word >> 20) & 0x3FF,
        (word >> 30) & 0x3,
    )


def pack_building_descriptor_32b_v1(rec: Mapping[str, Any]) -> bytes:
    """Pack one fixed 32-byte procedural building descriptor (little-endian)."""
    source_class = int(rec["sourceClass"])
    if source_class not in VALID_SOURCE_CLASSES_V1:
        raise ValueError(f"INVALID_SOURCE_CLASS:{source_class}")
    # Layout: buildingId(u32), tileX(i16), tileY(i16), localXMm(u16), localZMm(u16),
    #         heightCm(u16), floors(u8), facadeDictId(u16), roofArchetype(u8),
    #         paletteId(u8), sourceClass(u8), yawQ16(u16), seed(u32), flags(u32)
    # Verify exact 32B size with struct '<IhhHHHBHHBBHII' -> 4+2+2+2+2+2+1+2+2+1+1+2+4+4 = 33!
    # Keep exact 32-byte ABI via dedicated struct:
    packed = _BUILDING_PACK_32B_V1.pack(
        int(rec["buildingId"]),
        int(rec["tileX"]),
        int(rec["tileY"]),
        int(rec["localXMm"]),
        int(rec["localZMm"]),
        int(rec["heightCm"]),
        int(rec["floors"]),
        int(rec["roofArchetype"]),
        int(rec["facadeDictId"]),
        int(rec["paletteId"]),
        source_class,
        int(rec["yawQ16"]),
        int(rec["roomTemplateId"]),
        int(rec["seed"]),
        int(rec.get("flags", 0)),
    )
    assert len(packed) == BUILDING_DESCRIPTOR_BYTES_V1
    return packed


def unpack_building_descriptor_32b_v1(blob: bytes) -> dict[str, int]:
    """Unpack one fixed 32-byte procedural building descriptor."""
    if len(blob) != BUILDING_DESCRIPTOR_BYTES_V1:
        raise ValueError(f"BUILDING_DESCRIPTOR_LENGTH_MISMATCH:{len(blob)}")
    vals = _BUILDING_PACK_32B_V1.unpack(blob)
    if vals[10] not in VALID_SOURCE_CLASSES_V1:
        raise ValueError(f"INVALID_SOURCE_CLASS:{vals[10]}")
    return {
        "buildingId": vals[0],
        "tileX": vals[1],
        "tileY": vals[2],
        "localXMm": vals[3],
        "localZMm": vals[4],
        "heightCm": vals[5],
        "floors": vals[6],
        "roofArchetype": vals[7],
        "facadeDictId": vals[8],
        "paletteId": vals[9],
        "sourceClass": vals[10],
        "yawQ16": vals[11],
        "roomTemplateId": vals[12],
        "seed": vals[13],
        "flags": vals[14],
    }

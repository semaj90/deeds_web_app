#!/usr/bin/env python3
"""Portable `PSW1` Procedural Spatial World packet codec (Python parity for `world-packet-v1.ts`).

Reuses `chr3d_world_tile_codec_v1.py` (`pack_spatial_matrix_v1`, `unpack_spatial_matrix_v1`,
`pack_building_descriptor_32b_v1`, `unpack_building_descriptor_32b_v1`,
`BUILDING_DESCRIPTOR_BYTES_V1`, `SOURCE_CLASS_OBSERVED_V1`, `WORLD_PACKET_MAX_BYTES_V1`,
`WORLD_PACKET_TARGET_BYTES_V1`). Zero DB/DOM/GPU side effects.
"""
from __future__ import annotations

import hashlib
import math
import re
import struct
from typing import Any, Mapping, Sequence

from atlas_compute.chr3d_world_tile_codec_v1 import (
    BUILDING_DESCRIPTOR_BYTES_V1,
    SOURCE_CLASS_OBSERVED_V1,
    WORLD_PACKET_MAX_BYTES_V1,
    WORLD_PACKET_TARGET_BYTES_V1,
    pack_building_descriptor_32b_v1,
    pack_spatial_matrix_v1,
    unpack_building_descriptor_32b_v1,
    unpack_spatial_matrix_v1,
)

PSW_PACKET_MAGIC_V1 = 0x31575350  # 'PSW1' little-endian
PSW_PACKET_VERSION_V1 = 1
PSW_PACKET_HEADER_BYTES_V1 = 80
UNBOUND_EVIDENCE_ORDINAL_V1 = 0xFFFF
DEFAULT_FOOTPRINT_TOLERANCE_M_V1 = 0.05

_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_HEADER_STRUCT = struct.Struct("<IHHfBBHddIII4s32s")
_GRID_HDR_STRUCT = struct.Struct("<BBHHI")
_FP_HDR_STRUCT = struct.Struct("<IH")
_DICT_HDR_STRUCT = struct.Struct("<HHH")


def _perp_dist_sq(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
) -> float:
    dx = b[0] - a[0]
    dz = b[1] - a[1]
    len_sq = dx * dx + dz * dz
    if len_sq < 1e-12:
        return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len_sq))
    proj_x = a[0] + t * dx
    proj_z = a[1] + t * dz
    return (p[0] - proj_x) ** 2 + (p[1] - proj_z) ** 2


def _rdp_open(pts: list[tuple[float, float]], tol_sq: float) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return list(pts)
    max_d = -1.0
    split = 0
    first = pts[0]
    last = pts[-1]
    for i in range(1, len(pts) - 1):
        d = _perp_dist_sq(pts[i], first, last)
        if d > max_d:
            max_d = d
            split = i
    if max_d > tol_sq:
        left = _rdp_open(pts[: split + 1], tol_sq)
        right = _rdp_open(pts[split:], tol_sq)
        return left[:-1] + right
    return [first, last]


def simplify_footprint_ring_v1(
    ring_xz: Sequence[Sequence[float]],
    tolerance_m: float = DEFAULT_FOOTPRINT_TOLERANCE_M_V1,
) -> list[tuple[float, float]]:
    """Ramer-Douglas-Peucker ring simplification matching `simplifyFootprintRingV1`."""
    if not math.isfinite(tolerance_m) or tolerance_m < 0.0:
        raise ValueError(f"FOOTPRINT_TOLERANCE_INVALID:{tolerance_m}")
    if len(ring_xz) < 3:
        raise ValueError(f"FOOTPRINT_TOO_FEW_VERTICES:{len(ring_xz)}")
    pts: list[tuple[float, float]] = []
    for pt in ring_xz:
        x = float(pt[0])
        z = float(pt[1])
        if not math.isfinite(x) or not math.isfinite(z):
            raise ValueError("FOOTPRINT_COORDINATE_NOT_FINITE")
        pts.append((x, z))
    is_closed = (
        len(pts) >= 4
        and abs(pts[0][0] - pts[-1][0]) < 1e-9
        and abs(pts[0][1] - pts[-1][1]) < 1e-9
    )
    open_pts = pts[:-1] if is_closed else list(pts)
    if tolerance_m == 0.0 or len(open_pts) <= 3:
        return open_pts
    far_idx = 1
    far_dist = -1.0
    for i in range(1, len(open_pts)):
        d = (open_pts[i][0] - open_pts[0][0]) ** 2 + (open_pts[i][1] - open_pts[0][1]) ** 2
        if d > far_dist:
            far_dist = d
            far_idx = i
    tol_sq = tolerance_m * tolerance_m
    h1 = _rdp_open(open_pts[: far_idx + 1], tol_sq)
    h2 = _rdp_open(open_pts[far_idx:] + [open_pts[0]], tol_sq)
    merged = h1[:-1] + h2[:-1]
    return merged if len(merged) >= 3 else open_pts[:3]


def encode_footprint_stream_v1(
    footprints: Sequence[Mapping[str, Any]],
    tolerance_m: float = DEFAULT_FOOTPRINT_TOLERANCE_M_V1,
) -> bytes:
    """Encode footprint polygon stream matching `encodeFootprintStreamV1`."""
    simplified = [
        (int(fp["buildingId"]) & 0xFFFFFFFF, simplify_footprint_ring_v1(fp["ringXZ"], tolerance_m))
        for fp in footprints
    ]
    out = bytearray(struct.pack("<I", len(simplified)))
    for building_id, ring in simplified:
        if len(ring) > 0xFFFF:
            raise ValueError(f"FOOTPRINT_TOO_MANY_VERTICES:{len(ring)}")
        out += _FP_HDR_STRUCT.pack(building_id, len(ring))
        for x, z in ring:
            out += struct.pack("<ff", x, z)
    return bytes(out)


def decode_footprint_stream_v1(blob: bytes) -> list[dict[str, Any]]:
    """Decode footprint polygon stream matching `decodeFootprintStreamV1`."""
    if len(blob) < 4:
        raise ValueError("FOOTPRINT_STREAM_TRUNCATED_HEADER")
    (count,) = struct.unpack_from("<I", blob, 0)
    off = 4
    out: list[dict[str, Any]] = []
    for i in range(count):
        if off + 6 > len(blob):
            raise ValueError(f"FOOTPRINT_STREAM_TRUNCATED_ENTRY:{i}")
        building_id, n = _FP_HDR_STRUCT.unpack_from(blob, off)
        off += 6
        if n < 3:
            raise ValueError(f"FOOTPRINT_TOO_FEW_VERTICES:{n}")
        if off + n * 8 > len(blob):
            raise ValueError(f"FOOTPRINT_STREAM_TRUNCATED_VERTS:{i}")
        ring: list[list[float]] = []
        for j in range(n):
            x, z = struct.unpack_from("<ff", blob, off)
            if not math.isfinite(x) or not math.isfinite(z):
                raise ValueError(f"FOOTPRINT_NON_FINITE_VERT:{i}:{j}")
            ring.append([x, z])
            off += 8
        out.append({"buildingId": building_id, "ringXZ": ring})
    if off != len(blob):
        raise ValueError(f"FOOTPRINT_STREAM_TRAILING_BYTES:{len(blob) - off}")
    return out


def encode_evidence_dict_v1(entries: Sequence[Mapping[str, Any]]) -> bytes:
    """Encode fail-closed evidence dictionary matching `encodeEvidenceDictV1`."""
    seen: set[int] = set()
    encoded: list[tuple[int, bytes, bytes, bytes]] = []
    for e in entries:
        ordinal = e["ordinal"]
        if isinstance(ordinal, bool) or not isinstance(ordinal, int) or not (0 <= ordinal < UNBOUND_EVIDENCE_ORDINAL_V1):
            raise ValueError(f"EVIDENCE_ORDINAL_INVALID:{ordinal}")
        if ordinal in seen:
            raise ValueError(f"EVIDENCE_ORDINAL_DUPLICATE:{ordinal}")
        seen.add(ordinal)
        evidence_id = str(e["evidenceId"])
        source_revision = str(e["sourceRevision"])
        content_sha256 = str(e["contentSha256"])
        if not evidence_id.strip():
            raise ValueError(f"EVIDENCE_ID_EMPTY:{ordinal}")
        if not source_revision.strip():
            raise ValueError(f"EVIDENCE_REVISION_EMPTY:{ordinal}")
        if not _SHA256_RE.match(content_sha256):
            raise ValueError(f"EVIDENCE_SHA256_INVALID:{ordinal}")
        id_bytes = evidence_id.encode("utf-8")
        rev_bytes = source_revision.encode("utf-8")
        sha_bytes = content_sha256.encode("ascii")
        if len(id_bytes) > 0xFFFF or len(rev_bytes) > 0xFFFF:
            raise ValueError(f"EVIDENCE_FIELD_TOO_LONG:{ordinal}")
        encoded.append((ordinal, id_bytes, rev_bytes, sha_bytes))

    out = bytearray(struct.pack("<I", len(encoded)))
    for ordinal, id_bytes, rev_bytes, sha_bytes in encoded:
        out += _DICT_HDR_STRUCT.pack(ordinal, len(id_bytes), len(rev_bytes))
        out += id_bytes
        out += rev_bytes
        out += sha_bytes
    return bytes(out)


def decode_evidence_dict_v1(blob: bytes) -> list[dict[str, Any]]:
    """Decode fail-closed evidence dictionary matching `decodeEvidenceDictV1`."""
    if len(blob) < 4:
        raise ValueError("EVIDENCE_DICT_TRUNCATED_HEADER")
    (count,) = struct.unpack_from("<I", blob, 0)
    off = 4
    seen: set[int] = set()
    out: list[dict[str, Any]] = []
    for i in range(count):
        if off + 6 > len(blob):
            raise ValueError(f"EVIDENCE_DICT_TRUNCATED_ENTRY:{i}")
        ordinal, id_len, rev_len = _DICT_HDR_STRUCT.unpack_from(blob, off)
        off += 6
        if ordinal == UNBOUND_EVIDENCE_ORDINAL_V1 or ordinal in seen:
            raise ValueError(f"EVIDENCE_ORDINAL_INVALID_OR_DUP:{ordinal}")
        if off + id_len + rev_len + 64 > len(blob):
            raise ValueError(f"EVIDENCE_DICT_TRUNCATED_PAYLOAD:{i}")
        evidence_id = blob[off : off + id_len].decode("utf-8")
        off += id_len
        source_revision = blob[off : off + rev_len].decode("utf-8")
        off += rev_len
        content_sha256 = blob[off : off + 64].decode("utf-8")
        off += 64
        if not evidence_id.strip() or not source_revision.strip() or not _SHA256_RE.match(content_sha256):
            raise ValueError(f"EVIDENCE_DICT_INVALID_ENTRY:{ordinal}")
        seen.add(ordinal)
        out.append(
            {
                "ordinal": ordinal,
                "evidenceId": evidence_id,
                "sourceRevision": source_revision,
                "contentSha256": content_sha256,
            }
        )
    if off != len(blob):
        raise ValueError(f"EVIDENCE_DICT_TRAILING_BYTES:{len(blob) - off}")
    return out


def assemble_world_packet_v1(packet: Mapping[str, Any]) -> dict[str, Any]:
    """Assemble a `PSW1` binary packet matching `assembleWorldPacketV1` byte-for-byte."""
    anchor_lat = float(packet["anchorLatDeg"])
    anchor_lon = float(packet["anchorLonDeg"])
    tile_width_m = float(packet["tileWidthM"])
    quant_bits = packet["quantBits"]
    if not math.isfinite(anchor_lat) or not math.isfinite(anchor_lon):
        raise ValueError("PSW_ANCHOR_NOT_FINITE")
    if not math.isfinite(tile_width_m) or tile_width_m <= 0.0:
        raise ValueError(f"PSW_TILE_WIDTH_INVALID:{tile_width_m}")
    if isinstance(quant_bits, bool) or not isinstance(quant_bits, int) or not (1 <= quant_bits <= 16):
        raise ValueError(f"PSW_QUANT_BITS_INVALID:{quant_bits}")

    evidence_dict = packet.get("evidenceDict", [])
    dict_bytes = encode_evidence_dict_v1(evidence_dict)
    valid_ordinals = {int(e["ordinal"]) for e in evidence_dict}
    tol = float(packet.get("simplifyToleranceM", DEFAULT_FOOTPRINT_TOLERANCE_M_V1))
    footprint_bytes = encode_footprint_stream_v1(packet.get("footprints", []), tol)

    grids = packet.get("grids", [])
    buildings = packet.get("buildings", [])

    payload = bytearray()
    for g in grids:
        blob, _ = pack_spatial_matrix_v1(
            g["cells"],
            width=int(g["width"]),
            height=int(g["height"]),
            bits_per_cell=g["bitsPerCell"],
        )
        payload += _GRID_HDR_STRUCT.pack(
            int(g["layerId"]),
            int(g["bitsPerCell"]),
            int(g["width"]),
            int(g["height"]),
            len(blob),
        )
        payload += blob

    for b in buildings:
        ev_ord = b.get("evidenceOrdinal")
        ev_ord_val = UNBOUND_EVIDENCE_ORDINAL_V1 if ev_ord is None else int(ev_ord)
        if int(b["sourceClass"]) == SOURCE_CLASS_OBSERVED_V1 and ev_ord_val not in valid_ordinals:
            raise ValueError(f"PSW_OBSERVED_MISSING_EVIDENCE:building={b['buildingId']}:ord={ev_ord_val}")
        if ev_ord_val != UNBOUND_EVIDENCE_ORDINAL_V1 and ev_ord_val not in valid_ordinals:
            raise ValueError(f"PSW_UNKNOWN_EVIDENCE_ORDINAL:building={b['buildingId']}:ord={ev_ord_val}")
        payload += pack_building_descriptor_32b_v1(b)
        payload += struct.pack("<H", ev_ord_val)

    payload += footprint_bytes
    payload += dict_bytes

    total_bytes = PSW_PACKET_HEADER_BYTES_V1 + len(payload)
    if total_bytes > WORLD_PACKET_MAX_BYTES_V1:
        raise ValueError(f"PSW_PACKET_OVER_MAX_BUDGET:{total_bytes}>{WORLD_PACKET_MAX_BYTES_V1}")

    digest = hashlib.sha256(payload).digest()
    header = _HEADER_STRUCT.pack(
        PSW_PACKET_MAGIC_V1,
        PSW_PACKET_VERSION_V1,
        0,
        tile_width_m,
        quant_bits,
        0,
        len(grids),
        anchor_lat,
        anchor_lon,
        len(buildings),
        len(footprint_bytes),
        len(dict_bytes),
        b"\x00\x00\x00\x00",
        digest,
    )
    assert len(header) == PSW_PACKET_HEADER_BYTES_V1
    raw = header + bytes(payload)
    return {
        "bytes": raw,
        "payloadSha256": digest.hex(),
        "withinTargetBudget": total_bytes <= WORLD_PACKET_TARGET_BYTES_V1,
    }


def decode_world_packet_v1(data: bytes) -> dict[str, Any]:
    """Fail-closed decoder for a `PSW1` binary world packet matching `decodeWorldPacketV1`."""
    if len(data) < PSW_PACKET_HEADER_BYTES_V1:
        raise ValueError(f"PSW_PACKET_TOO_SHORT:{len(data)}")
    if len(data) > WORLD_PACKET_MAX_BYTES_V1:
        raise ValueError(f"PSW_PACKET_OVER_MAX_BUDGET:{len(data)}")

    (
        magic,
        version,
        _flags,
        tile_width_m,
        quant_bits,
        reserved13,
        grid_count,
        anchor_lat,
        anchor_lon,
        building_count,
        footprint_len,
        dict_len,
        reserved44,
        expected_digest,
    ) = _HEADER_STRUCT.unpack_from(data, 0)

    if magic != PSW_PACKET_MAGIC_V1:
        raise ValueError("PSW_PACKET_BAD_MAGIC")
    if version != PSW_PACKET_VERSION_V1:
        raise ValueError(f"PSW_PACKET_UNSUPPORTED_VERSION:{version}")
    if reserved13 != 0:
        raise ValueError("PSW_HEADER_RESERVED_NONZERO:13")
    for idx, b in enumerate(reserved44):
        if b != 0:
            raise ValueError(f"PSW_HEADER_RESERVED_NONZERO:{44 + idx}")

    actual_digest = hashlib.sha256(data[PSW_PACKET_HEADER_BYTES_V1:]).digest()
    if actual_digest != expected_digest:
        raise ValueError(
            f"PSW_PAYLOAD_SHA256_MISMATCH:expected={expected_digest.hex()}:actual={actual_digest.hex()}"
        )

    off = PSW_PACKET_HEADER_BYTES_V1
    grids: list[dict[str, Any]] = []
    for i in range(grid_count):
        if off + 10 > len(data):
            raise ValueError(f"PSW_GRID_TRUNCATED:{i}")
        layer_id, bits_per_cell, width, height, blob_len = _GRID_HDR_STRUCT.unpack_from(data, off)
        off += 10
        if off + blob_len > len(data):
            raise ValueError(f"PSW_GRID_BLOB_TRUNCATED:{i}")
        cells = unpack_spatial_matrix_v1(
            data[off : off + blob_len],
            width=width,
            height=height,
            bits_per_cell=bits_per_cell,
        )
        off += blob_len
        grids.append(
            {
                "layerId": layer_id,
                "width": width,
                "height": height,
                "bitsPerCell": bits_per_cell,
                "cells": cells,
            }
        )

    building_stride = BUILDING_DESCRIPTOR_BYTES_V1 + 2
    if off + building_count * building_stride + footprint_len + dict_len != len(data):
        raise ValueError("PSW_SECTION_LENGTH_MISMATCH")

    buildings: list[dict[str, Any]] = []
    synthetic = 0
    inferred = 0
    observed = 0
    for _ in range(building_count):
        desc = unpack_building_descriptor_32b_v1(data[off : off + BUILDING_DESCRIPTOR_BYTES_V1])
        (ev_ord,) = struct.unpack_from("<H", data, off + BUILDING_DESCRIPTOR_BYTES_V1)
        off += building_stride
        sc = desc["sourceClass"]
        if sc == 0:
            synthetic += 1
        elif sc == 1:
            inferred += 1
        else:
            observed += 1
        desc["evidenceOrdinal"] = ev_ord
        buildings.append(desc)

    footprints = decode_footprint_stream_v1(data[off : off + footprint_len])
    off += footprint_len
    evidence_dict = decode_evidence_dict_v1(data[off : off + dict_len])
    valid_ordinals = {int(e["ordinal"]) for e in evidence_dict}

    for b in buildings:
        ev_ord = b["evidenceOrdinal"]
        if b["sourceClass"] == SOURCE_CLASS_OBSERVED_V1 and ev_ord not in valid_ordinals:
            raise ValueError(f"PSW_OBSERVED_MISSING_EVIDENCE:building={b['buildingId']}")
        if ev_ord != UNBOUND_EVIDENCE_ORDINAL_V1 and ev_ord not in valid_ordinals:
            raise ValueError(f"PSW_UNKNOWN_EVIDENCE_ORDINAL:building={b['buildingId']}")

    return {
        "version": version,
        "anchorLatDeg": anchor_lat,
        "anchorLonDeg": anchor_lon,
        "tileWidthM": tile_width_m,
        "quantBits": quant_bits,
        "payloadSha256": actual_digest.hex(),
        "totalBytes": len(data),
        "withinTargetBudget": len(data) <= WORLD_PACKET_TARGET_BYTES_V1,
        "sourceClassCounts": {"synthetic": synthetic, "inferred": inferred, "observed": observed},
        "grids": grids,
        "buildings": buildings,
        "footprints": footprints,
        "evidenceDict": evidence_dict,
    }

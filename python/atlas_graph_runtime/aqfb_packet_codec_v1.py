"""64-byte AQFB (`AlignedQuantizedPacketV1` / `V2`) binary header + IsoQuant4 payload codec (v1).

Matches the exact little-endian 64-byte C++ `#pragma pack(push, 1)` layout in
`simd-bridge/cpp/qfb_aten_view.h`:
  0..3   uint32  magic ("AQFB" = 0x41514642)
  4..5   uint16  version (1 for 128/256/512, 2 for 128/256/512/768)
  6      uint8   bits_per_value (2, 3, or 4)
  7      uint8   rotation_variant (0=none, 1=isoquant_fast, 2=isoquant_full)
  8..9   uint16  dims
  10..11 uint16  occupancy_group_id
  12..15 uint32  row_count
  16..31 float32[4] qL (w, x, y, z)
  32..47 float32[4] qR (w, x, y, z)
  48..59 float32[3] poly_coeffs (or [seed_f32, scale_mode, reserved] in v2)
  60     uint8   nes_domain_lut
  61     uint8   lod_tier (0=HOT, 1=WARM, 2=COLD)
  62..63 uint16  reserved_pad

Strictly derived/advisory (`canonicalAuthority=False`, `derivedOnly=True`).
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
import struct
from typing import Sequence

import numpy as np

from python.atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    RotationVariantV1,
    apply_isoquant_rotation_batch_v1,
    dequantize_isoquant4_batch_v1,
    quantize_isoquant4_batch_v1,
)

AQFB_MAGIC = 0x41514642  # "AQFB"
AQFB_HEADER_STRUCT = struct.Struct("<IHBBHHI4f4f3fBBH")
assert AQFB_HEADER_STRUCT.size == 64

_ROTATION_TO_CODE: dict[RotationVariantV1, int] = {
    "none": 0,
    "isoquant_fast": 1,
    "isoquant_full": 2,
}
_CODE_TO_ROTATION: dict[int, RotationVariantV1] = {v: k for k, v in _ROTATION_TO_CODE.items()}


@dataclass(frozen=True)
class AqfbHeaderV1:
    version: int
    bits_per_value: int
    rotation_variant: int
    dims: int
    occupancy_group_id: int
    row_count: int
    qL: tuple[float, float, float, float]
    qR: tuple[float, float, float, float]
    poly_coeffs: tuple[float, float, float]
    nes_domain_lut: int
    lod_tier: int
    reserved_pad: int = 0


def pack_aqfb_header_v1(header: AqfbHeaderV1) -> bytes:
    if header.version == 1 and header.dims not in (128, 256, 512):
        raise ValueError(f"AQFB_V1_UNSUPPORTED_DIMS:{header.dims}")
    if header.version == 2 and header.dims not in (128, 256, 512, 768):
        raise ValueError(f"AQFB_V2_UNSUPPORTED_DIMS:{header.dims}")
    if header.version not in (1, 2):
        raise ValueError(f"AQFB_UNSUPPORTED_VERSION:{header.version}")
    if header.bits_per_value not in (2, 3, 4):
        raise ValueError(f"AQFB_UNSUPPORTED_BPV:{header.bits_per_value}")
    if header.rotation_variant not in _CODE_TO_ROTATION:
        raise ValueError(f"AQFB_UNSUPPORTED_ROTATION:{header.rotation_variant}")
    if header.lod_tier not in (0, 1, 2):
        raise ValueError(f"AQFB_UNSUPPORTED_LOD_TIER:{header.lod_tier}")
    return AQFB_HEADER_STRUCT.pack(
        AQFB_MAGIC,
        header.version,
        header.bits_per_value,
        header.rotation_variant,
        header.dims,
        header.occupancy_group_id,
        header.row_count,
        *header.qL,
        *header.qR,
        *header.poly_coeffs,
        header.nes_domain_lut & 0xFF,
        header.lod_tier,
        header.reserved_pad & 0xFFFF,
    )


def unpack_aqfb_header_v1(raw: bytes) -> AqfbHeaderV1:
    if len(raw) < 64:
        raise ValueError("AQFB_HEADER_TOO_SHORT")
    vals = AQFB_HEADER_STRUCT.unpack_from(raw, 0)
    if vals[0] != AQFB_MAGIC:
        raise ValueError(f"AQFB_BAD_MAGIC:0x{vals[0]:08x}")
    return AqfbHeaderV1(
        version=vals[1],
        bits_per_value=vals[2],
        rotation_variant=vals[3],
        dims=vals[4],
        occupancy_group_id=vals[5],
        row_count=vals[6],
        qL=(vals[7], vals[8], vals[9], vals[10]),
        qR=(vals[11], vals[12], vals[13], vals[14]),
        poly_coeffs=(vals[15], vals[16], vals[17]),
        nes_domain_lut=vals[18],
        lod_tier=vals[19],
        reserved_pad=vals[20],
    )


def encode_aqfb_isoquant4_packet_v1(
    vectors: np.ndarray,
    *,
    variant: RotationVariantV1 = "isoquant_fast",
    lod_tier: int = 0,
    nes_domain_lut: int = 0,
    occupancy_group_id: int = 0,
    seed: int = 0xA71A5,
) -> dict[str, object]:
    """Encode [N, D] vectors into a 64B AQFB header + float32 scales + 4-bit IsoQuant4 payload."""
    arr = np.ascontiguousarray(vectors, dtype=np.float32)
    n, d = arr.shape
    version = 2 if d == 768 else 1
    rot = apply_isoquant_rotation_batch_v1(arr, variant=variant, seed=seed)
    packed, scales = quantize_isoquant4_batch_v1(rot)
    header = AqfbHeaderV1(
        version=version,
        bits_per_value=4,
        rotation_variant=_ROTATION_TO_CODE[variant],
        dims=d,
        occupancy_group_id=occupancy_group_id,
        row_count=n,
        qL=(1.0, 0.0, 0.0, 0.0),
        qR=(1.0, 0.0, 0.0, 0.0),
        poly_coeffs=(float(seed & 0xFFFFFF), 1.0, 0.0),
        nes_domain_lut=nes_domain_lut,
        lod_tier=lod_tier,
    )
    hdr_bytes = pack_aqfb_header_v1(header)
    scales_bytes = scales.astype("<f4").tobytes()
    blob = hdr_bytes + scales_bytes + packed.tobytes()
    return {
        "schema": "atlas.aqfb-isoquant4-packet.v1",
        "version": version,
        "dims": d,
        "rowCount": n,
        "packetBytes": blob,
        "packetSha256": "sha256:" + sha256(blob).hexdigest(),
        "canonicalAuthority": False,
        "derivedOnly": True,
    }


def decode_aqfb_isoquant4_packet_v1(blob: bytes) -> dict[str, object]:
    """Decode a 64B AQFB header + scales + 4-bit IsoQuant4 payload back to float32."""
    hdr = unpack_aqfb_header_v1(blob)
    if hdr.bits_per_value != 4:
        raise ValueError(f"AQFB_ONLY_4BIT_SUPPORTED:{hdr.bits_per_value}")
    n = hdr.row_count
    d = hdr.dims
    scales_end = 64 + n * 4
    packed_end = scales_end + n * (d // 2)
    if len(blob) < packed_end:
        raise ValueError("AQFB_PAYLOAD_TRUNCATED")
    scales = np.frombuffer(blob[64:scales_end], dtype="<f4").copy()
    packed = np.frombuffer(blob[scales_end:packed_end], dtype=np.uint8).reshape(n, d // 2).copy()
    vectors = dequantize_isoquant4_batch_v1(packed, scales, d)
    variant = _CODE_TO_ROTATION[hdr.rotation_variant]
    if variant != "none":
        seed = int(round(hdr.poly_coeffs[0]))
        vectors = apply_isoquant_rotation_batch_v1(vectors, variant=variant, seed=seed, inverse=True)
    return {
        "header": hdr,
        "vectors": vectors,
        "canonicalAuthority": False,
        "derivedOnly": True,
    }

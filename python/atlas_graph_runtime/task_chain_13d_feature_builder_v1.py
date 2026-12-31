"""Canonical 13D float32 FeatureRow + LSB0 uint16 availability bitmask builder.

Strictly preserves the 13D ABI (bits 0..12; bits 13..15 reserved = 0) and
little-endian serialization (`<H` mask + `<13f` vector = 54 bytes per row).
Never fabricates missing features: absent producers leave bit = 0 and value = 0.0.
"""
from __future__ import annotations

import math
import struct
from typing import Mapping

FEATURE_DIM_13 = 13
RESERVED_MASK_BITS = 0b1110_0000_0000_0000
ROW_STRUCT = struct.Struct("<H13f")  # 2B LSB0 uint16 mask + 52B float32[13] = 54B LE


def pack_feature_row_13d_v1(
    values_by_bit: Mapping[int, float | None],
) -> tuple[int, list[float], bytes]:
    """Pack only verified finite values into canonical (mask_u16, vec_13, le_bytes)."""
    mask = 0
    vec = [0.0] * FEATURE_DIM_13
    for bit, val in values_by_bit.items():
        if not (0 <= bit < FEATURE_DIM_13):
            raise ValueError(f"INVALID_FEATURE_BIT:{bit}")
        if val is None:
            continue
        fval = float(val)
        if not math.isfinite(fval):
            raise ValueError(f"NON_FINITE_FEATURE_VALUE:bit={bit}")
        mask |= 1 << bit
        vec[bit] = fval
    if mask & RESERVED_MASK_BITS:
        raise ValueError("RESERVED_MASK_BITS_SET")
    raw = ROW_STRUCT.pack(mask, *vec)
    return mask, vec, raw


def unpack_feature_row_13d_v1(raw: bytes) -> tuple[int, list[float]]:
    """Unpack 54-byte little-endian canonical 13D FeatureRow."""
    if len(raw) != ROW_STRUCT.size:
        raise ValueError(f"INVALID_ROW_BYTE_LENGTH:{len(raw)}")
    unpacked = ROW_STRUCT.unpack(raw)
    mask = int(unpacked[0])
    if mask & RESERVED_MASK_BITS:
        raise ValueError("RESERVED_MASK_BITS_SET")
    return mask, [float(v) for v in unpacked[1:]]

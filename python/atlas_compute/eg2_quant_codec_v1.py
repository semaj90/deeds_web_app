"""Python oracle for Parent Atlas EG2 quantized codecs (`atlas.eg2-quantized-codec.v1`).

Separate numerical domain from texture CI4 indices, QLoRA weights, and cluster IDs:
- Signed two's-complement INT4 embeddings (LOW_NIBBLE_FIRST) with explicit FP32 scale(s)
- Blockwise INT4 (block_size=32, 768D -> 384B codes + 96B scales = 480B, 6.4x vs 3072B FP32)
- Binary sign pack (LSB_FIRST, 768D -> 96B, 32x)
- UINT8 high-nibble / low-nibble split for 3-stage coarse->refine retrieval experiments
"""
from __future__ import annotations

import math
import struct
from dataclasses import dataclass

EG2_QUANT_SCHEMA_V1 = "atlas.eg2-quantized-codec.v1"
EG2_DEFAULT_BLOCK_SIZE_V1 = 32


@dataclass(frozen=True)
class BlockwiseInt4PayloadV1:
    dim: int
    block_size: int
    packed_codes: bytes
    scales_f32_le: bytes

    @property
    def total_payload_bytes(self) -> int:
        return len(self.packed_codes) + len(self.scales_f32_le)


def _round_ties_to_even_clip_i4(x: float, scale: float) -> int:
    if not math.isfinite(x):
        raise ValueError(f"NONFINITE_VALUE:{x}")
    if not math.isfinite(scale) or scale <= 0.0:
        raise ValueError(f"INVALID_SCALE:{scale}")
    q = round(x / scale)
    return max(-8, min(7, int(q)))


def pack_int4_fixed_scale_v1(values: list[float] | tuple[float, ...], scale: float) -> bytes:
    """Pack signed INT4 two's-complement codes LOW_NIBBLE_FIRST; odd count zeros high tail nibble."""
    out = bytearray((len(values) + 1) // 2)
    for i, x in enumerate(values):
        q = _round_ties_to_even_clip_i4(float(x), float(scale))
        nib = q & 0x0F
        if (i & 1) == 0:
            out[i >> 1] |= nib
        else:
            out[i >> 1] |= nib << 4
    return bytes(out)


def unpack_int4_fixed_scale_v1(packed: bytes, count: int, scale: float) -> list[float]:
    if not math.isfinite(scale) or scale <= 0.0:
        raise ValueError(f"INVALID_SCALE:{scale}")
    need = (count + 1) // 2
    if len(packed) != need:
        raise ValueError(f"PACKED_LENGTH_MISMATCH:{len(packed)}!={need}")
    if (count & 1) == 1 and (packed[-1] & 0xF0) != 0:
        raise ValueError("NONZERO_TAIL_NIBBLE")
    out: list[float] = []
    for i in range(count):
        b = packed[i >> 1]
        nib = (b & 0x0F) if (i & 1) == 0 else ((b >> 4) & 0x0F)
        q = nib - 16 if nib >= 8 else nib
        out.append(float(q) * float(scale))
    return out


def pack_int4_blockwise_v1(
    values: list[float] | tuple[float, ...], block_size: int = EG2_DEFAULT_BLOCK_SIZE_V1
) -> BlockwiseInt4PayloadV1:
    dim = len(values)
    if dim == 0 or block_size == 0 or (dim % block_size) != 0 or (block_size & 1) != 0:
        raise ValueError(f"INVALID_DIM_OR_BLOCK:{dim},{block_size}")
    packed_all = bytearray()
    scales: list[float] = []
    for off in range(0, dim, block_size):
        blk = values[off : off + block_size]
        max_abs = 0.0
        for x in blk:
            fx = float(x)
            if not math.isfinite(fx):
                raise ValueError(f"NONFINITE_VALUE:{x}")
            if abs(fx) > max_abs:
                max_abs = abs(fx)
        # Round scale to FP32 so Python/C++/TS use identical scale precision
        raw_scale = (max_abs / 7.0) if max_abs > 0.0 else 1.0
        scale_f32 = struct.unpack("<f", struct.pack("<f", raw_scale))[0]
        scales.append(scale_f32)
        packed_all.extend(pack_int4_fixed_scale_v1(blk, scale_f32))
    scales_bytes = struct.pack(f"<{len(scales)}f", *scales)
    return BlockwiseInt4PayloadV1(
        dim=dim, block_size=block_size, packed_codes=bytes(packed_all), scales_f32_le=scales_bytes
    )


def unpack_int4_blockwise_v1(payload: BlockwiseInt4PayloadV1) -> list[float]:
    num_blocks = payload.dim // payload.block_size
    scales = struct.unpack(f"<{num_blocks}f", payload.scales_f32_le)
    out: list[float] = []
    step_b = payload.block_size // 2
    for b_idx, scale in enumerate(scales):
        chunk = payload.packed_codes[b_idx * step_b : (b_idx + 1) * step_b]
        out.extend(unpack_int4_fixed_scale_v1(chunk, payload.block_size, scale))
    return out


def pack_binary_sign_v1(values: list[float] | tuple[float, ...]) -> bytes:
    """Pack 1-bit sign (LSB_FIRST: bit i = 1 iff x[i] > 0). Matches pgvector binary_quantize sign rule."""
    out = bytearray((len(values) + 7) // 8)
    for i, x in enumerate(values):
        fx = float(x)
        if not math.isfinite(fx):
            raise ValueError(f"NONFINITE_VALUE:{x}")
        if fx > 0.0:
            out[i >> 3] |= 1 << (i & 7)
    return bytes(out)


def hamming_distance_v1(a: bytes, b: bytes) -> int:
    if len(a) != len(b):
        raise ValueError("HAMMING_LENGTH_MISMATCH")
    return sum((x ^ y).bit_count() for x, y in zip(a, b))


def split_uint8_nibbles_v1(val: int) -> tuple[int, int, int, int]:
    """Return (high_nibble, low_nibble, interval_lo, interval_hi) for a quantized UINT8 byte."""
    if not (0 <= val <= 255):
        raise ValueError(f"UINT8_OUT_OF_RANGE:{val}")
    hi = (val >> 4) & 0x0F
    lo = val & 0x0F
    return (hi, lo, hi * 16, hi * 16 + 15)


def join_uint8_nibbles_v1(high_nib: int, low_nib: int) -> int:
    if not (0 <= high_nib <= 15 and 0 <= low_nib <= 15):
        raise ValueError("NIBBLE_OUT_OF_RANGE")
    return (high_nib << 4) | low_nib

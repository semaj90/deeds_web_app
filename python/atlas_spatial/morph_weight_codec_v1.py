"""Python oracle for `atlas.morph-weight-codec.v1` (FP32 / UINT8 / UINT4 LOW_NIBBLE_FIRST)."""
from __future__ import annotations

import numpy as np

MORPH_WEIGHT_CODEC_ABI_V1 = "atlas.morph-weight-codec.v1"


def _validate_unit(weights: np.ndarray) -> np.ndarray:
    arr = np.asarray(weights, dtype=np.float64).reshape(-1)
    if arr.size > 0 and (np.any(~np.isfinite(arr)) or np.any(arr < 0.0) or np.any(arr > 1.0)):
        raise ValueError("MORPH_CODEC_INVALID_WEIGHT")
    return arr


def encode_morph_weights_v1(weights: np.ndarray | list[float], codec: str) -> bytes:
    arr = _validate_unit(np.asarray(weights, dtype=np.float64))
    if codec == "FP32":
        return arr.astype("<f4").tobytes()
    if codec == "UINT8":
        return np.rint(arr * 255.0).astype(np.uint8).tobytes()
    if codec == "UINT4":
        q = np.rint(arr * 15.0).astype(np.uint8) & 0x0F
        if q.size % 2 == 1:
            q = np.append(q, np.uint8(0))
        packed = (q[0::2] | (q[1::2] << 4)).astype(np.uint8)
        return packed.tobytes()
    raise ValueError(f"MORPH_CODEC_UNSUPPORTED:{codec}")


def decode_morph_weights_v1(data: bytes, count: int, codec: str) -> np.ndarray:
    if count < 0:
        raise ValueError("MORPH_CODEC_INVALID_COUNT")
    if codec == "FP32":
        if len(data) != count * 4:
            raise ValueError("MORPH_CODEC_LENGTH_MISMATCH")
        out = np.frombuffer(data, dtype="<f4").astype(np.float32)
        if out.size > 0 and (np.any(~np.isfinite(out)) or np.any(out < 0.0) or np.any(out > 1.0)):
            raise ValueError("MORPH_CODEC_DECODED_OUT_OF_RANGE")
        return out
    if codec == "UINT8":
        if len(data) != count:
            raise ValueError("MORPH_CODEC_LENGTH_MISMATCH")
        return (np.frombuffer(data, dtype=np.uint8).astype(np.float64) / 255.0).astype(np.float32)
    if codec == "UINT4":
        expected = (count + 1) // 2
        if len(data) != expected:
            raise ValueError("MORPH_CODEC_LENGTH_MISMATCH")
        buf = np.frombuffer(data, dtype=np.uint8)
        if count % 2 == 1 and (int(buf[-1]) & 0xF0) != 0:
            raise ValueError("MORPH_CODEC_NONZERO_TAIL_NIBBLE")
        out = np.empty(expected * 2, dtype=np.uint8)
        out[0::2] = buf & 0x0F
        out[1::2] = (buf >> 4) & 0x0F
        return (out[:count].astype(np.float64) / 15.0).astype(np.float32)
    raise ValueError(f"MORPH_CODEC_UNSUPPORTED:{codec}")

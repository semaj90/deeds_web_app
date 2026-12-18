"""Diagnostic INT4 reconstruction over the existing PFB1 codec.

Scales and representation identity are supplied by the caller's qualified
manifest. PFB1 nibbles alone do not identify a quantizer or an EG2 model.
"""
from __future__ import annotations

import numpy as np

from .packed_feature_block_v1 import (
    decode_packed_feature_block_v1,
    encode_packed_feature_block_v1,
    unpack_nibble_v1,
    unpack_bit_lsb0_v1,
)


def encode_int4_reference_v1(rows: np.ndarray, *, feature_map_rev: int) -> tuple[bytes, np.ndarray]:
    x = np.asarray(rows, dtype=np.float32)
    if x.ndim != 2 or not x.size or not np.isfinite(x).all() or np.any(np.linalg.norm(x, axis=1) == 0):
        raise ValueError("INT4_REFERENCE_MATRIX_INVALID")
    scales = np.max(np.abs(x), axis=1) / np.float32(7)
    if np.any(scales <= 0) or not np.isfinite(scales).all():
        raise ValueError("INT4_REFERENCE_SCALE_INVALID")
    nibbles = (np.clip(np.rint(x / scales[:, None]), -7, 7).astype(np.int16) + 8).ravel()
    packet = encode_packed_feature_block_v1(feature_map_rev=feature_map_rev,
        candidate_count=x.shape[0], feature_count=x.shape[1],
        bits=[1] * x.size, nibbles=nibbles.tolist())
    return packet, scales


def score_int4_reference_v1(packet: bytes, scales: np.ndarray, query: np.ndarray, *, feature_map_rev: int) -> np.ndarray:
    block = decode_packed_feature_block_v1(packet, expected_feature_map_rev=feature_map_rev)
    n, d = block.candidate_count, block.feature_count
    count = n * d
    scales = np.asarray(scales, dtype=np.float32)
    q = np.asarray(query, dtype=np.float32)
    if n < 1 or d < 1 or block.logical_bit_count != count or block.nibble_count != count:
        raise ValueError("INT4_REFERENCE_SHAPE_INVALID")
    if scales.shape != (n,) or not np.isfinite(scales).all() or np.any(scales <= 0):
        raise ValueError("INT4_REFERENCE_SCALE_INVALID")
    if q.shape != (d,) or not np.isfinite(q).all() or np.linalg.norm(q) == 0:
        raise ValueError("INT4_REFERENCE_QUERY_INVALID")
    if any(not unpack_bit_lsb0_v1(block.mask_bytes, i, count) for i in range(count)):
        raise ValueError("INT4_REFERENCE_MISSING_FEATURE")
    values = np.fromiter((unpack_nibble_v1(block.nibble_bytes, i, count) for i in range(count)),
                         dtype=np.int16, count=count).reshape(n, d)
    if np.any(values == 0):
        raise ValueError("INT4_REFERENCE_RESERVED_NIBBLE")
    reconstructed = (values.astype(np.float32) - 8) * scales[:, None]
    norms = np.linalg.norm(reconstructed, axis=1)
    if np.any(norms == 0):
        raise ValueError("INT4_REFERENCE_ZERO_NORM")
    return (reconstructed @ q) / (norms * np.linalg.norm(q))

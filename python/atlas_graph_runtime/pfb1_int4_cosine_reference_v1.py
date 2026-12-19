"""Diagnostic INT4 reconstruction over the existing PFB1 codec.

Scales and representation identity are supplied by the caller's qualified
manifest. PFB1 nibbles alone do not identify a quantizer or an EG2 model.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass

import numpy as np

from .packed_feature_block_v1 import (
    decode_packed_feature_block_v1,
    encode_packed_feature_block_v1,
)

QUANTIZER = "symmetric-per-row-signed-7-offset-8-v1"


@dataclass(frozen=True)
class Int4ReferenceBindingV1:
    representation_id: str
    source_revision: str
    ordinal_map_sha256: str
    feature_map_revision: int
    dimensions: int
    rows: int
    quantizer: str
    packet_sha256: str
    scales_sha256: str
    binding_sha256: str


def bind_int4_reference_v1(packet: bytes, scales: np.ndarray, *, representation_id: str,
                           source_revision: str, ordinal_map_sha256: str,
                           feature_map_rev: int) -> Int4ReferenceBindingV1:
    import re
    if not representation_id.strip() or not re.fullmatch(r"sha256:[a-f0-9]{64}", source_revision) \
            or not re.fullmatch(r"[a-f0-9]{64}", ordinal_map_sha256):
        raise ValueError("INT4_REFERENCE_IDENTITY_INVALID")
    block = decode_packed_feature_block_v1(packet, expected_feature_map_rev=feature_map_rev)
    scales = np.asarray(scales, dtype="<f4")
    if scales.shape != (block.candidate_count,) or not np.isfinite(scales).all() or np.any(scales <= 0):
        raise ValueError("INT4_REFERENCE_SCALE_INVALID")
    fields = dict(representation_id=representation_id, source_revision=source_revision,
                  ordinal_map_sha256=ordinal_map_sha256, feature_map_revision=feature_map_rev,
                  dimensions=block.feature_count, rows=block.candidate_count, quantizer=QUANTIZER,
                  packet_sha256=hashlib.sha256(packet).hexdigest(),
                  scales_sha256=hashlib.sha256(scales.tobytes()).hexdigest())
    checksum = hashlib.sha256(json.dumps(fields, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return Int4ReferenceBindingV1(**fields, binding_sha256=checksum)


def score_bound_int4_reference_v1(packet: bytes, scales: np.ndarray, query: np.ndarray, *,
                                  binding: Int4ReferenceBindingV1, representation_id: str,
                                  source_revision: str, ordinal_map_sha256: str) -> np.ndarray:
    observed = bind_int4_reference_v1(packet, scales, representation_id=representation_id,
        source_revision=source_revision, ordinal_map_sha256=ordinal_map_sha256,
        feature_map_rev=binding.feature_map_revision)
    if observed != binding:
        raise ValueError("INT4_REFERENCE_BINDING_MISMATCH")
    return score_int4_reference_v1(packet, scales, query, feature_map_rev=binding.feature_map_revision)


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
    mask = np.unpackbits(np.frombuffer(block.mask_bytes, dtype=np.uint8), bitorder="little")[:count]
    if not np.all(mask):
        raise ValueError("INT4_REFERENCE_MISSING_FEATURE")
    packed = np.frombuffer(block.nibble_bytes, dtype=np.uint8)
    values = np.empty(packed.size * 2, dtype=np.int16)
    values[0::2] = packed & 15
    values[1::2] = packed >> 4
    values = values[:count].reshape(n, d)
    if np.any(values == 0):
        raise ValueError("INT4_REFERENCE_RESERVED_NIBBLE")
    reconstructed = (values.astype(np.float32) - 8) * scales[:, None]
    norms = np.linalg.norm(reconstructed, axis=1)
    if np.any(norms == 0):
        raise ValueError("INT4_REFERENCE_ZERO_NORM")
    return (reconstructed @ q) / (norms * np.linalg.norm(q))

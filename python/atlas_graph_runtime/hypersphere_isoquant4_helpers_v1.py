"""Hypersphere projection, IsoQuant4 (4-bit) orthogonal rotations, batch bitset Top-K,
and geodesic SLERP helpers for TurboVec / GraphRAG candidate rescoring (v1).

The numerical rotation variants and LSB0 nibble representation are challengers only.
They are not byte-compatible with `qfb_aten_view.h` AQFB packets without a versioned
codec and cross-language parity receipt. Results remain derived/advisory.
"""

from __future__ import annotations

from typing import Literal

import numpy as np

RotationVariantV1 = Literal["none", "isoquant_fast", "isoquant_full"]


def project_hypersphere_batch_v1(vectors: np.ndarray) -> np.ndarray:
    """L2-normalize [N, D] onto the unit hypersphere."""
    arr = np.ascontiguousarray(vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] == 0 or arr.shape[1] == 0 or not np.isfinite(arr).all():
        raise ValueError("HYPERSPHERE_INPUT_INVALID")
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    if (norms <= 1e-12).any():
        raise ValueError("HYPERSPHERE_ZERO_NORM_ROW")
    return (arr / norms).astype(np.float32)


def _hadamard_block_matrix(block_dim: int, seed: int) -> np.ndarray:
    if block_dim & (block_dim - 1) != 0:
        raise ValueError("HADAMARD_BLOCK_MUST_BE_POWER_OF_TWO")
    h = np.array([[1.0]], dtype=np.float64)
    while h.shape[0] < block_dim:
        h = np.block([[h, h], [h, -h]])
    h /= np.sqrt(float(block_dim))
    rng = np.random.default_rng(seed)
    signs = rng.choice([-1.0, 1.0], size=(block_dim,))
    return (h * signs[None, :]).astype(np.float32)


def _haar_orthogonal_matrix(dim: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    mat = rng.normal(size=(dim, dim))
    q, r = np.linalg.qr(mat)
    diag = np.sign(np.diag(r))
    diag[diag == 0.0] = 1.0
    return (q * diag[None, :]).astype(np.float32)


def apply_isoquant_rotation_batch_v1(
    vectors: np.ndarray,
    *,
    variant: RotationVariantV1 = "isoquant_fast",
    seed: int = 0xA71A5,
    inverse: bool = False,
) -> np.ndarray:
    """Apply norm-preserving orthogonal rotation (`none`, `isoquant_fast`, `isoquant_full`)."""
    unit = project_hypersphere_batch_v1(vectors)
    if variant == "none":
        return unit
    _, d = unit.shape
    if variant == "isoquant_fast":
        block = 64 if d % 64 == 0 else (32 if d % 32 == 0 else (16 if d % 16 == 0 else 0))
        if block == 0:
            rot = _haar_orthogonal_matrix(d, seed)
            mat = rot.T if inverse else rot
            return project_hypersphere_batch_v1(unit @ mat)
        h_blk = _hadamard_block_matrix(block, seed)
        mat = h_blk.T if inverse else h_blk
        reshaped = unit.reshape(unit.shape[0], d // block, block)
        rotated = np.einsum("nbd,df->nbf", reshaped, mat, optimize=True).reshape(unit.shape[0], d)
        return project_hypersphere_batch_v1(rotated)
    if variant == "isoquant_full":
        rot = _haar_orthogonal_matrix(d, seed)
        mat = rot.T if inverse else rot
        return project_hypersphere_batch_v1(unit @ mat)
    raise ValueError(f"UNKNOWN_ROTATION_VARIANT:{variant}")


def quantize_isoquant4_batch_v1(vectors: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric 4-bit signed quantization [-7, 7] packed 2 nibbles/byte (LSB0 low nibble first)."""
    arr = np.ascontiguousarray(vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] == 0 or arr.shape[1] % 2 != 0:
        raise ValueError("ISOQUANT4_EVEN_DIM_REQUIRED")
    if not np.isfinite(arr).all():
        raise ValueError("ISOQUANT4_NONFINITE_INPUT")
    max_abs = np.max(np.abs(arr), axis=1, keepdims=True)
    scales = np.where(max_abs > 1e-12, max_abs / 7.0, 1.0).astype(np.float32)
    q = np.clip(np.rint(arr / scales), -7, 7).astype(np.int8)
    u = (q + 8).astype(np.uint8)  # bias +8 -> [1..15] fits in 4 bits
    lo = u[:, 0::2] & 0x0F
    hi = (u[:, 1::2] & 0x0F) << 4
    packed = (lo | hi).astype(np.uint8)
    return packed, scales.squeeze(1)


def _validate_isoquant4_layout(packed: np.ndarray, scales: np.ndarray, dim: int) -> None:
    if packed.ndim != 2 or dim <= 0 or packed.shape[1] * 2 != dim:
        raise ValueError("ISOQUANT4_PACKED_DIM_MISMATCH")
    if packed.dtype != np.uint8:
        raise ValueError("ISOQUANT4_PACKED_DTYPE_INVALID")
    if scales.shape != (packed.shape[0],) or scales.dtype.kind != "f":
        raise ValueError("ISOQUANT4_SCALE_LAYOUT_INVALID")


def dequantize_isoquant4_batch_v1(packed: np.ndarray, scales: np.ndarray, dim: int) -> np.ndarray:
    """Unpack LSB0 4-bit nibbles back to float32."""
    _validate_isoquant4_layout(packed, scales, dim)
    if not np.isfinite(scales).all() or np.any(scales <= 0):
        raise ValueError("ISOQUANT4_SCALE_VALUE_INVALID")
    lo = (packed & 0x0F).astype(np.int16) - 8
    hi = ((packed >> 4) & 0x0F).astype(np.int16) - 8
    out = np.empty((packed.shape[0], dim), dtype=np.float32)
    out[:, 0::2] = lo
    out[:, 1::2] = hi
    return (out * scales[:, None]).astype(np.float32)


def isoquant4_cosine_topk_batch_v1(
    query: np.ndarray,
    packed: np.ndarray,
    scales: np.ndarray,
    dim: int,
    *,
    k: int = 10,
    active_mask_u32: np.ndarray | None = None,
) -> dict[str, object]:
    """Batch masked Top-K cosine search over IsoQuant4-packed vectors."""
    if isinstance(k, (bool, np.bool_)) or not isinstance(k, (int, np.integer)) or k < 1:
        raise ValueError("ISOQUANT4_TOP_K_INVALID")
    _validate_isoquant4_layout(packed, scales, dim)
    q = np.ascontiguousarray(query, dtype=np.float32).reshape(1, dim)
    q_unit = project_hypersphere_batch_v1(q)[0]
    n = packed.shape[0]
    if active_mask_u32 is not None:
        if active_mask_u32.shape != ((n + 31) // 32,) or active_mask_u32.dtype != np.uint32:
            raise ValueError("ISOQUANT4_MASK_LAYOUT_INVALID")
        if n % 32 and int(active_mask_u32[-1]) >> (n % 32):
            raise ValueError("ISOQUANT4_MASK_TAIL_BITS_NONZERO")
        # Decode the wire bit order explicitly, including on big-endian hosts.
        mask_bytes = active_mask_u32.astype("<u4", copy=False).view(np.uint8)
        active_idx = np.flatnonzero(np.unpackbits(mask_bytes, count=n, bitorder="little"))
    else:
        active_idx = np.arange(n, dtype=np.intp)
    if len(active_idx) == 0:
        return {"indices": [], "scores": [], "evaluatedCount": 0, "canonicalAuthority": False}

    deq = project_hypersphere_batch_v1(dequantize_isoquant4_batch_v1(packed[active_idx], scales[active_idx], dim))
    scores = (deq @ q_unit).astype(np.float32)
    top_n = min(int(k), len(active_idx))
    order = np.argsort(-scores, kind="mergesort")[:top_n]
    return {
        "indices": active_idx[order].astype(int).tolist(),
        "scores": [float(scores[i]) for i in order],
        "evaluatedCount": int(len(active_idx)),
        "canonicalAuthority": False,
        "derivedOnly": True,
    }


def graph_hypersphere_geodesic_batch_v1(
    u_batch: np.ndarray,
    v_batch: np.ndarray,
    *,
    t: float = 0.5,
) -> np.ndarray:
    """Batch unit-hypersphere SLERP along the geodesic arc with deterministic antipodal handling."""
    u = project_hypersphere_batch_v1(u_batch)
    v = project_hypersphere_batch_v1(v_batch)
    if u.shape != v.shape:
        raise ValueError("SLERP_SHAPE_MISMATCH")
    if not np.isfinite(t):
        raise ValueError("SLERP_NON_FINITE_T")
    tc = float(max(0.0, min(1.0, t)))
    if tc <= 0.0:
        return u
    if tc >= 1.0:
        return v

    out = np.empty_like(u)
    dots = np.clip(np.sum(u * v, axis=1), -1.0, 1.0)
    for i in range(u.shape[0]):
        c = float(dots[i])
        if c > 0.9995:
            out[i] = (1.0 - tc) * u[i] + tc * v[i]
        elif c < -0.9995:
            if u.shape[1] < 2:
                raise ValueError("SLERP_ANTIPODAL_1D_UNDEFINED")
            tangent = v[i] - c * u[i]
            t_norm = float(np.linalg.norm(tangent))
            if t_norm > 1e-7:
                ortho = tangent / t_norm
            else:
                min_idx = int(np.argmin(np.abs(u[i])))
                basis = np.zeros_like(u[i])
                basis[min_idx] = 1.0
                ortho = basis - float(u[i, min_idx]) * u[i]
                ortho = ortho / float(np.linalg.norm(ortho))
            if tc <= 0.5:
                ang = (2.0 * tc) * (np.pi / 2.0)
                out[i] = np.cos(ang) * u[i] + np.sin(ang) * ortho
            else:
                u2 = 2.0 * (tc - 0.5)
                c2 = float(np.clip(np.dot(v[i], ortho), -1.0, 1.0))
                th2 = float(np.arccos(c2))
                s2 = float(np.sin(th2))
                w1 = float(np.sin((1.0 - u2) * th2) / s2) if s2 > 1e-6 else (1.0 - u2)
                w2 = float(np.sin(u2 * th2) / s2) if s2 > 1e-6 else u2
                out[i] = w1 * ortho + w2 * v[i]
        else:
            theta = float(np.arccos(c))
            sin_theta = float(np.sin(theta))
            w0 = float(np.sin((1.0 - tc) * theta) / sin_theta)
            w1 = float(np.sin(tc * theta) / sin_theta)
            out[i] = w0 * u[i] + w1 * v[i]
    return project_hypersphere_batch_v1(out)

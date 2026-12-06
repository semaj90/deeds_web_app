"""
Unified EG2 MRL (768/512/256/128) + Latent (256/128/64) BYTEA Codec,
CUDA/CPU Sparse CSR BM25 Scorer, Binary-Search Unknown-Path Threshold Solver,
and OBO-Aligned Adaptive MLP Backprop Helper (v1).

Invariants:
- Native MRL dims `{768, 512, 256, 128}` are kept strictly distinct from derived `latent{256, 128, 64}`.
- `BYTEA` payloads carry explicit little-endian headers (`LB21` magic + dim + dtype + row_count).
- `canonicalAuthority: False` — all outputs are derived proposals/metrics.
"""

from __future__ import annotations

import hashlib
import math
import struct
from typing import Any, Sequence

import numpy as np
import torch
import torch.nn as nn

from python.atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    apply_isoquant_rotation_batch_v1,
    project_hypersphere_batch_v1,
)

MRL_DIMS_V1: tuple[int, ...] = (768, 512, 256, 128)
LATENT_DIMS_V1: tuple[int, ...] = (256, 128, 64)
BYTEA_MAGIC = b"LB21"  # Latent/MRL Binary v1
BYTEA_HEADER = struct.Struct("<4sHHII")  # magic, dim, dtype_code(1=f16,2=f32), row_count, reserved


def slice_and_normalize_mrl_all_v1(vectors_768: np.ndarray) -> dict[int, np.ndarray]:
    arr = np.asarray(vectors_768, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != 768:
        raise ValueError(f"EXPECTED_768D_MATRIX_GOT:{arr.shape}")
    if not np.isfinite(arr).all():
        raise ValueError("NON_FINITE_768D_INPUT")
    out: dict[int, np.ndarray] = {}
    for dim in MRL_DIMS_V1:
        out[dim] = project_hypersphere_batch_v1(arr[:, :dim])
    return out


def project_to_latent_space_v1(
    vectors_768: np.ndarray,
    latent_dim: int,
    seed: int = 0x51A7,
) -> np.ndarray:
    if latent_dim not in LATENT_DIMS_V1:
        raise ValueError(f"UNSUPPORTED_LATENT_DIM:{latent_dim}")
    arr = project_hypersphere_batch_v1(np.asarray(vectors_768, dtype=np.float32))
    rng = np.random.default_rng(seed + latent_dim)
    proj, _ = np.linalg.qr(rng.normal(size=(768, latent_dim)).astype(np.float32))
    return project_hypersphere_batch_v1(arr @ proj[:, :latent_dim])


def pack_vectors_bytea_v1(vectors: np.ndarray, use_fp16: bool = True) -> bytes:
    arr = np.ascontiguousarray(vectors, dtype=np.float16 if use_fp16 else np.float32)
    if arr.ndim != 2:
        raise ValueError("EXPECTED_2D_VECTORS")
    if not np.isfinite(arr).all():
        raise ValueError("NON_FINITE_VECTORS_CANNOT_PACK")
    rows, dim = arr.shape
    dtype_code = 1 if use_fp16 else 2
    hdr = BYTEA_HEADER.pack(BYTEA_MAGIC, dim, dtype_code, rows, 0)
    return hdr + arr.tobytes()


def unpack_vectors_bytea_v1(blob: bytes) -> np.ndarray:
    if len(blob) < BYTEA_HEADER.size:
        raise ValueError("BYTEA_HEADER_TRUNCATED")
    magic, dim, dtype_code, rows, _ = BYTEA_HEADER.unpack_from(blob, 0)
    if magic != BYTEA_MAGIC:
        raise ValueError(f"BYTEA_BAD_MAGIC:{magic!r}")
    dt = np.float16 if dtype_code == 1 else (np.float32 if dtype_code == 2 else None)
    if dt is None:
        raise ValueError(f"BYTEA_BAD_DTYPE:{dtype_code}")
    expected = BYTEA_HEADER.size + rows * dim * np.dtype(dt).itemsize
    if len(blob) != expected:
        raise ValueError(f"BYTEA_LENGTH_MISMATCH:{len(blob)}!={expected}")
    return np.frombuffer(blob[BYTEA_HEADER.size :], dtype=dt).reshape(rows, dim).astype(np.float32)


def unpack_vectors_bytea_torch_v1(blob: bytes) -> torch.Tensor:
    """Decode LB21 BYTEA directly into a PyTorch float32 tensor via torch.frombuffer."""
    if len(blob) < BYTEA_HEADER.size:
        raise ValueError("BYTEA_HEADER_TRUNCATED")
    magic, dim, dtype_code, rows, _ = BYTEA_HEADER.unpack_from(blob, 0)
    if magic != BYTEA_MAGIC:
        raise ValueError(f"BYTEA_BAD_MAGIC:{magic!r}")
    torch_dt = torch.float16 if dtype_code == 1 else (torch.float32 if dtype_code == 2 else None)
    if torch_dt is None:
        raise ValueError(f"BYTEA_BAD_DTYPE:{dtype_code}")
    elem_bytes = 2 if dtype_code == 1 else 4
    expected = BYTEA_HEADER.size + rows * dim * elem_bytes
    if len(blob) != expected:
        raise ValueError(f"BYTEA_LENGTH_MISMATCH:{len(blob)}!={expected}")
    if rows == 0 or dim == 0:
        return torch.empty((rows, dim), dtype=torch.float32)
    buf = bytearray(blob[BYTEA_HEADER.size :])
    return torch.frombuffer(buf, dtype=torch_dt).reshape(rows, dim).to(torch.float32)


NIBBLE_BITSET_MAGIC = b"PNB1"
NIBBLE_BITSET_HEADER = struct.Struct("<4sII32s")  # magic, nibble_count, flag_count, body_sha256


def pack_nibble_bitset_bytea_v1(nibbles: Sequence[int], flags: Sequence[bool | int]) -> bytes:
    """Pack 4-bit nibbles (0..15) + LSB0 boolean bitset into a SHA-256-sealed BYTEA packet."""
    n_count = len(nibbles)
    f_count = len(flags)
    nibble_buf = bytearray((n_count + 1) // 2)
    for i, raw in enumerate(nibbles):
        val = int(raw)
        if val < 0 or val > 15:
            raise ValueError(f"NIBBLE_OUT_OF_RANGE:{val}")
        if (i & 1) == 0:
            nibble_buf[i >> 1] |= val & 0x0F
        else:
            nibble_buf[i >> 1] |= (val & 0x0F) << 4

    flag_buf = bytearray((f_count + 7) // 8)
    for j, flag in enumerate(flags):
        if bool(flag):
            flag_buf[j >> 3] |= 1 << (j & 7)

    body = bytes(nibble_buf) + bytes(flag_buf)
    digest = hashlib.sha256(body).digest()
    return NIBBLE_BITSET_HEADER.pack(NIBBLE_BITSET_MAGIC, n_count, f_count, digest) + body


def unpack_nibble_bitset_torch_v1(blob: bytes) -> dict[str, Any]:
    """Fail-closed SHA-256 verification + PyTorch torch.frombuffer nibble/bitset unpack."""
    if len(blob) < NIBBLE_BITSET_HEADER.size:
        raise ValueError("PNB1_HEADER_TRUNCATED")
    magic, n_count, f_count, expected_digest = NIBBLE_BITSET_HEADER.unpack_from(blob, 0)
    if magic != NIBBLE_BITSET_MAGIC:
        raise ValueError(f"PNB1_BAD_MAGIC:{magic!r}")
    nibble_bytes_len = (n_count + 1) // 2
    flag_bytes_len = (f_count + 7) // 8
    expected_len = NIBBLE_BITSET_HEADER.size + nibble_bytes_len + flag_bytes_len
    if len(blob) != expected_len:
        raise ValueError(f"PNB1_LENGTH_MISMATCH:{len(blob)}!={expected_len}")

    body = blob[NIBBLE_BITSET_HEADER.size :]
    actual_digest = hashlib.sha256(body).digest()
    if actual_digest != expected_digest:
        raise ValueError("PNB1_SHA256_MISMATCH")

    if n_count == 0:
        nibbles_t = torch.empty((0,), dtype=torch.uint8)
    else:
        n_raw = torch.frombuffer(bytearray(body[:nibble_bytes_len]), dtype=torch.uint8)
        lo = n_raw & 0x0F
        hi = (n_raw >> 4) & 0x0F
        if (n_count & 1) == 1 and int(hi[-1].item()) != 0:
            raise ValueError("PNB1_NONZERO_HIGH_NIBBLE")
        nibbles_t = torch.stack((lo, hi), dim=1).reshape(-1)[:n_count]

    if f_count == 0:
        flags_t = torch.empty((0,), dtype=torch.bool)
    else:
        f_raw = torch.frombuffer(bytearray(body[nibble_bytes_len:]), dtype=torch.uint8)
        unused_bits = (8 - (f_count & 7)) & 7
        if unused_bits > 0:
            tail_mask = (0xFF >> unused_bits) & 0xFF
            if (int(f_raw[-1].item()) & (~tail_mask & 0xFF)) != 0:
                raise ValueError("PNB1_NONZERO_TAIL_BITS")
        shifts = torch.arange(8, dtype=torch.uint8)
        flags_t = ((f_raw.unsqueeze(1) >> shifts) & 1).reshape(-1)[:f_count].to(torch.bool)

    return {
        "nibbles": nibbles_t,
        "flags": flags_t,
        "sha256": actual_digest.hex(),
        "canonicalAuthority": False,
    }


def score_bm25_csr_torch_v1(
    doc_tf_dense_or_csr: np.ndarray | torch.Tensor,
    query_tf: np.ndarray,
    idf: np.ndarray,
    k1: float = 1.5,
    b: float = 0.75,
    prefer_cuda: bool = True,
) -> dict[str, Any]:
    """CUDA-core / CPU sparse CSR BM25 scorer using torch.sparse_csr_tensor."""
    device = torch.device("cuda" if (prefer_cuda and torch.cuda.is_available()) else "cpu")
    tf_mat = np.asarray(doc_tf_dense_or_csr, dtype=np.float32)
    doc_lens = tf_mat.sum(axis=1, keepdims=True)
    avg_dl = float(np.mean(doc_lens)) if doc_lens.size else 1.0
    avg_dl = max(avg_dl, 1e-6)

    denom = tf_mat + k1 * (1.0 - b + b * (doc_lens / avg_dl))
    bm25_weights = np.where(tf_mat > 0, (tf_mat * (k1 + 1.0)) / np.maximum(denom, 1e-6), 0.0)
    bm25_weights *= np.asarray(idf, dtype=np.float32)[None, :]

    nz_rows, nz_cols = np.nonzero(bm25_weights)
    vals = bm25_weights[nz_rows, nz_cols].astype(np.float32)
    counts = np.bincount(nz_rows, minlength=bm25_weights.shape[0])
    crow = np.zeros(bm25_weights.shape[0] + 1, dtype=np.int64)
    np.cumsum(counts, out=crow[1:])
    cols = nz_cols.astype(np.int64)
    if crow[0] != 0 or crow[-1] != vals.size or np.any(np.diff(crow) < 0):
        raise ValueError("INVALID_CSR_CROW_INVARIANTS")
    if cols.size > 0 and (int(cols.min()) < 0 or int(cols.max()) >= bm25_weights.shape[1]):
        raise ValueError("INVALID_CSR_COL_BOUNDS")
    if not np.all(np.isfinite(vals)):
        raise ValueError("NON_FINITE_CSR_VALUES")
    csr = torch.sparse_csr_tensor(
        torch.from_numpy(crow).to(device=device),
        torch.from_numpy(cols).to(device=device),
        torch.from_numpy(vals).to(device=device),
        size=bm25_weights.shape,
        device=device,
        check_invariants=True,
    )
    q_t = torch.from_numpy(np.asarray(query_tf, dtype=np.float32)).to(device=device).unsqueeze(1)
    scores = torch.sparse.mm(csr, q_t).squeeze(1).detach().cpu().numpy()
    return {
        "device": str(device),
        "scores": scores,
        "canonicalAuthority": False,
    }


def binary_search_unknown_threshold_v1(
    confidences: Sequence[float],
    is_correct: Sequence[bool],
    min_precision: float = 0.80,
) -> dict[str, Any]:
    """Binary-searches the lowest confidence threshold `tau` achieving >= `min_precision` on non-abstained items."""
    if len(confidences) != len(is_correct) or not confidences:
        raise ValueError("CALIBRATION_INPUT_INVALID")
    pairs = sorted(zip(confidences, is_correct), key=lambda p: p[0])
    lo, hi = 0, len(pairs) - 1
    best_tau = 1.0
    best_prec = 0.0
    best_cov = 0.0

    while lo <= hi:
        mid = (lo + hi) // 2
        tau = float(pairs[mid][0])
        kept = [ok for c, ok in pairs if c >= tau]
        prec = sum(1 for ok in kept if ok) / max(1, len(kept))
        cov = len(kept) / len(pairs)
        if prec >= min_precision:
            best_tau = tau
            best_prec = prec
            best_cov = cov
            hi = mid - 1
        else:
            lo = mid + 1

    return {
        "threshold": round(best_tau, 6),
        "precision": round(best_prec, 6),
        "coverage": round(best_cov, 6),
        "canonicalAuthority": False,
    }


def adaptive_mlp_backprop_step_v1(
    features_768: np.ndarray,
    labels: Sequence[int],
    num_classes: int = 6,
    epochs: int = 40,
    lr: float = 1e-2,
    use_isoquant_rotation: bool = True,
    seed: int = 7,
) -> dict[str, Any]:
    """Adaptive MLP training loop with explicit `optimizer.zero_grad(set_to_none=True)` and optional IsoQuant4 rotation."""
    torch.manual_seed(seed)
    feats = np.asarray(features_768, dtype=np.float32)
    if use_isoquant_rotation:
        feats = apply_isoquant_rotation_batch_v1(feats, variant="isoquant_fast", seed=0xA71A5)
    x_t = torch.from_numpy(feats)
    y_t = torch.tensor(list(labels), dtype=torch.long)

    model = nn.Sequential(
        nn.Linear(feats.shape[1], 128),
        nn.GELU(),
        nn.Linear(128, num_classes),
    )
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-3)
    loss_fn = nn.CrossEntropyLoss()

    losses = []
    for _ in range(epochs):
        opt.zero_grad(set_to_none=True)
        logits = model(x_t)
        loss = loss_fn(logits, y_t)
        loss.backward()
        opt.step()
        losses.append(float(loss.detach().item()))

    with torch.no_grad():
        preds = torch.argmax(model(x_t), dim=1)
        acc = float((preds == y_t).float().mean().item())
    return {
        "initialLoss": round(losses[0], 6),
        "finalLoss": round(losses[-1], 6),
        "trainAccuracy": round(acc, 6),
        "isoquantRotated": use_isoquant_rotation,
        "canonicalAuthority": False,
    }

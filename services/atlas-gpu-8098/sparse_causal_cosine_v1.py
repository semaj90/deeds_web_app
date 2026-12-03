"""Bounded sparse binary-mask + causal-mask + softmax + feedforward + cosine ranker for :8098.

Supports CuPy GPU execution when available with a deterministic NumPy CPU oracle.
Never mutates canonical stores or adds a SearchRuntime RRF vote.
"""
from __future__ import annotations

import hashlib
import math
from typing import Any, Literal

import numpy as np
try:
    from pydantic import BaseModel, Field
except ImportError:  # Allow pure numerical core import in minimal venvs (e.g. atlas-cutile-cu132)
    BaseModel = object  # type: ignore[misc,assignment]
    def Field(*args: Any, **kwargs: Any) -> Any:  # type: ignore[no-redef]
        return kwargs.get("default", None)

from knn_contract import deterministic_topk_from_scores


class FeedforwardSpecV1(BaseModel):
    w1: list[list[float]] = Field(min_length=1)
    b1: list[float] = Field(min_length=1)
    w2: list[list[float]] = Field(min_length=1)
    b2: list[float] = Field(min_length=1)
    activation: Literal["relu", "gelu"] = "gelu"
    residual: bool = True


class SparseCausalCosineRankRequest(BaseModel):
    features: list[list[float]] = Field(min_length=1, max_length=1024)
    query: list[float] = Field(min_length=1, max_length=4096)
    binaryMask: list[list[int]] = Field(min_length=1, max_length=1024)
    mode: Literal["eligibility_masked", "causal_sequence"] = "eligibility_masked"
    workspaceRevision: str = Field(default="workspace:unpinned", min_length=1)
    representationRevision: str = Field(default="semantic_768:v1", min_length=1)
    expectedMatrixDigest: str | None = None
    candidateOrdinals: list[int] | None = None
    logits: list[list[float]] | None = None
    causalMask: bool | None = None
    temperature: float = Field(default=1.0, gt=0.0)
    limit: int = Field(default=10, ge=1, le=256)
    feedforward: FeedforwardSpecV1 | None = None
    preferGpu: bool = True


def _sha256_array(arr: np.ndarray) -> str:
    return hashlib.sha256(np.ascontiguousarray(arr).tobytes()).hexdigest()


def _gelu_np(x: np.ndarray) -> np.ndarray:
    return 0.5 * x * (1.0 + np.tanh(math.sqrt(2.0 / math.pi) * (x + 0.044715 * (x ** 3))))


def _gelu_xp(xp: Any, x: Any) -> Any:
    return 0.5 * x * (1.0 + xp.tanh(math.sqrt(2.0 / math.pi) * (x + 0.044715 * (x ** 3))))


def _validate_and_prepare(req: SparseCausalCosineRankRequest) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray | None, list[int]]:
    features = np.asarray(req.features, dtype=np.float32)
    if features.ndim != 2 or features.shape[0] == 0 or features.shape[1] == 0:
        raise ValueError("INVALID_FEATURES_MATRIX")
    if not np.all(np.isfinite(features)):
        raise ValueError("NONFINITE_FEATURES")

    n, d = features.shape
    query = np.asarray(req.query, dtype=np.float32)
    if query.ndim != 1 or query.shape[0] != d:
        raise ValueError(f"QUERY_DIMENSION_MISMATCH:expected_{d}_got_{query.shape}")
    if not np.all(np.isfinite(query)) or float(np.linalg.norm(query)) == 0.0:
        raise ValueError("INVALID_QUERY_VECTOR")

    mask = np.asarray(req.binaryMask, dtype=np.int64)
    if mask.shape != (n, n):
        raise ValueError(f"BINARY_MASK_SHAPE_MISMATCH:expected_{(n, n)}_got_{mask.shape}")
    if not np.all((mask == 0) | (mask == 1)):
        raise ValueError("BINARY_MASK_MUST_BE_EXACT_0_OR_1")
    mask_u8 = mask.astype(np.uint8)

    if req.candidateOrdinals is not None:
        if len(req.candidateOrdinals) != n or len(set(req.candidateOrdinals)) != n:
            raise ValueError("INVALID_CANDIDATE_ORDINALS")
        ordinals = [int(v) for v in req.candidateOrdinals]
    else:
        ordinals = list(range(n))

    logits_np: np.ndarray | None = None
    if req.logits is not None:
        logits_np = np.asarray(req.logits, dtype=np.float32)
        if logits_np.shape != (n, n) or not np.all(np.isfinite(logits_np)):
            raise ValueError("INVALID_LOGITS_MATRIX")

    if not math.isfinite(req.temperature) or req.temperature <= 0.0:
        raise ValueError("INVALID_TEMPERATURE")

    matrix_digest = _sha256_array(features)
    if req.expectedMatrixDigest is not None and req.expectedMatrixDigest != matrix_digest:
        raise ValueError(f"MATRIX_DIGEST_MISMATCH:expected_{req.expectedMatrixDigest}_got_{matrix_digest}")

    return features, query, mask_u8, logits_np, ordinals


def _run_pipeline_xp(
    xp: Any,
    features_np: np.ndarray,
    query_np: np.ndarray,
    mask_u8: np.ndarray,
    logits_np: np.ndarray | None,
    req: SparseCausalCosineRankRequest,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    n, d = features_np.shape
    x = xp.asarray(features_np, dtype=xp.float32)
    q = xp.asarray(query_np, dtype=xp.float32)
    mask = xp.asarray(mask_u8, dtype=xp.bool_)

    use_causal = req.causalMask if req.causalMask is not None else (req.mode == "causal_sequence")
    if use_causal:
        causal = xp.tril(xp.ones((n, n), dtype=xp.bool_))
        active_mask = mask & causal
    else:
        active_mask = mask

    if logits_np is None:
        norms = xp.maximum(xp.linalg.norm(x, axis=1, keepdims=True), 1e-12)
        x_norm = x / norms
        raw_logits = x_norm @ x_norm.T
    else:
        raw_logits = xp.asarray(logits_np, dtype=xp.float32)

    scaled = raw_logits / xp.float32(req.temperature)
    neg_inf = xp.float32(-1e30)
    masked_logits = xp.where(active_mask, scaled, neg_inf)

    row_has_active = xp.any(active_mask, axis=1, keepdims=True)
    row_max = xp.where(row_has_active, xp.max(masked_logits, axis=1, keepdims=True), xp.float32(0.0))
    exp_vals = xp.where(active_mask, xp.exp(masked_logits - row_max), xp.float32(0.0))
    denom = xp.sum(exp_vals, axis=1, keepdims=True)
    weights = xp.where(row_has_active & (denom > 0), exp_vals / xp.maximum(denom, 1e-12), xp.float32(0.0))

    agg = weights @ x

    if req.feedforward is not None:
        ff = req.feedforward
        w1 = xp.asarray(np.asarray(ff.w1, dtype=np.float32))
        b1 = xp.asarray(np.asarray(ff.b1, dtype=np.float32))
        w2 = xp.asarray(np.asarray(ff.w2, dtype=np.float32))
        b2 = xp.asarray(np.asarray(ff.b2, dtype=np.float32))
        if w1.shape[0] != d or b1.shape != (w1.shape[1],) or w2.shape != (w1.shape[1], d) or b2.shape != (d,):
            raise ValueError("FEEDFORWARD_SHAPE_MISMATCH")
        hidden = agg @ w1 + b1
        hidden = _gelu_xp(xp, hidden) if ff.activation == "gelu" else xp.maximum(hidden, xp.float32(0.0))
        projected = hidden @ w2 + b2
        out = (agg + projected) if ff.residual else projected
    else:
        out = agg

    out_norms = xp.linalg.norm(out, axis=1)
    q_norm = xp.maximum(xp.linalg.norm(q), 1e-12)
    safe_out_norms = xp.where(out_norms > 0, out_norms, xp.float32(1.0))
    cosines = xp.where(out_norms > 0, (out @ q) / (safe_out_norms * q_norm), xp.float32(0.0))

    if hasattr(weights, "get"):
        return weights.get(), out.get(), cosines.get()
    return np.asarray(weights, dtype=np.float32), np.asarray(out, dtype=np.float32), np.asarray(cosines, dtype=np.float32)


def run_sparse_causal_cosine_rank_v1(
    req: SparseCausalCosineRankRequest,
    *,
    cupy_module: Any = None,
) -> dict[str, Any]:
    features_np, query_np, mask_u8, logits_np, ordinals = _validate_and_prepare(req)

    use_gpu = bool(req.preferGpu and cupy_module is not None)
    if use_gpu:
        try:
            use_gpu = int(cupy_module.cuda.runtime.getDeviceCount()) > 0
        except Exception:
            use_gpu = False

    if use_gpu:
        weights_np, out_np, cosines_np = _run_pipeline_xp(cupy_module, features_np, query_np, mask_u8, logits_np, req)
        backend = "CUPY_SPARSE_CAUSAL_COSINE"
    else:
        weights_np, out_np, cosines_np = _run_pipeline_xp(np, features_np, query_np, mask_u8, logits_np, req)
        backend = "NUMPY_CPU_ORACLE"

    ranked = deterministic_topk_from_scores(cosines_np.tolist(), ordinals, limit=req.limit)
    use_causal = req.causalMask if req.causalMask is not None else (req.mode == "causal_sequence")
    matrix_digest = _sha256_array(features_np)
    rows = [
        {"rank": idx + 1, "candidateOrdinal": int(ordinal), "rowIndex": int(row_idx), "cosineScore": float(score)}
        for idx, (score, ordinal, row_idx) in enumerate(ranked)
    ]
    return {
        "schema": "atlas.sparse-causal-cosine-rank.v1",
        "status": "SPARSE_CAUSAL_COSINE_RANK_PROVEN",
        "executionBackend": backend,
        "mode": req.mode,
        "causalMask": use_causal,
        "workspaceRevision": req.workspaceRevision,
        "representationRevision": req.representationRevision,
        "shape": [int(features_np.shape[0]), int(features_np.shape[1])],
        "dtype": "float32",
        "matrixDigest": matrix_digest,
        "stableTieOrder": "cosine_desc_then_candidate_ordinal_asc",
        "feedforwardApplied": req.feedforward is not None,
        "temperature": float(req.temperature),
        "rowCount": int(features_np.shape[0]),
        "dimension": int(features_np.shape[1]),
        "denseAttentionBytes": int(features_np.shape[0] * features_np.shape[0] * 4),
        "maskChecksum": _sha256_array(mask_u8),
        "weightsChecksum": _sha256_array(weights_np),
        "outputChecksum": _sha256_array(out_np),
        "rows": rows,
        "canonicalAuthority": False,
        "logicalLaneVote": "NONE",
        "writes": {"postgres": False, "qdrant": False, "valkey": False},
    }

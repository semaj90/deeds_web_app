"""Two-stage semantic ranking helpers: 128-d MRL int8 prefilter -> exact 768 rescore, plus
hot/warm/cold residency labels. Pure numpy, no I/O, no writes. NOT a retrieval vote or identity
owner: SearchRuntime owns fusion; TurboVec :8791 already serves the 128-d lane as a challenger.
Residency tiers inform prefetch only and never change final ranking.
"""
from __future__ import annotations

import numpy as np

from atlas_compute.width_param_latent_autoencoder_v1 import dequantize_int8, mrl_prefix, quantize_int8

TIERS = ("HOT", "WARM", "COLD")


def build_prefilter_index(vectors_768: np.ndarray) -> dict:
    """128-d MRL prefix, L2-renormalized, int8. Row order == candidate ordinal order."""
    codes, scales = quantize_int8(mrl_prefix(vectors_768, 128))
    return {"codes": codes, "scales": scales, "rows": int(codes.shape[0]), "dim": 128}


def _stable_topk(scores: np.ndarray, k: int) -> np.ndarray:
    ordinals = np.arange(scores.shape[0])
    return np.lexsort((ordinals, -scores))[:k]  # ties break by ascending ordinal


def two_stage_rank(query_768: np.ndarray, index: dict, exact_768: np.ndarray, *,
                   k_prefilter: int = 200, k: int = 10) -> dict:
    """Stage 1: 128-d int8 scores pick k_prefilter candidates. Stage 2: exact cosine on 768
    over only those candidates. Returns ordinals, exact scores, and the prefilter pool."""
    if not (1 <= k <= k_prefilter):
        raise ValueError("INVALID_K")
    q = np.asarray(query_768, dtype=np.float32).reshape(1, -1)
    if q.shape[1] != 768 or exact_768.shape[0] != index["rows"] or exact_768.shape[1] != 768:
        raise ValueError("SHAPE_MISMATCH")
    q128 = mrl_prefix(q, 128)[0]
    approx = dequantize_int8(index["codes"], index["scales"]) @ q128
    pool = _stable_topk(approx, min(k_prefilter, approx.shape[0]))
    qn = q[0] / max(float(np.linalg.norm(q[0])), 1e-12)
    cand = exact_768[pool]
    cand = cand / np.maximum(np.linalg.norm(cand, axis=1, keepdims=True), 1e-12)
    exact = cand @ qn
    order = _stable_topk(exact, k)
    return {"ordinals": pool[order].tolist(), "scores": exact[order].tolist(),
            "prefilterPool": pool.tolist(), "stage": "128_int8_prefilter_then_768_exact"}


def assign_residency_tiers(prefilter_scores: np.ndarray, hot: int = 50, warm: int = 500) -> np.ndarray:
    """Per-query relevance rank -> HOT (top `hot`), WARM (next up to `warm`), COLD (rest).
    Prefetch/residency hint only; never an input to final ranking or identity."""
    if hot < 1 or warm < hot:
        raise ValueError("INVALID_TIER_BOUNDS")
    order = _stable_topk(np.asarray(prefilter_scores, dtype=np.float32), len(prefilter_scores))
    tiers = np.full(len(prefilter_scores), "COLD", dtype="<U4")
    tiers[order[:hot]] = "HOT"
    tiers[order[hot:warm]] = "WARM"
    return tiers

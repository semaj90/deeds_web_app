"""Agent B: Spectral numerical convergence for task evidence chains.

Compares:
  1. Uncentered cosine Gram matrix  G = X @ X.T
  2. Centered PCA                   Gc = Xc @ Xc.T
  3. Sparse k-NN normalized graph Laplacian  L_sym = I - D^{-1/2} W D^{-1/2}

Checks symmetry, finite values, unit diagonal (Gram), eigenvector orthogonality,
eigenvalue gaps, and deterministic sign alignment. Pure CPU, read-only.
Never modifies production ranking order.
"""
from __future__ import annotations

import numpy as np


def _normalize_rows_f64(embeddings: np.ndarray) -> np.ndarray:
    x = np.asarray(embeddings, dtype=np.float64)
    if x.ndim != 2 or not np.isfinite(x).all():
        raise ValueError("EMBEDDINGS_MUST_BE_FINITE_2D")
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    if bool((norms <= 1e-12).any()):
        raise ValueError("ZERO_NORM_EMBEDDING")
    return x / norms


def _deterministic_sign_align(vectors: np.ndarray) -> np.ndarray:
    """Align each eigenvector column so its largest-magnitude entry is positive."""
    aligned = vectors.copy()
    for col in range(aligned.shape[1]):
        idx = int(np.argmax(np.abs(aligned[:, col])))
        if aligned[idx, col] < 0.0:
            aligned[:, col] = -aligned[:, col]
    return aligned


def compute_spectral_comparison_v1(
    embeddings: np.ndarray,
    *,
    knn_k: int = 5,
) -> dict[str, object]:
    x = _normalize_rows_f64(embeddings)
    n = x.shape[0]
    if n < 3:
        raise ValueError("NEED_AT_LEAST_3_EMBEDDINGS")

    # 1. Uncentered cosine Gram matrix
    g = x @ x.T
    g_sym_err = float(np.max(np.abs(g - g.T)))
    g_diag_err = float(np.max(np.abs(np.diag(g) - 1.0)))
    ev_g, vec_g = np.linalg.eigh(g)
    ord_g = np.argsort(ev_g)[::-1]
    ev_g = np.maximum(ev_g[ord_g], 0.0)
    vec_g = _deterministic_sign_align(vec_g[:, ord_g])
    g_ortho_err = float(np.linalg.norm(vec_g.T @ vec_g - np.eye(n), ord="fro"))
    g_trace = max(float(ev_g.sum()), 1e-12)

    # 2. Centered PCA
    xc = x - x.mean(axis=0, keepdims=True)
    gc = xc @ xc.T
    gc_sym_err = float(np.max(np.abs(gc - gc.T)))
    ev_c, vec_c = np.linalg.eigh(gc)
    ord_c = np.argsort(ev_c)[::-1]
    ev_c = np.maximum(ev_c[ord_c], 0.0)
    vec_c = _deterministic_sign_align(vec_c[:, ord_c])
    gc_ortho_err = float(np.linalg.norm(vec_c.T @ vec_c - np.eye(n), ord="fro"))
    gc_trace = max(float(ev_c.sum()), 1e-12)
    pca_coords = vec_c[:, :2] * np.sqrt(ev_c[:2])

    # 3. Sparse symmetric k-NN normalized graph Laplacian
    k = max(1, min(int(knn_k), n - 1))
    w = np.zeros((n, n), dtype=np.float64)
    for i in range(n):
        row = g[i].copy()
        row[i] = -np.inf
        nbrs = np.argpartition(-row, k)[:k]
        for j in nbrs:
            wt = max(0.0, float(g[i, j]))
            if wt > w[i, j]:
                w[i, j] = wt
                w[j, i] = wt
    deg = w.sum(axis=1)
    inv_sqrt = np.where(deg > 1e-12, 1.0 / np.sqrt(np.maximum(deg, 1e-12)), 0.0)
    l_sym = np.eye(n) - (inv_sqrt[:, None] * w * inv_sqrt[None, :])
    l_sym = 0.5 * (l_sym + l_sym.T)
    ev_l, vec_l = np.linalg.eigh(l_sym)
    ord_l = np.argsort(ev_l)
    ev_l = np.maximum(ev_l[ord_l], 0.0)
    vec_l = _deterministic_sign_align(vec_l[:, ord_l])
    # Skip trivial constant eigenvector 0; use Fiedler vectors (1, 2)
    lap_coords = vec_l[:, 1:3]

    return {
        "n": n,
        "uncenteredGram": {
            "top4Eigenvalues": [round(float(v), 6) for v in ev_g[:4]],
            "top1EnergyShare": round(float(ev_g[0] / g_trace), 6),
            "top2EnergyShare": round(float((ev_g[0] + ev_g[1]) / g_trace), 6),
            "symmetryMaxErr": g_sym_err,
            "unitDiagMaxErr": g_diag_err,
            "orthogonalityFrobErr": g_ortho_err,
        },
        "centeredPca": {
            "top4Eigenvalues": [round(float(v), 6) for v in ev_c[:4]],
            "top1VarianceShare": round(float(ev_c[0] / gc_trace), 6),
            "top2VarianceShare": round(float((ev_c[0] + ev_c[1]) / gc_trace), 6),
            "eigenGap12": round(float(ev_c[0] - ev_c[1]), 6),
            "symmetryMaxErr": gc_sym_err,
            "orthogonalityFrobErr": gc_ortho_err,
            "coords2d": [[round(float(r[0]), 6), round(float(r[1]), 6)] for r in pca_coords],
        },
        "normalizedLaplacian": {
            "knnK": k,
            "smallest4Eigenvalues": [round(float(v), 6) for v in ev_l[:4]],
            "fiedlerGap": round(float(ev_l[1] - ev_l[0]), 6),
            "coords2d": [[round(float(r[0]), 6), round(float(r[1]), 6)] for r in lap_coords],
        },
        "canonicalAuthority": False,
        "rankingScoreOverride": False,
    }

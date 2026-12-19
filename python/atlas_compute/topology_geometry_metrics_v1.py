"""Bounded geometry diagnostics for frozen topology projections."""
import numpy as np
from sklearn.manifold import trustworthiness
from sklearn.metrics import pairwise_distances
from scipy.linalg import orthogonal_procrustes, subspace_angles


def geometry_metrics_v1(source, projected, *, k=10):
    x, z = np.asarray(source, dtype=float), np.asarray(projected, dtype=float)
    if (x.ndim != 2 or z.ndim != 2 or len(x) != len(z) or not 2 <= k < len(x) / 2
            or len(x) > 1024 or not np.isfinite(x).all() or not np.isfinite(z).all()):
        raise ValueError("TOPOLOGY_METRIC_SCOPE_INVALID")
    # Bounded evaluation only; never use this pairwise matrix on the corpus.
    dx, dz = pairwise_distances(x), pairwise_distances(z)
    np.fill_diagonal(dx, np.inf)
    np.fill_diagonal(dz, np.inf)
    nx = np.argsort(dx, axis=1, kind="stable")[:, :k]
    nz = np.argsort(dz, axis=1, kind="stable")[:, :k]
    recall = np.mean([len(set(a) & set(b)) / k for a, b in zip(nx, nz)])
    # Scale-invariant normalized stress on the upper triangle.
    a, b = np.triu_indices(len(x), 1)
    u, v = dx[a, b], dz[a, b]
    scale = float(u @ v / max(float(v @ v), 1e-12))
    stress = float(np.sqrt(np.sum((u - scale * v) ** 2) / max(float(u @ u), 1e-12)))
    return {"recallAtK": float(recall), "trustworthiness": float(trustworthiness(x, z, n_neighbors=k)),
            "continuity": float(trustworthiness(z, x, n_neighbors=k)), "normalizedStress": stress}


def compare_subspaces_v1(reference, other):
    a, b = np.asarray(reference), np.asarray(other)
    if a.shape != b.shape or a.ndim != 2 or not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError("TOPOLOGY_SUBSPACE_SHAPE_INVALID")
    rotation, _ = orthogonal_procrustes(b, a)
    return {"maxPrincipalAngle": float(np.max(subspace_angles(a, b))),
            "procrustesResidual": float(np.linalg.norm(b @ rotation - a))}

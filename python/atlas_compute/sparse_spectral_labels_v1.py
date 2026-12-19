"""Bounded CPU sparse spectral label proposals over a supplied frozen graph."""
from __future__ import annotations

import hashlib
import json

import numpy as np
from scipy import sparse
from scipy.sparse.linalg import cg, eigsh


def solve_sparse_spectral_labels_v1(adjacency, known_labels, *, ordinal_checksum: str,
                                    graph_revision: str, alpha: float = 0.85,
                                    tolerance: float = 1e-8, max_iterations: int = 500):
    """Solve normalized label propagation without allocating a dense node-pair matrix.

    Results in components without labeled seeds remain unavailable.
    """
    if not sparse.issparse(adjacency):
        raise ValueError("SPARSE_ADJACENCY_REQUIRED")
    if not ordinal_checksum or not graph_revision or not 0 < alpha < 1 or tolerance <= 0 or max_iterations < 1:
        raise ValueError("SPECTRAL_CONFIG_INVALID")
    a = adjacency.astype(np.float64).tocsr(copy=True)
    a.sum_duplicates()
    a.eliminate_zeros()
    n = a.shape[0]
    labels = np.asarray(known_labels)
    if a.shape != (n, n) or n < 2 or labels.shape != (n,) or labels.dtype.kind not in "iu" or np.any(labels < -1):
        raise ValueError("SPECTRAL_SHAPE_INVALID")
    if not np.isfinite(a.data).all() or np.any(a.data < 0) or np.any(a.diagonal() != 0):
        raise ValueError("SPECTRAL_WEIGHTS_INVALID")
    delta = a - a.T
    if delta.nnz and np.max(np.abs(delta.data)) > 1e-12:
        raise ValueError("SPECTRAL_SYMMETRY_REQUIRED")
    classes = np.unique(labels[labels >= 0])
    if not len(classes):
        raise ValueError("NO_LABELED_SEED_NODES")
    degree = np.asarray(a.sum(axis=1)).ravel()
    inv = np.zeros(n)
    inv[degree > 0] = 1 / np.sqrt(degree[degree > 0])
    s = sparse.diags(inv) @ a @ sparse.diags(inv)
    system = sparse.eye(n, format="csr") - alpha * s
    y = (labels[:, None] == classes[None, :]).astype(np.float64)
    rhs = (1 - alpha) * y
    solutions = []
    for col in range(len(classes)):
        x, info = cg(system, rhs[:, col], rtol=tolerance, atol=0, maxiter=max_iterations)
        if info != 0 or not np.isfinite(x).all():
            raise ValueError("SPECTRAL_SOLVER_NOT_CONVERGED")
        solutions.append(x)
    raw_scores = np.column_stack(solutions)
    residual = float(np.linalg.norm(system @ raw_scores - rhs))
    scores = np.maximum(raw_scores, 0)
    mass = scores.sum(axis=1)
    available = mass > tolerance
    probabilities = np.zeros_like(scores)
    probabilities[available] = scores[available] / mass[available, None]
    digest = hashlib.sha256()
    digest.update(json.dumps([ordinal_checksum, graph_revision, alpha, tolerance, classes.tolist()],
                             separators=(",", ":")).encode())
    for arr, dtype in ((a.indptr, "<i8"), (a.indices, "<i8"), (a.data, "<f8"),
                       (labels, "<i8"), (probabilities, "<f8")):
        digest.update(np.asarray(arr, dtype=dtype).tobytes())
    return {"schema": "atlas.sparse-spectral-label-proposal.v1", "classes": classes,
            "probabilities": probabilities, "available": available, "residual": residual,
            "ordinalChecksum": ordinal_checksum, "graphRevision": graph_revision,
            "checksum": digest.hexdigest(), "canonicalAuthority": False}


def cluster_sparse_spectral_v1(adjacency, *, cluster_count: int, dimensions: int,
                               ordinal_checksum: str, graph_revision: str, seed: int = 42):
    """CPU spectral clustering challenger on a sparse, connected frozen graph."""
    from scipy.sparse.csgraph import connected_components
    from sklearn.cluster import KMeans

    if not sparse.issparse(adjacency) or not ordinal_checksum or not graph_revision:
        raise ValueError("SPECTRAL_IDENTITY_OR_SPARSE_GRAPH_REQUIRED")
    a = adjacency.astype(np.float64).tocsr(copy=True)
    a.sum_duplicates()
    a.eliminate_zeros()
    n = a.shape[0]
    if a.shape != (n, n) or not 2 <= cluster_count <= n or not 1 <= dimensions < n:
        raise ValueError("SPECTRAL_CLUSTER_SHAPE_INVALID")
    diff = a - a.T
    if (not np.isfinite(a.data).all() or np.any(a.data < 0) or np.any(a.diagonal() != 0)
            or (diff.nnz and np.max(np.abs(diff.data)) > 1e-12)):
        raise ValueError("SPECTRAL_CLUSTER_WEIGHTS_INVALID")
    if connected_components(a, directed=False, return_labels=False) != 1:
        raise ValueError("SPECTRAL_CLUSTER_CONNECTED_COMPONENT_REQUIRED")
    degree = np.asarray(a.sum(axis=1)).ravel()
    if np.any(degree <= 0):
        raise ValueError("SPECTRAL_CLUSTER_ISOLATED_NODE")
    inv = sparse.diags(1 / np.sqrt(degree))
    laplacian = sparse.eye(n, format="csr") - inv @ a @ inv
    # Drop the constant-mode eigenvector. The solver uses a fixed initial vector.
    if dimensions + 1 >= n:
        raise ValueError("SPECTRAL_CLUSTER_DIMENSIONS_TOO_LARGE")
    values, vectors = eigsh(laplacian, k=dimensions + 1, which="SM",
                             v0=np.random.default_rng(seed).normal(size=n), tol=1e-9)
    order = np.argsort(values)
    values, vectors = values[order], vectors[:, order]
    residual = float(np.linalg.norm(laplacian @ vectors - vectors * values))
    coordinates = vectors[:, 1:]
    norms = np.linalg.norm(coordinates, axis=1, keepdims=True)
    normalized = np.divide(coordinates, norms, out=np.zeros_like(coordinates), where=norms > 1e-12)
    assignments = KMeans(n_clusters=cluster_count, random_state=seed, n_init=10).fit_predict(normalized)
    return {"schema": "atlas.sparse-spectral-cluster-proposal.v1", "assignments": assignments,
            "eigenvalues": values, "coordinates": coordinates, "eigenResidual": residual,
            "ordinalChecksum": ordinal_checksum, "graphRevision": graph_revision,
            "canonicalAuthority": False}

"""Bounded CPU spectral partition reference for cuGraph parity.

This is a numerical reference only.  It never writes graph state and does not
assign semantic meaning to backend cluster labels.
"""

from __future__ import annotations

from hashlib import sha256
import json
from typing import Sequence

import numpy as np

from .spectral import symmetric_eigenspace


def hypergraph_operators_reference(
    incidence: np.ndarray, weights: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Bounded FP64 oracle for H[node, edge], preserving n-ary membership.

    Isolated vertices retain their own mass in P and have zero Laplacian.
    This dense reference is intended for parity tests, not corpus execution.
    """
    h = np.asarray(incidence, dtype=np.float64)
    w = np.asarray(weights, dtype=np.float64)
    if h.ndim != 2 or w.ndim != 1 or h.shape[1] != len(w):
        raise ValueError("HYPERGRAPH_SHAPE_INVALID")
    if h.shape[0] > 2048 or h.size > 4_194_304:
        raise ValueError("HYPERGRAPH_REFERENCE_BUDGET_EXCEEDED")
    if not np.isfinite(h).all() or not np.isin(h, [0, 1]).all():
        raise ValueError("HYPERGRAPH_INCIDENCE_NOT_BINARY")
    if not np.isfinite(w).all() or np.any(w <= 0):
        raise ValueError("HYPERGRAPH_WEIGHT_INVALID")
    edge_degree = h.sum(axis=0)
    if np.any(edge_degree == 0):
        raise ValueError("HYPERGRAPH_EMPTY_EDGE")
    degree = h @ w
    active = degree > 0
    inv = np.zeros_like(degree)
    inv[active] = 1.0 / degree[active]
    inv_sqrt = np.sqrt(inv)
    affinity = (h * (w / edge_degree)[None, :]) @ h.T
    transition = inv[:, None] * affinity
    transition[~active, ~active] = 1.0
    laplacian = np.diag(active.astype(np.float64)) - (
        inv_sqrt[:, None] * affinity * inv_sqrt[None, :]
    )
    return transition, laplacian, active


def hypergraph_propagate_sparse(
    incidence: object, weights: np.ndarray, features: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Apply Dv^-1 H W De^-1 H^T without constructing a node-pair matrix."""
    from scipy import sparse

    if not sparse.issparse(incidence):
        raise ValueError("HYPERGRAPH_SPARSE_REQUIRED")
    h = incidence.astype(np.float64).tocsr(copy=True)
    h.sum_duplicates()
    h.eliminate_zeros()
    w = np.asarray(weights, dtype=np.float64)
    x = np.asarray(features, dtype=np.float64)
    if w.ndim != 1 or h.shape[1] != len(w) or x.ndim != 2 or x.shape[0] != h.shape[0]:
        raise ValueError("HYPERGRAPH_SHAPE_INVALID")
    if not np.isfinite(h.data).all() or np.any(h.data != 1):
        raise ValueError("HYPERGRAPH_INCIDENCE_NOT_BINARY")
    if not np.isfinite(w).all() or np.any(w <= 0) or not np.isfinite(x).all():
        raise ValueError("HYPERGRAPH_WEIGHT_OR_FEATURE_INVALID")
    edge_degree = np.asarray(h.sum(axis=0)).ravel()
    if np.any(edge_degree == 0):
        raise ValueError("HYPERGRAPH_EMPTY_EDGE")
    degree = np.asarray(h @ w).ravel()
    active = degree > 0
    result = np.asarray(h @ ((w / edge_degree)[:, None] * (h.T @ x)))
    result[active] /= degree[active, None]
    result[~active] = x[~active]
    return result, active


def hypergraph_spectral_sparse_v1(incidence, weights, *, dimensions=4, tolerance=1e-8,
                                 isolated_policy="reject"):
    """Bounded normalized hypergraph eigenspace using sparse matvecs."""
    from scipy import sparse
    from scipy.sparse.csgraph import connected_components
    from scipy.sparse.linalg import LinearOperator, eigsh

    if (not sparse.issparse(incidence) or type(dimensions) is not int or not 1 <= dimensions <= 32
            or isolated_policy not in ("reject", "exclude")
            or not np.isfinite(tolerance) or tolerance <= 0):
        raise ValueError("HYPERGRAPH_SPECTRAL_SCOPE_INVALID")
    h = incidence.astype(np.float64).tocsr(copy=True)
    h.sum_duplicates()
    h.eliminate_zeros()
    n, e = h.shape
    if n > 100_000 or e > 100_000 or h.nnz > 1_000_000 or n <= dimensions:
        raise ValueError("HYPERGRAPH_SPECTRAL_BUDGET_INVALID")
    w = np.asarray(weights, dtype=np.float64)
    if (w.shape != (e,) or not np.isfinite(w).all() or np.any(w <= 0)
            or not np.isfinite(h.data).all() or np.any(h.data != 1)):
        raise ValueError("HYPERGRAPH_SPECTRAL_INPUT_INVALID")
    de = np.asarray(h.sum(axis=0)).ravel()
    dv = np.asarray(h @ w).ravel()
    if np.any(de <= 0):
        raise ValueError("HYPERGRAPH_SPECTRAL_ISOLATED_OR_EMPTY")
    active = dv > 0
    if not active.all():
        if isolated_policy == "reject" or not active.any():
            raise ValueError("HYPERGRAPH_SPECTRAL_ISOLATED_OR_EMPTY")
        # Isolates have zero Laplacian and no informative nonzero modes.
        # Solve on the active subspace and restore the original node order.
        result = hypergraph_spectral_sparse_v1(h[active], w, dimensions=dimensions,
                                              tolerance=tolerance, isolated_policy="reject")
        vectors = np.zeros((n, dimensions), dtype=np.float64)
        vectors[active] = result["vectors"]
        return {**result, "vectors": vectors, "active": active,
                "isolatedCount": int((~active).sum()), "isolatedPolicy": "exclude"}
    # Bipartite connectivity avoids expanding each hyperedge into a clique.
    bipartite = sparse.bmat([[None, h], [h.T, None]], format="csr")
    components, labels = connected_components(bipartite, directed=False)
    components = len(set(labels[:n]))
    if n - components < dimensions:
        raise ValueError("HYPERGRAPH_SPECTRAL_INSUFFICIENT_NONZERO_MODES")
    k = dimensions + components + 1
    inv = 1 / np.sqrt(dv)

    def matvec(x):
        scaled = inv * np.asarray(x).reshape(n)
        return np.asarray(x).reshape(n) - inv * (h @ ((w / de) * (h.T @ scaled)))

    if k >= n:
        # ARPACK requires k < n. Only small bounded graphs may use the
        # complete eigensystem to recover the final nonzero modes.
        if n > 256:
            raise ValueError("HYPERGRAPH_SPECTRAL_DENSE_BUDGET_EXCEEDED")
        matrix = np.column_stack([matvec(col) for col in np.eye(n)])
        values, vectors = np.linalg.eigh(matrix)
    else:
        operator = LinearOperator((n, n), matvec=matvec, dtype=np.float64)
        values, vectors = eigsh(operator, k=k, which="SA", tol=tolerance,
                                v0=np.linspace(1.0, 2.0, n))
    order = np.argsort(values)
    values, vectors = values[order], vectors[:, order]
    selected = np.flatnonzero(values > max(tolerance * 10, 1e-9))[:dimensions]
    if len(selected) != dimensions:
        raise ValueError("HYPERGRAPH_SPECTRAL_NONZERO_MODES_MISSING")
    v, lam = vectors[:, selected], values[selected]
    next_index = int(selected[-1]) + 1
    gap = float(values[next_index] - lam[-1]) if next_index < len(values) else None
    residual = float(np.linalg.norm(np.column_stack([matvec(v[:, i]) for i in range(dimensions)]) - v * lam))
    boundary_status = ("BOUNDARY_UNAVAILABLE" if gap is None else
                       "DEGENERATE_BOUNDARY" if gap <= tolerance else "SEPARATED_BOUNDARY")
    return {"eigenvalues": lam, "vectors": v, "components": components, "boundaryGap": gap,
            "boundaryStatus": boundary_status, "boundaryTolerance": tolerance,
            "active": active, "isolatedCount": 0, "isolatedPolicy": isolated_policy,
            "residualFrobenius": residual, "orthogonalityError": float(np.linalg.norm(v.T @ v - np.eye(dimensions))),
            "canonicalAuthority": False}


def hypergraph_personalized_pagerank_sparse(
    incidence: object, weights: np.ndarray, seed_ordinals: Sequence[int], *,
    alpha: float = 0.15, tolerance: float = 1e-6, max_iterations: int = 50,
) -> dict[str, object]:
    """Rank a frozen incidence snapshot without constructing node-pair adjacency.

    Alpha is teleport probability. Isolated nodes retain mass under the
    transition. Callers must separately qualify identities, roles and weights.
    """
    from scipy import sparse

    if not sparse.issparse(incidence) or incidence.shape[0] > 1_000_000 or incidence.nnz > 10_000_000:
        raise ValueError("HYPERGRAPH_SPARSE_BUDGET_INVALID")
    if not 0 < alpha <= 1 or not np.isfinite(tolerance) or tolerance <= 0 or not 1 <= max_iterations <= 1000:
        raise ValueError("HYPERGRAPH_PPR_PARAMETERS_INVALID")
    n = incidence.shape[0]
    seeds = list(seed_ordinals)
    if not seeds or len(set(seeds)) != len(seeds) or any(
        isinstance(i, bool) or not isinstance(i, (int, np.integer)) or not 0 <= i < n for i in seeds
    ):
        raise ValueError("HYPERGRAPH_PPR_SEEDS_INVALID")
    # Reuse the sparse operator's binary membership and weight validation.
    hypergraph_propagate_sparse(incidence, weights, np.zeros((n, 1), dtype=np.float64))
    h = incidence.astype(np.float64).tocsr(copy=True)
    h.sum_duplicates()
    h.eliminate_zeros()
    w = np.asarray(weights, dtype=np.float64)
    edge_degree = np.asarray(h.sum(axis=0)).ravel()
    degree = np.asarray(h @ w).ravel()
    active = degree > 0
    seed = np.zeros(n, dtype=np.float64)
    seed[seeds] = 1.0 / len(seeds)
    scores = seed.copy()
    residual = float("inf")
    for iteration in range(1, max_iterations + 1):
        scaled = np.zeros(n, dtype=np.float64)
        scaled[active] = scores[active] / degree[active]
        propagated = np.asarray(h @ ((w / edge_degree) * (h.T @ scaled))).ravel()
        propagated[~active] = scores[~active]
        updated = alpha * seed + (1 - alpha) * propagated
        residual = float(np.abs(updated - scores).sum())
        scores = updated
        if residual < tolerance:
            break
    return {"scores": scores, "active": active, "iterations": iteration,
            "residualL1": residual, "converged": residual < tolerance,
            "canonicalAuthority": False}


def hypergraph_role_personalized_pagerank_sparse_v1(role_incidence, weights, seed_ordinals, *,
                                                    transitions, alpha=0.15, tolerance=1e-6,
                                                    max_iterations=50):
    """Directed role-pair propagation through facts, without materializing a clique.

    Each permitted (from-role, to-role) fact traversal receives the fact weight;
    its destination mass is shared uniformly among members of the target role.
    A node without permitted exits retains its mass.
    """
    from scipy import sparse
    if not isinstance(role_incidence, dict) or not role_incidence:
        raise ValueError("HYPERGRAPH_ROLE_INCIDENCE_INVALID")
    if not isinstance(transitions, (list, tuple)) or not transitions or any(
        not isinstance(pair, (list, tuple)) or len(pair) != 2
        or any(not isinstance(role, str) or role not in role_incidence for role in pair)
        for pair in transitions
    ) or len({tuple(pair) for pair in transitions}) != len(transitions):
        raise ValueError("HYPERGRAPH_ROLE_TRANSITIONS_INVALID")
    matrices = {}
    shape = None
    for role, matrix in role_incidence.items():
        if not sparse.issparse(matrix) or (shape is not None and matrix.shape != shape):
            raise ValueError("HYPERGRAPH_ROLE_INCIDENCE_INVALID")
        shape = matrix.shape
        h = matrix.astype(np.float64).tocsr(copy=True)
        h.sum_duplicates()
        h.eliminate_zeros()
        if np.any(h.data != 1):
            raise ValueError("HYPERGRAPH_ROLE_INCIDENCE_INVALID")
        matrices[role] = h
    n, facts = shape
    w = np.asarray(weights, dtype=np.float64)
    if (n > 1_000_000 or sum(h.nnz for h in matrices.values()) > 10_000_000
            or w.shape != (facts,) or not np.isfinite(w).all() or np.any(w <= 0)):
        raise ValueError("HYPERGRAPH_ROLE_WEIGHTS_INVALID")
    seeds = list(seed_ordinals)
    if not seeds or len(set(seeds)) != len(seeds) or any(
        isinstance(i, bool) or not isinstance(i, (int, np.integer)) or not 0 <= i < n for i in seeds
    ) or not 0 < alpha <= 1 or not np.isfinite(tolerance) or tolerance <= 0 or not 1 <= max_iterations <= 1000:
        raise ValueError("HYPERGRAPH_ROLE_PPR_PARAMETERS_INVALID")
    exits = np.zeros(n)
    operators = []
    for source, target in transitions:
        a, b = matrices[source], matrices[target]
        counts = np.asarray(b.sum(axis=0)).ravel()
        active_weights = np.where(counts > 0, w, 0.0)
        exits += np.asarray(a @ active_weights).ravel()
        operators.append((a, b, np.divide(active_weights, counts, out=np.zeros_like(w), where=counts > 0)))
    seed = np.zeros(n)
    seed[seeds] = 1 / len(seeds)
    scores = seed.copy()
    active = exits > 0
    residual = float("inf")
    for iteration in range(1, max_iterations + 1):
        scaled = np.divide(scores, exits, out=np.zeros(n), where=active)
        propagated = np.zeros(n)
        for a, b, factor in operators:
            propagated += np.asarray(b @ (factor * np.asarray(a.T @ scaled).ravel())).ravel()
        propagated[~active] += scores[~active]
        updated = alpha * seed + (1 - alpha) * propagated
        residual = float(np.abs(updated - scores).sum())
        scores = updated
        if residual < tolerance:
            break
    return {"scores": scores, "active": active, "iterations": iteration, "residualL1": residual,
            "converged": residual < tolerance, "canonicalAuthority": False}


def normalized_laplacian(
    vertex_count: int,
    edges: Sequence[tuple[int, int, float]],
) -> np.ndarray:
    if vertex_count < 2:
        raise ValueError("vertex_count must be >= 2")
    adjacency = np.zeros((vertex_count, vertex_count), dtype=np.float64)
    for source, target, weight in edges:
        source, target, weight = int(source), int(target), float(weight)
        if source == target or not (0 <= source < vertex_count and 0 <= target < vertex_count):
            raise ValueError("spectral edges must be bounded non-self edges")
        if not np.isfinite(weight) or weight <= 0:
            raise ValueError("spectral edge weights must be finite and positive")
        adjacency[source, target] += weight
        adjacency[target, source] += weight
    degree = adjacency.sum(axis=1)
    if np.any(degree <= 0):
        raise ValueError("spectral reference requires every vertex to have degree")
    inv_sqrt = 1.0 / np.sqrt(degree)
    return np.eye(vertex_count) - (inv_sqrt[:, None] * adjacency * inv_sqrt[None, :])


def modularity_matrix(
    vertex_count: int,
    edges: Sequence[tuple[int, int, float]],
) -> np.ndarray:
    """Return the weighted Newman-Girvan modularity operator."""
    adjacency = np.zeros((vertex_count, vertex_count), dtype=np.float64)
    for source, target, weight in edges:
        source, target, weight = int(source), int(target), float(weight)
        if source == target or not (0 <= source < vertex_count and 0 <= target < vertex_count):
            raise ValueError("modularity edges must be bounded non-self edges")
        if not np.isfinite(weight) or weight <= 0:
            raise ValueError("modularity edge weights must be finite and positive")
        adjacency[source, target] += weight
        adjacency[target, source] += weight
    degrees = adjacency.sum(axis=1)
    total = float(degrees.sum())
    if total <= 0:
        raise ValueError("modularity reference requires positive edge mass")
    return adjacency - np.outer(degrees, degrees) / total


def _kmeans(points: np.ndarray, cluster_count: int, iterations: int) -> np.ndarray:
    # Deterministic farthest-point initialization; no random state is hidden.
    centers = [0]
    while len(centers) < cluster_count:
        distances = np.min(
            ((points[:, None, :] - points[np.asarray(centers)][None, :, :]) ** 2).sum(axis=2), axis=1
        )
        distances[np.asarray(centers)] = -1.0
        centers.append(int(np.argmax(distances)))
    centroids = points[np.asarray(centers)].copy()
    labels = np.zeros(points.shape[0], dtype=np.int64)
    for _ in range(iterations):
        distances = ((points[:, None, :] - centroids[None, :, :]) ** 2).sum(axis=2)
        next_labels = np.argmin(distances, axis=1)
        if np.array_equal(labels, next_labels):
            break
        labels = next_labels
        for cluster in range(cluster_count):
            members = points[labels == cluster]
            if len(members):
                centroids[cluster] = members.mean(axis=0)
    return labels


def spectral_partition(
    vertex_count: int,
    edges: Sequence[tuple[int, int, float]],
    *,
    cluster_count: int,
    num_eigenvectors: int,
    kmeans_iterations: int = 100,
    operator: str = "normalized_laplacian",
) -> dict[str, object]:
    if not 2 <= cluster_count <= vertex_count:
        raise ValueError("cluster_count out of range")
    if not 1 <= num_eigenvectors <= cluster_count:
        raise ValueError("num_eigenvectors out of range")
    if operator == "normalized_laplacian":
        matrix = normalized_laplacian(vertex_count, edges)
        largest = False
    elif operator == "modularity":
        matrix = modularity_matrix(vertex_count, edges)
        largest = True
    else:
        raise ValueError("operator must be normalized_laplacian or modularity")
    vectors, eigenspace = symmetric_eigenspace(
        matrix, component_count=num_eigenvectors, largest=largest
    )
    row_norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    embedded = vectors / np.maximum(row_norms, 1e-15)
    labels = _kmeans(embedded, cluster_count, kmeans_iterations)
    assignments = [{"vertex": i, "cluster": int(label)} for i, label in enumerate(labels)]
    checksum = sha256(json.dumps(assignments, separators=(",", ":")).encode()).hexdigest()
    return {
        "schema": "atlas.cpu-spectral-partition-reference.v1",
        "assignments": assignments,
        "assignment_checksum": checksum,
        "eigenspace": eigenspace.to_dict(),
        "operator": operator,
        "canonical_authority": False,
        "promotion_eligible": False,
    }


def adjusted_rand_index(labels_a: Sequence[int], labels_b: Sequence[int]) -> float:
    a, b = np.asarray(labels_a), np.asarray(labels_b)
    if a.shape != b.shape:
        raise ValueError("ARI label shape mismatch")
    if a.size < 2:
        return 1.0
    _, ai = np.unique(a, return_inverse=True)
    _, bi = np.unique(b, return_inverse=True)
    table = np.zeros((ai.max() + 1, bi.max() + 1), dtype=np.int64)
    np.add.at(table, (ai, bi), 1)
    comb = lambda values: np.sum(values * (values - 1) / 2.0)
    total = a.size * (a.size - 1) / 2.0
    expected = comb(table.sum(axis=1)) * comb(table.sum(axis=0)) / total
    maximum = 0.5 * (comb(table.sum(axis=1)) + comb(table.sum(axis=0)))
    observed = comb(table)
    return 1.0 if maximum == expected else float((observed - expected) / (maximum - expected))

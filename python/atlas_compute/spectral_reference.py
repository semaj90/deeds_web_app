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

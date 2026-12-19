import numpy as np
import pytest
from scipy import sparse

from atlas_compute.spectral_reference import (
    hypergraph_operators_reference, hypergraph_propagate_sparse, hypergraph_personalized_pagerank_sparse,
)


def test_weighted_nary_operator_matches_sparse_with_isolated_vertex():
    h = np.array([[1, 0], [1, 1], [1, 0], [0, 1], [0, 0]], dtype=float)
    w = np.array([2.0, 0.5])
    x = np.arange(15, dtype=float).reshape(5, 3)
    p, laplacian, active = hypergraph_operators_reference(h, w)
    actual, sparse_active = hypergraph_propagate_sparse(sparse.csr_matrix(h), w, x)
    np.testing.assert_allclose(actual, p @ x)
    np.testing.assert_array_equal(active, sparse_active)
    np.testing.assert_allclose(p.sum(axis=1), 1)
    np.testing.assert_allclose(laplacian, laplacian.T)
    assert np.linalg.eigvalsh(laplacian).min() >= -1e-12
    assert not active[-1] and p[-1, -1] == 1 and laplacian[-1, -1] == 0


def test_invalid_membership_and_weights_are_rejected():
    with pytest.raises(ValueError, match="NOT_BINARY"):
        hypergraph_operators_reference(np.array([[0.5], [1]]), np.ones(1))
    with pytest.raises(ValueError, match="EMPTY_EDGE"):
        hypergraph_propagate_sparse(sparse.csr_matrix((3, 1)), np.ones(1), np.ones((3, 2)))
    with pytest.raises(ValueError, match="WEIGHT"):
        hypergraph_propagate_sparse(sparse.eye(2), np.array([1, np.nan]), np.ones((2, 1)))


def test_sparse_personalized_pagerank_matches_dense_oracle_and_isolated_seed():
    h = np.array([[1, 0], [1, 1], [1, 0], [0, 1], [0, 0]], dtype=float)
    w = np.array([2.0, 0.5])
    transition, _, _ = hypergraph_operators_reference(h, w)
    seed = np.array([0.5, 0, 0, 0, 0.5])
    expected = seed.copy()
    for _ in range(500):
        expected = 0.15 * seed + 0.85 * (transition.T @ expected)
    result = hypergraph_personalized_pagerank_sparse(sparse.csr_matrix(h), w, [0, 4], tolerance=1e-10, max_iterations=500)
    np.testing.assert_allclose(result['scores'], expected, atol=1e-10)
    assert result['converged'] and not result['canonicalAuthority']
    assert result['scores'][4] == pytest.approx(0.5)


def test_sparse_personalized_pagerank_rejects_invalid_seeds():
    for seeds in ([], [0, 0], [-1], [3], [True]):
        with pytest.raises(ValueError, match='PPR_SEEDS_INVALID'):
            hypergraph_personalized_pagerank_sparse(sparse.eye(3), np.ones(3), seeds)

import numpy as np
import pytest
from scipy import sparse

from atlas_compute.spectral_reference import hypergraph_operators_reference, hypergraph_spectral_sparse_v1


def test_sparse_hypergraph_modes_match_dense_oracle():
    h = np.array([[1, 0, 0, 0], [1, 1, 0, 0], [1, 1, 1, 0],
                  [0, 1, 1, 0], [0, 0, 1, 1], [0, 0, 0, 1]], dtype=float)
    w = np.array([1, 2, 1, 3], dtype=float)
    _, lap, _ = hypergraph_operators_reference(h, w)
    expected = np.linalg.eigvalsh(lap)
    result = hypergraph_spectral_sparse_v1(sparse.csr_matrix(h), w, dimensions=2)
    np.testing.assert_allclose(result["eigenvalues"], expected[1:3], atol=1e-8)
    assert result["residualFrobenius"] < 1e-8
    assert result["orthogonalityError"] < 1e-8


def test_sparse_hypergraph_rejects_invalid_weights_and_isolates():
    h = sparse.csr_matrix([[1, 0], [1, 1], [0, 1], [0, 0], [0, 1]])
    with pytest.raises(ValueError, match="INPUT_INVALID"):
        hypergraph_spectral_sparse_v1(h, [1, -1], dimensions=1)
    with pytest.raises(ValueError, match="ISOLATED_OR_EMPTY"):
        hypergraph_spectral_sparse_v1(h, [1, 1], dimensions=1)


def test_isolates_excluded_from_modes_and_restored_in_original_order():
    h = np.array([[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0],
                  [0, 1, 1, 0], [0, 0, 1, 1], [0, 0, 0, 1]], dtype=float)
    w = np.array([1, 2, 3, 1], dtype=float)
    result = hypergraph_spectral_sparse_v1(sparse.csr_matrix(h), w, dimensions=2, isolated_policy="exclude")
    _, lap, active = hypergraph_operators_reference(h, w)
    np.testing.assert_array_equal(result["active"], active)
    np.testing.assert_array_equal(result["vectors"][~active], 0)
    np.testing.assert_allclose(result["eigenvalues"], np.linalg.eigvalsh(lap)[2:4], atol=1e-8)
    assert result["isolatedCount"] == 1
    assert result["residualFrobenius"] < 1e-8


def test_exclusion_still_rejects_empty_edges_and_invalid_policy():
    h = sparse.csr_matrix([[1, 0], [1, 0], [0, 0]])
    with pytest.raises(ValueError, match="ISOLATED_OR_EMPTY"):
        hypergraph_spectral_sparse_v1(h, [1, 1], dimensions=1, isolated_policy="exclude")
    with pytest.raises(ValueError, match="SCOPE_INVALID"):
        hypergraph_spectral_sparse_v1(h, [1, 1], dimensions=1, isolated_policy="ignore")


def test_small_graph_recovers_last_nonzero_mode_without_arpack_k_equal_n():
    h = sparse.csr_matrix([[1, 0], [1, 1], [0, 1]])
    _, lap, _ = hypergraph_operators_reference(h.toarray(), [1, 2])
    result = hypergraph_spectral_sparse_v1(h, [1, 2], dimensions=2)
    np.testing.assert_allclose(result["eigenvalues"], np.linalg.eigvalsh(lap)[1:], atol=1e-8)
    assert result["boundaryGap"] is None
    assert result["boundaryStatus"] == "BOUNDARY_UNAVAILABLE"
    assert result["residualFrobenius"] < 1e-8


def test_disconnected_modes_exclude_all_zero_eigenvalues():
    h = sparse.csr_matrix([[1, 0], [1, 0], [1, 0], [0, 1], [0, 1], [0, 1]])
    _, lap, _ = hypergraph_operators_reference(h.toarray(), [1, 3])
    result = hypergraph_spectral_sparse_v1(h, [1, 3], dimensions=2)
    np.testing.assert_allclose(result["eigenvalues"], np.linalg.eigvalsh(lap)[2:4], atol=1e-8)
    assert result["components"] == 2


def test_repeated_eigenvalues_mark_coordinate_boundary_degenerate():
    result = hypergraph_spectral_sparse_v1(sparse.csr_matrix(np.ones((6, 1))), [1], dimensions=2)
    assert abs(result["boundaryGap"]) < result["boundaryTolerance"]
    assert result["boundaryStatus"] == "DEGENERATE_BOUNDARY"

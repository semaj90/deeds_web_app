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

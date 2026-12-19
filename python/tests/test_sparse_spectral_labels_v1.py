import numpy as np
import pytest
from scipy import sparse

from atlas_compute.sparse_spectral_labels_v1 import solve_sparse_spectral_labels_v1, cluster_sparse_spectral_v1
from atlas_compute.spectral_rf_emeans_isoquant_v1 import solve_spectral_label_propagation_v1


def test_sparse_matches_existing_dense_oracle():
    a = np.array([[0, 1, .2, 0], [1, 0, .5, 0], [.2, .5, 0, 1], [0, 0, 1, 0]], dtype=float)
    labels = np.array([0, -1, -1, 1])
    out = solve_sparse_spectral_labels_v1(sparse.csr_matrix(a), labels,
        ordinal_checksum="fixture-ordinals", graph_revision="fixture-graph")
    oracle = solve_spectral_label_propagation_v1(a, labels)
    np.testing.assert_allclose(out["probabilities"], oracle["probabilities"], atol=1e-7)
    assert out["available"].all() and out["residual"] < 1e-7
    assert not out["canonicalAuthority"]


def test_unseeded_component_abstains():
    a = sparse.csr_matrix([[0, 1, 0, 0], [1, 0, 0, 0], [0, 0, 0, 1], [0, 0, 1, 0]])
    out = solve_sparse_spectral_labels_v1(a, np.array([3, -1, -1, -1]),
        ordinal_checksum="o", graph_revision="g")
    assert out["available"].tolist() == [True, True, False, False]


def test_rejects_invalid_graph_and_missing_seeds():
    with pytest.raises(ValueError, match="SYMMETRY"):
        solve_sparse_spectral_labels_v1(sparse.csr_matrix([[0, 1], [0, 0]]), np.array([0, -1]),
            ordinal_checksum="o", graph_revision="g")
    with pytest.raises(ValueError, match="NO_LABELED"):
        solve_sparse_spectral_labels_v1(sparse.csr_matrix([[0, 1], [1, 0]]), np.array([-1, -1]),
            ordinal_checksum="o", graph_revision="g")


def test_sparse_cluster_residual_and_disconnected_refusal():
    a = sparse.csr_matrix([[0, 4, 4, 0, 0, 0], [4, 0, 4, 0, 0, 0],
                           [4, 4, 0, .1, 0, 0], [0, 0, .1, 0, 4, 4],
                           [0, 0, 0, 4, 0, 4], [0, 0, 0, 4, 4, 0]])
    out = cluster_sparse_spectral_v1(a, cluster_count=2, dimensions=1,
                                     ordinal_checksum="o", graph_revision="g")
    assert out["eigenResidual"] < 1e-7
    assert len(set(out["assignments"][:3])) == 1
    assert out["assignments"][0] != out["assignments"][3]
    with pytest.raises(ValueError, match="CONNECTED"):
        cluster_sparse_spectral_v1(sparse.csr_matrix((6, 6)), cluster_count=2,
                                   dimensions=1, ordinal_checksum="o", graph_revision="g")

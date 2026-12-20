import numpy as np
import pytest
from scipy import sparse

from atlas_compute.spectral_reference import hypergraph_role_personalized_pagerank_sparse_v1 as rank


def test_directed_weighted_role_ppr_matches_dense_transition():
    roles = {'from': sparse.csr_matrix([[1, 0], [0, 1], [0, 0], [0, 0]]),
             'to': sparse.csr_matrix([[0, 0], [1, 0], [1, 1], [0, 0]])}
    result = rank(roles, [2, 3], [0, 3], transitions=[('from', 'to')],
                  tolerance=1e-12, max_iterations=500)
    transition = np.array([[0, .5, .5, 0], [0, 0, 1, 0], [0, 0, 1, 0], [0, 0, 0, 1]])
    seed = np.array([.5, 0, 0, .5])
    expected = np.linalg.solve(np.eye(4) - .85 * transition.T, .15 * seed)
    assert result['converged']
    np.testing.assert_allclose(result['scores'], expected, atol=1e-11)
    assert result['scores'].sum() == pytest.approx(1)


def test_role_policy_and_invalid_weights_fail_closed():
    roles = {'a': sparse.eye(2, format='csr'), 'b': sparse.eye(2, format='csr')}
    for pairs in ([], [('a', 'missing')], [('a', 'b'), ('a', 'b')]):
        with pytest.raises(ValueError):
            rank(roles, [1, 1], [0], transitions=pairs)
    with pytest.raises(ValueError):
        rank(roles, [1, float('nan')], [0], transitions=[('a', 'b')])

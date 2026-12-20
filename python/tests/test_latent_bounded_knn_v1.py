import numpy as np
import pytest

from atlas_compute.latent_autoencoder import exact_knn_indices, knn_recall


def test_blocked_knn_matches_dense_with_ties_and_self_exclusion():
    x = np.array([[1, 0], [1, 0], [0, 1], [0, 1], [-1, 0]], dtype=np.float32)
    normalized = x / np.linalg.norm(x, axis=1, keepdims=True)
    scores = normalized @ normalized.T
    np.fill_diagonal(scores, -np.inf)
    expected = np.argsort(-scores, axis=1, kind="stable")[:, :3]
    actual = exact_knn_indices(x, 3, max_score_bytes=20)
    np.testing.assert_array_equal(actual, expected)
    assert all(i not in row for i, row in enumerate(actual))
    assert knn_recall(x, x.copy(), 3) == 1


@pytest.mark.parametrize("x", [np.array([[1, 0], [np.nan, 1]]), np.array([[1, 0], [np.inf, 1]]), np.zeros((2, 2))])
def test_invalid_vectors_rejected(x):
    with pytest.raises(ValueError):
        exact_knn_indices(x, 1)


def test_insufficient_score_budget_rejected():
    with pytest.raises(ValueError, match="score budget"):
        exact_knn_indices(np.eye(3, dtype=np.float32), 1, max_score_bytes=11)

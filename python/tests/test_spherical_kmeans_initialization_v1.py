import numpy as np
import pytest

from atlas_graph_runtime.polars_145d_fusion_reranker_v1 import fit_spherical_kmeans_shards_v1


def test_kmeans_plus_plus_is_deterministic_and_normalized():
    vectors = np.random.default_rng(42).normal(size=(32, 8)).astype(np.float32)
    a = fit_spherical_kmeans_shards_v1(vectors, num_clusters=4, initialization="kmeans++")
    b = fit_spherical_kmeans_shards_v1(vectors, num_clusters=4, initialization="kmeans++")
    np.testing.assert_array_equal(a["assignments"], b["assignments"])
    np.testing.assert_allclose(np.linalg.norm(a["centroids"], axis=1), 1, atol=1e-6)
    with pytest.raises(ValueError, match="INITIALIZATION_UNSUPPORTED"):
        fit_spherical_kmeans_shards_v1(vectors, initialization="unknown")

"""Consumer contract for fit_kmeans_and_emeans_v1 and the bounded E-means challenger.

The unbounded E-means quality gap versus KMeans is a recorded finding, not a threshold to relax.
"""
from __future__ import annotations

import numpy as np
import pytest

from atlas_compute.unsupervised_topology_tang_pipeline_v1 import (
    fit_emeans_bounded_v1,
    fit_kmeans_and_emeans_v1,
)

RECEIPT_KEYS = {
    "schema", "rows", "dimensions", "k", "kmeans_mean_cosine", "emeans_mean_cosine",
    "kmeans_quantization_error", "emeans_quantization_error", "canonical_authority",
}


def _blobs(seed: int = 42, per: int = 12, dim: int = 64, classes: int = 3) -> np.ndarray:
    rng = np.random.default_rng(seed)
    centers = rng.normal(size=(classes, dim))
    centers /= np.linalg.norm(centers, axis=1, keepdims=True)
    pts = [c + rng.normal(scale=0.12, size=(per, dim)) for c in centers]
    return np.vstack(pts).astype(np.float32)


def test_receipt_schema_and_fields() -> None:
    res = fit_kmeans_and_emeans_v1(_blobs(), k=3)
    assert set(res["receipt"]) == RECEIPT_KEYS
    assert res["receipt"]["k"] == 3 and res["receipt"]["canonical_authority"] is False


def test_deterministic_and_finite() -> None:
    a = fit_kmeans_and_emeans_v1(_blobs(), k=3)
    b = fit_kmeans_and_emeans_v1(_blobs(), k=3)
    assert a["receipt"] == b["receipt"]
    assert np.array_equal(a["kmeans_labels"], b["kmeans_labels"])
    assert np.array_equal(a["emeans_labels"], b["emeans_labels"])
    for key in ("kmeans_centers", "emeans_centers"):
        assert np.isfinite(a[key]).all()
        assert np.allclose(np.linalg.norm(a[key], axis=1), 1.0, atol=1e-9)


def test_k_clamped_to_rows_and_rejects_bad_input() -> None:
    assert fit_kmeans_and_emeans_v1(_blobs(per=1, classes=3), k=99)["receipt"]["k"] == 3
    with pytest.raises(ValueError):
        fit_kmeans_and_emeans_v1(np.ones((1, 4)))
    with pytest.raises(ValueError):
        fit_kmeans_and_emeans_v1(np.array([[1.0, np.nan], [0.0, 1.0]]))


def test_zero_vectors_stay_finite() -> None:
    x = _blobs(per=4)
    x[0] = 0.0
    res = fit_kmeans_and_emeans_v1(x, k=3)
    assert np.isfinite(res["kmeans_centers"]).all() and np.isfinite(res["emeans_centers"]).all()
    assert np.isfinite(res["receipt"]["emeans_mean_cosine"])


def test_duplicate_points_leave_empty_clusters_finite() -> None:
    x = np.tile(np.array([[1.0, 0.0, 0.0, 0.0]]), (6, 1))
    x = np.vstack([x, [[0.0, 1.0, 0.0, 0.0]]])
    res = fit_kmeans_and_emeans_v1(x, k=4)
    assert np.isfinite(res["emeans_centers"]).all()
    assert res["emeans_labels"].shape == (7,)


def test_unbounded_emeans_quality_gap_is_preserved() -> None:
    """Recorded failure: seed weight dominance pins centroids; do not relax this to pass."""
    r = fit_kmeans_and_emeans_v1(_blobs(), k=3)["receipt"]
    assert r["kmeans_mean_cosine"] > 0.7
    assert r["emeans_mean_cosine"] < r["kmeans_mean_cosine"] - 0.1


def test_bounded_challenger_converges_and_trace_is_consistent() -> None:
    x = _blobs()
    out = fit_emeans_bounded_v1(x, k=3)
    km = fit_kmeans_and_emeans_v1(x, k=3)["receipt"]["kmeans_mean_cosine"]
    assert out["canonical_authority"] is False and out["writes_performed"] is False
    assert out["converged"] and out["trace"]
    assert out["mean_cosine"] > 0.7 and out["mean_cosine"] >= km - 0.02
    first = out["trace"][0]
    assert first["maxMemberWeightShare"] < 0.5
    assert sum(first["occupancy"]) == x.shape[0]
    assert np.isfinite(out["centers"]).all()
    again = fit_emeans_bounded_v1(x, k=3)
    assert np.array_equal(out["labels"], again["labels"])


def test_bounded_rejects_nonpositive_floor() -> None:
    with pytest.raises(ValueError, match="EMEANS_DISTANCE_FLOOR_MUST_BE_POSITIVE"):
        fit_emeans_bounded_v1(_blobs(), k=3, distance_floor=0.0)

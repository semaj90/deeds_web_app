from __future__ import annotations

import numpy as np
import pytest

from atlas_compute.spectral_rf_emeans_isoquant_v1 import (
    build_cosine_knn_adjacency_v1,
    run_spectral_rf_emeans_isoquant_alignment_v1,
    solve_spectral_label_propagation_v1,
)


def _make_clustered_vectors(seed: int = 42) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    dim = 64
    centers = rng.normal(size=(3, dim)).astype(np.float32)
    centers /= np.linalg.norm(centers, axis=1, keepdims=True)

    vecs = []
    true_labels = []
    for c_idx in range(3):
        noise = rng.normal(scale=0.12, size=(12, dim)).astype(np.float32)
        pts = centers[c_idx][None, :] + noise
        pts /= np.linalg.norm(pts, axis=1, keepdims=True)
        vecs.append(pts)
        true_labels.extend([c_idx] * 12)

    vectors = np.vstack(vecs).astype(np.float32)
    truth = np.array(true_labels, dtype=np.int64)
    # Reveal 4 labels per class, hide the rest (-1)
    known = np.full_like(truth, -1)
    for c_idx in range(3):
        idx = np.where(truth == c_idx)[0][:4]
        known[idx] = c_idx
    return vectors, known, truth


def test_spectral_pde_solves_unknown_nodes_accurately() -> None:
    vectors, known, truth = _make_clustered_vectors()
    adj = build_cosine_knn_adjacency_v1(vectors, k_neighbors=6)
    res = solve_spectral_label_propagation_v1(adj, known, alpha=0.85)

    unknown_mask = known < 0
    acc = float(np.mean(res["predictedLabels"][unknown_mask] == truth[unknown_mask]))
    assert res["unknownCount"] == 24
    assert acc >= 0.95
    assert res["laplacianTrace"] > 0.0


def test_spectral_rf_emeans_isoquant_alignment_end_to_end() -> None:
    vectors, known, _ = _make_clustered_vectors()
    report = run_spectral_rf_emeans_isoquant_alignment_v1(
        vectors,
        known,
        k_clusters=3,
        k_neighbors=6,
        rotation_variant="isoquant_fast",
    )
    assert report["schema"] == "atlas.spectral-rf-emeans-isoquant-alignment.v1"
    assert report["canonicalAuthority"] is False
    assert report["writesPerformed"] is False
    assert report["unknownNodesSolved"] == 24
    assert report["spectralUnknownAgreementWithRf"] >= 0.9
    assert report["emeans"]["meanCosine"] > 0.5
    assert report["emeans"]["kmeansMeanCosine"] > 0.7
    assert report["isoquant4"]["packedBytesPerVector"] == 32
    assert report["isoquant4"]["meanRecallAtK"] >= 0.9


def test_validation_guards_fail_closed() -> None:
    vectors, _, truth = _make_clustered_vectors()
    all_unknown = np.full_like(truth, -1)
    adj = build_cosine_knn_adjacency_v1(vectors, k_neighbors=4)
    with pytest.raises(ValueError, match="NO_LABELED_SEED_NODES"):
        solve_spectral_label_propagation_v1(adj, all_unknown)
    with pytest.raises(ValueError, match="NO_UNKNOWN_NODES_TO_SOLVE"):
        run_spectral_rf_emeans_isoquant_alignment_v1(vectors, truth)


def test_spearman_is_null_with_status_when_undefined_never_zero() -> None:
    vectors, known, _ = _make_clustered_vectors()
    report = run_spectral_rf_emeans_isoquant_alignment_v1(vectors, known, k_clusters=3)
    assert report["spearmanStatus"] in {"DEFINED", "UNDEFINED_CONSTANT_OR_TOO_FEW_INPUTS", "UNDEFINED_NAN"}
    if report["spearmanStatus"] == "DEFINED":
        assert -1.0 <= report["spearmanSpectralVsRfConfidence"] <= 1.0
    else:
        assert report["spearmanSpectralVsRfConfidence"] is None

from __future__ import annotations

import numpy as np
import pytest

from atlas_graph_runtime.spectral_evidence_coords_v1 import compute_spectral_comparison_v1


def test_spectral_comparison_symmetry_orthogonality_and_determinism():
    rng = np.random.default_rng(123)
    # Create two clusters shifted by a shared mean direction (mimics EG2 anisotropy).
    shared = rng.normal(size=(1, 768))
    c1 = shared * 3.0 + rng.normal(scale=0.3, size=(23, 768))
    c2 = shared * 3.0 + rng.normal(scale=0.3, size=(24, 768)) + 0.8
    embs = np.vstack([c1, c2]).astype(np.float32)

    a = compute_spectral_comparison_v1(embs, knn_k=5)
    b = compute_spectral_comparison_v1(embs, knn_k=5)
    assert a == b
    assert a["n"] == 47
    assert a["uncenteredGram"]["symmetryMaxErr"] < 1e-12
    assert a["uncenteredGram"]["unitDiagMaxErr"] < 1e-12
    assert a["uncenteredGram"]["orthogonalityFrobErr"] < 1e-10
    assert a["centeredPca"]["symmetryMaxErr"] < 1e-12
    assert a["centeredPca"]["orthogonalityFrobErr"] < 1e-10
    # Uncentered Gram top-1 energy is inflated by shared mean compared to centered PCA.
    assert a["uncenteredGram"]["top1EnergyShare"] > a["centeredPca"]["top1VarianceShare"]
    assert len(a["centeredPca"]["coords2d"]) == 47
    assert len(a["normalizedLaplacian"]["coords2d"]) == 47
    assert a["canonicalAuthority"] is False
    assert a["rankingScoreOverride"] is False


def test_rejects_zero_norm_embedding():
    embs = np.ones((5, 8), dtype=np.float32)
    embs[2] = 0.0
    with pytest.raises(ValueError, match="ZERO_NORM_EMBEDDING"):
        compute_spectral_comparison_v1(embs)

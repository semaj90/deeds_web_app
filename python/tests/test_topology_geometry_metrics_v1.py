import numpy as np
import pytest

from atlas_compute.topology_geometry_metrics_v1 import geometry_metrics_v1, compare_subspaces_v1


def test_geometry_and_rotation_invariance():
    x = np.random.default_rng(3).normal(size=(40, 4))
    q, _ = np.linalg.qr(np.random.default_rng(4).normal(size=(4, 4)))
    result = geometry_metrics_v1(x, x @ q, k=5)
    assert result["recallAtK"] == 1
    assert result["continuity"] == pytest.approx(1)
    assert result["normalizedStress"] < 1e-7
    assert compare_subspaces_v1(x, x @ q)["procrustesResidual"] < 1e-10
    with pytest.raises(ValueError, match="SCOPE_INVALID"):
        geometry_metrics_v1(x, x[:10], k=5)

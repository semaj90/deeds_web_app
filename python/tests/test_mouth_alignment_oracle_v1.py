"""Tests for Python NumPy mouth-curve oracle and least-squares cubic Bézier fitter."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial.mouth_alignment_oracle_v1 import (  # noqa: E402
    MOUTH_CURVE_ORACLE_REVISION_V1,
    bezier_curve_v1,
    fit_cubic_bezier_lstsq_v1,
    mouth_surface_v1,
)


def test_mouth_surface_and_least_squares_bezier_exact_recovery():
    assert MOUTH_CURVE_ORACLE_REVISION_V1 == "atlas.mouth-curve-contract.v1"
    upper = np.array([[-0.04, 0.0, 0.0], [-0.018, 0.019, 0.008], [0.018, 0.019, 0.008], [0.04, 0.0, 0.0]])
    lower = np.array([[-0.04, 0.0, 0.0], [-0.018, -0.022, 0.006], [0.018, -0.022, 0.006], [0.04, 0.0, 0.0]])

    t = np.linspace(0.0, 1.0, 9)
    upper_pts = bezier_curve_v1(t, upper)
    recovered = fit_cubic_bezier_lstsq_v1(t, upper_pts)
    assert np.allclose(recovered, upper, atol=1e-12)

    uv = np.array([[0.5, 0.0], [0.5, 0.5], [0.5, 1.0]])
    surf = mouth_surface_v1(uv, upper, lower)
    assert surf[0, 1] > surf[1, 1] > surf[2, 1]
    assert np.allclose(surf[1], 0.5 * (surf[0] + surf[2]), atol=1e-12)


def test_mouth_oracle_rejects_out_of_range_uv():
    ctrl = np.zeros((4, 3))
    with pytest.raises(ValueError, match="BEZIER_T_OUT_OF_RANGE"):
        bezier_curve_v1(np.array([1.2]), ctrl)
    with pytest.raises(ValueError, match="MOUTH_SURFACE_V_OUT_OF_RANGE"):
        mouth_surface_v1(np.array([[0.5, -0.1]]), ctrl, ctrl)

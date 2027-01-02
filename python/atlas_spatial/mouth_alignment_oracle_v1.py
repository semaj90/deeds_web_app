"""CPU NumPy reference oracle for square-UV cubic Bézier mouth-curve alignment.

Mirrors the LibTorch `bezier_curve` / `mouth_surface` kernel and TypeScript
`mouth-curve-contract-v1.ts` exactly, plus closed-form linear least-squares
cubic Bézier fitting against 3D lip landmarks.
"""
from __future__ import annotations

import numpy as np

MOUTH_CURVE_ORACLE_REVISION_V1 = "atlas.mouth-curve-contract.v1"


def bernstein_basis_cubic_v1(t: np.ndarray) -> np.ndarray:
    """Evaluate cubic Bernstein basis [N, 4] for t in [0, 1]."""
    u = np.asarray(t, dtype=np.float64).reshape(-1)
    if u.size > 0 and (np.any(~np.isfinite(u)) or np.any(u < 0.0) or np.any(u > 1.0)):
        raise ValueError("BEZIER_T_OUT_OF_RANGE")
    v = 1.0 - u
    return np.stack([v**3, 3.0 * (v**2) * u, 3.0 * v * (u**2), u**3], axis=1)


def bezier_curve_v1(t: np.ndarray, controls: np.ndarray) -> np.ndarray:
    """Evaluate cubic Bézier curve `[N, 3]` from `t [N]` and `controls [4, 3]`."""
    c = np.asarray(controls, dtype=np.float64)
    if c.shape != (4, 3):
        raise ValueError(f"EXPECTED_CONTROLS_4x3:{c.shape}")
    return bernstein_basis_cubic_v1(t) @ c


def mouth_surface_v1(uv: np.ndarray, upper: np.ndarray, lower: np.ndarray) -> np.ndarray:
    """Evaluate bilinear lip patch `S(u, v) = (1-v) B_upper(u) + v B_lower(u)` -> `[N, 3]`."""
    coords = np.asarray(uv, dtype=np.float64)
    if coords.ndim != 2 or coords.shape[1] != 2:
        raise ValueError(f"EXPECTED_UV_Nx2:{coords.shape}")
    u = coords[:, 0]
    v = coords[:, 1:2]
    if v.size > 0 and (np.any(~np.isfinite(v)) or np.any(v < 0.0) or np.any(v > 1.0)):
        raise ValueError("MOUTH_SURFACE_V_OUT_OF_RANGE")
    a = bezier_curve_v1(u, upper)
    b = bezier_curve_v1(u, lower)
    return (1.0 - v) * a + v * b


def fit_cubic_bezier_lstsq_v1(t: np.ndarray, points: np.ndarray) -> np.ndarray:
    """Exact linear least-squares fit of 4 cubic Bézier control points `[4, 3]` to landmarks `[N, 3]`."""
    pts = np.asarray(points, dtype=np.float64)
    if pts.ndim != 2 or pts.shape[1] != 3 or pts.shape[0] < 4:
        raise ValueError(f"EXPECTED_AT_LEAST_4_LANDMARKS_Nx3:{pts.shape}")
    basis = bernstein_basis_cubic_v1(t)
    if basis.shape[0] != pts.shape[0]:
        raise ValueError("LANDMARK_PARAMETER_COUNT_MISMATCH")
    controls, _, _, _ = np.linalg.lstsq(basis, pts, rcond=None)
    return controls.astype(np.float64)

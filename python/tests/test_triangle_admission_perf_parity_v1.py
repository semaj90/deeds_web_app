"""Vectorized NumPy sliding-window stencil parity & benchmark vs scalar triangle admission oracle."""
from __future__ import annotations

import sys
import time
from pathlib import Path

import numpy as np
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial.triangle_admission_bitset_v1 import (  # noqa: E402
    ADMIT_ABC,
    ADMIT_BCD,
    compute_triangle_admission_bitset_v1,
    pack_triangle_admission_bitset_v1,
)


def vectorized_triangle_admission_bitset_v1(
    mask: np.ndarray,
    depth: np.ndarray,
    step: int = 2,
    jump_threshold: float = 0.08,
    camera: tuple[float, float, float, float] | None = None,
) -> bytes:
    """Vectorized NumPy challenger using sliding_window_view over full-resolution validity cells."""
    valid = mask.astype(bool) & np.isfinite(depth)
    if camera is not None:
        valid &= depth > 0
    m = valid[::step, ::step]
    z_raw = depth[::step, ::step].astype(np.float64)
    gh, gw = m.shape
    cells_h, cells_w = max(0, gh - 1), max(0, gw - 1)
    if not np.any(m) or cells_h == 0 or cells_w == 0:
        return pack_triangle_admission_bitset_v1(np.zeros((cells_h, cells_w), dtype=np.uint8))

    if camera is None:
        lo, hi = np.percentile(z_raw[m], [1, 99])
        z_cmp = np.clip((z_raw - lo) / max(hi - lo, 1e-6), 0.0, 1.0)
    else:
        z_cmp = z_raw

    # Sliding (step+1)x(step+1) windows strided by `step` across the full-resolution validity grid
    win = np.lib.stride_tricks.sliding_window_view(valid, (step + 1, step + 1))[::step, ::step]
    win = win[:cells_h, :cells_w]

    offsets = np.arange(step + 1)
    diagonal = offsets[:, None] + offsets[None, :]
    support_abc = diagonal <= step
    support_bcd = diagonal >= step

    abc_supported = np.all(win[:, :, support_abc], axis=-1)
    bcd_supported = np.all(win[:, :, support_bcd], axis=-1)

    z00 = z_cmp[:-1, :-1]
    z01 = z_cmp[:-1, 1:]
    z10 = z_cmp[1:, :-1]
    z11 = z_cmp[1:, 1:]

    abc_max = np.maximum(np.maximum(z00, z01), z10)
    abc_min = np.minimum(np.minimum(z00, z01), z10)
    bcd_max = np.maximum(np.maximum(z01, z10), z11)
    bcd_min = np.minimum(np.minimum(z01, z10), z11)

    if camera is None:
        abc_joined = (abc_max - abc_min) <= jump_threshold
        bcd_joined = (bcd_max - bcd_min) <= jump_threshold
    else:
        abc_joined = (abc_max - abc_min) <= (jump_threshold * abc_min)
        bcd_joined = (bcd_max - bcd_min) <= (jump_threshold * bcd_min)

    abc_ok = m[:-1, :-1] & m[:-1, 1:] & m[1:, :-1] & abc_supported & abc_joined
    bcd_ok = m[:-1, 1:] & m[1:, :-1] & m[1:, 1:] & bcd_supported & bcd_joined

    codes = (abc_ok.astype(np.uint8) * ADMIT_ABC) | (bcd_ok.astype(np.uint8) * ADMIT_BCD)
    return pack_triangle_admission_bitset_v1(codes)


@pytest.mark.parametrize("step", [2, 4])
def test_vectorized_numpy_stencil_matches_scalar_oracle_on_320x240(step: int):
    h, w = 240, 320
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    mask = np.zeros((h, w), dtype=bool)
    mask[16:224, 24:296] = True
    mask[90:140, 120:180] = False  # interior mask hole
    depth = (1.5 + 0.5 * (xx / w) + 0.3 * (yy / h)).astype(np.float32)
    depth[:, 160:] += 0.9  # vertical discontinuity cliff
    depth[40, 60] = np.nan

    camera = (300.0, 300.0, 159.5, 119.5)
    oracle = compute_triangle_admission_bitset_v1(mask, depth, step=step, jump_threshold=0.15, camera=camera)

    t0 = time.perf_counter()
    vec_bitset = vectorized_triangle_admission_bitset_v1(mask, depth, step=step, jump_threshold=0.15, camera=camera)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    assert vec_bitset == oracle["bitset"]
    assert elapsed_ms < 250.0

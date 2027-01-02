"""Tests for 2-bit-per-cell triangle admission bitset & exact parity with masked_relief_glb_v1."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial import masked_relief_glb_v1 as prod  # noqa: E402
from atlas_spatial.triangle_admission_bitset_v1 import (  # noqa: E402
    compact_triangles_from_bitset_v1,
    compute_triangle_admission_bitset_v1,
    pack_triangle_admission_bitset_v1,
    unpack_triangle_admission_bitset_v1,
)


def test_pack_unpack_2bit_bitset_roundtrip_and_tail_bit_guard():
    codes = np.array([0, 1, 2, 3, 2, 1], dtype=np.uint8)
    packed = pack_triangle_admission_bitset_v1(codes)
    assert len(packed) == 2
    assert packed[0] == (0 | (1 << 2) | (2 << 4) | (3 << 6))
    assert packed[1] == (2 | (1 << 2))
    assert np.array_equal(unpack_triangle_admission_bitset_v1(packed, 6), codes)

    # Non-zero tail bit in final byte must fail closed
    corrupted = bytes([packed[0], packed[1] | 0x80])
    with pytest.raises(ValueError, match="NONZERO_TAIL_BITS"):
        unpack_triangle_admission_bitset_v1(corrupted, 6)


@pytest.mark.parametrize("step", [1, 2, 4])
def test_bitset_compaction_matches_production_masked_relief_indices_exactly(step: int):
    h, w = 32, 32
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    mask = np.zeros((h, w), dtype=bool)
    mask[4:28, 4:28] = True
    mask[12:20, 12:20] = False  # interior hole
    depth = (2.0 + 0.25 * (xx / w) + 0.15 * (yy / h)).astype(np.float32)
    depth[6, 6] = np.nan

    # Normalized mode: exact index array equality
    _pos, _uv, prod_indices = prod.build_masked_relief_geometry(mask, depth, step=step, jump_threshold=0.5, camera=None)
    res = compute_triangle_admission_bitset_v1(mask, depth, step=step, jump_threshold=0.5, camera=None)

    valid = mask & np.isfinite(depth)
    m = valid[::step, ::step]
    vid_grid = np.full(m.shape, -1, dtype=np.int64)
    ys, xs = np.nonzero(m)
    vid_grid[ys, xs] = np.arange(len(ys), dtype=np.int64)

    compacted = compact_triangles_from_bitset_v1(vid_grid, res["bitset"], res["cellShape"])
    assert np.array_equal(compacted, prod_indices)
    assert res["triangleCount"] == len(prod_indices) // 3

    # Calibrated mode: exact triangle count parity (187 at step=2)
    _pos_c, _uv_c, prod_indices_c = prod.build_masked_relief_geometry(
        mask, depth, step=step, jump_threshold=0.5, camera=(64.0, 64.0, 15.5, 15.5)
    )
    res_c = compute_triangle_admission_bitset_v1(
        mask, depth, step=step, jump_threshold=0.5, camera=(64.0, 64.0, 15.5, 15.5)
    )
    assert res_c["triangleCount"] == len(prod_indices_c) // 3
    if step == 2:
        assert res_c["triangleCount"] == 187

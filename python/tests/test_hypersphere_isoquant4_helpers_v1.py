from __future__ import annotations

import numpy as np
import pytest

from python.atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    apply_isoquant_rotation_batch_v1,
    dequantize_isoquant4_batch_v1,
    graph_hypersphere_geodesic_batch_v1,
    isoquant4_cosine_topk_batch_v1,
    project_hypersphere_batch_v1,
    quantize_isoquant4_batch_v1,
)


def test_isoquant4_rotations_preserve_cosine_and_topk_ranking() -> None:
    rng = np.random.default_rng(123)
    corpus = project_hypersphere_batch_v1(rng.normal(size=(32, 128)).astype(np.float32))
    q = corpus[5].copy()

    rot_fast = apply_isoquant_rotation_batch_v1(corpus, variant="isoquant_fast", seed=77)
    rot_q = apply_isoquant_rotation_batch_v1(q.reshape(1, 128), variant="isoquant_fast", seed=77)[0]
    assert np.allclose(rot_fast @ rot_q, corpus @ q, atol=1e-5)

    packed, scales = quantize_isoquant4_batch_v1(rot_fast)
    deq = dequantize_isoquant4_batch_v1(packed, scales, 128)
    assert deq.shape == (32, 128)

    # Mask out index 5? No, keep index 5 active in LSB0 mask to verify Top-1 match
    mask = np.array([0xFFFFFFFF], dtype=np.uint32)
    res = isoquant4_cosine_topk_batch_v1(rot_q, packed, scales, 128, k=3, active_mask_u32=mask)
    assert res["indices"][0] == 5
    assert res["evaluatedCount"] == 32
    assert res["canonicalAuthority"] is False


def test_isoquant4_checks_mask_tail_scale_and_topk() -> None:
    q = np.ones(8, dtype=np.float32)
    packed, scales = quantize_isoquant4_batch_v1(np.tile(q, (33, 1)))
    accepted = isoquant4_cosine_topk_batch_v1(
        q, packed, scales, 8, k=2, active_mask_u32=np.array([1 << 31, 1], dtype=np.uint32)
    )
    assert accepted["indices"] == [31, 32]
    with pytest.raises(ValueError, match="MASK_TAIL_BITS_NONZERO"):
        isoquant4_cosine_topk_batch_v1(
            q, packed, scales, 8, active_mask_u32=np.array([0, 2], dtype=np.uint32)
        )
    with pytest.raises(ValueError, match="MASK_LAYOUT_INVALID"):
        isoquant4_cosine_topk_batch_v1(
            q, packed, scales, 8, active_mask_u32=np.array([1], dtype=np.uint32)
        )
    with pytest.raises(ValueError, match="TOP_K_INVALID"):
        isoquant4_cosine_topk_batch_v1(q, packed, scales, 8, k=-1)
    with pytest.raises(ValueError, match="SCALE_LAYOUT_INVALID"):
        dequantize_isoquant4_batch_v1(packed, scales[:-1], 8)
    with pytest.raises(ValueError, match="SCALE_VALUE_INVALID"):
        dequantize_isoquant4_batch_v1(packed, np.zeros_like(scales), 8)
    with pytest.raises(ValueError, match="NONFINITE_INPUT"):
        quantize_isoquant4_batch_v1(np.full((1, 8), np.nan, dtype=np.float32))


def test_graph_hypersphere_geodesic_batch_midpoint_is_unit_length() -> None:
    rng = np.random.default_rng(9)
    u = rng.normal(size=(6, 64)).astype(np.float32)
    v = rng.normal(size=(6, 64)).astype(np.float32)
    mid = graph_hypersphere_geodesic_batch_v1(u, v, t=0.5)
    assert mid.shape == (6, 64)
    assert np.allclose(np.linalg.norm(mid, axis=1), np.ones(6), atol=1e-5)


def test_hypersphere_slerp_edge_cases_and_quantization_guards() -> None:
    # Zero vector & non-finite rejection
    for bad in (np.zeros((1, 8), dtype=np.float32), np.array([[np.nan] + [1.0] * 7], dtype=np.float32)):
        try:
            project_hypersphere_batch_v1(bad)
            raise AssertionError("expected ValueError")
        except ValueError:
            pass

    # Odd dimension rejection for IsoQuant4
    try:
        quantize_isoquant4_batch_v1(np.ones((2, 7), dtype=np.float32))
        raise AssertionError("expected ValueError")
    except ValueError as exc:
        assert "ISOQUANT4_EVEN_DIM_REQUIRED" in str(exc)

    # Empty mask returns 0 evaluated
    packed, scales = quantize_isoquant4_batch_v1(np.ones((4, 8), dtype=np.float32))
    empty_res = isoquant4_cosine_topk_batch_v1(np.ones(8, dtype=np.float32), packed, scales, 8, k=3, active_mask_u32=np.array([0], dtype=np.uint32))
    assert empty_res["evaluatedCount"] == 0 and empty_res["indices"] == []

    # SLERP edge cases: identical, nearly identical, orthogonal, nearly antipodal, exact antipodal, t=0, t=1
    a = np.array([[1.0, 0.0, 0.0, 0.0]], dtype=np.float32)
    b_orth = np.array([[0.0, 1.0, 0.0, 0.0]], dtype=np.float32)
    b_near = project_hypersphere_batch_v1(np.array([[1.0, 1e-4, 0.0, 0.0]], dtype=np.float32))
    b_near_anti = project_hypersphere_batch_v1(np.array([[-1.0, 1e-4, 0.0, 0.0]], dtype=np.float32))
    b_anti = np.array([[-1.0, 0.0, 0.0, 0.0]], dtype=np.float32)

    assert np.allclose(graph_hypersphere_geodesic_batch_v1(a, b_anti, t=0.0), a, atol=1e-6)
    assert np.allclose(graph_hypersphere_geodesic_batch_v1(a, b_anti, t=1.0), b_anti, atol=1e-6)
    mid_anti = graph_hypersphere_geodesic_batch_v1(a, b_anti, t=0.5)
    assert np.isclose(np.linalg.norm(mid_anti), 1.0, atol=1e-6)
    assert np.isclose(float(np.dot(mid_anti[0], a[0])), 0.0, atol=1e-5)

    mid_near_anti = graph_hypersphere_geodesic_batch_v1(a, b_near_anti, t=0.5)
    assert np.isclose(np.linalg.norm(mid_near_anti), 1.0, atol=1e-6)
    # The near-antipodal path must follow b's actual tangent, not an arbitrary axis.
    assert mid_near_anti[0, 1] > 0.999
    near_tangent = graph_hypersphere_geodesic_batch_v1(a, b_near_anti, t=0.5001)
    assert near_tangent[0, 0] < mid_near_anti[0, 0]
    assert np.allclose(graph_hypersphere_geodesic_batch_v1(a, a, t=0.5), a, atol=1e-6)
    assert np.isclose(np.linalg.norm(graph_hypersphere_geodesic_batch_v1(a, b_near, t=0.5)), 1.0, atol=1e-6)
    assert np.isclose(np.linalg.norm(graph_hypersphere_geodesic_batch_v1(a, b_orth, t=0.5)), 1.0, atol=1e-6)

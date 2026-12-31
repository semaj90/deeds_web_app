"""Focused unit tests for the masked 4x4x6 feature-remapping adapter (v1)."""

from __future__ import annotations

import math

import numpy as np
import pytest

from atlas_graph_runtime.feature_remap_4x4x6_v1 import (
    FLAT_DIM,
    TENSOR_SHAPE,
    TRANSFORM_ORDER,
    apply_pinned_remap_pipeline_v1,
    compose_linear_transforms_v1,
    encode_masked_4x4x6_v1,
)


def test_missing_values_stay_nan_with_mask_zero_and_measured_zero_is_masked_one() -> None:
    pkt = encode_masked_4x4x6_v1(
        {"keywords": ["qdrant", "pg18"], "confidence": None},
        lane_observations={
            "semantic_fp32": {"cosine_fp32": 0.0, "mrl512_cosine": math.nan},
            "graph_topology": {"community_fit": None, "pagerank_ppr": 0.42},
        },
        revision_meta={"workspace_revision": "sha256:test"},
    )
    assert pkt["status"] == "PROPOSAL_ONLY"
    assert pkt["canonicalAuthority"] is False
    assert pkt["writesPerformed"] is False
    assert pkt["values"].shape == TENSOR_SHAPE
    assert pkt["presenceMask"].shape == TENSOR_SHAPE
    assert pkt["observedCount"] + pkt["missingCount"] == FLAT_DIM

    # Measured 0.0 -> mask = 1
    assert pkt["presenceMask"][0, 0, 0] == 1
    assert float(pkt["values"][0, 0, 0]) == 0.0

    # Explicit NaN -> mask = 0
    assert pkt["presenceMask"][0, 0, 1] == 0
    assert math.isnan(float(pkt["values"][0, 0, 1]))

    # Missing confidence -> mask = 0 (fixes v1 silent-0.0 trap at adapter boundary)
    assert pkt["presenceMask"][2, 0, 5] == 0
    assert math.isnan(float(pkt["values"][2, 0, 5]))

    # Missing graph score -> mask = 0; present graph score -> mask = 1
    assert pkt["presenceMask"][3, 0, 0] == 0
    assert pkt["presenceMask"][3, 0, 5] == 1
    assert pytest.approx(float(pkt["values"][3, 0, 5]), rel=1e-6) == 0.42


def test_checksum_is_deterministic_for_nan_and_none() -> None:
    p_none = encode_masked_4x4x6_v1(
        {},
        lane_observations={"graph_topology": {"som_distance": None}},
    )
    p_nan = encode_masked_4x4x6_v1(
        {},
        lane_observations={"graph_topology": {"som_distance": math.nan}},
    )
    assert p_none["checksum"] == p_nan["checksum"]


@pytest.mark.parametrize("bad_value", [math.inf, -math.inf, True, False])
def test_rejects_non_finite_and_bool_inputs(bad_value: object) -> None:
    with pytest.raises(ValueError, match="REMAP_(NON_FINITE|BOOL_NOT_ALLOWED)"):
        encode_masked_4x4x6_v1(
            {},
            lane_observations={"semantic_fp32": {"cosine_fp32": bad_value}},
        )


def test_compose_linear_transforms_is_non_commutative() -> None:
    # From @dsbrain matrix composition: shear @ scale != scale @ shear
    scale = np.array([[1.0, 0.0], [0.0, 2.0]])
    shear = np.array([[1.0, 0.5], [0.0, 1.0]])

    both = compose_linear_transforms_v1([scale, shear])  # shear @ scale
    rev = compose_linear_transforms_v1([shear, scale])   # scale @ shear

    assert np.allclose(both["matrix"], np.array([[1.0, 1.0], [0.0, 2.0]]))
    assert np.allclose(rev["matrix"], np.array([[1.0, 0.5], [0.0, 2.0]]))
    assert both["fullRank"] is True
    assert pytest.approx(both["determinant"], rel=1e-9) == 2.0


def test_singular_determinant_zero_matrix_fails_closed() -> None:
    singular = np.array([[1.0, 2.0], [1.0, 2.0]])
    with pytest.raises(ValueError, match="REMAP_SINGULAR_MATRIX"):
        compose_linear_transforms_v1([singular], require_invertible=True)


def test_pinned_pipeline_order_and_singular_projection_guard() -> None:
    pkt = encode_masked_4x4x6_v1(
        {"keywords": ["search", "bm25"], "confidence": 0.8},
        lane_observations={"semantic_fp32": {"cosine_fp32": 0.9}},
    )
    out = apply_pinned_remap_pipeline_v1(
        pkt["values"],
        pkt["presenceMask"],
        stage_order=TRANSFORM_ORDER,
        mean=np.zeros(FLAT_DIM),
        std=np.full(FLAT_DIM, 2.0),
        fill_value=0.0,
    )
    assert out["vector"].shape == (FLAT_DIM,)
    # cosine_fp32 = 0.9 standardized by /2.0 -> 0.45
    assert pytest.approx(float(out["vector"][0]), rel=1e-5) == 0.45

    with pytest.raises(ValueError, match="REMAP_STAGE_ORDER_VIOLATION"):
        apply_pinned_remap_pipeline_v1(
            pkt["values"],
            pkt["presenceMask"],
            stage_order=("masked_impute", "standardize", "project"),
        )

    bad_proj = np.zeros((FLAT_DIM, FLAT_DIM), dtype=np.float64)
    bad_proj[0, 0] = 1.0
    with pytest.raises(ValueError, match="REMAP_SINGULAR_MATRIX"):
        apply_pinned_remap_pipeline_v1(
            pkt["values"],
            pkt["presenceMask"],
            projection=bad_proj,
        )

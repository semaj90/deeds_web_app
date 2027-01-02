from __future__ import annotations

import numpy as np
import pytest

import atlas_spatial.admitted_masked_relief_v1 as admitted_relief
from atlas_spatial.admitted_masked_relief_v1 import (
    AdmittedMaskedReliefRequestV1,
    build_admitted_masked_relief_v1,
)


def _request(**overrides) -> AdmittedMaskedReliefRequestV1:
    fields = dict(
        mode="SYNTHETIC_ONLY",
        concept_ids=("pa:synthetic-object",),
        recipe_revision="sha256:recipe-v1",
        authorized_revisions=("sha256:recipe-v1",),
        camera_intrinsics=(40.0, 40.0, 16.0, 12.0),
        depth_unit=1.0,
        stride=2,
        depth_jump_threshold=0.25,
        triangle_budget=1000,
        byte_budget=100_000,
    )
    fields.update(overrides)
    return AdmittedMaskedReliefRequestV1(**fields)


def _synthetic_inputs():
    rgb = np.zeros((24, 32, 3), dtype=np.uint8)
    rgb[..., 0] = 190
    rgb[..., 1] = 110
    mask = np.zeros((24, 32), dtype=np.uint8)
    mask[3:21, 4:28] = 1
    depth = np.full((24, 32), 2.0, dtype=np.float32)
    return rgb, mask, depth


def test_admitted_synthetic_recipe_emits_hashed_glb_without_file_or_database_io():
    rgb, mask, depth = _synthetic_inputs()
    artifact = build_admitted_masked_relief_v1(rgb, mask, depth, _request())

    assert artifact is not None
    assert artifact.decision.decision == "ADMIT_RECIPE"
    assert artifact.canonical_authority is False
    assert artifact.camera_status == "SYNTHETIC_CALIBRATED"
    assert artifact.glb[:4] == b"glTF"
    assert artifact.sha256 == "sha256:" + __import__("hashlib").sha256(artifact.glb).hexdigest()
    assert artifact.recipe_revision == "sha256:recipe-v1"
    assert artifact.concept_ids == ("pa:synthetic-object",)
    assert artifact.coordinate_frame == "SYNTHETIC_CAMERA_V1"
    assert artifact.vertex_count > 0 and artifact.triangle_count > 0


@pytest.mark.parametrize(
    "overrides",
    [
        {"authorized_revisions": ("sha256:other",)},
        {"triangle_budget": 1},
        {"byte_budget": 128},
    ],
)
def test_stale_or_over_budget_recipe_is_rejected_before_geometry_build(monkeypatch, overrides):
    rgb, mask, depth = _synthetic_inputs()

    def unexpected_build(*args, **kwargs):
        raise AssertionError("geometry builder must not run for a rejected recipe")

    monkeypatch.setattr(admitted_relief, "build_masked_relief_geometry", unexpected_build)
    assert build_admitted_masked_relief_v1(rgb, mask, depth, _request(**overrides)) is None


def test_mismatched_or_nonfinite_synthetic_inputs_are_rejected():
    rgb, mask, depth = _synthetic_inputs()
    with pytest.raises(ValueError, match="SHAPES_MUST_MATCH"):
        build_admitted_masked_relief_v1(rgb, mask[:-1], depth, _request())
    depth[0, 0] = np.nan
    with pytest.raises(ValueError, match="DEPTH_MUST_BE_FINITE"):
        build_admitted_masked_relief_v1(rgb, mask, depth, _request())

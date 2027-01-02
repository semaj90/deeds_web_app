"""Tests for Phase 4 symbolic mesh-recipe admission policy kernel."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial.mesh_recipe_policy_kernel_v1 import (  # noqa: E402
    POLICY_KERNEL_REVISION_V1,
    MeshRecipePolicyInputV1,
    evaluate_mesh_recipe_policy_v1,
)


def _valid_req(**overrides) -> MeshRecipePolicyInputV1:
    base = dict(
        concept_ids=("pa:vehicle/sedan",),
        representation_type="relief",
        camera_valid=True,
        recipe_revision="sha256:rev1",
        authorized_revisions=("sha256:rev1",),
        requested_triangles=4000,
        requested_bytes=250_000,
        tri_budget=30_000,
        byte_budget=1_048_576,
        classifier_hint="relief",
        classifier_confidence=0.98,
    )
    base.update(overrides)
    return MeshRecipePolicyInputV1(**base)


def test_phase4_admits_authorized_recipe_and_compiles_typed_numeric_arrays():
    res = evaluate_mesh_recipe_policy_v1(_valid_req())
    assert res.revision == POLICY_KERNEL_REVISION_V1
    assert res.decision == "ADMIT_RECIPE"
    assert res.reasons == ()
    assert res.admitted_concept_ids == ("pa:vehicle/sedan",)
    assert res.canonical_authority is False
    assert res.classifier_calibrated is False
    assert res.numeric_params_f32.dtype == np.float32
    assert res.numeric_flags_i32.dtype == np.int32
    assert list(res.numeric_flags_i32) == [1, 1, 2]


def test_phase4_abstains_on_stale_revision_review_hint_budget_or_missing_camera():
    bad = evaluate_mesh_recipe_policy_v1(
        _valid_req(
            concept_ids=(),
            camera_valid=False,
            recipe_revision="sha256:stale",
            requested_triangles=99_999,
            requested_bytes=5_000_000,
            classifier_hint="review",
        )
    )
    assert bad.decision == "ABSTAIN_REVIEW"
    assert bad.admitted_concept_ids == ()
    assert set(bad.reasons) == {
        "NO_VERIFIED_CONCEPT_IDS",
        "RECIPE_REVISION_UNAUTHORIZED_OR_STALE",
        "CLASSIFIER_HINT_REQUIRES_REVIEW",
        "CALIBRATED_CAMERA_REQUIRED_FOR_RELIEF",
        "TRIANGLE_BUDGET_EXCEEDED",
        "BYTE_BUDGET_EXCEEDED",
    }
    assert int(bad.numeric_flags_i32[0]) == 0

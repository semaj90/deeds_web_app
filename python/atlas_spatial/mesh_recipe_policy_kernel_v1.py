"""Phase 4 symbolic mesh-recipe admission policy kernel (upstream of numeric kernels).

Never invents taxonomy IDs, never promotes uncalibrated ML classifier hints to
canonical authority, and fails closed on unauthorized/stale revisions or budget overflow.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Sequence

import numpy as np

POLICY_KERNEL_REVISION_V1 = "atlas-mesh-recipe-policy-kernel-v1"
RepresentationKindV1 = Literal["planar", "relief", "parametric_glb", "spz_background"]
ClassifierHintV1 = Literal["planar", "relief", "review"]


@dataclass(frozen=True)
class MeshRecipePolicyInputV1:
    concept_ids: Sequence[str]
    representation_type: RepresentationKindV1
    camera_valid: bool
    recipe_revision: str
    authorized_revisions: Sequence[str]
    requested_triangles: int
    requested_bytes: int
    tri_budget: int
    byte_budget: int
    classifier_hint: ClassifierHintV1
    classifier_confidence: float  # explicitly treated as UNCALIBRATED hint only
    stride: int = 2
    depth_jump_threshold: float = 0.25


@dataclass(frozen=True)
class MeshRecipePolicyDecisionV1:
    revision: str
    decision: Literal["ADMIT_RECIPE", "ABSTAIN_REVIEW"]
    reasons: tuple[str, ...]
    admitted_concept_ids: tuple[str, ...]
    canonical_authority: Literal[False]
    classifier_calibrated: Literal[False]
    numeric_params_f32: np.ndarray  # [stride, depth_jump_threshold, tri_budget, byte_budget]
    numeric_flags_i32: np.ndarray   # [admitted_flag, camera_valid_flag, representation_code]


_REPR_CODES: dict[str, int] = {
    "planar": 1,
    "relief": 2,
    "parametric_glb": 3,
    "spz_background": 4,
}


def evaluate_mesh_recipe_policy_v1(req: MeshRecipePolicyInputV1) -> MeshRecipePolicyDecisionV1:
    """Deterministic symbolic policy upstream of numeric mesh kernels."""
    reasons: list[str] = []
    clean_concepts = tuple(c.strip() for c in req.concept_ids if isinstance(c, str) and c.strip())
    if not clean_concepts:
        reasons.append("NO_VERIFIED_CONCEPT_IDS")

    authorized = {r.strip() for r in req.authorized_revisions if isinstance(r, str) and r.strip()}
    if not req.recipe_revision.strip() or req.recipe_revision.strip() not in authorized:
        reasons.append("RECIPE_REVISION_UNAUTHORIZED_OR_STALE")

    if req.classifier_hint == "review":
        reasons.append("CLASSIFIER_HINT_REQUIRES_REVIEW")

    if req.representation_type == "relief" and not req.camera_valid:
        reasons.append("CALIBRATED_CAMERA_REQUIRED_FOR_RELIEF")

    if req.requested_triangles < 1 or req.requested_triangles > req.tri_budget:
        reasons.append("TRIANGLE_BUDGET_EXCEEDED")

    if req.requested_bytes < 1 or req.requested_bytes > req.byte_budget:
        reasons.append("BYTE_BUDGET_EXCEEDED")

    if req.stride < 1 or req.stride > 16:
        reasons.append("INVALID_STRIDE")

    admitted = len(reasons) == 0
    repr_code = _REPR_CODES.get(req.representation_type, 0)
    params_f32 = np.array(
        [float(req.stride), float(req.depth_jump_threshold), float(req.tri_budget), float(req.byte_budget)],
        dtype=np.float32,
    )
    flags_i32 = np.array([1 if admitted else 0, 1 if req.camera_valid else 0, repr_code], dtype=np.int32)

    return MeshRecipePolicyDecisionV1(
        revision=POLICY_KERNEL_REVISION_V1,
        decision="ADMIT_RECIPE" if admitted else "ABSTAIN_REVIEW",
        reasons=tuple(reasons),
        admitted_concept_ids=clean_concepts if admitted else (),
        canonical_authority=False,
        classifier_calibrated=False,
        numeric_params_f32=params_f32,
        numeric_flags_i32=flags_i32,
    )

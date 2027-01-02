"""Policy-gated, in-memory bridge from RGB/mask/depth arrays to a relief GLB.

This helper is for bounded synthetic fixtures and local experiments. It does not
write files, create database rows, or confer canonical/evidentiary authority.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import io
from typing import Literal, Sequence

import numpy as np
from PIL import Image

from atlas_spatial.masked_relief_glb_v1 import build_masked_relief_geometry, pack_glb_v2
from atlas_spatial.mesh_recipe_policy_kernel_v1 import (
    MeshRecipePolicyDecisionV1,
    MeshRecipePolicyInputV1,
    evaluate_mesh_recipe_policy_v1,
)


@dataclass(frozen=True)
class AdmittedMaskedReliefRequestV1:
    mode: Literal["SYNTHETIC_ONLY"]
    concept_ids: Sequence[str]
    recipe_revision: str
    authorized_revisions: Sequence[str]
    camera_intrinsics: tuple[float, float, float, float]
    depth_unit: float
    stride: int
    depth_jump_threshold: float
    triangle_budget: int
    byte_budget: int


@dataclass(frozen=True)
class AdmittedMaskedReliefV1:
    decision: MeshRecipePolicyDecisionV1
    glb: bytes
    sha256: str
    vertex_count: int
    triangle_count: int
    recipe_revision: str
    concept_ids: tuple[str, ...]
    schema: str = "atlas.synthetic-masked-relief-glb.v1"
    camera_status: str = "SYNTHETIC_CALIBRATED"
    coordinate_frame: str = "SYNTHETIC_CAMERA_V1"
    linear_unit: str = "depth_unit"
    canonical_authority: bool = False


def _preflight_bounds(shape: tuple[int, ...], stride: int, rgb_bytes: int) -> tuple[int, int]:
    height, width = shape
    grid_h = (height - 1) // stride + 1
    grid_w = (width - 1) // stride + 1
    vertices = grid_h * grid_w
    triangles = max(0, 2 * (grid_h - 1) * (grid_w - 1))
    # Positions + UVs + 32-bit indices + conservative GLB/PNG overhead.
    byte_bound = vertices * 20 + triangles * 12 + rgb_bytes + 16_384
    return triangles, byte_bound


def build_admitted_masked_relief_v1(
    rgb: np.ndarray,
    mask: np.ndarray,
    depth: np.ndarray,
    request: AdmittedMaskedReliefRequestV1,
) -> AdmittedMaskedReliefV1 | None:
    """Return an in-memory GLB only when the symbolic recipe gate admits it."""
    if request.mode != "SYNTHETIC_ONLY":
        raise ValueError("SYNTHETIC_ONLY_MODE_REQUIRED")
    color = np.asarray(rgb)
    foreground = np.asarray(mask)
    z = np.asarray(depth, dtype=np.float32)
    if color.ndim != 3 or color.shape[2] != 3 or color.dtype != np.uint8:
        raise ValueError("RGB_MUST_BE_UINT8_HxWx3")
    if foreground.shape != color.shape[:2] or z.shape != color.shape[:2]:
        raise ValueError("RGB_MASK_DEPTH_SHAPES_MUST_MATCH")
    height, width = color.shape[:2]
    if height < 2 or width < 2 or height > 2048 or width > 2048:
        raise ValueError("IMAGE_DIMENSIONS_OUTSIDE_2_TO_2048")
    if not np.isfinite(z).all() or np.any(z < 0):
        raise ValueError("DEPTH_MUST_BE_FINITE_AND_NONNEGATIVE")
    if not np.isfinite(foreground.astype(np.float32)).all():
        raise ValueError("MASK_MUST_BE_FINITE")
    fx, fy, cx, cy = request.camera_intrinsics
    if not np.isfinite(request.camera_intrinsics).all() or fx <= 0 or fy <= 0 or not (0 <= cx <= width and 0 <= cy <= height):
        raise ValueError("SYNTHETIC_CAMERA_INTRINSICS_INVALID")
    if not np.isfinite(request.depth_unit) or request.depth_unit <= 0:
        raise ValueError("DEPTH_UNIT_MUST_BE_POSITIVE")
    if not np.isfinite(request.depth_jump_threshold) or request.depth_jump_threshold <= 0:
        raise ValueError("DEPTH_JUMP_THRESHOLD_MUST_BE_POSITIVE")
    if request.triangle_budget < 1 or request.byte_budget < 1:
        raise ValueError("BUDGETS_MUST_BE_POSITIVE")
    if request.stride < 1 or request.stride > 16:
        raise ValueError("INVALID_STRIDE")

    requested_triangles, requested_bytes = _preflight_bounds(color.shape[:2], request.stride, color.nbytes)
    policy_input = MeshRecipePolicyInputV1(
        concept_ids=request.concept_ids,
        representation_type="relief",
        camera_valid=True,
        recipe_revision=request.recipe_revision,
        authorized_revisions=request.authorized_revisions,
        requested_triangles=max(requested_triangles, 1),
        requested_bytes=max(requested_bytes, 1),
        tri_budget=request.triangle_budget,
        byte_budget=request.byte_budget,
        classifier_hint="relief",
        classifier_confidence=0.0,
        stride=request.stride,
        depth_jump_threshold=request.depth_jump_threshold,
    )
    decision = evaluate_mesh_recipe_policy_v1(policy_input)
    if decision.decision != "ADMIT_RECIPE":
        return None

    positions, uvs, indices = build_masked_relief_geometry(
        foreground.astype(bool),
        z * request.depth_unit,
        step=request.stride,
        jump_threshold=request.depth_jump_threshold,
        camera=request.camera_intrinsics,
    )
    if len(positions) == 0 or len(indices) == 0:
        return None

    rgba = np.dstack((color, np.where(foreground, 255, 0).astype(np.uint8)))
    texture = Image.fromarray(rgba, mode="RGBA")
    buffer = io.BytesIO()
    texture.save(buffer, format="PNG", optimize=False)
    glb = pack_glb_v2(positions, uvs, indices, buffer.getvalue())
    triangles = int(indices.size // 3)
    if triangles > request.triangle_budget or len(glb) > request.byte_budget:
        # Do not expose a partially admitted artifact if the conservative estimate missed.
        return None
    return AdmittedMaskedReliefV1(
        decision=decision,
        glb=glb,
        sha256="sha256:" + hashlib.sha256(glb).hexdigest(),
        vertex_count=int(len(positions)),
        triangle_count=triangles,
        recipe_revision=request.recipe_revision,
        concept_ids=decision.admitted_concept_ids,
    )

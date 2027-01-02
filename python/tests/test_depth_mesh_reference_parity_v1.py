"""Phase 1 reference parity: masked_relief_glb_v1 (production) vs atlas_depth_mesh_ml_v1 (challenger) + safetensors."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial import atlas_depth_mesh_ml_v1 as ml  # noqa: E402
from atlas_spatial import masked_relief_glb_v1 as prod  # noqa: E402


def _make_synthetic_masked_depth(h: int = 32, w: int = 32):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    mask = np.zeros((h, w), dtype=np.uint8)
    mask[6:26, 6:26] = 255
    # Smooth ramp with an intentional vertical depth cliff at x = 16
    depth = 1.5 + 0.3 * (xx / w) + 0.2 * (yy / h)
    depth[:, 16:] += 1.5
    rgb = np.zeros((h, w, 3), dtype=np.uint8)
    rgb[..., 0] = np.clip((xx / w) * 255, 0, 255).astype(np.uint8)
    rgb[..., 1] = np.clip((yy / h) * 255, 0, 255).astype(np.uint8)
    rgb[..., 2] = 160
    return rgb, mask, depth.astype(np.float32)


def test_phase1_production_vs_challenger_mask_and_discontinuity_parity(tmp_path: Path):
    rgb, mask, depth = _make_synthetic_masked_depth()

    # Production owner: image-normalized coordinates
    positions, uvs, indices = prod.build_masked_relief_geometry(
        mask > 128,
        depth,
        step=2,
        jump_threshold=0.25,
    )
    assert positions.shape[0] > 0
    assert indices.shape[0] > 0
    assert np.isfinite(positions).all()
    assert np.isfinite(uvs).all()

    # Challenger: RUB calibrated camera-Z coordinates (explicitly distinct coordinate frame)
    rgb_path = tmp_path / "frame.png"
    mask_path = tmp_path / "mask.png"
    depth_path = tmp_path / "depth.npy"
    out_dir = tmp_path / "challenger-out"
    Image.fromarray(rgb, mode="RGB").save(rgb_path)
    Image.fromarray(mask, mode="L").save(mask_path)
    np.save(depth_path, depth)

    manifest = ml.build_depth_mesh(
        rgb_path=rgb_path,
        mask_path=mask_path,
        depth_path=depth_path,
        out_dir=out_dir,
        stride=2,
        jump_threshold=0.25,
        camera=(64.0, 64.0, 15.5, 15.5),
    )
    assert (out_dir / "relief-source.glb").read_bytes()[:4] == b"glTF"
    assert manifest["geometry"]["vertices"] == len(positions)
    assert manifest["geometry"]["triangles"] == len(indices) // 3
    assert manifest["canonicalAuthority"] is False
    assert manifest["productionAdmission"] is False


def test_phase1_router_npz_roundtrip_parity(tmp_path: Path):
    xs, _ys = ml.synthetic_examples(seed=7, per_class=30)
    model = ml.train_router(seed=7, epochs=80)
    npz_path = tmp_path / "router.npz"
    ml.save_router(model, npz_path)
    reloaded = ml.load_router(npz_path)

    sample_x = xs[0]
    p1 = ml.predict_router(model, sample_x)
    p2 = ml.predict_router(reloaded, sample_x)
    assert p1["class"] == p2["class"]
    assert p1["calibrated"] is False
    for cls in ml.CLASSES:
        assert np.isclose(p1["probabilities"][cls], p2["probabilities"][cls], atol=1e-6)


def test_phase1_calibrated_rub_projection_reprojection_winding_holes_and_nan():
    h, w = 32, 32
    fx, fy, cx, cy = 64.0, 64.0, 15.5, 15.5
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    mask = np.zeros((h, w), dtype=bool)
    mask[4:28, 4:28] = True
    # Carve an interior mask hole (12..20, 12..20) to verify no triangles bridge across it
    mask[12:20, 12:20] = False

    depth = (2.0 + 0.25 * (xx / w) + 0.15 * (yy / h)).astype(np.float32)
    # Inject NaN depth inside active mask to confirm exclusion without corrupting mesh
    depth[6, 6] = np.nan

    positions, uvs, indices = prod.build_masked_relief_geometry(
        mask,
        depth,
        step=2,
        jump_threshold=0.5,
        camera=(fx, fy, cx, cy),
    )
    assert len(positions) > 0
    assert len(indices) > 0 and len(indices) % 3 == 0
    assert np.isfinite(positions).all()
    assert np.isfinite(uvs).all()

    # Verify RUB camera projection + pixel-center (+0.5) reprojection round-trip
    # In RUB: X = (j + 0.5 - cx) * D / fx, Y = (cy - i - 0.5) * D / fy, Z = -D
    z_vals = positions[:, 2]
    assert np.all(z_vals < 0.0)
    d_rec = -z_vals
    j_rec = (positions[:, 0] * fx / d_rec) + cx - 0.5
    i_rec = cy - (positions[:, 1] * fy / d_rec) - 0.5
    # Reprojected pixel coordinates must land on valid masked grid pixels (not inside the hole or NaN cell)
    for j_val, i_val in zip(j_rec, i_rec):
        ji, ii = int(round(float(j_val))), int(round(float(i_val)))
        assert abs(float(j_val) - ji) < 1e-3
        assert abs(float(i_val) - ii) < 1e-3
        assert mask[ii, ji]
        assert np.isfinite(depth[ii, ji])

    # Verify triangle winding consistency (+Z normal in RUB) and no triangle centroid inside the hole
    tris = indices.reshape(-1, 3)
    p0, p1, p2 = positions[tris[:, 0]], positions[tris[:, 1]], positions[tris[:, 2]]
    normals = np.cross(p1 - p0, p2 - p0)
    assert np.all(normals[:, 2] > 0.0), "Expected consistent +Z RUB front-facing winding"

    tri_centers_j = (j_rec[tris[:, 0]] + j_rec[tris[:, 1]] + j_rec[tris[:, 2]]) / 3.0
    tri_centers_i = (i_rec[tris[:, 0]] + i_rec[tris[:, 1]] + i_rec[tris[:, 2]]) / 3.0
    in_hole = (tri_centers_j > 12.5) & (tri_centers_j < 19.5) & (tri_centers_i > 12.5) & (tri_centers_i < 19.5)
    assert not np.any(in_hole), "Triangles must not cross interior mask hole boundary"
    assert len(tris) == 187
    # Every triangle edge in pixel space must remain within one step=2 grid cell diagonal (<= 2*sqrt(2))
    for a, b in ((0, 1), (1, 2), (2, 0)):
        edge_px = np.hypot(j_rec[tris[:, b]] - j_rec[tris[:, a]], i_rec[tris[:, b]] - i_rec[tris[:, a]])
        assert np.all(edge_px <= 2.0 * np.sqrt(2.0) + 1e-3)


@pytest.mark.parametrize("step", [1, 2, 4])
def test_phase1_full_resolution_stencil_rejects_skipped_invalid_pixels(step: int):
    h, w = 32, 32
    mask = np.ones((h, w), dtype=bool)
    depth = np.full((h, w), 2.0, dtype=np.float32)
    # Place an invalid pixel strictly between coarse grid vertices when step > 1
    bad_y, bad_x = (17, 17) if step > 1 else (16, 16)
    mask[bad_y, bad_x] = False
    depth[10, 10] = np.inf
    depth[10, 14] = 0.0

    for cam in (None, (64.0, 64.0, 15.5, 15.5)):
        positions, uvs, indices = prod.build_masked_relief_geometry(
            mask, depth, step=step, jump_threshold=0.5, camera=cam
        )
        assert len(positions) > 0
        assert len(indices) > 0
        assert np.isfinite(positions).all()
        assert np.isfinite(uvs).all()

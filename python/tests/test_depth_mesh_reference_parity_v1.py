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

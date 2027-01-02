from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from atlas_spatial.atlas_depth_mesh_ml_v1 import (  # noqa: E402
    CLASSES,
    FEATURE_NAMES,
    build_depth_mesh,
    extract_features,
    load_router,
    predict_router,
    save_router,
    train_router,
)
from atlas_spatial.masked_relief_glb_v1 import build_masked_relief_geometry  # noqa: E402


def inputs(tmp_path: Path) -> tuple[Path, Path, Path]:
    height, width = 96, 128
    yy, xx = np.mgrid[:height, :width]
    mask = (((xx - 63.5) / 48) ** 2 + ((yy - 47.5) / 36) ** 2) < 1
    depth = (0.35 + 0.5 * np.exp(-(((xx - 24) ** 2 + (yy - 18) ** 2) / 150))).astype(np.float32)
    rgb = np.stack((xx * 3, yy * 5, np.full_like(xx, 125)), axis=-1).clip(0, 255).astype(np.uint8)
    rgb_path, mask_path, depth_path = tmp_path / 'rgb.png', tmp_path / 'mask.png', tmp_path / 'depth.npy'
    Image.fromarray(rgb).save(rgb_path)
    Image.fromarray(mask.astype(np.uint8) * 255).save(mask_path)
    np.save(depth_path, depth)
    return rgb_path, mask_path, depth_path


def test_feature_row_has_fixed_shape_and_rejects_bad_inputs() -> None:
    mask = np.ones((5, 7), dtype=bool)
    depth = np.linspace(0, 1, 35, dtype=np.float32).reshape(5, 7)
    row = extract_features(mask, depth)
    assert row.shape == (len(FEATURE_NAMES),)
    assert np.isfinite(row).all()
    with pytest.raises(ValueError, match='MASK_EMPTY'):
        extract_features(np.zeros((5, 7), dtype=bool), depth)
    depth[0, 0] = np.nan
    with pytest.raises(ValueError, match='DEPTH_NONFINITE_INSIDE_MASK'):
        extract_features(mask, depth)


def test_manual_backprop_router_is_deterministic_and_not_calibrated() -> None:
    first = train_router(seed=34, epochs=180)
    second = train_router(seed=34, epochs=180)
    assert first['holdoutAccuracy'] == second['holdoutAccuracy']
    assert first['holdoutAccuracy'] >= 0.75
    assert first['trainingExamples'] == 300
    assert first['holdoutExamples'] == 150
    assert first['calibrated'] is False
    assert set(first['classes']) == set(CLASSES)
    row = np.asarray([0.4, 1.0, 0.1, 0.3, 0.5, 0.04, 0.04, 0.05], dtype=np.float32)
    assert predict_router(first, row)['class'] in CLASSES


def test_model_roundtrip_is_checksum_bound(tmp_path: Path) -> None:
    model = train_router(seed=8, epochs=30)
    path = tmp_path / 'router.npz'
    save_router(model, path)
    loaded = load_router(path)
    probe = np.asarray([0.4, 0.9, 0.11, 0.33, 0.48, 0.04, 0.045, 0.06], dtype=np.float32)
    assert predict_router(model, probe) == predict_router(loaded, probe)
    path.write_bytes(path.read_bytes() + b'bad')
    with pytest.raises(ValueError, match='ROUTER_WEIGHTS_CHECKSUM_MISMATCH'):
        load_router(path)


def test_build_reuses_relief_owner_and_preserves_source_ij(tmp_path: Path) -> None:
    rgb, mask, depth = inputs(tmp_path)
    router = tmp_path / 'router.npz'
    save_router(train_router(seed=19, epochs=80), router)
    out_dir = tmp_path / 'mesh'
    manifest = build_depth_mesh(rgb, mask, depth, out_dir, router_path=router, stride=2)
    assert manifest['depthType'] == 'relative_proxy'
    assert manifest['calibrated'] is False
    assert manifest['canonicalAuthority'] is False
    assert manifest['geometry']['vertices'] > 0
    assert manifest['geometry']['triangles'] > 0
    assert len(manifest['variants']) == 4
    with np.load(out_dir / 'geometry.npz', allow_pickle=False) as geometry:
        assert geometry['positions'].shape == (manifest['geometry']['vertices'], 3)
        source_ij = geometry['source_ij']
        mask_pixels = np.asarray(Image.open(mask).convert('L')) > 127
        assert np.all(mask_pixels[source_ij[:, 0], source_ij[:, 1]])
    assert (out_dir / 'relief-source.glb').read_bytes()[:4] == b'glTF'
    written = json.loads((out_dir / 'manifest.json').read_text(encoding='utf-8'))
    assert written['geometry']['sha256'] == manifest['geometry']['sha256']


def test_camera_z_mode_matches_canonical_relief_geometry_and_keeps_calibration_unverified(tmp_path: Path) -> None:
    rgb, mask_path, depth_path = inputs(tmp_path)
    mask = np.asarray(Image.open(mask_path).convert('L')) > 127
    depth = np.load(depth_path, allow_pickle=False) * 2.0
    camera = (800.0, 810.0, 63.5, 47.5)
    output_dir = tmp_path / 'camera-z-mesh'

    manifest = build_depth_mesh(
        rgb, mask_path, depth_path, output_dir,
        stride=2, camera=camera, depth_unit=2.0
    )

    with np.load(output_dir / 'geometry.npz', allow_pickle=False) as geometry:
        expected_positions, expected_uvs, expected_indices = build_masked_relief_geometry(
            mask, depth, step=2, camera=camera
        )
        np.testing.assert_array_equal(geometry['positions'], expected_positions)
        np.testing.assert_array_equal(geometry['uvs'], expected_uvs)
        np.testing.assert_array_equal(geometry['indices'], expected_indices)
        source_ij = geometry['source_ij']
        assert np.all(mask[source_ij[:, 0], source_ij[:, 1]])

    assert manifest['depthType'] == 'camera_z_input_unverified'
    assert manifest['calibrated'] is False
    assert manifest['cameraProjection'] == {
        'intrinsicsFxFyCxCy': list(camera),
        'depthUnit': 2.0,
        'coordinateFrame': 'camera_rub',
        'calibrationStatus': 'unverified_input',
    }
    assert manifest['canonicalAuthority'] is False


def test_camera_z_mode_fails_closed_for_resized_or_inverted_depth(tmp_path: Path) -> None:
    rgb, mask_path, depth_path = inputs(tmp_path)
    camera = (800.0, 810.0, 63.5, 47.5)
    wrong_size = tmp_path / 'wrong-size.npy'
    np.save(wrong_size, np.ones((12, 16), dtype=np.float32))

    with pytest.raises(ValueError, match='CAMERA_DEPTH_MASK_SHAPE_MISMATCH'):
        build_depth_mesh(rgb, mask_path, wrong_size, tmp_path / 'wrong-size-out', camera=camera)
    with pytest.raises(ValueError, match='INVERT_DEPTH_NOT_VALID_FOR_CAMERA_Z'):
        build_depth_mesh(rgb, mask_path, depth_path, tmp_path / 'inverted-out', camera=camera, invert_depth=True)
    assert not (tmp_path / 'wrong-size-out').exists()
    assert not (tmp_path / 'inverted-out').exists()

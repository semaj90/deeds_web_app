"""Tests for validated SafeTensors + NPZ router checkpoint adapter."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from atlas_spatial import atlas_depth_mesh_ml_v1 as ml  # noqa: E402
from atlas_spatial.router_checkpoint_io_v1 import (  # noqa: E402
    EXPECTED_ROUTER_FP32_BYTES_V1,
    load_router_weights_v1,
    save_router_weights_v1,
)


def test_router_safetensors_and_npz_checkpoint_parity(tmp_path: Path):
    pytest.importorskip("safetensors")
    xs, _ys = ml.synthetic_examples(seed=11, per_class=30)
    trained = ml.train_router(seed=11, epochs=60)
    weights = trained["weights"]

    st_path = tmp_path / "router.safetensors"
    npz_path = tmp_path / "router.npz"
    st_meta = save_router_weights_v1(st_path, weights)
    npz_meta = save_router_weights_v1(npz_path, weights)

    assert st_meta["format"] == "safetensors"
    assert st_meta["fp32PayloadBytes"] == EXPECTED_ROUTER_FP32_BYTES_V1
    assert npz_meta["format"] == "npz"

    w_st = load_router_weights_v1(st_path, expected_sha256=str(st_meta["sha256"]))
    w_npz = load_router_weights_v1(npz_path, expected_sha256=str(npz_meta["sha256"]))

    for name in weights:
        assert np.array_equal(w_st[name], w_npz[name])

    m_st = {**trained, "weights": w_st}
    m_npz = {**trained, "weights": w_npz}
    p_st = ml.predict_router(m_st, xs[0])
    p_npz = ml.predict_router(m_npz, xs[0])
    assert p_st["class"] == p_npz["class"]
    for cls in ml.CLASSES:
        assert np.isclose(p_st["probabilities"][cls], p_npz["probabilities"][cls], atol=1e-7)


def test_router_checkpoint_rejects_bad_digest_shape_nan_and_format(tmp_path: Path):
    trained = ml.train_router(seed=11, epochs=20)
    st_path = tmp_path / "router.safetensors"
    save_router_weights_v1(st_path, trained["weights"])

    with pytest.raises(ValueError, match="SHA256_MISMATCH"):
        load_router_weights_v1(st_path, expected_sha256="sha256:" + "0" * 64)

    with pytest.raises(ValueError, match="UNSUPPORTED_CHECKPOINT_FORMAT"):
        save_router_weights_v1(tmp_path / "router.pt", trained["weights"])

    bad_nan = {**trained["weights"], "w1": np.full((8, 16), np.nan, dtype=np.float32)}
    with pytest.raises(ValueError, match="NON_FINITE"):
        save_router_weights_v1(tmp_path / "bad.npz", bad_nan)

    bad_scale = {**trained["weights"], "scale": np.zeros((8,), dtype=np.float32)}
    with pytest.raises(ValueError, match="SCALE_NON_POSITIVE"):
        save_router_weights_v1(tmp_path / "bad2.npz", bad_scale)

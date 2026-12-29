from pathlib import Path
import importlib.util
import pytest

MODULE_PATH = Path(__file__).with_name("build-lod-chain-v1.py")
spec = importlib.util.spec_from_file_location("build_lod_chain_v1", MODULE_PATH)
assert spec and spec.loader
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def test_build_lod_specs_default_tripo_tiers():
    specs = mod.build_lod_specs(1100, 400, 136)
    assert [s["tier"] for s in specs] == ["lod0", "lod1", "lod2"]
    assert [s["label"] for s in specs] == ["NEAR", "MID", "FAR"]
    assert [s["targetTris"] for s in specs] == [1100, 400, 136]
    assert [s["switchDistanceM"] for s in specs] == [0.0, 12.0, 28.0]


def test_build_lod_specs_rejects_invalid_order():
    with pytest.raises(ValueError):
        mod.build_lod_specs(400, 1100, 136)
    with pytest.raises(ValueError):
        mod.build_lod_specs(100, 50, 0)

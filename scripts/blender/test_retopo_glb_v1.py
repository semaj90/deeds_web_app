from pathlib import Path
import importlib.util

MODULE_PATH = Path(__file__).with_name("retopo-glb-v1.py")
spec = importlib.util.spec_from_file_location("retopo_glb_v1", MODULE_PATH)
assert spec and spec.loader
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def test_compute_decimate_ratio_bounds():
    assert mod.compute_decimate_ratio(10000, 2000) == 0.2
    assert mod.compute_decimate_ratio(500, 1000) == 1.0
    assert mod.compute_decimate_ratio(1_000_000, 100) == 0.005
    assert mod.compute_decimate_ratio(0, 100) == 1.0


def test_parse_args_flags():
    ns = mod.parse_args([
        "--input", "a.obj",
        "--output", "b.glb",
        "--receipt", "r.json",
        "--target-tris", "1500",
        "--planar-deg", "4",
        "--merge-dist", "0.001",
        "--box-uv",
    ])
    assert ns.target_tris == 1500
    assert ns.planar_deg == 4.0
    assert ns.merge_dist == 0.001
    assert ns.box_uv is True


def test_voxel_remesh_args_and_helper():
    ns = mod.parse_args([
        "--input", "a.obj",
        "--output", "b.glb",
        "--receipt", "r.json",
        "--target-tris", "260",
        "--remesh-voxel",
        "--voxel-size-ratio", "0.02",
    ])
    assert ns.remesh_voxel is True
    assert ns.voxel_size_ratio == 0.02
    assert mod.compute_voxel_size(2.0, 0.015) == 0.03
    assert mod.compute_voxel_size(0.001, 0.01) == 1e-4

"""Cross-packet alignment tests: RPTA (32B), CHR3D (32B), ATen keyframes (64B), RPC fusion."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_compute.chr3d_world_tile_codec_v1 import (  # noqa: E402
    BUILDING_DESCRIPTOR_BYTES_V1,
    RESIDENT_BUDGET_4MIB_V1,
    RESIDENT_BUDGET_8MIB_V1,
    WORLD_PACKET_MAX_BYTES_V1,
    WORLD_PACKET_TARGET_BYTES_V1,
    pack_spatial_matrix_v1,
    wgsl_read_tile4_u32_le_v1,
)


def _load_module(name: str, rel_path: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_lsb0_nibble_parity_across_aten_rpc_chr3d_and_wgsl() -> None:
    aten = _load_module("pytorch_aten_spatial_keyframes", "scripts/spatial/pytorch_aten_spatial_keyframes.py")
    rpc = _load_module("pytorch_rpc_packet_fusion", "scripts/retrieval/pytorch_rpc_packet_fusion.py")

    nibbles = [6, 15, 0, 9, 12, 3, 14]
    scores = [v / 15.0 for v in nibbles]

    aten_lsb0 = aten.pack_int4_nibbles_lsb0(scores)
    rpc_lsb0 = rpc.pack_int4_nibbles_lsb0(scores)
    chr3d_lsb0, _ = pack_spatial_matrix_v1(nibbles, width=len(nibbles), height=1, bits_per_cell=4)

    assert aten_lsb0 == rpc_lsb0 == chr3d_lsb0
    assert [wgsl_read_tile4_u32_le_v1(aten_lsb0, i) for i in range(len(nibbles))] == nibbles

    # Verify legacy MSB0 remains distinct (never silently confused with LSB0)
    assert aten.pack_int4_nibbles(scores) != aten_lsb0
    assert rpc.pack_int4_nibbles(scores) == aten.pack_int4_nibbles(scores)


def test_aligned_memory_budgets_fit_portable_and_resident_arenas() -> None:
    rpta_header_b = 12
    rpta_instance_b = 32
    keyframe_64b = 64
    hll_64b = 64

    # 10,000 CHR3D descriptors + 2,000 RPTA crime-scene instances + 256 ATen 64B keyframes + HLL64
    combined_bytes = (
        10_000 * BUILDING_DESCRIPTOR_BYTES_V1
        + rpta_header_b
        + 2_000 * rpta_instance_b
        + 256 * keyframe_64b
        + hll_64b
    )
    assert combined_bytes == 400_460
    assert combined_bytes <= WORLD_PACKET_TARGET_BYTES_V1
    assert combined_bytes <= WORLD_PACKET_MAX_BYTES_V1
    assert combined_bytes <= RESIDENT_BUDGET_4MIB_V1
    assert combined_bytes <= RESIDENT_BUDGET_8MIB_V1
    assert keyframe_64b % 64 == 0
    assert BUILDING_DESCRIPTOR_BYTES_V1 % 32 == 0

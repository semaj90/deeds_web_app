from __future__ import annotations

import pytest

from python.atlas_compute.chr3d_world_tile_codec_v1 import (
    apply_sparse_evidence_overrides_v1,
    estimate_world_packet_budget_v1,
    expected_packed_bytes_v1,
    pack_spatial_matrix_v1,
    unpack_spatial_matrix_v1,
    validate_metatile_dag_v1,
    wgsl_read_tile4_u32_le_v1,
)


@pytest.mark.parametrize("bits", [1, 2, 4, 8, 16])
def test_chr3d_02_all_bit_widths_roundtrip_and_exact_size(bits: int) -> None:
    w, h = 7, 5  # odd count to test zeroed tail bits!
    max_val = (1 << bits) - 1
    cells = [(i * 3) % (max_val + 1) for i in range(w * h)]
    blob, sha = pack_spatial_matrix_v1(cells, width=w, height=h, bits_per_cell=bits)  # type: ignore[arg-type]
    assert len(blob) == expected_packed_bytes_v1(w, h, bits)
    assert sha.startswith("sha256:")
    assert unpack_spatial_matrix_v1(blob, width=w, height=h, bits_per_cell=bits) == cells  # type: ignore[arg-type]

    # Overflow rejected
    bad = list(cells)
    bad[0] = max_val + 1
    with pytest.raises(ValueError, match="CELL_VALUE_OUT_OF_RANGE"):
        pack_spatial_matrix_v1(bad, width=w, height=h, bits_per_cell=bits)  # type: ignore[arg-type]


def test_chr3d_05_wgsl_read_tile4_parity_and_tail_bit_rejection() -> None:
    cells = [i % 16 for i in range(100)]  # 10x10 -> 50 bytes
    blob, _ = pack_spatial_matrix_v1(cells, width=10, height=10, bits_per_cell=4)
    assert len(blob) == 50
    for i, expected in enumerate(cells):
        assert wgsl_read_tile4_u32_le_v1(blob, i) == expected

    # Non-zero unused tail bit rejected (3x3 4bpp -> 5 bytes, top nibble of byte 4 must be 0)
    odd_blob, _ = pack_spatial_matrix_v1([1] * 9, width=3, height=3, bits_per_cell=4)
    corrupt = odd_blob[:-1] + bytes([odd_blob[-1] | 0x80])
    with pytest.raises(ValueError, match="NONZERO_TAIL_BITS_IN_PACKED_MATRIX"):
        unpack_spatial_matrix_v1(corrupt, width=3, height=3, bits_per_cell=4)


def test_chr3d_04_metatile_dag_and_chr3d_07_sparse_overrides_and_budget() -> None:
    dag = validate_metatile_dag_v1({100: [0, 1, 2], 200: [100, 3]}, primitive_tile_ids={0, 1, 2, 3})
    assert dag["acyclic"] is True
    assert dag["maxHierarchyDepth"] == 2

    with pytest.raises(ValueError, match="METATILE_CYCLE_DETECTED"):
        validate_metatile_dag_v1({10: [11], 11: [10]}, primitive_tile_ids={0})

    base = [0] * 100
    res = apply_sparse_evidence_overrides_v1(
        base,
        [{"x": 4, "y": 2, "tileId": 7, "sourceRef": "evidence:1", "sourceRevision": "sha256:" + "a" * 64}],
        width=10,
        height=10,
        bits_per_cell=4,
    )
    assert res["overridesApplied"] == 1
    assert res["packedBytes"] == 50
    assert res["within1MiBPacketBudget"] is True
    assert wgsl_read_tile4_u32_le_v1(res["packedBlob"], 24) == 7

    # 1024x1024 4bpp = 512 KiB per layer
    assert expected_packed_bytes_v1(1024, 1024, 4) == 524_288
    budget = estimate_world_packet_budget_v1(grid_size=256, bits_per_cell=4, layer_count=3, texture_dim=16)
    assert budget["matrixBytes"] == 98_304
    assert budget["within1MiB"] is True

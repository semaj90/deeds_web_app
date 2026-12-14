"""Custom integration test bridging Titans/MIRAS memory updates to Parent Atlas 128B mmap slabs."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
import torch

from python.atlas_compute.ast_chunk_routing_helpers_v2 import (
    BYTES_PER_ROW,
    FEATURE_ACTIVE_DIM,
    FEATURE_ALIGNED_STRIDE,
    MirasMemoryHeader,
    allocate_avx2_aligned_mmap_tensor,
)
from python.atlas_compute.titans_miras import MLPMemory, MonetaMemory, compute_surprise


def test_avx2_aligned_slab_geometry_and_miras_slots(tmp_path: Path) -> None:
    assert FEATURE_ACTIVE_DIM == 25
    assert FEATURE_ALIGNED_STRIDE == 32
    assert BYTES_PER_ROW == 128

    header = MirasMemoryHeader(
        surprise_grad_norm=0.42,
        retention_gate_alpha=0.85,
        lod_budget_tier=25,  # clamped to [1, 20] by allocator
        kv_block_id=7,
    )
    chunks = [
        {
            "text": "let count = $state(0);",
            "domain_proposal": "unresolved",
            "start_byte": 10,
            "end_byte": 33,
            "ast_depth": 4,
            "pos_features": [0.5] * 22,
            "miras_surprise": header.surprise_grad_norm,
            "miras_retention_alpha": header.retention_gate_alpha,
            "lod_tier": header.lod_budget_tier,
            "kv_block_id": header.kv_block_id,
        }
    ]
    mmap_path = tmp_path / "miras_slab.bin"
    mapped_np, tensor_cpu = allocate_avx2_aligned_mmap_tensor(chunks, str(mmap_path))
    assert mapped_np is not None and tensor_cpu is not None
    assert mapped_np.shape == (1, 32)
    assert tuple(tensor_cpu.shape) == (1, 32)
    assert float(mapped_np[0, 0]) == pytest.approx(23.0)
    assert float(mapped_np[0, 25]) == pytest.approx(0.42, abs=1e-5)
    assert float(mapped_np[0, 26]) == pytest.approx(0.85, abs=1e-5)
    assert float(mapped_np[0, 27]) == pytest.approx(20.0)
    assert float(mapped_np[0, 28]) == pytest.approx(7.0)
    assert np.allclose(mapped_np[0, 29:32], 0.0)


def test_titans_and_miras_pack_into_parent_atlas_slab(tmp_path: Path) -> None:
    torch.manual_seed(0)
    dim = 16
    titans_mem = MLPMemory(input_dim=dim, output_dim=dim, num_layers=2)
    miras_mem = MonetaMemory(input_dim=dim, output_dim=dim, eta=0.01, alpha=0.1)
    k = torch.randn(4, dim)
    v = torch.randn(4, dim)

    surprise_val = float(compute_surprise(titans_mem, k, v))
    miras_out = miras_mem(k)
    assert torch.isfinite(miras_out).all()
    assert surprise_val >= 0.0

    retention_alpha = float(torch.sigmoid(miras_out.mean()).item())
    assert 0.0 <= retention_alpha <= 1.0

    mapped_np, _ = allocate_avx2_aligned_mmap_tensor(
        [
            {
                "text": "const x = $derived(y);",
                "domain_proposal": "retrieval",
                "start_byte": 0,
                "end_byte": 22,
                "ast_depth": 2,
                "miras_surprise": surprise_val,
                "miras_retention_alpha": retention_alpha,
                "lod_tier": 4,
                "kv_block_id": 12,
            }
        ],
        str(tmp_path / "titans_miras_slab.bin"),
    )
    assert float(mapped_np[0, 25]) == pytest.approx(surprise_val, rel=1e-4)
    assert float(mapped_np[0, 26]) == pytest.approx(retention_alpha, rel=1e-4)

from __future__ import annotations

import numpy as np

from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    adaptive_mlp_backprop_step_v1,
    binary_search_unknown_threshold_v1,
    pack_vectors_bytea_v1,
    project_to_latent_space_v1,
    score_bm25_csr_torch_v1,
    slice_and_normalize_mrl_all_v1,
    unpack_vectors_bytea_v1,
)


def test_mrl_latent_and_bytea_roundtrip() -> None:
    rng = np.random.default_rng(11)
    vecs = rng.normal(size=(4, 768)).astype(np.float32)

    mrl = slice_and_normalize_mrl_all_v1(vecs)
    assert set(mrl.keys()) == {768, 512, 256, 128}
    for dim, mat in mrl.items():
        assert mat.shape == (4, dim)
        assert np.allclose(np.linalg.norm(mat, axis=1), 1.0, atol=1e-5)

    for ldim in (256, 128, 64):
        lat = project_to_latent_space_v1(vecs, ldim)
        assert lat.shape == (4, ldim)
        blob = pack_vectors_bytea_v1(lat, use_fp16=True)
        unpacked = unpack_vectors_bytea_v1(blob)
        assert unpacked.shape == (4, ldim)
        assert np.allclose(lat, unpacked, atol=1e-2)


def test_csr_bm25_binary_search_and_adaptive_mlp() -> None:
    tf = np.array([[2, 0, 1], [0, 3, 0], [1, 1, 2]], dtype=np.float32)
    q = np.array([1, 0, 1], dtype=np.float32)
    idf = np.array([1.2, 0.8, 1.5], dtype=np.float32)
    bm25 = score_bm25_csr_torch_v1(tf, q, idf, prefer_cuda=True)
    assert bm25["canonicalAuthority"] is False
    assert bm25["scores"].shape == (3,)
    assert bm25["scores"][1] == 0.0

    cal = binary_search_unknown_threshold_v1(
        [0.15, 0.30, 0.55, 0.72, 0.88, 0.94],
        [False, False, True, True, True, True],
        min_precision=0.95,
    )
    assert cal["threshold"] <= 0.55
    assert cal["precision"] >= 0.95

    rng = np.random.default_rng(3)
    x = rng.normal(size=(12, 768)).astype(np.float32)
    y = [i % 6 for i in range(12)]
    mlp = adaptive_mlp_backprop_step_v1(x, y, epochs=30, use_isoquant_rotation=True)
    assert mlp["finalLoss"] < mlp["initialLoss"]
    assert mlp["canonicalAuthority"] is False

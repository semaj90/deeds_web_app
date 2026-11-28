from __future__ import annotations

import numpy as np
import torch

from python.atlas_graph_runtime.codebase_semantic_mlp_context_v1 import (
    CONTEXT_FEATURE_DIM_V1,
    CONTEXT_FEATURE_REVISION_V1,
    CONTEXTUAL_CONCAT_DIM_V1,
    ContextualSemanticMlpFusionV1,
    build_contextual_ae_packet_v1,
    build_contextual_feature_vector_v1,
)


def test_contextual_feature_vector_extracts_domain_topo_and_mrl_energy() -> None:
    rng = np.random.default_rng(42)
    emb = rng.normal(size=(768,)).astype(np.float32)
    row = {
        "domain": "retrieval",
        "topology_4d": [0.25, -0.5, 0.75, 1.0],
        "relative_path": "sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts",
        "symbol": "SearchRuntime",
        "content": "export function fuseRrf() {\n  return 1;\n}\n",
        "cst_span": [0, 42],
        "graph_degree": 7,
        "pagerank": 0.42,
    }
    ctx = build_contextual_feature_vector_v1(row, emb)
    assert ctx.shape == (CONTEXT_FEATURE_DIM_V1,)
    assert np.isfinite(ctx).all()
    assert ctx[0] == 1.0  # retrieval class
    assert np.allclose(ctx[6:10], [0.25, -0.5, 0.75, 1.0])
    assert ctx[13] == 1.0  # .ts extension
    assert ctx[19] == 1.0  # symbol present
    assert 0.0 < ctx[23] < 1.0  # MRL-128 energy ratio


def test_build_contextual_ae_packet_and_mlp_fusion_preserve_768_and_128_norms() -> None:
    rng = np.random.default_rng(7)
    embs = rng.normal(size=(4, 768)).astype(np.float32)
    rows = [
        {"domain": "graph", "relative_path": "python/a.py", "content": "def g(): pass"},
        {"domain": "database", "relative_path": "drizzle/001.sql", "content": "SELECT 1;"},
        {"domain": "frontend", "relative_path": "src/App.svelte", "content": "<script></script>"},
        {"domain": "gpu_compute", "relative_path": "services/gpu.go", "content": "package main"},
    ]
    packet = build_contextual_ae_packet_v1(embs, rows, representation_id="eg2_768")
    assert packet.feature_revision == CONTEXT_FEATURE_REVISION_V1
    assert packet.contextual_792.shape == (4, CONTEXTUAL_CONCAT_DIM_V1)
    assert packet.mrl_256.shape == (4, 256)
    assert packet.mrl_128.shape == (4, 128)
    assert packet.canonical_authority is False
    assert packet.derived_only is True
    assert packet.packet_sha256.startswith("sha256:")

    model = ContextualSemanticMlpFusionV1()
    out = model(torch.from_numpy(packet.semantic_768), torch.from_numpy(packet.context_24))
    assert out["fused_768"].shape == (4, 768)
    assert out["latent_128"].shape == (4, 128)
    assert torch.allclose(torch.linalg.norm(out["fused_768"], dim=-1), torch.ones(4), atol=1e-5)
    assert torch.allclose(torch.linalg.norm(out["latent_128"], dim=-1), torch.ones(4), atol=1e-5)


def test_build_contextual_ae_packet_rejects_mixed_or_unknown_representation() -> None:
    embs = np.ones((2, 768), dtype=np.float32)
    rows = [{"relative_path": "a.ts"}, {"relative_path": "b.ts"}]
    try:
        build_contextual_ae_packet_v1(embs, rows, representation_id="legacy_384")
        raise AssertionError("expected ValueError")
    except ValueError as exc:
        assert "INVALID_REPRESENTATION_FAMILY" in str(exc)

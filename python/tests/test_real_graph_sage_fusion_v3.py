from __future__ import annotations

from pathlib import Path

import numpy as np
import torch

from python.atlas_graph_runtime.real_graph_sage_fusion_v3 import (
    TrainableGraphSageEncoderV1,
    build_corpus_bm25_csr_features_v1,
    compile_typed_csr_csc_v1,
    fit_hmm_and_optional_gru_from_traces_v3,
    measure_cuda_and_process_memory_v3,
    train_and_export_multi_input_fusion_v3,
    train_graphsage_encoder_v3,
    train_nested_ae_latents_v3,
    verify_aot_autograd_backward_parity_v3,
)
from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    validate_and_score_rank_feature_request_v1,
)


def test_typed_csr_csc_and_corpus_bm25_and_memory() -> None:
    compiled = compile_typed_csr_csc_v1(
        ["n0", "n1", "n2"],
        [("n0", "n1", "CALLS"), ("n0", "n2", "IMPORTS"), ("n1", "n2", "USED_CONCEPT")],
    )
    assert compiled["edgeCount"] == 3
    assert compiled["csr"]["crow"] == [0, 2, 3, 3]
    assert compiled["csc"]["ccol"] == [0, 0, 1, 3]

    bm25 = build_corpus_bm25_csr_features_v1(
        ["qdrant bm25 sparse retrieval", "unrelated css layout button", "qdrant mrl retrieval"],
        "qdrant retrieval",
        prefer_cuda=torch.cuda.is_available(),
    )
    assert bm25["normScores"][0] > bm25["normScores"][1]

    mem = measure_cuda_and_process_memory_v3("cuda:0" if torch.cuda.is_available() else "cpu")
    assert mem["processRssMiB"] > 0.0


def test_trainable_graphsage_nested_ae_aot_parity_and_fusion_v3(tmp_path: Path) -> None:
    rng = np.random.default_rng(7)
    x_node = rng.normal(size=(16, 32)).astype(np.float32)
    edges = [(i, (i + 1) % 16) for i in range(16)]
    doms = [i % 4 for i in range(16)]
    mask = [i < 12 for i in range(16)]

    sage_res = train_graphsage_encoder_v3(
        x_node,
        edges,
        doms,
        mask,
        num_domains=4,
        epochs=15,
        device="cuda:0" if torch.cuda.is_available() else "cpu",
        save_path=tmp_path / "graphsage.safetensors",
    )
    assert sage_res["gradientsFlowed"] is True
    assert sage_res["finalLoss"] < sage_res["initialLoss"]
    assert sage_res["safetensorsReloadMaxDiff"] < 1e-5

    vecs768 = rng.normal(size=(20, 768)).astype(np.float32)
    vecs768 /= np.linalg.norm(vecs768, axis=1, keepdims=True)
    ae_res = train_nested_ae_latents_v3(
        vecs768[:14],
        vecs768[14:],
        epochs=15,
        device="cuda:0" if torch.cuda.is_available() else "cpu",
        save_path=tmp_path / "nested_ae.safetensors",
    )
    assert ae_res["finalLoss"] < ae_res["initialLoss"]
    assert ae_res["latent64"].shape == (6, 64)
    for dim in (256, 128, 64):
        assert np.isfinite(ae_res["evalMetrics"][f"reconstruction_mse_{dim}"])
        assert np.isfinite(ae_res["evalMetrics"][f"reconstruction_cosine_{dim}"])

    x_fus = rng.normal(size=(24, 145)).astype(np.float32)
    fus_res = train_and_export_multi_input_fusion_v3(
        x_fus,
        [i % 4 for i in range(24)],
        [0.8 if i % 2 == 0 else 0.1 for i in range(24)],
        [0.0 if i % 2 == 0 else 1.0 for i in range(24)],
        [i % 4 for i in range(24)],
        x_val=x_fus[:8],
        rel_val=[0.8 if i % 2 == 0 else 0.1 for i in range(8)],
        epochs=15,
        device="cuda:0" if torch.cuda.is_available() else "cpu",
        export_dir=tmp_path / "fusion",
        num_domains=4,
    )
    assert fus_res["aotAutogradParity"]["maxBackwardGradAbsDiff"] < 1e-4
    assert fus_res["safetensorsReloadMaxDiff"] < 1e-5
    assert set(fus_res["onnx4OutputParityByBatch"].keys()) == {"1", "8", "32"}
    for bsz, outs in fus_res["onnx4OutputParityByBatch"].items():
        assert len(outs) == 4
        assert max(outs.values()) < 1e-4

    # V1 13-feature API remains unchanged
    v1_res = validate_and_score_rank_feature_request_v1({
        "task_id": "t1",
        "feature_revision": "atlas-rank-features-v1",
        "representation_id": "eg2_onnx_768_v1",
        "candidates": [{"chunk_id": "c1", "tree_node_id": "tn_1", "features": [0.5] * 13}],
    })
    assert len(v1_res["featureNames"]) == 13


def test_hmm_fitted_emissions_and_gru_threshold_gate() -> None:
    traces = [
        [
            {"top_domain_prob": 0.4, "exact_symbol_hit": False, "candidate_count": 4, "evidence_sufficient": False},
            {"top_domain_prob": 0.9, "exact_symbol_hit": True, "candidate_count": 12, "evidence_sufficient": True},
        ]
        for _ in range(5)
    ]
    res = fit_hmm_and_optional_gru_from_traces_v3(traces, min_sequences_for_gru=50)
    assert res["gruEvaluated"] is False
    assert "INSUFFICIENT_MULTI_STEP_TRACES" in res["gruReason"]
    assert res["fsmAuthorityPreserved"] is True

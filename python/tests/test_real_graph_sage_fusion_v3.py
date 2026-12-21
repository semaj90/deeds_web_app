from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
import pytest
import torch

from python.atlas_graph_runtime.real_graph_sage_fusion_v3 import (
    TrainableGraphSageEncoderV1,
    build_candidate_ordinal_map_v4,
    build_corpus_bm25_csr_features_v1,
    build_hmm_observations_from_events_v4,
    compare_mrl_pca_svd_nested_ae_v4,
    compile_typed_csr_csc_v1,
    fit_hmm_and_optional_gru_from_traces_v3,
    measure_cuda_and_process_memory_v3,
    run_cpu_ml_and_ranking_tournament_v4,
    train_and_export_multi_input_fusion_v3,
    train_graphsage_encoder_v3,
    train_nested_ae_latents_v3,
    validate_sealed_receipt_lineage_v4,
    verify_aot_autograd_backward_parity_v3,
    write_json_exclusive_v4,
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
        prefer_cuda=False,
    )
    assert bm25["normScores"][0] > bm25["normScores"][1]

    mem = measure_cuda_and_process_memory_v3("cpu")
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
        device="cpu",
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
        device="cpu",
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
        device="cpu",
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
    features = [0.5] * 13
    features[9] = 1.0  # explicit_symbol_hit is a binary observation
    v1_res = validate_and_score_rank_feature_request_v1({
        "task_id": "t1",
        "feature_revision": "atlas-rank-features-v1",
        "representation_id": "eg2_onnx_768_v1",
        "candidates": [{"chunk_id": "c1", "tree_node_id": "tn_1", "features": features}],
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



def test_v4_exclusive_write_lineage_hmm_audit_and_vertex_counts(tmp_path: Path) -> None:
    p = tmp_path / "sealed.json"
    sha = write_json_exclusive_v4(p, {"runId": "r1", "ok": True})
    assert sha.startswith("sha256:")
    with pytest.raises(FileExistsError):
        write_json_exclusive_v4(p, {"runId": "r1", "ok": False})

    omap = build_candidate_ordinal_map_v4(
        [
            {"source_id": "s2", "relative_path": "b.ts", "line_start": 10, "content_hash": "h2", "domain": "backend"},
            {"source_id": "s1", "relative_path": "a.ts", "line_start": 1, "content_hash": "h1", "domain": "frontend"},
        ],
        "sha256:corpus1",
    )
    assert omap["entries"][0]["sourceId"] == "s1"

    expected = {
        "runId": "r1",
        "corpusRevision": "sha256:corpus1",
        "candidateOrdinalDigest": omap["candidateOrdinalDigest"],
        "inputArtifactHashes": {"a.bin": "sha256:aaa"},
        "modelRevisions": {"m1": "sha256:bbb"},
    }
    assert validate_sealed_receipt_lineage_v4(expected, expected)["valid"] is True
    with pytest.raises(ValueError, match="SEALED_RECEIPT_LINEAGE_MISMATCH"):
        validate_sealed_receipt_lineage_v4({**expected, "runId": "stale"}, expected)

    compiled = compile_typed_csr_csc_v1(["n0", "n1", "n2", "n3"], [("n0", "n1", "CALLS")])
    assert compiled["declaredVertexCount"] == 4
    assert compiled["incidentVertexCount"] == 2
    assert compiled["isolatedVertexCount"] == 2

    hmm_audit = build_hmm_observations_from_events_v4(
        [
            {
                "query_hash": "q1",
                "event_type": "exposed",
                "source_ref": "src/a.ts",
                "query_text": "",
                "ranked_list_id": None,
                "packet_key": "pkt1",
            }
        ],
        verified_outcome_packet_keys=set(),
        verified_ast_symbols_by_source_ref={"src/a.ts": {"FnAlpha"}},
    )
    assert hmm_audit["exposedEventCount"] == 1
    assert hmm_audit["exactSymbolHits"] == 0
    assert hmm_audit["qualifiedTraceCount"] == 0
    assert hmm_audit["hmmFitStatus"] == "BLOCKED_UNQUALIFIED_OBSERVATION_CHANNELS"
    assert hmm_audit["gruStatus"] == "BLOCKED_INSUFFICIENT_QUALIFIED_MULTISTEP_TRACES"


def test_v4_cpu_ml_tournament_self_match_guard_and_nested_ae_repair() -> None:
    rng = np.random.default_rng(19)
    # Build structured low-rank 768D vectors so SVD warm-start + KL repair clearly beats cold-init
    basis, _ = np.linalg.qr(rng.normal(size=(768, 32)).astype(np.float32))
    coords = rng.normal(size=(160, 32)).astype(np.float32)
    vecs = coords @ basis.T + 0.02 * rng.normal(size=(160, 768)).astype(np.float32)
    vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)

    cmp_res = compare_mrl_pca_svd_nested_ae_v4(
        vecs[:90], vecs[90:120], vecs[120:], device="cpu", k=5
    )
    assert cmp_res["heldOutIndependent"] is True
    assert cmp_res["nestedAeV4Repaired"]["knn_recall_64"] > cmp_res["nestedAeV3ColdBaseline"]["knn_recall_64"]
    assert cmp_res["nestedAeV4Repaired"]["knn_recall_64"] >= 0.70

    # Tournament rejects self-match
    n_tr, n_te = 24, 12
    with pytest.raises(ValueError, match="SELF_MATCH_CANDIDATE_FORBIDDEN"):
        run_cpu_ml_and_ranking_tournament_v4(
            train_texts=[f"src/f{i}.ts code" for i in range(n_tr)],
            test_texts=[f"src/t{i}.ts code" for i in range(n_te)],
            train_vec768=vecs[:n_tr],
            test_vec768=vecs[n_tr : n_tr + n_te],
            train_dom=[i % 3 for i in range(n_tr)],
            test_dom=[i % 3 for i in range(n_te)],
            x13_train=rng.normal(size=(n_tr, 13)).astype(np.float32),
            x13_test=rng.normal(size=(n_te, 13)).astype(np.float32),
            r_train=[1.0 if i % 2 == 0 else 0.0 for i in range(n_tr)],
            r_test=[1.0 if i % 2 == 0 else 0.0 for i in range(n_te)],
            g_train=[f"g{i // 4}" for i in range(n_tr)],
            g_test=[f"gt{i // 4}" for i in range(n_te)],
            anchor_ids_test=["same_id"] + [f"a{i}" for i in range(1, n_te)],
            cand_ids_test=["same_id"] + [f"c{i}" for i in range(1, n_te)],
            eg2_cos_test=[0.5] * n_te,
            four_head_probs_test=np.full((n_te, 3), 1.0 / 3.0),
            four_head_rel_test=[0.5] * n_te,
            fusion_probs_test=np.full((n_te, 3), 1.0 / 3.0),
            fusion_rel_test=[0.5] * n_te,
            class_names=("a", "b", "c"),
        )

    tour = run_cpu_ml_and_ranking_tournament_v4(
        train_texts=[f"src/f{i % 3}.ts token{i % 3}" for i in range(n_tr)],
        test_texts=[f"src/t{i % 3}.ts token{i % 3}" for i in range(n_te)],
        train_vec768=vecs[:n_tr],
        test_vec768=vecs[n_tr : n_tr + n_te],
        train_dom=[i % 3 for i in range(n_tr)],
        test_dom=[i % 3 for i in range(n_te)],
        x13_train=rng.normal(size=(n_tr, 13)).astype(np.float32),
        x13_test=rng.normal(size=(n_te, 13)).astype(np.float32),
        r_train=[1.0 if i % 2 == 0 else 0.0 for i in range(n_tr)],
        r_test=[1.0 if i % 2 == 0 else 0.0 for i in range(n_te)],
        g_train=[f"g{i // 4}" for i in range(n_tr)],
        g_test=[f"gt{i // 4}" for i in range(n_te)],
        anchor_ids_test=[f"a{i}" for i in range(n_te)],
        cand_ids_test=[f"c{i}" for i in range(n_te)],
        eg2_cos_test=[0.5] * n_te,
        four_head_probs_test=np.full((n_te, 3), 1.0 / 3.0),
        four_head_rel_test=[0.5] * n_te,
        fusion_probs_test=np.full((n_te, 3), 1.0 / 3.0),
        fusion_rel_test=[0.5] * n_te,
        class_names=("a", "b", "c"),
    )
    assert "eg2_mrl128_xgb_classifier" in tour["domainClassification"]
    assert "logLoss" in tour["domainClassification"]["eg2_768_logreg"]
    assert "cpu_xgb_ranker_13d" in tour["groupedRanking"]
    assert "recallAtKSplitTotal" in tour["groupedRanking"]["cpu_xgb_ranker_13d"]


@pytest.mark.parametrize(("nodes", "edges", "reason"), [
    (["a", "a"], [], "DUPLICATE_NODE_ID"),
    (["a", "b"], [("a", "c", "CALLS")], "UNKNOWN_EDGE_ENDPOINT"),
    (["a", "b"], [("a", "b", "")], "INVALID_TYPED_EDGE"),
    (["a", "b"], [("a", "b", "CALLS")] * 2, "DUPLICATE_TYPED_EDGE"),
])
def test_typed_csr_rejects_invalid_edges(nodes, edges, reason):
    with pytest.raises(ValueError, match=reason):
        compile_typed_csr_csc_v1(nodes, edges)

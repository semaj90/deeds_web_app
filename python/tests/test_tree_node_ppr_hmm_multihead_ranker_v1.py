from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from python.atlas_gemma_rank_service import (
    CandidateFeatureRowV1,
    RankFeaturesRequestV1,
    rank_features,
)
from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1,
    assemble_13d_candidate_features_v1,
    encode_tree_nodes_graphsage_v1,
    evaluate_grouped_ranking_metrics_v1,
    fit_cognitive_hmm_from_traces_v1,
    infer_cognitive_hmm_routing_v1,
    personalized_pagerank_topk_v1,
    plan_weighted_user_query_v1,
    split_groups_no_leakage_v1,
    train_and_export_four_head_ranker_v1,
    update_cognitive_hmm_belief_posterior_v1,
    validate_and_score_rank_feature_request_v1,
)


def test_weighted_user_query_prioritizes_user_symbols_over_dspy() -> None:
    plan = plan_weighted_user_query_v1(
        "Find BuildEG2MRLPointStruct using AQFB IsoQuant4 AVX-512",
        obo_synonyms=["quantization"],
        dspy_expansions=["tensor_alignment"],
    )
    by_term = {t["term"]: t["weight"] for t in plan["weightedTerms"]}
    assert by_term["buildeg2mrlpointstruct"] == 3.0
    assert by_term["aqfb"] == 2.5
    assert by_term["isoquant4"] >= 2.5
    assert by_term["avx-512"] == 2.5
    assert by_term["quantization"] == 1.0
    assert by_term["tensor_alignment"] == 0.6
    assert plan["preservedDenseUserQuery"].startswith("Find BuildEG2MRLPointStruct")
    assert plan["canonicalAuthority"] is False


def test_tree_node_graphsage_and_personalized_pagerank() -> None:
    rng = np.random.default_rng(5)
    nodes = [
        {"tree_node_id": "tn_root", "node_type": "module", "depth": 0, "byte_start": 0, "byte_end": 1000, "mrl_128": rng.normal(size=128)},
        {"tree_node_id": "tn_fn_a", "node_type": "function_declaration", "depth": 1, "byte_start": 100, "byte_end": 400, "mrl_128": rng.normal(size=128)},
        {"tree_node_id": "tn_fn_b", "node_type": "function_declaration", "depth": 1, "byte_start": 450, "byte_end": 900, "mrl_128": rng.normal(size=128)},
        {"tree_node_id": "tn_dangling", "node_type": "call_expression", "depth": 2, "byte_start": 500, "byte_end": 550},
    ]
    edges = [("tn_root", "tn_fn_a"), ("tn_fn_a", "tn_fn_b"), ("tn_fn_b", "tn_dangling")]

    sage = encode_tree_nodes_graphsage_v1(nodes, edges, out_dim=64, hops=2)
    assert sage["embeddings"].shape == (4, 64)
    assert np.allclose(np.linalg.norm(sage["embeddings"], axis=1), 1.0, atol=1e-5)

    ppr = personalized_pagerank_topk_v1([n["tree_node_id"] for n in nodes], edges, {"tn_root": 1.0}, top_k=4)
    assert len(ppr) == 4
    total_mass = sum(r["pprScore"] for r in ppr)
    assert abs(total_mass - 1.0) < 1e-4
    assert ppr[0]["nodeId"] == "tn_root"


def test_cognitive_hmm_routing_and_four_head_ranker_onnx_export(tmp_path: Path) -> None:
    hmm = infer_cognitive_hmm_routing_v1([
        {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.35, "candidate_count": 3, "evidence_sufficient": False},
        {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.90, "candidate_count": 5, "evidence_sufficient": True},
    ])
    assert hmm["statePath"] == ["AMBIGUOUS_DOMAIN", "RESOLVED"]
    assert hmm["recommendedFsmAction"] == "ASSEMBLE_ACE_8K_CONTEXT"
    assert hmm["fsmAuthorityPreserved"] is True

    rng = np.random.default_rng(12)
    x = rng.normal(size=(16, 16)).astype(np.float32)
    dom = [i % 6 for i in range(16)]
    rel = [float(i % 2) for i in range(16)]
    unk = [1.0 if i % 4 == 0 else 0.0 for i in range(16)]
    act = [i % 4 for i in range(16)]

    no_export = train_and_export_four_head_ranker_v1(x, dom, rel, unk, act, synthetic_only=True, allow_export=False)
    assert no_export["exported"] is False
    assert no_export["finalLoss"] < no_export["initialLoss"]

    with_export = train_and_export_four_head_ranker_v1(
        x, dom, rel, unk, act, synthetic_only=False, allow_export=True, export_dir=tmp_path / "ranker"
    )
    assert with_export["exported"] is True
    assert Path(with_export["safetensorsPath"]).exists()
    assert Path(with_export["onnxPath"]).exists()
    assert with_export["onnxParityMaxAbsDiff"] < 1e-4


def test_13d_feature_contract_and_grouped_metrics_and_no_leakage() -> None:
    assert len(ATLAS_RANK_FEATURE_NAMES_V1) == 13
    cands = [
        {"chunk_id": "c1", "tree_node_id": "tn_1", "features": [0.9 - 0.02 * i for i in range(13)]},
        {"chunk_id": "c2", "tree_node_id": "tn_2", "features": [0.2 + 0.01 * i for i in range(13)]},
    ]
    mat = assemble_13d_candidate_features_v1(cands)
    assert mat.shape == (2, 13)

    with pytest.raises(ValueError, match="EXPECTED_13_FEATURES"):
        assemble_13d_candidate_features_v1([{"chunk_id": "bad", "tree_node_id": "tn_x", "features": [0.1] * 12}])

    with pytest.raises(ValueError, match="NON_FINITE_FEATURE"):
        assemble_13d_candidate_features_v1([{"chunk_id": "nan", "tree_node_id": "tn_x", "features": [float("nan")] * 13}])

    with pytest.raises(ValueError, match="FEATURE_REVISION_MISMATCH"):
        validate_and_score_rank_feature_request_v1(
            {
                "task_id": "t_1",
                "feature_revision": "wrong-rev",
                "representation_id": "eg2_onnx_768_v1",
                "candidates": cands,
            }
        )

    recs = [{"source_sha256": f"sha_{i // 2}", "id": i} for i in range(20)]
    splits = split_groups_no_leakage_v1(recs)
    train_shas = {r["source_sha256"] for r in splits["train"]}
    val_shas = {r["source_sha256"] for r in splits["val"]}
    test_shas = {r["source_sha256"] for r in splits["test"]}
    assert train_shas.isdisjoint(val_shas)
    assert train_shas.isdisjoint(test_shas)
    assert val_shas.isdisjoint(test_shas)

    metrics = evaluate_grouped_ranking_metrics_v1(
        ["q1", "q1", "q2", "q2"],
        [1.0, 0.0, 0.0, 1.0],
        [0.95, 0.1, 0.2, 0.85],
        k=10,
    )
    assert metrics["mrr"] == 1.0
    assert metrics["recallAtK"] == 1.0
    assert metrics["ndcgAtK"] == 1.0


def test_fastapi_rank_features_shadow_endpoint() -> None:
    req = RankFeaturesRequestV1(
        task_id="task_smoke_1",
        feature_revision="atlas-rank-features-v1",
        representation_id="eg2_onnx_768_v1",
        candidates=[
            CandidateFeatureRowV1(chunk_id="c1", tree_node_id="tn_a", features=[0.8] * 13),
            CandidateFeatureRowV1(chunk_id="c2", tree_node_id="tn_b", features=[0.3] * 13),
        ],
    )
    res = rank_features(req)
    assert res["schema"] == "atlas.rank-feature-response.v1"
    assert len(res["results"]) == 2
    assert res["rankHeadTrained"] is False
    assert res["canonicalAuthority"] is False
    assert res["fsmAuthorityPreserved"] is True
    assert res["writesPerformed"] is False

    from fastapi import HTTPException

    bad_req = RankFeaturesRequestV1(
        task_id="task_smoke_1",
        feature_revision="stale-rev",
        representation_id="eg2_onnx_768_v1",
        candidates=[CandidateFeatureRowV1(chunk_id="c1", tree_node_id="tn_a", features=[0.8] * 13)],
    )
    with pytest.raises(HTTPException) as exc_info:
        rank_features(bad_req)
    assert exc_info.value.status_code == 422


def test_trained_hmm_belief_update_and_multibatch_onnx_parity(tmp_path: Path) -> None:
    hmm_model = fit_cognitive_hmm_from_traces_v1([
        [
            {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.3, "candidate_count": 4, "evidence_sufficient": False},
            {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.9, "candidate_count": 8, "evidence_sufficient": True},
        ]
    ])
    for row in hmm_model["transitionMatrix"]:
        assert abs(sum(row) - 1.0) < 1e-6

    belief = update_cognitive_hmm_belief_posterior_v1(
        None,
        {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.9, "candidate_count": 8, "evidence_sufficient": True},
        transition_matrix=hmm_model["transitionMatrix"],
    )
    assert abs(belief["posteriorSum"] - 1.0) < 1e-6
    assert belief["fsmAuthorityPreserved"] is True
    assert belief["authorizationDecision"] == "DELEGATED_TO_FSM"

    rng = np.random.default_rng(99)
    x_tr = rng.normal(size=(24, 13)).astype(np.float32)
    x_va = rng.normal(size=(8, 13)).astype(np.float32)
    res = train_and_export_four_head_ranker_v1(
        x_tr,
        [i % 6 for i in range(24)],
        [0.8 if i % 2 == 0 else 0.2 for i in range(24)],
        [0.0 if i % 2 == 0 else 1.0 for i in range(24)],
        [i % 4 for i in range(24)],
        val_features=x_va,
        val_relevance_targets=[0.8 if i % 2 == 0 else 0.2 for i in range(8)],
        synthetic_only=True,
        allow_export=True,
        export_dir=tmp_path / "batch_parity",
    )
    assert set(res["onnxParityByBatch"].keys()) == {"1", "8", "32"}
    assert res["onnxParityMaxAbsDiff"] < 1e-4

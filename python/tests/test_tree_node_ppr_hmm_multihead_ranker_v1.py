from __future__ import annotations

import asyncio
import hashlib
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
    assemble_13d_candidate_feature_batch_v1,
    ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
    assemble_13d_candidate_features_v1,
    atlas_rank_feature_schema_sha256_v1,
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
        x, dom, rel, unk, act, synthetic_only=False, allow_export=True, export_dir=tmp_path / "ranker",
        embedding_representation_id="eg2_fixture_v1", embedding_model_revision="sha256:" + "a" * 64,
    )
    assert with_export["exported"] is True
    assert Path(with_export["safetensorsPath"]).exists()
    assert Path(with_export["onnxPath"]).exists()
    assert with_export["onnxParityMaxAbsDiff"] < 1e-4
    from safetensors import safe_open
    with safe_open(with_export["safetensorsPath"], framework="pt", device="cpu") as handle:
        metadata = handle.metadata() or {}
    assert metadata["atlas.artifact_schema"] == "atlas.four-head-ranker.v1"
    assert metadata["atlas.feature_schema_revision"] == ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1
    assert metadata["atlas.feature_schema_sha256"] == atlas_rank_feature_schema_sha256_v1()
    assert metadata["atlas.embedding_representation_id"] == "eg2_fixture_v1"
    assert metadata["atlas.embedding_model_revision"] == "sha256:" + "a" * 64


def test_13d_feature_contract_and_grouped_metrics_and_no_leakage() -> None:
    assert len(ATLAS_RANK_FEATURE_NAMES_V1) == 13
    cands = [
        {"chunk_id": "c1", "tree_node_id": "tn_1", "features": [0.9 - 0.02 * i for i in range(13)]},
        {"chunk_id": "c2", "tree_node_id": "tn_2", "features": [0.2 + 0.01 * i for i in range(13)]},
    ]
    for candidate, hit in zip(cands, (1.0, 0.0), strict=True):
        candidate["features"][ATLAS_RANK_FEATURE_NAMES_V1.index("explicit_symbol_hit")] = hit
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


def test_named_feature_availability_is_separate_from_valid_numeric_zero() -> None:
    measured_zero = {name: 0.0 for name in ATLAS_RANK_FEATURE_NAMES_V1}
    values, availability = assemble_13d_candidate_feature_batch_v1([measured_zero])
    assert values.shape == (1, 13)
    assert values[0, 0] == 0.0
    assert availability.all()
    assert assemble_13d_candidate_features_v1([measured_zero]).shape == (1, 13)

    missing = {name: 0.0 for name in ATLAS_RANK_FEATURE_NAMES_V1 if name != "ppr_score"}
    values, availability = assemble_13d_candidate_feature_batch_v1([missing])
    assert values[0, ATLAS_RANK_FEATURE_NAMES_V1.index("ppr_score")] == 0.0
    assert not availability[0, ATLAS_RANK_FEATURE_NAMES_V1.index("ppr_score")]
    with pytest.raises(ValueError, match="FEATURE_UNAVAILABLE_AT_INDEX:0:ppr_score"):
        assemble_13d_candidate_features_v1([missing])


def test_ranker_masks_unavailable_feature_rows_without_scoring_them() -> None:
    complete = [0.0] * len(ATLAS_RANK_FEATURE_NAMES_V1)
    incomplete = [0.0] * len(ATLAS_RANK_FEATURE_NAMES_V1)
    availability = [True] * len(ATLAS_RANK_FEATURE_NAMES_V1)
    availability[ATLAS_RANK_FEATURE_NAMES_V1.index("ppr_score")] = False
    request = {
        "task_id": "task:availability",
        "feature_revision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "representation_id": "semantic_768",
        "candidates": [
            {"chunk_id": "complete", "tree_node_id": "tn_complete", "features": complete},
            {
                "chunk_id": "incomplete", "tree_node_id": "tn_incomplete",
                "features": incomplete, "feature_availability_mask": availability,
            },
        ],
    }
    result = validate_and_score_rank_feature_request_v1(request)
    by_id = {row["chunk_id"]: row for row in result["results"]}
    assert result["featureAvailabilitySchema"] == "atlas.rank-feature-availability.v1"
    assert by_id["complete"]["status"] == "SCORED_ADVISORY"
    assert by_id["complete"]["relevance_score"] is not None
    assert by_id["incomplete"]["status"] == "FEATURES_UNAVAILABLE"
    assert by_id["incomplete"]["relevance_score"] is None
    assert by_id["incomplete"]["unavailableFeatures"] == ["ppr_score"]
    assert by_id["incomplete"]["featureAvailabilityMask"] == availability


def test_rank_request_validates_availability_mask_shape_and_boolean_types() -> None:
    common = {"chunk_id": "c1", "tree_node_id": "tn1", "features": [0.0] * 13}
    valid_mask = [True] * 12 + [False]
    row = CandidateFeatureRowV1(**common, feature_availability_mask=valid_mask)
    assert row.feature_availability_mask == valid_mask
    with pytest.raises(Exception):
        CandidateFeatureRowV1(**common, feature_availability_mask=[True] * 12)
    with pytest.raises(Exception):
        CandidateFeatureRowV1(**common, feature_availability_mask=[True] * 12 + [1])
    with pytest.raises(Exception):
        CandidateFeatureRowV1(**common)
    with pytest.raises(Exception):
        CandidateFeatureRowV1(**{**common, "features": [True] * 13}, feature_availability_mask=[True] * 13)


def test_ranker_rejects_fractional_exact_symbol_observation() -> None:
    features = [0.0] * 13
    features[ATLAS_RANK_FEATURE_NAMES_V1.index("explicit_symbol_hit")] = 0.5
    with pytest.raises(ValueError, match="INVALID_BOOLEAN_FEATURE_AT_INDEX"):
        assemble_13d_candidate_feature_batch_v1([{"features": features, "feature_availability_mask": [True] * 13}])


def test_ranker_rejects_duplicate_candidate_identity() -> None:
    row = {"chunk_id": "c1", "tree_node_id": "tn1", "features": [0.0] * 13,
           "feature_availability_mask": [True] * 13}
    with pytest.raises(ValueError, match="DUPLICATE_CANDIDATE_CHUNK_ID"):
        validate_and_score_rank_feature_request_v1({"task_id": "t", "feature_revision": "atlas-rank-features-v1",
            "representation_id": "semantic_768", "candidates": [row, row]})


def test_fastapi_rank_features_shadow_endpoint() -> None:
    req = RankFeaturesRequestV1(
        task_id="task_smoke_1",
        feature_revision="atlas-rank-features-v1",
        feature_schema_sha256=atlas_rank_feature_schema_sha256_v1(),
        representation_id="eg2_onnx_768_v1",
        candidates=[
            CandidateFeatureRowV1(chunk_id="c1", tree_node_id="tn_a", features=[0.8] * 9 + [1.0] + [0.8] * 3, feature_availability_mask=[True] * 13),
            CandidateFeatureRowV1(chunk_id="c2", tree_node_id="tn_b", features=[0.3] * 9 + [0.0] + [0.3] * 3, feature_availability_mask=[True] * 13),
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
        feature_schema_sha256=atlas_rank_feature_schema_sha256_v1(),
        representation_id="eg2_onnx_768_v1",
        candidates=[CandidateFeatureRowV1(chunk_id="c1", tree_node_id="tn_a", features=[0.8] * 9 + [1.0] + [0.8] * 3, feature_availability_mask=[True] * 13)],
    )
    with pytest.raises(HTTPException) as exc_info:
        rank_features(bad_req)
    assert exc_info.value.status_code == 422


def test_fastapi_rank_features_checks_checkpoint_and_embedding_recipe(tmp_path: Path, monkeypatch) -> None:
    from httpx import ASGITransport, AsyncClient
    from safetensors.torch import save_file
    import torch

    from python.atlas_gemma_rank_service import app
    from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import FourHeadAtlasRankerV1

    model = FourHeadAtlasRankerV1(13, num_domains=11)
    with torch.no_grad():
        for parameter in model.parameters():
            parameter.zero_()
        model.domain_head.bias[10] = 1.0
        model.relevance_head.bias[0] = 0.75
        model.recommendation_head.bias[2] = 1.0
    artifact = tmp_path / "ranker.safetensors"
    save_file(model.state_dict(), str(artifact), metadata={
        "atlas.artifact_schema": "atlas.four-head-ranker.v1",
        "atlas.feature_schema_revision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "atlas.feature_schema_sha256": atlas_rank_feature_schema_sha256_v1(),
        "atlas.embedding_representation_id": "eg2-fixture",
        "atlas.embedding_model_revision": "recipe-a",
    })
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    monkeypatch.setenv("ATLAS_FOUR_HEAD_SAFETENSORS", str(artifact))
    monkeypatch.setenv("ATLAS_FOUR_HEAD_SHA256", "0" * 64)
    monkeypatch.setenv("ATLAS_FOUR_HEAD_REPRESENTATION_ID", "eg2-fixture")
    monkeypatch.setenv("ATLAS_FOUR_HEAD_EMBEDDING_MODEL_REVISION", "recipe-a")
    payload = {
        "task_id": "task_smoke",
        "feature_revision": "atlas-rank-features-v1",
        "feature_schema_sha256": atlas_rank_feature_schema_sha256_v1(),
        "representation_id": "eg2-fixture",
        "embedding_model_revision": "recipe-a",
        "candidates": [{"chunk_id": "c1", "tree_node_id": "tn1", "features": [0.0] * 13,
                        "feature_availability_mask": [True] * 13}],
    }
    async def exercise_route():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            stale_schema = await client.post("/v1/rank-features", json={**payload, "feature_schema_sha256": "0" * 64})
            assert stale_schema.status_code == 422
            assert stale_schema.json()["detail"] == "FOUR_HEAD_FEATURE_SCHEMA_CHECKSUM_MISMATCH"
            missing_mask = await client.post("/v1/rank-features", json={**payload, "candidates": [
                {"chunk_id": "c1", "tree_node_id": "tn1", "features": [0.0] * 13}
            ]})
            assert missing_mask.status_code == 422
            bad_checkpoint = await client.post("/v1/rank-features", json=payload)
            assert bad_checkpoint.status_code == 503
            assert bad_checkpoint.json()["detail"] == "FOUR_HEAD_ARTIFACT_UNAVAILABLE"
            monkeypatch.setenv("ATLAS_FOUR_HEAD_SHA256", digest)
            bad_recipe = await client.post("/v1/rank-features", json={**payload, "embedding_model_revision": "recipe-b"})
            assert bad_recipe.status_code == 422
            assert bad_recipe.json()["detail"] == "FOUR_HEAD_EMBEDDING_RECIPE_MISMATCH"
            valid = await client.post("/v1/rank-features", json=payload)
            assert valid.status_code == 200
            save_file(model.state_dict(), str(artifact), metadata={
                "atlas.artifact_schema": "atlas.four-head-ranker.v1",
                "atlas.feature_schema_revision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
                "atlas.feature_schema_sha256": atlas_rank_feature_schema_sha256_v1(),
                "atlas.embedding_representation_id": "eg2-other-fixture",
                "atlas.embedding_model_revision": "recipe-a",
            })
            monkeypatch.setenv("ATLAS_FOUR_HEAD_SHA256", hashlib.sha256(artifact.read_bytes()).hexdigest())
            identity_mismatch = await client.post("/v1/rank-features", json=payload)
            assert identity_mismatch.status_code == 503
            assert identity_mismatch.json()["detail"] == "FOUR_HEAD_ARTIFACT_UNAVAILABLE"
            return valid

    response = asyncio.run(exercise_route())
    assert response.status_code == 200
    result = response.json()
    assert result["rankHeadTrained"] and result["shadowOnly"]
    assert not result["rankingQualityProven"] and not result["canonicalAuthority"]
    assert result["weightsSha256"] == digest and result["inferenceProvider"] == "PyTorchCPU"
    assert result["featureSchemaRevision"] == ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1
    assert result["featureSchemaSha256"] == atlas_rank_feature_schema_sha256_v1()
    assert result["featureAvailabilitySchema"] == "atlas.rank-feature-availability.v1"
    assert result["results"] == [{
        "chunk_id": "c1", "tree_node_id": "tn1", "relevance_score": 0.75,
        "unknown_prob": 0.5, "top_domain_idx": 10, "recommended_action_idx": 2,
        "featureAvailabilityMask": [True] * 13,
        "status": "SCORED_ADVISORY",
    }]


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


def _sibling_row(chunk: str, value: float, **overrides) -> dict:
    features = [value] * 13
    features[ATLAS_RANK_FEATURE_NAMES_V1.index("explicit_symbol_hit")] = 1.0
    return {
        "chunk_id": chunk, "tree_node_id": f"tn_{chunk}", "features": features,
        "feature_availability_mask": [True] * 13,
        "packet_key": "packet:shared", "canonical_chunk_id": f"canonical:{chunk}",
        "source_revision": "sha256:source", "workspace_revision": "sha256:workspace",
        **overrides,
    }


def _rank(*rows) -> list[dict]:
    return validate_and_score_rank_feature_request_v1({
        "task_id": "t", "feature_revision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "representation_id": "semantic_768", "candidates": list(rows),
    })["results"]


def test_rank_siblings_under_one_packet_key_both_survive_in_score_order() -> None:
    first, second = _sibling_row("c1", 0.9), _sibling_row("c2", 0.1)
    ranked = _rank(first, second)
    assert [r["canonical_chunk_id"] for r in ranked] == [r["canonical_chunk_id"] for r in _rank(second, first)]
    assert ranked[0]["relevance_score"] > ranked[1]["relevance_score"]
    assert {r["canonical_chunk_id"] for r in ranked} == {"canonical:c1", "canonical:c2"}
    for row in ranked:
        assert row["packet_key"] == "packet:shared"
        assert row["canonical_chunk_id"] == f"canonical:{row['chunk_id']}"
        # Each sibling keeps the score of its own features.
        own = _rank(first if row["chunk_id"] == "c1" else second)[0]
        assert row["relevance_score"] == pytest.approx(own["relevance_score"], abs=1e-5)


def test_rank_row_key_uses_all_four_identity_parts() -> None:
    base = _sibling_row("c1", 0.5)
    for part in ("packet_key", "canonical_chunk_id", "source_revision", "workspace_revision"):
        assert len(_rank(base, {**base, part: "other"})) == 2, part
    with pytest.raises(ValueError, match="DUPLICATE_CANDIDATE_IDENTITY"):
        _rank(base, {**base, "chunk_id": "c2"})


@pytest.mark.parametrize("part", ["packet_key", "canonical_chunk_id", "source_revision", "workspace_revision"])
@pytest.mark.parametrize("value", [None, "", "  "])
def test_rank_rejects_partial_candidate_identity(part: str, value) -> None:
    with pytest.raises(ValueError, match=f"PARTIAL_CANDIDATE_IDENTITY_AT_INDEX:0:missing={part}"):
        _rank(_sibling_row("c1", 0.5, **{part: value}))


def test_rank_packet_key_only_rows_keep_chunk_id_behavior() -> None:
    features = [0.0] * 13
    row = {"chunk_id": "c1", "tree_node_id": "tn1", "features": features, "packet_key": "packet:shared"}
    ranked = _rank(row, {**row, "chunk_id": "c2"})
    assert [r["chunk_id"] for r in ranked] == ["c1", "c2"]
    assert all("packet_key" not in r and "canonical_chunk_id" not in r for r in ranked)
    with pytest.raises(ValueError, match="DUPLICATE_CANDIDATE_CHUNK_ID"):
        _rank(row, row)


def test_fastapi_rank_features_keeps_sibling_identity() -> None:
    req = RankFeaturesRequestV1(
        task_id="t", feature_revision=ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        feature_schema_sha256=atlas_rank_feature_schema_sha256_v1(), representation_id="semantic_768",
        candidates=[CandidateFeatureRowV1(**_sibling_row(c, v)) for c, v in (("c1", 0.9), ("c2", 0.1))],
    )
    ranked = rank_features(req)["results"]
    assert {r["canonical_chunk_id"] for r in ranked} == {"canonical:c1", "canonical:c2"}
    assert {r["packet_key"] for r in ranked} == {"packet:shared"}

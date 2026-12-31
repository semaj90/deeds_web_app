"""Focused unit tests for the 3-candidate competing representation solver (v1)."""

from __future__ import annotations

import pytest

from atlas_graph_runtime.three_candidate_representation_solver_v1 import (
    evaluate_three_candidates_v1,
)

WS_REV = "sha256:b2f3f976a261ce0a949c7cc00ebd92ac476b0a0952ca5c420138a9111cdc6f3f"
PROBLEM = (
    "Convert revision-bound EG2 768D chunks, BM25/BM42 lexical observations, "
    "AST/CST symbol spans and OBO concept tuples into a masked 4x4x6 feature tensor."
)


def _base_candidates(*, ws_rev: str = WS_REV) -> list[dict]:
    return [
        {
            "candidate_id": "cand-a-eg2-fp32",
            "representation_lane": "semantic_fp32",
            "source_revision": "sha256:aaa111",
            "workspace_revision": ws_rev,
            "node": {"keywords": ["eg2", "vector", "embedding"], "confidence": 0.92},
            "lane_observations": {
                "semantic_fp32": {"cosine_fp32": 0.91, "mrl512_cosine": 0.87, "vector_norm": 1.0},
                "graph_topology": {"pagerank_ppr": 0.44, "community_fit": None},
            },
        },
        {
            "candidate_id": "cand-b-turbo8",
            "representation_lane": "compressed_turbo",
            "source_revision": "sha256:bbb222",
            "workspace_revision": ws_rev,
            "node": {"keywords": ["qdrant", "vector", "rerank"], "confidence": 0.80},
            "lane_observations": {
                "compressed_turbo": {"turbo8_cosine": 0.82, "rank_agreement_r10": 0.86, "quant_distortion_l2": 0.08},
            },
        },
        {
            "candidate_id": "cand-c-lexical-ast-obo",
            "representation_lane": "lexical_ast_obo",
            "source_revision": "sha256:ccc333",
            "workspace_revision": ws_rev,
            "node": {"keywords": ["bm25", "oak", "graph"], "confidence": None},
            "lane_observations": {
                "lexical_ast_obo": {"bm25_score": 0.68, "bm42_score": 0.71, "obo_concept_overlap": 0.55},
            },
        },
    ]


def test_selects_highest_scoring_eligible_candidate_deterministically() -> None:
    res1 = evaluate_three_candidates_v1(PROBLEM, _base_candidates(), expected_workspace_revision=WS_REV)
    res2 = evaluate_three_candidates_v1(PROBLEM, _base_candidates(), expected_workspace_revision=WS_REV)

    assert res1["status"] == "PROPOSAL_ONLY"
    assert res1["canonicalAuthority"] is False
    assert res1["writesPerformed"] is False
    assert res1["newOpenSpecIdsCreated"] == 0
    assert res1["decision"] == "SELECT"
    assert res1["selectedCandidateId"] == "cand-a-eg2-fp32"
    assert res1["selectedRepresentationLane"] == "semantic_fp32"
    assert res1["verdictChecksum"] == res2["verdictChecksum"]


def test_abstains_on_workspace_revision_mismatch_or_missing_lane() -> None:
    cands = _base_candidates(ws_rev="sha256:stale")
    res = evaluate_three_candidates_v1(PROBLEM, cands, expected_workspace_revision=WS_REV)
    assert res["decision"] == "ABSTAIN"
    assert res["selectedCandidateId"] is None
    assert all("WORKSPACE_REVISION_MISMATCH" in c["blockers"] for c in res["candidates"])

    only_two = _base_candidates()[:2]
    res_two = evaluate_three_candidates_v1(PROBLEM, only_two, expected_workspace_revision=WS_REV)
    assert res_two["decision"] == "ABSTAIN"
    assert any("EXPECTED_EXACTLY_3_CANDIDATES" in b for b in res_two["blockers"])


def test_rejects_invented_openspec_owner_id() -> None:
    cands = _base_candidates()
    cands[0]["openspec_owners"] = ["FAKE-TASK-99"]
    with pytest.raises(ValueError, match="SOLVER_UNKNOWN_OPENSPEC_OWNER:FAKE-TASK-99"):
        evaluate_three_candidates_v1(PROBLEM, cands, expected_workspace_revision=WS_REV)

from __future__ import annotations

from pathlib import Path
import re

import pytest

from atlas_graph_runtime.contextual_25_to_rank_13_v1 import (
    CANDIDATE_FEATURE_NAMES_25,
    CONTEXTUAL_25_TO_RANK_13_V1,
    build_fourhead_candidate_row_from_projection_v1,
    project_contextual_25_to_rank_13_v1,
)
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1,
    assemble_13d_candidate_feature_batch_v1,
    assemble_13d_candidate_features_v1,
    atlas_rank_feature_schema_sha256_v1,
)


def _js_source() -> str:
    return (
        Path(__file__).resolve().parents[2]
        / "scripts"
        / "atlas"
        / "audit-embedding-contextual-mlp-aten-v1.mjs"
    ).read_text(encoding="utf-8")


def test_matches_js_25_col_and_13d_abi_exactly() -> None:
    src = _js_source()
    match_25 = re.search(
        r"export const CANDIDATE_FEATURE_NAMES_25 = \[([\s\S]*?)\];", src
    )
    assert match_25 is not None
    js_25 = tuple(re.findall(r"'([a-z0-9_]+)'", match_25.group(1)))
    assert CANDIDATE_FEATURE_NAMES_25 == js_25
    assert CANDIDATE_FEATURE_NAMES_25[2] == "exact_symbol_match"
    assert tuple(m.rank for m in CONTEXTUAL_25_TO_RANK_13_V1) == ATLAS_RANK_FEATURE_NAMES_V1

    assert [(m.rank, m.direct, m.proxies) for m in CONTEXTUAL_25_TO_RANK_13_V1] == [
        ("eg2_768_cos", "semantic_similarity_768", ()),
        ("eg2_512_cos", None, ()),
        ("eg2_256_cos", None, ()),
        ("eg2_128_cos", None, ()),
        ("bm25_csr_norm", "lexical_score", ()),
        ("byte_ngram_csr_norm", None, ()),
        ("obo_overlap", None, ("concept_fit",)),
        ("tree_graphsage_cos", None, ()),
        ("ppr_score", None, ("authority_norm", "graph_distance")),
        ("explicit_symbol_hit", "exact_symbol_match", ()),
        ("user_term_weight_norm", None, ()),
        ("ast_depth_norm", None, ("ast_signal",)),
        ("byte_span_log_norm", None, ()),
    ]

    assert sum(1 for m in CONTEXTUAL_25_TO_RANK_13_V1 if m.correspondence == "DIRECT_REQUIRES_QUALIFICATION") == 3
    assert sum(1 for m in CONTEXTUAL_25_TO_RANK_13_V1 if m.correspondence == "PROXY_ONLY") == 3
    assert sum(1 for m in CONTEXTUAL_25_TO_RANK_13_V1 if m.correspondence == "MISSING_FROM_CONTEXTUAL") == 7


def test_projection_never_aliases_proxies_and_binds_identity() -> None:
    identity = {
        "canonicalId": "c1",
        "sourceRevision": "s1",
        "workspaceRevision": "w1",
        "queryDigest": "q1",
    }
    obs = {
        **identity,
        "qualification": "QUALIFIED",
        "producerRevision": "p1",
        "evidenceRef": "receipt:1",
        "value": 0.7,
    }
    result = project_contextual_25_to_rank_13_v1(
        contextual=[0.7] * 25,
        identity=identity,
        observations={
            "eg2_768_cos": obs,
            "obo_overlap": {**obs, "sourceRevision": "stale"},
        },
    )
    assert result["canonicalAuthority"] is False
    assert result["writesPerformed"] is False
    assert result["featureSchemaSha256"] == atlas_rank_feature_schema_sha256_v1()
    assert result["values"][0] == 0.7
    assert result["values"][6] is None
    assert sum(result["availability"]) == 1
    assert result["dispositions"][6]["correspondence"] == "PROXY_ONLY"
    assert result["dispositions"][1]["correspondence"] == "MISSING_FROM_CONTEXTUAL"

    row = build_fourhead_candidate_row_from_projection_v1(result)
    for change in ({"featureSchemaRevision": "stale"}, {"featureSchemaSha256": "0" * 64}):
        with pytest.raises(ValueError, match="CONTEXTUAL_RANK_PROJECTION_INVALID"):
            build_fourhead_candidate_row_from_projection_v1({**result, **change})
    values_np, mask_np = assemble_13d_candidate_feature_batch_v1([row])
    assert values_np.shape == (1, 13)
    assert mask_np.shape == (1, 13)
    assert bool(mask_np[0, 0]) is True
    assert bool(mask_np[0, 6]) is False
    assert float(values_np[0, 6]) == 0.0
    with pytest.raises(ValueError, match="FEATURE_UNAVAILABLE_AT_INDEX:0:eg2_512_cos"):
        assemble_13d_candidate_features_v1([row])


def test_blank_identity_and_evidence_cannot_qualify() -> None:
    identity = {"canonicalId": "c1", "sourceRevision": "s1", "workspaceRevision": "w1", "queryDigest": "q1"}
    observation = {**identity, "qualification": "QUALIFIED", "producerRevision": "p1", "evidenceRef": " ", "value": 0.5}
    with pytest.raises(ValueError, match="CONTEXTUAL_RANK_IDENTITY_INVALID"):
        project_contextual_25_to_rank_13_v1(contextual=[0.5] * 25, identity={**identity, "queryDigest": " "}, observations={})
    result = project_contextual_25_to_rank_13_v1(
        contextual=[0.5] * 25, identity=identity,
        observations={"eg2_768_cos": observation, "obo_overlap": {**observation, "evidenceRef": "r1", "producerRevision": " "}},
    )
    assert not any(result["availability"])


def test_projection_rejects_mismatch_bool_and_non_binary_symbol_hit() -> None:
    identity = {
        "canonicalId": "c1",
        "sourceRevision": "s1",
        "workspaceRevision": "w1",
        "queryDigest": "q1",
    }
    obs = {
        **identity,
        "qualification": "QUALIFIED",
        "producerRevision": "p1",
        "evidenceRef": "receipt:1",
        "value": 0.7,
    }
    with pytest.raises(ValueError, match="CONTEXTUAL_RANK_DIRECT_VALUE_MISMATCH"):
        project_contextual_25_to_rank_13_v1(
            contextual=[0.9] * 25,
            identity=identity,
            observations={"eg2_768_cos": obs},
        )
    with pytest.raises(ValueError, match="CONTEXTUAL_RANK_VALUE_INVALID"):
        project_contextual_25_to_rank_13_v1(
            contextual=[0.0] * 25,
            identity=identity,
            observations={"explicit_symbol_hit": {**obs, "value": 0.4}},
        )
    with pytest.raises(ValueError, match="CONTEXTUAL_RANK_VALUE_INVALID"):
        project_contextual_25_to_rank_13_v1(
            contextual=[1.0] * 25,
            identity=identity,
            observations={"explicit_symbol_hit": {**obs, "value": True}},
        )

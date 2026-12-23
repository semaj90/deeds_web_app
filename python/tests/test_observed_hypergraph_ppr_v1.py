from copy import deepcopy

import pytest

from atlas_compute.observed_hypergraph_ppr_v1 import bounded_observed_paths_v1, rank_observed_hypergraph_v1
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot


def envelope():
    return {"schema": "atlas.observed-hypergraph-input.v1", "graphRevision": "g",
            "workspaceRevision": "w", "canonicalAuthority": False, "writesPerformed": False,
            "edges": [{"id": "e", "graphRevision": "g", "workspaceRevision": "w",
                       "sourceRevision": "s", "lifecycle": "OBSERVED", "checksum": "c",
                       "evidenceRefs": ["ref"], "members": [
                           {"id": "t", "type": "task", "role": "Task", "ordinal": 0},
                           {"id": "c", "type": "codebase_chunk_index", "role": "SourceChunk", "ordinal": 1},
                           {"id": "p", "type": "packet", "role": "PacketLineage", "ordinal": 2}]}]}


def test_observed_ranking_is_deterministic_and_non_authoritative():
    first = rank_observed_hypergraph_v1(envelope())
    assert first == rank_observed_hypergraph_v1(envelope())
    assert first["ranking"]["converged"]
    assert sum(v for _, v in first["ranking"]["scores"]) == pytest.approx(1)
    assert first["canonicalAuthority"] is False


@pytest.mark.parametrize("field,value", [("workspaceRevision", "stale"), ("lifecycle", "ADMITTED"),
                                        ("sourceRevision", None)])
def test_rejects_unmatched_scope(field, value):
    data = envelope()
    data["edges"][0][field] = value
    with pytest.raises(ValueError, match="OBSERVED_GRAPH_REVISION_OR_LIFECYCLE_INVALID"):
        rank_observed_hypergraph_v1(data)


def test_rejects_duplicate_members_and_facts():
    data = envelope()
    data["edges"][0]["members"][1].update(id="t", type="task")
    with pytest.raises(ValueError, match="DUPLICATE_MEMBER"):
        rank_observed_hypergraph_v1(data)
    data = envelope()
    data["edges"].append(deepcopy(data["edges"][0]))
    with pytest.raises(ValueError, match="FACT_ID_INVALID"):
        rank_observed_hypergraph_v1(data)


def test_role_witnesses_are_bounded_and_seed_checked():
    data = envelope()
    data["seedEntities"] = ["task:t"]
    result = rank_observed_hypergraph_v1(data)["pathsByHopLimit"]
    assert result["0"]["witnesses"] == []
    assert {p["steps"][0]["toRole"] for p in result["1"]["witnesses"]} == {"SourceChunk", "PacketLineage"}
    assert all(p["steps"][0]["fromRole"] == "Task" for p in result["2"]["witnesses"])
    data["seedEntities"] = ["task:missing"]
    with pytest.raises(ValueError, match="SEED_IDENTITY_INVALID"):
        rank_observed_hypergraph_v1(data)


def test_fanout_cap_is_deterministic_and_preserves_roles():
    fact = {"fact_id": "f", "graph_revision": "g", "checksum": "c", "evidence_refs": ["ref"],
            "participant_ids": ["task:t", "chunk:a", "chunk:b", "chunk:c"],
            "participant_node_keys": ["task:t", "chunk:a", "chunk:b", "chunk:c"],
            "participant_roles": ["Task", "Source", "Source", "Source"]}
    snapshot = build_snapshot([fact], graph_revision="g")
    paths, capped = bounded_observed_paths_v1(snapshot, ["task:t"], max_hops=1, max_fanout=2)
    assert capped and [p["target"] for p in paths] == ["chunk:a", "chunk:b"]
    assert all(p["steps"][0]["fromRole"] == "Task" and p["steps"][0]["toRole"] == "Source" for p in paths)
    assert (paths, capped) == bounded_observed_paths_v1(snapshot, ["task:t"], max_hops=1, max_fanout=2)
    all_paths, capped = bounded_observed_paths_v1(snapshot, ["task:t"], max_hops=1)
    assert len(all_paths) == 3 and not capped
    for invalid in (0, 513, True, 1.5):
        with pytest.raises(ValueError, match="FANOUT_BUDGET_INVALID"):
            bounded_observed_paths_v1(snapshot, ["task:t"], max_fanout=invalid)


def test_eligibility_precedes_fanout_and_total_candidate_cap():
    fact = {"fact_id": "f", "graph_revision": "g", "checksum": "c", "evidence_refs": ["ref"],
            "participant_ids": ["task:t", "chunk:a", "chunk:b", "chunk:c"],
            "participant_node_keys": ["task:t", "chunk:a", "chunk:b", "chunk:c"],
            "participant_roles": ["Task", "Source", "Source", "Source"]}
    snapshot = build_snapshot([fact], graph_revision="g")
    paths, capped = bounded_observed_paths_v1(snapshot, ["task:t"], max_fanout=1,
        eligible_entities={"task:t", "chunk:b", "chunk:c"}, max_candidates=2)
    assert capped and [p["target"] for p in paths] == ["chunk:b"]
    assert paths[0]["steps"][0]["toRole"] == "Source"
    paths, capped = bounded_observed_paths_v1(snapshot, ["task:t"],
        eligible_entities={"task:t", "chunk:b", "chunk:c"}, max_candidates=2)
    assert capped and len(paths) == 1
    for options in ({"eligible_entities": {"chunk:b"}}, {"max_candidates": True}, {"max_candidates": 0}):
        with pytest.raises(ValueError):
            bounded_observed_paths_v1(snapshot, ["task:t"], **options)


def test_role_directed_ppr_and_witnesses_exclude_reverse_relations():
    data = envelope()
    data["allowedRoleTransitions"] = [["Task", "SourceChunk"]]
    result = rank_observed_hypergraph_v1(data)
    scores = dict(result["roleRanking"]["scores"])
    assert scores["codebase_chunk_index:c"] > 0
    assert scores["packet:p"] == 0
    assert sum(scores.values()) == pytest.approx(1)
    paths = result["pathsByHopLimit"]["2"]["witnesses"]
    assert [p["target"] for p in paths] == ["codebase_chunk_index:c"]
    data["seedEntities"] = ["codebase_chunk_index:c"]
    reverse = rank_observed_hypergraph_v1(data)
    assert dict(reverse["roleRanking"]["scores"])["task:t"] == 0
    assert reverse["pathsByHopLimit"]["2"]["witnesses"] == []


@pytest.mark.parametrize("transitions", [[], [["Task", "Missing"]], [["Task"]], "Task"])
def test_invalid_role_policy_is_refused(transitions):
    data = envelope()
    data["allowedRoleTransitions"] = transitions
    with pytest.raises(ValueError, match="ROLE_TRANSITIONS_INVALID"):
        rank_observed_hypergraph_v1(data)


@pytest.mark.parametrize("limit", [0, -1, 1001, True, 1.5])
def test_role_iteration_limit_is_bounded(limit):
    with pytest.raises(ValueError, match="OBSERVED_GRAPH_ITERATION_LIMIT_INVALID"):
        rank_observed_hypergraph_v1(envelope(), role_max_iterations=limit)


def test_role_iteration_limit_reports_nonconvergence():
    data = envelope()
    data["allowedRoleTransitions"] = [["Task", "SourceChunk"]]
    result = rank_observed_hypergraph_v1(data, role_max_iterations=1)
    assert result["roleRanking"]["iterations"] == 1
    assert not result["roleRanking"]["converged"]

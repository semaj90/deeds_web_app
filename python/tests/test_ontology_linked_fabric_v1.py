from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parent_atlas_ontology.ontology_linked_fabric_v1 import (
    BLOCKED_OAK08_IS_A_TRIPLES,
    bounded_bfs_neighbors,
    build_ace_packet_chain,
    build_ontology_indexes,
    normalize_arity4_hyperedge,
)


def test_build_ontology_indexes_dedupes_and_quarantines_blocked_isa() -> None:
    triples = [
        ("openspec:taskboard:a", "MENTIONS_CONCEPT", "ATLASDOM:database"),
        ("openspec:taskboard:a", "MENTIONS_CONCEPT", "ATLASDOM:database"),
        ("openspec:taskboard:b", "MENTIONS_CONCEPT", "ATLASDOM:database.postgresql"),
        *BLOCKED_OAK08_IS_A_TRIPLES,
    ]
    idx = build_ontology_indexes(triples)
    assert idx["canonicalAuthority"] is False
    assert idx["uniqueTripleCount"] == 2
    assert idx["quarantinedCount"] == 4
    assert "ATLASDOM:database.postgresql" not in idx["forward"]
    assert idx["reverse"]["ATLASDOM:database"] == [("MENTIONS_CONCEPT", "openspec:taskboard:a")]
    assert idx["byPredicate"]["MENTIONS_CONCEPT"] == [
        ("openspec:taskboard:a", "ATLASDOM:database"),
        ("openspec:taskboard:b", "ATLASDOM:database.postgresql"),
    ]


def test_bounded_bfs_neighbors_respects_depth_and_cycles() -> None:
    adj = {
        "A": [("r", "B"), ("r", "C")],
        "B": [("r", "A"), ("r", "D")],
        "C": [("r", "E")],
        "D": [("r", "F")],
    }
    hits = bounded_bfs_neighbors(adj, "A", max_depth=1, max_nodes=10)
    assert [h["id"] for h in hits] == ["A", "B", "C"]


def test_normalize_arity4_preserves_kind_literal_and_marks_prefix_strip() -> None:
    row = {
        "hyperedge_id": "0785aad9-757a-4681-a70e-688ba3890eaa",
        "contract_hyperedge_id": "hyperedge:3823bb9e2518dc2c26b6a055320c1bfa",
        "relation_type": "IMPLEMENTS_TASK_EVIDENCE",
        "members": [
            {"ordinal": 0, "role": "Task", "memberType": "kanban_tasks", "memberId": "kanban:GAP-P5"},
            {"ordinal": 1, "role": "PacketLineage", "memberType": "atlas_packet_chunk_lineage", "memberId": "ace:packet:0051e908c9be"},
            {"ordinal": 2, "role": "SourceChunk", "memberType": "codebase_chunk_index", "memberId": "d1afae25-b754-4866-aab9-f0b2a5d081b7"},
            {"ordinal": 3, "role": "SymbolOrKind", "memberType": "codebase_chunk_index", "memberId": "module"},
        ],
    }
    out = normalize_arity4_hyperedge(
        row,
        chunk_found_ids={"d1afae25-b754-4866-aab9-f0b2a5d081b7"},
        packet_found_keys={"ace:packet:0051e908c9be"},
        task_found_ids={"GAP-P5"},
    )
    assert out["canonicalAuthority"] is False
    assert out["admissionAuthorized"] is False
    assert out["arity"] == 4
    by_role = {p["role"]: p for p in out["participants"]}
    assert by_role["Task"]["resolution"] == "PREFIX_STRIP_BACKING_ROW_FOUND"
    assert by_role["Task"]["normalizedId"] == "GAP-P5"
    assert by_role["SourceChunk"]["resolution"] == "BACKING_ROW_FOUND"
    assert by_role["PacketLineage"]["resolution"] == "BACKING_ROW_FOUND_MEMBERSHIP_REVIEW"
    assert by_role["SymbolOrKind"]["kind"] == "KindLiteral"
    assert by_role["SymbolOrKind"]["value"] == "module"
    assert by_role["SymbolOrKind"]["resolution"] == "TYPE_REVIEW_REQUIRED"


def test_build_ace_packet_chain_links_and_flattens() -> None:
    chain = build_ace_packet_chain(
        packet_key="openspec:taskboard:demo",
        task_intent={"change": "demo"},
        ontology_context={"concepts": ["ATLASDOM:graph"]},
        source_evidence={"sourceRef": "openspec/changes/demo/tasks.md"},
        feature_summary={"withMentions": 1},
        recommendation_context={"status": "PROPOSAL_ONLY"},
    )
    assert chain["canonicalAuthority"] is False
    assert chain["head"] == "packet-node-001"
    assert chain["tail"] == "packet-node-005"
    assert chain["orderedKinds"] == [
        "TaskIntent",
        "OntologyContext",
        "SourceEvidence",
        "FeatureSummary",
        "RecommendationContext",
    ]
    cur = chain["head"]
    walked = []
    while cur is not None:
        node = chain["nodes"][cur]
        walked.append(node["kind"])
        cur = node["next"]
    assert walked == chain["orderedKinds"]
    assert len(chain["flatArray"]) == 5

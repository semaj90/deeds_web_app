from __future__ import annotations

import importlib.util
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[2] / "scripts/atlas/audit-kag-multigraph-vs-dag-v1.py"
SPEC = importlib.util.spec_from_file_location("audit_kag_multigraph_vs_dag_v1", SCRIPT_PATH)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def test_kag_multigraph_and_ontology_dag_are_clean_acyclic_with_zero_unresolved_curies() -> None:
    res = mod.audit_kag_multigraph_and_ontology_dag_v1()
    assert res["canonicalAuthority"] is False
    assert res["databaseWritesPerformed"] is False
    assert res["owlExistentialSparqlVerified"] is True
    assert res["knowledgeMultiGraph"]["graphType"] == "nx.MultiDiGraph"
    assert res["knowledgeMultiGraph"]["nodes"] >= 149
    assert res["ontologyDag"]["isDirectedAcyclicGraph"] is True
    assert res["ontologyDag"]["cycles"] == []
    assert res["ontologyDag"]["quarantinedCycleEdges"] == []
    assert res["ontologyDag"]["dagPromotionEligible"] is True
    assert res["hygiene"]["unresolvedCuries"] == []
    assert res["hygiene"]["duplicateConceptIds"] == []
    assert res["stage5Rehearsal"]["totalCorpora"] == 26
    assert res["stage5Rehearsal"]["stage5ReviewEligibleCount"] == 13
    assert res["stage5Rehearsal"]["pg18ExternalDocsUpsertedCount"] == 1


def test_dag_cycle_edge_quarantine_and_deterministic_uuidv8_synthesis() -> None:
    import networkx as nx
    import uuid

    g = nx.DiGraph()
    g.add_edge("ATLASDOM:a", "ATLASDOM:b", predicate="is_a")
    g.add_edge("ATLASDOM:b", "ATLASDOM:a", predicate="is_a")
    quarantined = mod.quarantine_dag_cycle_edges_v1(g)
    assert len(quarantined) >= 1
    assert quarantined[0]["status"] == "QUARANTINED_CYCLE_EDGE"

    u1 = mod.synthesize_sidecar_uuidv8_v1(0xA, "deadbeef1234", 4096)
    u2 = mod.synthesize_sidecar_uuidv8_v1(0xA, "deadbeef1234", 4096)
    u3 = mod.synthesize_sidecar_uuidv8_v1(0xA, "deadbeef1234", 4097)
    assert u1 == u2
    assert u1["uuid"] != u3["uuid"]
    parsed = uuid.UUID(u1["uuid"])
    assert parsed.version == 8
    assert u1["uuid"].startswith("a")
    assert u1["canonicalAuthority"] is False
    assert u1["proposalOnly"] is True

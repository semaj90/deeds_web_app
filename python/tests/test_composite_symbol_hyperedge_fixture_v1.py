"""PASS 7E fixture: composite symbol coverage -> arity>=3 role-labeled hyperedge (no production write)."""
import hashlib, json, sys, pathlib
import pytest
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from atlas_compute.symbol_span_coverage_v1 import ChunkSpan, build_composite_packet_descriptor
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot, build_role_incidence_csr_v1

REV, GRAPH = "sha256:src1", "graph-fixture-1"
CHUNKS = [ChunkSpan("c1", REV, 0, 25), ChunkSpan("c2", REV, 25, 50)]
HASHES = {"c1": "h1", "c2": "h2"}


def descriptor(chunks=CHUNKS):
    return build_composite_packet_descriptor("sv1", "pk1", (10, 40), REV, chunks, HASHES)


def fact_from(desc, feature="feat:search", concept="OBO:retrieval", order=None):
    members = [m["chunkId"] for m in desc["members"]]
    nodes = [("symbol_version", "symbol:" + desc["symbolVersionId"])]
    nodes += [("covering_chunk", "chunk:" + c) for c in members]
    nodes += [("feature", "feature:" + feature), ("obo_concept", "concept:" + concept)]
    if order:
        nodes = [nodes[i] for i in order]
    body = json.dumps({"d": desc["symbolVersionId"], "m": members, "f": feature, "c": concept}, sort_keys=True)
    return dict(fact_id="coverage:" + desc["symbolVersionId"], graph_revision=GRAPH,
                checksum=hashlib.sha256(body.encode()).hexdigest(),
                evidence_refs=["src:" + REV] + ["chunk:" + c + ":" + HASHES[c] for c in members],
                participant_ids=[n[1] for n in nodes], participant_roles=[n[0] for n in nodes],
                participant_node_keys=[n[1] for n in nodes])


def test_arity_and_roles_preserved():
    f = fact_from(descriptor())
    assert len(f["participant_ids"]) == 5 >= 3
    csr = build_role_incidence_csr_v1(build_snapshot([f], graph_revision=GRAPH))
    assert set(csr["roles"]) == {"symbol_version", "covering_chunk", "feature", "obo_concept"}
    assert len(csr["roles"]["covering_chunk"]["indices"]) == 2
    assert csr["canonicalAuthority"] is False


def test_incidence_is_deterministic_under_participant_order():
    a = build_role_incidence_csr_v1(build_snapshot([fact_from(descriptor())], graph_revision=GRAPH))
    b = build_role_incidence_csr_v1(build_snapshot([fact_from(descriptor(), order=[4, 2, 0, 3, 1])], graph_revision=GRAPH))
    assert a["matrixChecksum"] == b["matrixChecksum"]


def test_gap_descriptor_cannot_become_a_fact():
    d = build_composite_packet_descriptor("sv2", "pk", (10, 40), REV, [ChunkSpan("c1", REV, 0, 20), ChunkSpan("c2", REV, 25, 50)], HASHES)
    assert d["admitted"] is False


def test_fact_without_evidence_is_refused():
    f = fact_from(descriptor()); f["evidence_refs"] = []
    with pytest.raises(ValueError, match="GRAPH_FACT_EVIDENCE_REQUIRED"):
        build_snapshot([f], graph_revision=GRAPH)


def test_stale_graph_revision_is_refused():
    with pytest.raises(ValueError, match="GRAPH_FACT_REVISION_MISMATCH"):
        build_snapshot([fact_from(descriptor())], graph_revision="graph-fixture-2")

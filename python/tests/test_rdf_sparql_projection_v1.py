from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from parent_atlas_ontology.rdf_sparql_projection_v1 import (
    MATHEMATICAL_SPACE_IDENTITIES,
    build_arity4_rdf_graph,
    build_hypergraph_incidence_and_laplacian,
    run_readonly_sparql,
    unit_hypersphere_normalize,
)


SAMPLE_HYPEREDGES = [
    {
        "hyperedgeId": "edge-001",
        "lifecycle": "OBSERVED",
        "participants": [
            {"role": "Task", "originalId": "kanban:GAP-P5", "normalizedId": "GAP-P5", "resolution": "PREFIX_STRIP_BACKING_ROW_FOUND"},
            {"role": "SourceChunk", "originalId": "chunk-a", "resolution": "BACKING_ROW_FOUND"},
            {"role": "PacketLineage", "originalId": "ace:packet:1", "resolution": "BACKING_ROW_FOUND_MEMBERSHIP_REVIEW"},
            {"role": "SymbolOrKind", "value": "module", "resolution": "TYPE_REVIEW_REQUIRED"},
        ],
    },
    {
        "hyperedgeId": "edge-002",
        "lifecycle": "OBSERVED",
        "participants": [
            {"role": "Task", "originalId": "kanban:GAP-P5", "normalizedId": "GAP-P5", "resolution": "PREFIX_STRIP_BACKING_ROW_FOUND"},
            {"role": "SourceChunk", "originalId": "chunk-b", "resolution": "BACKING_ROW_FOUND"},
            {"role": "PacketLineage", "originalId": "ace:packet:2", "resolution": "BACKING_ROW_FOUND_MEMBERSHIP_REVIEW"},
            {"role": "SymbolOrKind", "value": "module", "resolution": "TYPE_REVIEW_REQUIRED"},
        ],
    },
]


def test_rdf_projection_and_readonly_sparql() -> None:
    g = build_arity4_rdf_graph(
        SAMPLE_HYPEREDGES,
        mention_triples=[("openspec:taskboard:demo", "MENTIONS_CONCEPT", "ATLASDOM:graph")],
        quarantined_triples=[("ATLASDOM:database.postgresql", "is_a", "ATLASDOM:database")],
    )
    rows = run_readonly_sparql(
        g,
        """
        PREFIX atlas: <urn:atlas:>
        SELECT ?edge ?task ?chunk ?kind ?packet WHERE {
          ?edge a atlas:ImplementationEvidence ;
                atlas:task ?task ;
                atlas:sourceChunk ?chunk ;
                atlas:symbolKind ?kind ;
                atlas:packetLineage ?packet .
        } ORDER BY ?edge
        """,
    )
    assert len(rows) == 2
    assert rows[0]["kind"] == "module"
    assert rows[0]["chunk"].endswith("chunk-a")

    # Quarantined triple must NOT exist as rdfs:subClassOf
    sub_rows = run_readonly_sparql(
        g,
        "PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> SELECT ?s ?o WHERE { ?s rdfs:subClassOf ?o . }",
    )
    assert sub_rows == []


def test_sparql_update_is_rejected() -> None:
    g = build_arity4_rdf_graph(SAMPLE_HYPEREDGES)
    for forbidden in [
        "INSERT DATA { <urn:a> <urn:b> <urn:c> }",
        "DELETE WHERE { ?s ?p ?o }",
        "DROP GRAPH <urn:g>",
        "CLEAR ALL",
    ]:
        with pytest.raises(ValueError, match="SPARQL_UPDATE_FORBIDDEN_READ_ONLY_LANE"):
            run_readonly_sparql(g, forbidden)


@pytest.mark.parametrize('query', [
    'SELECT * WHERE { SERVICE <https://example.org/sparql> { ?s ?p ?o } }',
    'ASK { { SELECT * WHERE { SERVICE SILENT <https://example.org/sparql> { ?s ?p ?o } } } }',
    'SELECT * FROM <https://example.org/graph> WHERE { ?s ?p ?o }',
    'SELECT * FROM NAMED <https://example.org/graph> WHERE { GRAPH ?g { ?s ?p ?o } }',
])
def test_readonly_queries_cannot_load_external_data(query):
    with pytest.raises(ValueError, match='SPARQL_EXTERNAL_DATA_FORBIDDEN'):
        run_readonly_sparql(build_arity4_rdf_graph(SAMPLE_HYPEREDGES), query)


def test_hypergraph_laplacian_properties() -> None:
    res = build_hypergraph_incidence_and_laplacian(SAMPLE_HYPEREDGES)
    assert res["canonicalAuthority"] is False
    assert res["hyperedgeCount"] == 2
    assert res["membershipCount"] == 8
    assert res["vertexCount"] == 6  # Task:kanban:GAP-P5 & SymbolOrKind:module shared
    assert res["isolatedVertexCount"] == 0
    assert res["eigenvalueMin"] >= -1e-9
    assert res["eigenvalueMax"] <= 2.0 + 1e-9
    assert res["symmetricMaxDiff"] == 0.0
    assert res["spectralGap"] is not None and res["spectralGap"] > 0.0


def test_unit_hypersphere_and_space_identity_separation() -> None:
    out = unit_hypersphere_normalize(np.array([[3.0, 4.0], [0.0, 0.0]]))
    assert np.allclose(out[0], [0.6, 0.8])
    assert np.allclose(out[1], [0.0, 0.0])
    assert "Manifold4DCoordinatesV1" in MATHEMATICAL_SPACE_IDENTITIES
    assert "semantic-unit-sphere" in MATHEMATICAL_SPACE_IDENTITIES
    assert MATHEMATICAL_SPACE_IDENTITIES["Manifold4DCoordinatesV1"]["metric"].startswith("heterogeneous_")


def test_math_owner_rdf_exact_declarations_and_ambiguous_source(tmp_path):
    import hashlib
    import runpy

    pytest.importorskip("tree_sitter_python")
    root = Path(__file__).resolve().parents[2]
    reader = runpy.run_path(str(root / "scripts/atlas/build-wave16-rdf-spectral-proof-v1.py"))["math_owner_evidence"]
    result = reader(root)
    assert result["sparqlRows"] == len(result["owners"]) == 14
    assert result["canonicalAuthority"] is False
    for owner in result["owners"]:
        data = (root / owner["sourceRef"]).read_bytes()
        span = data[owner["byteStart"]:owner["byteEnd"]]
        assert "sha256:" + hashlib.sha256(span).hexdigest() == owner["spanSha256"]
        assert span.startswith((b"def " + owner["symbol"].encode(), b"class " + owner["symbol"].encode()))
    first = result["owners"][0]
    path = tmp_path / first["sourceRef"]
    path.parent.mkdir(parents=True)
    path.write_text(f"def {first['symbol']}(): pass\n" * 2, encoding="utf8")
    with pytest.raises(ValueError, match="MISSING_OR_AMBIGUOUS"):
        reader(tmp_path)
    path.write_text("def incomplete(", encoding="utf8")
    with pytest.raises(ValueError, match="PARSE_ERROR"):
        reader(tmp_path)

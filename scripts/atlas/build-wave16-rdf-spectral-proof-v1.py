#!/usr/bin/env python
"""Generate read-only Wave 16 RDF/Turtle, SPARQL query, and hypergraph Laplacian proof.

Reads:
  - .tmp/atlas/wave16-ontology-fabric-v1/arity4-normalized-proposals.json
  - .tmp/atlas/wave16-ontology-fabric-v1/ontology-adjacency-indexes.json

Writes strictly under .tmp/atlas/wave16-rdf-spectral-v1/ (canonicalAuthority=False).
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.rdf_sparql_projection_v1 import (  # noqa: E402
    MATHEMATICAL_SPACE_IDENTITIES,
    build_arity4_rdf_graph,
    build_hypergraph_incidence_and_laplacian,
    run_readonly_sparql,
)

IN_DIR = ROOT / ".tmp/atlas/wave16-ontology-fabric-v1"
OUT_DIR = ROOT / ".tmp/atlas/wave16-rdf-spectral-v1"


def sha(b: bytes) -> str:
    return "sha256:" + hashlib.sha256(b).hexdigest()


def main() -> None:
    arity4 = json.loads((IN_DIR / "arity4-normalized-proposals.json").read_text(encoding="utf-8"))["hyperedges"]
    adj = json.loads((IN_DIR / "ontology-adjacency-indexes.json").read_text(encoding="utf-8"))
    mention_triples = [
        (s, "MENTIONS_CONCEPT", o)
        for s, o in adj.get("byPredicate", {}).get("MENTIONS_CONCEPT", [])
    ]
    quarantined = [tuple(x) for x in adj.get("quarantinedTriples", [])]

    g = build_arity4_rdf_graph(arity4, mention_triples=mention_triples, quarantined_triples=quarantined)
    sparql_arity4 = """
    PREFIX atlas: <urn:atlas:>
    SELECT ?edge ?task ?chunk ?kind ?packet ?taskRes ?normTask WHERE {
      ?edge a atlas:ImplementationEvidence ;
            atlas:task ?task ;
            atlas:taskResolution ?taskRes ;
            atlas:sourceChunk ?chunk ;
            atlas:symbolKind ?kind ;
            atlas:packetLineage ?packet .
      OPTIONAL { ?edge atlas:taskNormalizedId ?normTask . }
    } ORDER BY ?edge LIMIT 25
    """
    arity4_rows = run_readonly_sparql(g, sparql_arity4)
    mention_count_rows = run_readonly_sparql(
        g,
        """
        SELECT (COUNT(*) AS ?c) WHERE {
          ?s <urn:atlas:pred:MENTIONS_CONCEPT> ?o .
        }
        """,
    )
    subclass_leak_rows = run_readonly_sparql(
        g,
        "PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> SELECT ?s ?o WHERE { ?s rdfs:subClassOf ?o . }",
    )
    spectral = build_hypergraph_incidence_and_laplacian(arity4)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ttl_bytes = g.serialize(format="turtle").encode("utf-8")
    (OUT_DIR / "wave16-derived-projection.ttl").write_bytes(ttl_bytes)

    summary = {
        "schema": "atlas.wave16-rdf-sparql-spectral-report.v1",
        "canonicalAuthority": False,
        "writes": {"db": 0, "neo4j": 0, "qdrant": 0, "valkey": 0},
        "rdfTriples": len(g),
        "turtleBytes": len(ttl_bytes),
        "turtleSha256": sha(ttl_bytes),
        "sparqlArity4Rows": len(arity4_rows),
        "sparqlMentionTripleCount": int(mention_count_rows[0]["c"]),
        "quarantinedSubclassLeaks": len(subclass_leak_rows),
        "hypergraphLaplacian": spectral,
        "mathematicalSpaceIdentities": list(MATHEMATICAL_SPACE_IDENTITIES.keys()),
        "sampleSparqlRows": arity4_rows[:3],
    }
    (OUT_DIR / "report.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    (OUT_DIR / "space-identities.json").write_text(json.dumps(MATHEMATICAL_SPACE_IDENTITIES, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()

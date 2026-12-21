#!/usr/bin/env python
"""Generate read-only Wave 16 RDF/Turtle, SPARQL query, and hypergraph Laplacian proof.

Reads:
  - .tmp/atlas/wave16-ontology-fabric-v1/arity4-normalized-proposals.json
  - .tmp/atlas/wave16-ontology-fabric-v1/ontology-adjacency-indexes.json

Writes strictly under .tmp/atlas/wave16-rdf-spectral-v1/ (canonicalAuthority=False).
"""
from __future__ import annotations

import argparse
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


def math_owner_evidence(root: Path) -> dict:
    """Source declarations only. Never import, dispatch or train the observed helpers."""
    from importlib.metadata import version
    from tree_sitter import Language, Parser
    import tree_sitter_python
    from rdflib import BNode, Graph, Literal, RDF
    from parent_atlas_ontology.rdf_sparql_projection_v1 import ATLAS

    # A producer field is a possible observation contract, never an approved feature ID.
    targets = [
        ('Normalized hypergraph Laplacian', 'parent_atlas_ontology/rdf_sparql_projection_v1.py',
         'build_hypergraph_incidence_and_laplacian', None),
        ('Spectral eigenvectors', 'atlas_compute/spectral_reference.py', 'hypergraph_spectral_sparse_v1', None),
        ('Spectral diffusion', 'atlas_compute/sparse_spectral_labels_v1.py', 'solve_sparse_spectral_labels_v1', None),
        ('Personalized PageRank', 'atlas_compute/spectral_reference.py',
         'hypergraph_personalized_pagerank_sparse', 'personalized_pagerank'),
        ('Spherical K-means', 'atlas_compute/unsupervised_topology_tang_pipeline_v1.py',
         'fit_kmeans_and_emeans_v1', 'kmeans_cluster_id'),
        ('Repulsive E-means', 'atlas_compute/unsupervised_topology_tang_pipeline_v1.py',
         'fit_emeans_bounded_v1', None),
        ('SOM lattice', 'atlas_compute/som.py', 'build_som_ordinal_assignments_v1', 'som_row,som_col'),
        ('UMAP dispatcher with fallback', 'atlas_graph_runtime/cuml_executor.py', 'cuml_umap_transform', None),
        ('Centered PCA', 'pca_svd_representation_baseline_v1.py', 'fit_centered_pca_basis_v1', None),
        ('Uncentered SVD', 'pca_svd_representation_baseline_v1.py', 'fit_uncentered_svd_basis_v1', None),
        ('Logistic regression', 'atlas_graph_runtime/unknown_path_nb_logreg_classifier_v1.py',
         'LogisticRegressionPathClassifierV1', None),
        ('Multinomial Naive Bayes', 'atlas_graph_runtime/unknown_path_nb_logreg_classifier_v1.py',
         'MultinomialNaiveBayesPathClassifierV1', None),
        ('Binary polynomial interactions', 'atlas_compute/graph_search_subhelpers_v1.py', 'binary_polynomial', None),
        ('Policy coordinates', 'atlas_external_doc_hypergraph_v2.py', 'Manifold4DCoordinatesV1', None),
    ]
    parser = Parser(Language(tree_sitter_python.language()))
    graph, files, rows = Graph(), {}, []
    for label, path, symbol, producer in targets:
        ref = 'python/' + path
        if ref not in files:
            source = (root / ref).resolve(strict=True)
            source.relative_to(root.resolve())
            if source.stat().st_size > 8 * 1024 * 1024:
                raise ValueError('MATH_SOURCE_OVERSIZE')
            data = source.read_bytes()
            tree = parser.parse(data)
            if tree.root_node.has_error:
                raise ValueError('MATH_SOURCE_PARSE_ERROR:' + ref)
            files[ref] = (data, tree)
        data, tree = files[ref]
        matches = []
        for node in tree.root_node.named_children:
            if node.type == 'decorated_definition':
                node = node.child_by_field_name('definition')
            if node.type in ('function_definition', 'class_definition') and (
                    node.child_by_field_name('name').text == symbol.encode()):
                matches.append(node)
        if len(matches) != 1:
            raise ValueError('MATH_DECLARATION_MISSING_OR_AMBIGUOUS:' + symbol)
        node = matches[0]
        evidence = dict(label=label, sourceRef=ref, symbol=symbol, sourceRevision=sha(data),
                        byteStart=node.start_byte, byteEnd=node.end_byte, spanSha256=sha(node.text))
        witness = BNode()
        graph.add((witness, RDF.type, ATLAS.HelperDeclaration))
        for field, value in evidence.items():
            graph.add((witness, ATLAS[field], Literal(value)))
        rows.append({**evidence, 'producerField': producer})

    observed = run_readonly_sparql(graph, """
      PREFIX a: <urn:atlas:>
      SELECT ?label ?sourceRef ?symbol ?sourceRevision ?byteStart ?byteEnd ?spanSha256 WHERE {
        ?w a a:HelperDeclaration ; a:label ?label ; a:sourceRef ?sourceRef ; a:symbol ?symbol ;
           a:sourceRevision ?sourceRevision ; a:byteStart ?byteStart ; a:byteEnd ?byteEnd ; a:spanSha256 ?spanSha256 .
      } ORDER BY ?label
    """)
    expected = [{k: str(v) for k, v in row.items() if k != 'producerField'} for row in rows]
    if observed != sorted(expected, key=lambda r: r['label']):
        raise ValueError('MATH_DECLARATION_RDF_READBACK_MISMATCH')
    return {'owners': rows, 'sparqlRows': len(observed), 'canonicalAuthority': False,
            'versions': {p: version(p) for p in ('tree-sitter', 'tree-sitter-python', 'rdflib')}}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--math-owners', action='store_true', help='Only emit local declaration evidence to stdout')
    if parser.parse_args().math_owners:
        print(json.dumps(math_owner_evidence(ROOT)))
        return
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

"""Read-only RDF/SPARQL projection and hypergraph incidence/Laplacian helper.

Uses the already-installed ``rdflib 7.6.0`` (host + :8095) and ``numpy``/``scipy``.
Strictly derived, non-canonical (``canonicalAuthority=False``). Never runs SPARQL Update
mutations, never persists to PostgreSQL/Neo4j/Qdrant/Valkey, and preserves distinct
representation space identities rather than aliasing heterogeneous 4D coordinates.
"""
from __future__ import annotations

import re
from typing import Any, Sequence

import numpy as np
from rdflib import Graph, Literal, Namespace, URIRef
from rdflib.namespace import RDF, RDFS
from rdflib.plugins.sparql import prepareQuery
from rdflib.plugins.sparql.parserutils import CompValue

ATLAS = Namespace("urn:atlas:")

# Read-only guard: reject SPARQL Update forms before parsing/execution.
_SPARQL_UPDATE_RE = re.compile(
    r"\b(INSERT|DELETE|LOAD|CLEAR|CREATE|DROP|COPY|MOVE|ADD|WITH)\b",
    re.IGNORECASE,
)

# Explicit separate mathematical spaces; never alias Manifold4DCoordinatesV1 to a hypersphere or quaternion.
MATHEMATICAL_SPACE_IDENTITIES: dict[str, dict[str, Any]] = {
    "semantic-unit-sphere": {
        "space": "S^767 (L2-normalized EG2 768D)",
        "existingOwner": "codebase_chunk_index.content_embedding_768",
        "dimension": 768,
        "metric": "cosine_dot_on_unit_norm",
        "canonicalAuthority": False,
    },
    "pca-4d": {
        "space": "Linear 4D PCA projection",
        "existingOwner": "derived_projection",
        "dimension": 4,
        "metric": "euclidean_linear_basis",
        "canonicalAuthority": False,
    },
    "spectral-4d": {
        "space": "Laplacian eigenvector 4D topology projection",
        "existingOwner": "python/atlas_compute/spectral_reference.py",
        "dimension": 4,
        "metric": "normalized_laplacian_eigenvectors",
        "canonicalAuthority": False,
    },
    "umap-4d": {
        "space": "Nonlinear 4D UMAP manifold projection",
        "existingOwner": "derived_projection (umap 0.5.9.post2 host-only)",
        "dimension": 4,
        "metric": "local_fuzzy_simplicial_set",
        "canonicalAuthority": False,
    },
    "Manifold4DCoordinatesV1": {
        "space": "Heterogeneous policy/SOM/centroid coords (x,y=SOM, z=centroid cos dist, w=GRPO reward)",
        "existingOwner": "python/atlas_external_doc_hypergraph_v2.py:51",
        "dimension": 4,
        "metric": "heterogeneous_do_not_treat_as_hypersphere_or_quaternion",
        "canonicalAuthority": False,
    },
    "quaternion-rotation": {
        "space": "Unit quaternion S^3 rotation representation",
        "existingOwner": "native/simd rotation kernels",
        "dimension": 4,
        "metric": "hamilton_rotation_only",
        "canonicalAuthority": False,
    },
}


def build_arity4_rdf_graph(
    hyperedges: Sequence[dict[str, Any]],
    *,
    mention_triples: Sequence[tuple[str, str, str]] = (),
    quarantined_triples: Sequence[tuple[str, str, str]] = (),
) -> Graph:
    """Project normalized arity-4 hyperedges and mention triples into an in-memory RDF graph.

    Quarantined OAK-08 triples are NOT added as ``rdfs:subClassOf`` edges; they are
    only recorded as explicit ``atlas:QuarantinedTaxonomyProposal`` nodes when passed.
    """
    g = Graph()
    g.bind("atlas", ATLAS)
    g.bind("rdfs", RDFS)

    for edge in hyperedges:
        eid = edge.get("hyperedgeId") or edge.get("contractHyperedgeId")
        if not eid:
            continue
        enode = URIRef(f"urn:atlas:edge:{eid}")
        g.add((enode, RDF.type, ATLAS.ImplementationEvidence))
        g.add((enode, ATLAS.canonicalAuthority, Literal(False)))
        g.add((enode, ATLAS.admissionAuthorized, Literal(False)))
        if edge.get("lifecycle"):
            g.add((enode, ATLAS.lifecycle, Literal(str(edge["lifecycle"]))))
        if edge.get("sourceRevision"):
            g.add((enode, ATLAS.sourceRevision, Literal(str(edge["sourceRevision"]))))

        for p in edge.get("participants") or []:
            role = p.get("role")
            if role == "Task":
                orig = str(p.get("originalId") or "")
                g.add((enode, ATLAS.task, URIRef(f"urn:atlas:task:{orig}")))
                g.add((enode, ATLAS.taskResolution, Literal(str(p.get("resolution") or "UNRESOLVED"))))
                if p.get("normalizedId"):
                    g.add((enode, ATLAS.taskNormalizedId, Literal(str(p["normalizedId"]))))
            elif role == "SourceChunk":
                orig = str(p.get("originalId") or "")
                g.add((enode, ATLAS.sourceChunk, URIRef(f"urn:atlas:chunk:{orig}")))
            elif role == "PacketLineage":
                orig = str(p.get("originalId") or "")
                g.add((enode, ATLAS.packetLineage, URIRef(f"urn:atlas:packet:{orig}")))
            elif role == "SymbolOrKind":
                g.add((enode, ATLAS.symbolKind, Literal(str(p.get("value") or ""))))
                g.add((enode, ATLAS.symbolKindResolution, Literal(str(p.get("resolution") or "TYPE_REVIEW_REQUIRED"))))

    for subj, pred, obj in mention_triples:
        s_uri = URIRef(f"urn:atlas:entity:{subj}")
        o_uri = URIRef(f"urn:atlas:concept:{obj}")
        p_uri = URIRef(f"urn:atlas:pred:{pred}")
        g.add((s_uri, p_uri, o_uri))

    for idx, (subj, pred, obj) in enumerate(quarantined_triples):
        qnode = URIRef(f"urn:atlas:quarantined:{idx}")
        g.add((qnode, RDF.type, ATLAS.QuarantinedTaxonomyProposal))
        g.add((qnode, ATLAS.subject, URIRef(f"urn:atlas:concept:{subj}")))
        g.add((qnode, ATLAS.predicate, Literal(pred)))
        g.add((qnode, ATLAS.object, URIRef(f"urn:atlas:concept:{obj}")))
        g.add((qnode, ATLAS.status, Literal("BLOCKED_OAK08_REVIEW_REQUIRED")))

    return g


def run_readonly_sparql(graph: Graph, query: str) -> list[dict[str, Any]]:
    """Execute a strictly read-only SPARQL query (rejects SPARQL Update keywords)."""
    # Only strip '#' comments outside <...> IRIs so prefixes like rdf-schema# survive.
    stripped = re.sub(r"<[^>]*>", " ", query)
    stripped = re.sub(r"#.*$", "", stripped, flags=re.MULTILINE)
    if _SPARQL_UPDATE_RE.search(stripped):
        raise ValueError("SPARQL_UPDATE_FORBIDDEN_READ_ONLY_LANE")
    if not re.search(r"\b(SELECT|ASK|CONSTRUCT)\b", stripped, re.IGNORECASE):
        raise ValueError("SPARQL_QUERY_FORM_REQUIRED")
    # SELECT can still trigger network access through SERVICE or FROM. Inspect
    # the parsed algebra before handing it to the evaluator.
    prepared = prepareQuery(query)
    def check_local(node):
        if isinstance(node, CompValue):
            if node.name == 'ServiceGraphPattern' or ('datasetClause' in node and node['datasetClause']):
                raise ValueError('SPARQL_EXTERNAL_DATA_FORBIDDEN')
            for value in node.values():
                check_local(value)
        elif isinstance(node, (list, tuple)):
            for value in node:
                check_local(value)
        elif isinstance(node, dict):
            for value in node.values():
                check_local(value)
    check_local(prepared.algebra)
    qres = graph.query(prepared)
    if qres.type == "ASK":
        return [{"askAnswer": bool(qres.askAnswer)}]
    if qres.type == "SELECT":
        vars_ = [str(v) for v in (qres.vars or [])]
        return [{v: str(row[i]) if row[i] is not None else None for i, v in enumerate(vars_)} for row in qres]
    return [{"s": str(s), "p": str(p), "o": str(o)} for s, p, o in qres]


def build_hypergraph_incidence_and_laplacian(
    hyperedges: Sequence[dict[str, Any]],
) -> dict[str, Any]:
    """Build incidence matrix H (|V| x |E|) and normalized hypergraph Laplacian L_H.

    Formula: L_H = I - D_v^{-1/2} H W D_e^{-1} H^T D_v^{-1/2}
    Handles isolated/zero-degree vertices and empty edges explicitly (0 inverse).
    """
    vertices: list[str] = []
    v_index: dict[str, int] = {}
    edge_ids: list[str] = []
    memberships: list[tuple[int, int]] = []

    for edge in hyperedges:
        eid = str(edge.get("hyperedgeId") or edge.get("contractHyperedgeId") or "")
        if not eid:
            continue
        e_idx = len(edge_ids)
        edge_ids.append(eid)
        for p in edge.get("participants") or []:
            role = str(p.get("role") or "Member")
            ident = str(p.get("originalId") if "originalId" in p else p.get("value") or "")
            key = f"{role}:{ident}"
            if key not in v_index:
                v_index[key] = len(vertices)
                vertices.append(key)
            memberships.append((v_index[key], e_idx))

    n_v = len(vertices)
    n_e = len(edge_ids)
    H = np.zeros((n_v, n_e), dtype=np.float64)
    for vi, ei in memberships:
        H[vi, ei] = 1.0

    w = np.ones(n_e, dtype=np.float64)
    d_e = H.sum(axis=0)
    d_v = (H * w[None, :]).sum(axis=1)

    d_v_inv_sqrt = np.where(d_v > 0.0, 1.0 / np.sqrt(np.where(d_v > 0.0, d_v, 1.0)), 0.0)
    d_e_inv = np.where(d_e > 0.0, 1.0 / np.where(d_e > 0.0, d_e, 1.0), 0.0)

    # Normalized hypergraph adjacency S = D_v^{-1/2} H W D_e^{-1} H^T D_v^{-1/2}
    left = d_v_inv_sqrt[:, None] * H
    S = (left * (w * d_e_inv)[None, :]) @ left.T
    L_H_raw = np.eye(n_v, dtype=np.float64) - S
    sym_max_diff = float(np.max(np.abs(L_H_raw - L_H_raw.T))) if n_v > 0 else 0.0
    L_H = 0.5 * (L_H_raw + L_H_raw.T)

    evals = np.linalg.eigvalsh(L_H) if n_v > 0 else np.array([], dtype=np.float64)
    tol = 1e-9
    zero_evals = int(np.sum(evals <= tol))
    positive_evals = [float(x) for x in evals if x > tol]
    spectral_gap_val = positive_evals[0] if positive_evals else None

    return {
        "vertexCount": n_v,
        "hyperedgeCount": n_e,
        "membershipCount": int(H.sum()),
        "isolatedVertexCount": int(np.sum(d_v <= 0.0)),
        "zeroDegreeHyperedgeCount": int(np.sum(d_e <= 0.0)),
        "minVertexDegree": float(d_v.min()) if n_v > 0 else 0.0,
        "maxVertexDegree": float(d_v.max()) if n_v > 0 else 0.0,
        "minHyperedgeDegree": float(d_e.min()) if n_e > 0 else 0.0,
        "maxHyperedgeDegree": float(d_e.max()) if n_e > 0 else 0.0,
        "symmetricMaxDiff": sym_max_diff,
        "eigenvalueMin": float(evals[0]) if evals.size else None,
        "eigenvalueMax": float(evals[-1]) if evals.size else None,
        "nearZeroEigenvalues": zero_evals,
        "spectralGap": spectral_gap_val,
        "smallestEigenvalues": [round(float(x), 8) for x in evals[:8]],
        "largestEigenvalues": [round(float(x), 8) for x in evals[-8:]],
        "canonicalAuthority": False,
    }


def unit_hypersphere_normalize(matrix: np.ndarray, *, eps: float = 1e-12) -> np.ndarray:
    """Project finite row vectors onto the unit hypersphere S^{d-1}, leaving near-zero rows zero."""
    arr = np.asarray(matrix, dtype=np.float64)
    if arr.ndim != 2 or not np.all(np.isfinite(arr)):
        raise ValueError("HYPERSPHERE_INPUT_MUST_BE_FINITE_2D")
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    safe = np.where(norms > eps, norms, 1.0)
    return np.where(norms > eps, arr / safe, 0.0)

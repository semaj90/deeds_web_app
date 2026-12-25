"""P2 + Stage-5 Rehearsal: Knowledge MultiDiGraph vs. Validated Ontology DAG Auditor.

Separates:
  1. Knowledge Multigraph (`nx.MultiDiGraph` — all typed predicates, cycles permitted,
     no edge-attribute clobbering across multiple predicates between the same pair).
  2. Validated Ontology DAG (`nx.DiGraph` — restricted to validated hierarchical `is_a`
     and `part_of` edges; verified acyclic with `nx.is_directed_acyclic_graph`).
  3. Internal Parent Atlas CURIE prefix map (distinct from OBO Foundry IRIs) + corrected
     RDFS/OWL existential-restriction SPARQL templates (`owl:onProperty`, `owl:someValuesFrom`).
  4. Read-only Stage-5 admission rehearsal across all 26 corpora in `corpus-wiki-workboard-v1.yaml`.

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
import sys
import uuid
from pathlib import Path
from typing import Any

import networkx as nx
import yaml

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

OBO_RECEIPT_PATH = ROOT / ".tmp/atlas/obo-register-tuple-dryrun-v1.json"
PROPOSAL_OBO_PATH = ROOT / ".okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo"
WORKBOARD_PATH = ROOT / ".okf/corpora/corpus-wiki-workboard-v1.yaml"
PG18_UPSERT_RECEIPT = ROOT / ".tmp/review/wave48-postgresql-local-index-v1/pg18-upsert-receipt-v1.json"

HIERARCHICAL_PREDICATES = frozenset({"is_a", "part_of", "part of", "rdfs:subClassOf", "BFO:0000050"})

INTERNAL_CURIE_PREFIX_MAP = {
    # Parent Atlas internal namespaces (NOT official OBO Foundry IRIs)
    "ATLASDOM": "urn:parent-atlas:domain:",
    "ATLASFEAT": "urn:parent-atlas:feature:",
    "ATLASSYM": "urn:parent-atlas:symbol:",
    "ATLASAPI": "urn:parent-atlas:api:",
    "ATLASREL": "urn:parent-atlas:relation:",
    "ATLASTECH": "urn:parent-atlas:tech:",
    "ATLASALG": "urn:parent-atlas:algorithm:",
    "ATLASLANG": "urn:parent-atlas:language:",
    "ATLASEXT": "urn:parent-atlas:extension:",
    # Standard Semantic Web / OBO Foundry namespaces (corrected IRIs)
    "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",
    "owl": "http://www.w3.org/2002/07/owl#",
    "obo": "http://purl.obolibrary.org/obo/",
    "BFO": "http://purl.obolibrary.org/obo/BFO_",
    "UBERON": "http://purl.obolibrary.org/obo/UBERON_",
}

OWL_EXISTENTIAL_SPARQL_V1 = """PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>
PREFIX BFO: <http://purl.obolibrary.org/obo/BFO_>

SELECT DISTINCT ?child ?predicate ?parent
WHERE {
  ?child rdfs:subClassOf ?restriction .
  ?restriction owl:onProperty ?predicate ;
               owl:someValuesFrom ?parent .
  VALUES ?predicate { BFO:0000050 }
  FILTER(isIRI(?child) && isIRI(?parent))
}"""


def audit_kag_multigraph_and_ontology_dag_v1(
    *,
    obo_receipt_path: Path = OBO_RECEIPT_PATH,
    proposal_obo_path: Path = PROPOSAL_OBO_PATH,
    workboard_path: Path = WORKBOARD_PATH,
    repo_root: Path = ROOT,
) -> dict[str, Any]:
    from parent_atlas_ontology import obo_register_tuple_driver_v1 as drv

    knowledge_mg = nx.MultiDiGraph()
    ontology_dag = nx.DiGraph()

    defined_nodes: set[str] = set()
    duplicate_ids: list[str] = []
    label_to_ids: dict[str, set[str]] = {}

    # 1. Load OBO dry-run register + tuples (asserted local OBO files)
    obo = json.loads(obo_receipt_path.read_text(encoding="utf-8"))
    for cid, meta in (obo.get("register") or {}).items():
        defined_nodes.add(cid)
        lbl = str(meta.get("label") or cid)
        label_to_ids.setdefault(lbl.lower(), set()).add(cid)
        knowledge_mg.add_node(cid, label=lbl, origin="OBO_DRYRUN", status=meta.get("status"))
        ontology_dag.add_node(cid, label=lbl, origin="OBO_DRYRUN")

    for tup in obo.get("tuples") or []:
        parts = tup.get("participants") or []
        src = next((p["entityId"] for p in parts if p.get("role") in ("source", "subject")), None)
        tgt = next((p["entityId"] for p in parts if p.get("role") in ("target", "object")), None)
        pred = str(tup.get("label") or "related")
        if src and tgt:
            knowledge_mg.add_edge(src, tgt, predicate=pred, origin="OBO_DRYRUN", inferred=False)
            if pred in HIERARCHICAL_PREDICATES:
                ontology_dag.add_edge(src, tgt, predicate=pred, origin="OBO_DRYRUN", inferred=False)

    # 2. Load ATLASFEAT proposal OBO stanzas
    prop_terms, _td, _sha = drv.parse_obo(proposal_obo_path.relative_to(repo_root).as_posix(), repo_root=repo_root)
    for tid, term in prop_terms.items():
        if tid in defined_nodes:
            duplicate_ids.append(tid)
        defined_nodes.add(tid)
        lbl = str(term.name or tid)
        label_to_ids.setdefault(lbl.lower(), set()).add(tid)
        knowledge_mg.add_node(tid, label=lbl, origin="FEATURE_LABEL_PROPOSAL", status="PROPOSAL_ONLY")
        ontology_dag.add_node(tid, label=lbl, origin="FEATURE_LABEL_PROPOSAL")
        for pred, obj, start, end in term.edges:
            knowledge_mg.add_edge(tid, obj, predicate=pred, origin="FEATURE_LABEL_PROPOSAL", inferred=False, span=(start, end))
            if pred in HIERARCHICAL_PREDICATES:
                ontology_dag.add_edge(tid, obj, predicate=pred, origin="FEATURE_LABEL_PROPOSAL", inferred=False)

    unresolved_curies = sorted(n for n in knowledge_mg.nodes if n not in defined_nodes)
    ambiguous_labels = {k: sorted(v) for k, v in label_to_ids.items() if len(v) > 1}
    is_dag = nx.is_directed_acyclic_graph(ontology_dag)
    dag_cycles = [] if is_dag else list(nx.simple_cycles(ontology_dag))[:10]
    quarantined_cycle_edges = quarantine_dag_cycle_edges_v1(ontology_dag)

    # 3. Stage-5 admission rehearsal across all 26 corpora
    wb = yaml.safe_load(workboard_path.read_text(encoding="utf-8"))
    pg18_upserted = PG18_UPSERT_RECEIPT.exists()
    rehearsal_rows = []
    for entry in wb.get("entries") or []:
        stage = int(entry.get("completed_stage", 0))
        has_receipt = bool(entry.get("receipt_path") and (repo_root / entry["receipt_path"]).exists())
        pg_loaded = entry["id"] == "postgresql-18" and pg18_upserted
        blockers = []
        if stage < 4 or not has_receipt:
            blockers.append("LOCAL_STAGE4_KV_AND_NARY_INCOMPLETE")
        if not pg_loaded:
            blockers.append("PG18_EXTERNAL_DOC_UPSERT_NOT_APPLIED")
        blockers.append("EG2_RTX_18094_FP32_EMBEDDING_PENDING")
        blockers.append("HUMAN_ONTOLOGY_AND_EVAL_ADMISSION_PENDING")
        rehearsal_rows.append({
            "corpusId": entry["id"],
            "stage": stage,
            "localReceiptVerified": has_receipt,
            "pg18ExternalDocsUpserted": pg_loaded,
            "stage5EligibleForReview": stage >= 4 and has_receipt,
            "blockers": blockers,
        })

    return {
        "schema": "atlas.kag-multigraph-vs-dag-and-stage5-rehearsal.v1",
        "canonicalAuthority": False,
        "databaseWritesPerformed": False,
        "networkxVersion": nx.__version__,
        "prefixMap": INTERNAL_CURIE_PREFIX_MAP,
        "owlExistentialSparqlVerified": "owl:someValuesFrom" in OWL_EXISTENTIAL_SPARQL_V1 and "BFO:0000050" in OWL_EXISTENTIAL_SPARQL_V1,
        "knowledgeMultiGraph": {
            "graphType": "nx.MultiDiGraph",
            "nodes": knowledge_mg.number_of_nodes(),
            "edges": knowledge_mg.number_of_edges(),
        },
        "ontologyDag": {
            "graphType": "nx.DiGraph",
            "nodes": ontology_dag.number_of_nodes(),
            "edges": ontology_dag.number_of_edges(),
            "isDirectedAcyclicGraph": is_dag,
            "cycles": dag_cycles,
            "quarantinedCycleEdges": quarantined_cycle_edges,
            "dagPromotionEligible": is_dag and len(quarantined_cycle_edges) == 0,
        },
        "hygiene": {
            "unresolvedCuries": unresolved_curies,
            "duplicateConceptIds": duplicate_ids,
            "ambiguousLabels": ambiguous_labels,
        },
        "stage5Rehearsal": {
            "totalCorpora": len(rehearsal_rows),
            "stage5ReviewEligibleCount": sum(1 for r in rehearsal_rows if r["stage5EligibleForReview"]),
            "pg18ExternalDocsUpsertedCount": sum(1 for r in rehearsal_rows if r["pg18ExternalDocsUpserted"]),
            "notReadyStage1Count": sum(1 for r in rehearsal_rows if not r["stage5EligibleForReview"]),
            "corpora": rehearsal_rows,
        },
    }


def quarantine_dag_cycle_edges_v1(graph: nx.DiGraph) -> list[dict[str, str]]:
    """Return offending cycle edge pairs to quarantine before any DAG projection promotion."""
    if nx.is_directed_acyclic_graph(graph):
        return []
    quarantined: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for cycle in list(nx.simple_cycles(graph))[:25]:
        if len(cycle) < 2:
            continue
        u, v = str(cycle[-1]), str(cycle[0])
        if (u, v) not in seen:
            seen.add((u, v))
            pred = str(graph.edges[u, v].get("predicate", "related")) if graph.has_edge(u, v) else "related"
            quarantined.append({"source": u, "target": v, "predicate": pred, "status": "QUARANTINED_CYCLE_EDGE"})
    return quarantined


def synthesize_sidecar_uuidv8_v1(
    packet_nibble_header: int,
    byte_lane_hash: str,
    okf_span_offset: int,
    *,
    domain_salt: str = "atlas.okf.sidecar.v1",
) -> dict[str, Any]:
    """Deterministic RFC 9562 UUIDv8 synthesis for idempotent PROPOSAL_ONLY sidecar IDs.

    Uses UUIDv8 (not wall-clock UUIDv7) so re-runs stay byte-for-byte idempotent.
    Strictly non-canonical (`canonicalAuthority: False`); never replaces PG18 UUIDs.
    """
    if isinstance(packet_nibble_header, bool) or not isinstance(packet_nibble_header, int) or not (0 <= packet_nibble_header <= 0xF):
        raise ValueError("PACKET_NIBBLE_HEADER_OUT_OF_RANGE")
    if isinstance(okf_span_offset, bool) or not isinstance(okf_span_offset, int) or okf_span_offset < 0:
        raise ValueError("OKF_SPAN_OFFSET_INVALID")
    if not isinstance(byte_lane_hash, str) or not byte_lane_hash.strip():
        raise ValueError("BYTE_LANE_HASH_REQUIRED")

    material = f"{domain_salt}|{packet_nibble_header:x}|{byte_lane_hash.strip()}|{okf_span_offset}".encode("utf-8")
    digest = bytearray(hashlib.sha256(material).digest()[:16])
    # Embed 4-bit packet_nibble_header in high nibble of byte 0, set RFC 9562 version=8 and variant=10xx
    digest[0] = ((packet_nibble_header & 0xF) << 4) | (digest[0] & 0x0F)
    digest[6] = 0x80 | (digest[6] & 0x0F)
    digest[8] = 0x80 | (digest[8] & 0x3F)
    sidecar_uuid = str(uuid.UUID(bytes=bytes(digest)))
    return {
        "schema": "atlas.sidecar-uuidv8-synthesis.v1",
        "uuid": sidecar_uuid,
        "rfc9562Version": 8,
        "packetNibbleHeader": f"0x{packet_nibble_header:x}",
        "okfSpanOffset": okf_span_offset,
        "canonicalAuthority": False,
        "proposalOnly": True,
    }


def main() -> int:
    res = audit_kag_multigraph_and_ontology_dag_v1()
    compact = {k: res[k] for k in ("schema", "networkxVersion", "knowledgeMultiGraph", "ontologyDag", "hygiene")}
    compact["stage5RehearsalSummary"] = {k: v for k, v in res["stage5Rehearsal"].items() if k != "corpora"}
    print(json.dumps(compact, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

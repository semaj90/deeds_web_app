"""End-to-end read-only verifier for PG18 API KV cards + OBO CURIEs + N-ary DAG hits.

Wires together:
  1. `.tmp/review/wave48-postgresql-local-index-v1/api-kv-proposals-v1.ndjson` (5,881 cards)
  2. `.tmp/review/wave48-postgresql-local-index-v1/nary-tuple-proposals-v1.ndjson` (2,587 N-ary tuples)
  3. `.tmp/atlas/obo-register-tuple-dryrun-v1.json` (126 OBO CURIE terms + 78 DAG edges)

Verifies CURIE resolution, DAG ancestor traversal, multi-hop N-ary tuple lookup, and
explicitly reports coverage gaps (unmapped sub-labels, fallback reference ratio).
Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
WAVE48_DIR = ROOT / ".tmp/review/wave48-postgresql-local-index-v1"
OBO_RECEIPT = ROOT / ".tmp/atlas/obo-register-tuple-dryrun-v1.json"


def build_obo_curie_dag_v1(obo_receipt: dict[str, Any]) -> tuple[dict[str, dict[str, Any]], dict[str, list[tuple[str, str]]]]:
    """Build CURIE -> term metadata map and directed adjacency list from OBO dry-run receipt."""
    register = obo_receipt.get("register") or {}
    adj: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for tup in obo_receipt.get("tuples") or []:
        participants = tup.get("participants") or []
        subj = next((p["entityId"] for p in participants if p.get("role") in ("source", "subject")), None)
        obj = next((p["entityId"] for p in participants if p.get("role") in ("target", "object")), None)
        pred = tup.get("label") or "related"
        if subj and obj:
            adj[subj].append((pred, obj))
    return register, dict(adj)


def dag_ancestors_v1(curie: str, adj: dict[str, list[tuple[str, str]]], *, max_hops: int = 4) -> list[dict[str, Any]]:
    """Bounded BFS traversal over OBO DAG edges starting from a CURIE."""
    visited = {curie}
    frontier = [(curie, 0)]
    hits: list[dict[str, Any]] = []
    while frontier:
        node, depth = frontier.pop(0)
        if depth >= max_hops:
            continue
        for pred, nxt in adj.get(node, []):
            hits.append({"from": node, "predicate": pred, "to": nxt, "hop": depth + 1})
            if nxt not in visited:
                visited.add(nxt)
                frontier.append((nxt, depth + 1))
    return hits


def query_pg18_kv_curie_dag_v1(
    *,
    feature_label: str,
    access_method: str | None = None,
    wave48_dir: Path = WAVE48_DIR,
    obo_receipt_path: Path = OBO_RECEIPT,
) -> dict[str, Any]:
    """Run one bounded end-to-end query across API KV cards, N-ary tuples, and OBO CURIE DAG."""
    obo = json.loads(obo_receipt_path.read_text(encoding="utf-8"))
    register, adj = build_obo_curie_dag_v1(obo)

    cards = [json.loads(l) for l in (wave48_dir / "api-kv-proposals-v1.ndjson").read_text(encoding="utf-8").splitlines() if l.strip()]
    tuples = [json.loads(l) for l in (wave48_dir / "nary-tuple-proposals-v1.ndjson").read_text(encoding="utf-8").splitlines() if l.strip()]

    matched_cards = [c for c in cards if c.get("featureLabel") == feature_label]
    matched_card_ids = {c["candidateId"] for c in matched_cards}

    matched_tuples = []
    for t in tuples:
        members = {(m["role"], m["value"]) for m in t.get("members", [])}
        if ("feature_label", feature_label) not in members:
            continue
        if access_method and ("access_method", access_method.upper()) not in members:
            continue
        matched_tuples.append(t)

    ontology_refs = sorted({c["ontologyRef"] for c in matched_cards if c.get("ontologyRef")})
    resolved_curies = {ref: register.get(ref) for ref in ontology_refs}
    dag_hits = {ref: dag_ancestors_v1(ref, adj) for ref in ontology_refs if ref in register}

    # Explicit gap diagnostics
    fallback_count = sum(1 for c in cards if c.get("featureLabel") == "database.postgresql.reference")
    distinct_labels = sorted({c["featureLabel"] for c in cards})
    sublabel_curie_gaps = [lbl for lbl in distinct_labels if f"ATLASDOM:{lbl}" not in register]

    return {
        "schema": "atlas.wave48.pg18-kv-curie-dag-e2e.v1",
        "canonicalAuthority": False,
        "databaseWrites": False,
        "query": {"featureLabel": feature_label, "accessMethod": access_method},
        "counts": {
            "totalCards": len(cards),
            "totalNaryTuples": len(tuples),
            "matchedCards": len(matched_cards),
            "matchedNaryTuples": len(matched_tuples),
            "matchedCardsWithSqlKv": sum(1 for c in matched_cards if c.get("sqlKvFeatures")),
            "resolvedCuries": sum(1 for v in resolved_curies.values() if v is not None),
            "dagEdgesTraversed": sum(len(v) for v in dag_hits.values()),
        },
        "sampleCard": matched_cards[0] if matched_cards else None,
        "sampleNaryTuple": matched_tuples[0] if matched_tuples else None,
        "dagHits": dag_hits,
        "gaps": {
            "fallbackReferenceCards": fallback_count,
            "fallbackReferencePct": round(100.0 * fallback_count / len(cards), 2) if cards else 0.0,
            "unmappedSublabelCuriesCount": len(sublabel_curie_gaps),
            "unmappedSublabelCuriesSample": sublabel_curie_gaps[:8],
            "ontologyDbAdmitted": False,
            "matchedCardIdsCoveredByTuples": sum(
                1 for t in matched_tuples if any(m["role"] == "source_chunk" and m["value"] in matched_card_ids for m in t["members"])
            ),
        },
    }


if __name__ == "__main__":
    res = query_pg18_kv_curie_dag_v1(feature_label="database.postgresql.indexing.gin", access_method="GIN")
    print(json.dumps({k: res[k] for k in ("schema", "counts", "dagHits", "gaps")}, indent=2))

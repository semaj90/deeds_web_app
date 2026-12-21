"""Derived, non-canonical ontology-linked dictionaries, adjacency lists, tuples, and ACE chains.

All structures emitted by this module carry canonicalAuthority=False and must never
replace PostgreSQL 18 canonical identity, reviewed OAK-08/OAK-10 ontology admission,
or the SearchRuntime fusion owner.
"""
from __future__ import annotations

from collections import defaultdict, deque
from typing import Any

BLOCKED_OAK08_IS_A_TRIPLES: tuple[tuple[str, str, str], ...] = (
    ("ATLASDOM:database.postgresql", "is_a", "ATLASDOM:database"),
    ("ATLASDOM:devops.env-config", "is_a", "ATLASDOM:devops"),
    ("ATLASDOM:frontend.sveltekit", "is_a", "ATLASDOM:frontend"),
    ("ATLASDOM:devops.process-mgmt", "is_a", "ATLASDOM:devops"),
)

ACE_CHAIN_KINDS: tuple[str, ...] = (
    "TaskIntent",
    "OntologyContext",
    "SourceEvidence",
    "FeatureSummary",
    "RecommendationContext",
)

DEFAULT_ACE_TOKEN_BUDGET = 4096


def build_ontology_indexes(
    triples: list[tuple[str, str, str]] | tuple[tuple[str, str, str], ...],
    *,
    blocked_triples: tuple[tuple[str, str, str], ...] = BLOCKED_OAK08_IS_A_TRIPLES,
) -> dict[str, Any]:
    """Build deduplicated forward, reverse, and predicate adjacency lists.

    Any triple present in ``blocked_triples`` is quarantined instead of entering
    traversal indexes.
    """
    blocked = set(blocked_triples)
    forward: dict[str, list[tuple[str, str]]] = defaultdict(list)
    reverse: dict[str, list[tuple[str, str]]] = defaultdict(list)
    by_predicate: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seen: set[tuple[str, str, str]] = set()
    quarantined: list[tuple[str, str, str]] = []
    quarantined_seen: set[tuple[str, str, str]] = set()

    for subject, predicate, target in triples:
        triple = (subject, predicate, target)
        if triple in blocked:
            if triple not in quarantined_seen:
                quarantined_seen.add(triple)
                quarantined.append(triple)
            continue
        if triple in seen:
            continue
        seen.add(triple)
        forward[subject].append((predicate, target))
        reverse[target].append((predicate, subject))
        by_predicate[predicate].append((subject, target))

    return {
        "forward": {k: sorted(v) for k, v in sorted(forward.items())},
        "reverse": {k: sorted(v) for k, v in sorted(reverse.items())},
        "byPredicate": {k: sorted(v) for k, v in sorted(by_predicate.items())},
        "uniqueTripleCount": len(seen),
        "quarantinedCount": len(quarantined),
        "quarantinedTriples": sorted(quarantined),
        "canonicalAuthority": False,
    }


def bounded_bfs_neighbors(
    adjacency: dict[str, list[tuple[str, str]]],
    start_id: str,
    *,
    max_depth: int = 2,
    max_nodes: int = 64,
) -> list[dict[str, Any]]:
    """Bounded deque-based BFS over forward or reverse adjacency lists."""
    if max_depth < 0 or max_nodes <= 0:
        return []
    visited: set[str] = {start_id}
    queue: deque[tuple[str, int, str | None, str | None]] = deque([(start_id, 0, None, None)])
    results: list[dict[str, Any]] = []
    while queue and len(results) < max_nodes:
        node, depth, via_pred, parent = queue.popleft()
        results.append({"id": node, "depth": depth, "viaPredicate": via_pred, "parent": parent})
        if depth >= max_depth:
            continue
        for pred, nxt in adjacency.get(node, ()):
            if nxt in visited:
                continue
            visited.add(nxt)
            queue.append((nxt, depth + 1, pred, node))
    return results


def normalize_arity4_hyperedge(
    row: dict[str, Any],
    *,
    chunk_found_ids: set[str] | None = None,
    packet_found_keys: set[str] | None = None,
    task_found_ids: set[str] | None = None,
) -> dict[str, Any]:
    """Normalize one PG18 arity-4 IMPLEMENTS_TASK_EVIDENCE row without inventing IDs.

    SymbolOrKind literals (e.g. 'module') are never coerced to UUIDs.
    Kanban 'kanban:<id>' references are checked separately from exact matches.
    """
    members = sorted(row.get("members") or [], key=lambda m: m.get("ordinal", 0))
    participants: list[dict[str, Any]] = []
    for m in members:
        role = m.get("role")
        member_id = str(m.get("memberId") or "")
        member_type = m.get("memberType")
        if role == "Task":
            stripped = member_id.removeprefix("kanban:")
            if task_found_ids is not None and member_id in task_found_ids:
                resolution = "BACKING_ROW_FOUND"
            elif task_found_ids is not None and stripped in task_found_ids:
                resolution = "PREFIX_STRIP_BACKING_ROW_FOUND"
            else:
                resolution = "UNRESOLVED"
            participants.append({
                "role": role,
                "kind": "TaskReference",
                "originalId": member_id,
                "normalizedId": stripped if resolution == "PREFIX_STRIP_BACKING_ROW_FOUND" else None,
                "memberType": member_type,
                "resolution": resolution,
            })
        elif role == "SourceChunk":
            found = chunk_found_ids is not None and member_id in chunk_found_ids
            participants.append({
                "role": role,
                "kind": "ChunkReference",
                "originalId": member_id,
                "memberType": member_type,
                "resolution": "BACKING_ROW_FOUND" if found else "UNRESOLVED",
            })
        elif role == "PacketLineage":
            found = packet_found_keys is not None and member_id in packet_found_keys
            participants.append({
                "role": role,
                "kind": "PacketReference",
                "originalId": member_id,
                "memberType": member_type,
                "resolution": "BACKING_ROW_FOUND_MEMBERSHIP_REVIEW" if found else "MEMBERSHIP_NOT_VERIFIED",
            })
        elif role == "SymbolOrKind":
            participants.append({
                "role": role,
                "kind": "KindLiteral",
                "value": member_id,
                "memberType": member_type,
                "resolution": "TYPE_REVIEW_REQUIRED",
            })
        else:
            participants.append({
                "role": role,
                "kind": "UnknownMember",
                "originalId": member_id,
                "memberType": member_type,
                "resolution": "UNRESOLVED",
            })

    return {
        "hyperedgeId": row.get("hyperedge_id"),
        "contractHyperedgeId": row.get("contract_hyperedge_id"),
        "predicate": row.get("relation_type"),
        "sourceRefKey": row.get("source_ref_key"),
        "sourceRevision": row.get("source_revision"),
        "workspaceRevision": row.get("workspace_revision"),
        "graphRevision": row.get("graph_revision"),
        "producerRevision": row.get("producer_revision"),
        "packetKey": row.get("packet_key"),
        "lifecycle": row.get("lifecycle"),
        "checksum": row.get("checksum"),
        "arity": len(participants),
        "participants": participants,
        "canonicalAuthority": False,
        "admissionAuthorized": False,
    }


def build_ace_packet_chain(
    *,
    packet_key: str,
    task_intent: dict[str, Any],
    ontology_context: dict[str, Any],
    source_evidence: dict[str, Any],
    feature_summary: dict[str, Any],
    recommendation_context: dict[str, Any],
    token_budget: int = DEFAULT_ACE_TOKEN_BUDGET,
) -> dict[str, Any]:
    """Build an ordered doubly-linked ACE packet chain plus flat SIMD-friendly array view."""
    payloads = [
        ("TaskIntent", task_intent),
        ("OntologyContext", ontology_context),
        ("SourceEvidence", source_evidence),
        ("FeatureSummary", feature_summary),
        ("RecommendationContext", recommendation_context),
    ]
    nodes: dict[str, dict[str, Any]] = {}
    ordered_ids: list[str] = []
    for idx, (kind, payload) in enumerate(payloads, start=1):
        node_id = f"packet-node-{idx:03d}"
        ordered_ids.append(node_id)
        nodes[node_id] = {
            "id": node_id,
            "kind": kind,
            "prev": f"packet-node-{idx - 1:03d}" if idx > 1 else None,
            "next": f"packet-node-{idx + 1:03d}" if idx < len(payloads) else None,
            "payload": payload,
        }
    return {
        "schema": "atlas.ace-ontology-linked-chain.v1",
        "packetKey": packet_key,
        "tokenBudget": token_budget,
        "head": ordered_ids[0],
        "tail": ordered_ids[-1],
        "nodes": nodes,
        "orderedKinds": [k for k, _ in payloads],
        "flatArray": [nodes[nid] for nid in ordered_ids],
        "canonicalAuthority": False,
    }


def build_repository_dictionaries(
    *,
    concepts: list[dict[str, Any]],
    predicates: list[str],
    tasks: list[dict[str, Any]],
    packets: list[dict[str, Any]],
    hyperedges: list[dict[str, Any]],
    tuples: list[dict[str, Any]],
    source_mention_tuples: list[dict[str, Any]],
    representations: list[dict[str, Any]],
    algorithms: list[dict[str, Any]],
) -> dict[str, Any]:
    """Build revision-bound non-canonical lookup dictionaries across Parent Atlas layers."""
    return {
        "schema": "atlas.ontology-linked-dictionaries.v1",
        "canonicalAuthority": False,
        "concept_by_id": {c["id"]: c for c in concepts if "id" in c},
        "predicate_by_id": {p: {"id": p, "status": "DERIVED_PROPOSAL"} for p in sorted(set(predicates))},
        "task_by_id": {t["taskKey"]: t for t in tasks if "taskKey" in t},
        "packet_by_key": {p["packetKey"]: p for p in packets if "packetKey" in p},
        "hyperedge_by_id": {h["hyperedgeId"]: h for h in hyperedges if h.get("hyperedgeId")},
        "tuple_by_id": {t["tupleId"]: t for t in tuples if "tupleId" in t},
        "mention_tuple_by_id": {t["tupleId"]: t for t in source_mention_tuples if "tupleId" in t},
        "representation_by_id": {r["id"]: r for r in representations if "id" in r},
        "algorithm_by_id": {a["id"]: a for a in algorithms if "id" in a},
        "symbol_by_id": {},
        "chunk_by_id": {},
        "feature_by_id": {},
    }

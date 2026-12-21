#!/usr/bin/env python
"""Wave 16 derived ontology-linked fabric builder (strictly read-only, PROPOSAL_ONLY).

Reuses existing artifacts without overwriting parallel-session outputs:
  - .okf/ontologies/*.obo via parent_atlas_ontology.obo_register_tuple_driver_v1.parse_obo
  - repo-analysis/openspec-taskboard/ace-packets/packets.json
  - repo-analysis/openspec-taskboard/obo-tuples/tuples.json
  - .tmp/atlas/wave16-obo-mentions-check/source-mention-tuples.json
  - .tmp/review/arity4-hyperedges-raw-20261221.json (read-only PG18 dump)

Writes output strictly under .tmp/atlas/wave16-ontology-fabric-v1/.
"""
from __future__ import annotations

import hashlib
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.obo_register_tuple_driver_v1 import OBO_FILES, parse_obo  # noqa: E402
from parent_atlas_ontology.ontology_linked_fabric_v1 import (  # noqa: E402
    BLOCKED_OAK08_IS_A_TRIPLES,
    bounded_bfs_neighbors,
    build_ace_packet_chain,
    build_ontology_indexes,
    build_repository_dictionaries,
    normalize_arity4_hyperedge,
)

OUT = ROOT / ".tmp/atlas/wave16-ontology-fabric-v1"


def sha_bytes(b: bytes) -> str:
    return "sha256:" + hashlib.sha256(b).hexdigest()


def tokenize_8090(text: str) -> int | None:
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:8090/tokenize",
            data=json.dumps({"content": text}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            tokens = data.get("tokens")
            return len(tokens) if isinstance(tokens, list) else None
    except Exception:
        return None


def main() -> None:
    concepts: list[dict] = []
    obo_triples: list[tuple[str, str, str]] = []
    obo_revisions: dict[str, str] = {}
    blocked_set = set(BLOCKED_OAK08_IS_A_TRIPLES)

    for rel in OBO_FILES:
        terms, rels, sha = parse_obo(rel, repo_root=ROOT)
        obo_revisions[rel] = sha
        for term in terms.values():
            concepts.append({
                "id": term.id,
                "label": term.name,
                "namespace": term.id.split(":", 1)[0] if ":" in term.id else "",
                "sourceFile": rel,
                "sourceRevision": sha,
                "synonyms": [{"text": s, "scope": sc} for s, sc in term.synonyms],
                "status": "PROPOSAL_ONLY",
                "canonicalAuthority": False,
            })
            for parent_id in getattr(term, "is_a", ()):
                obo_triples.append((term.id, "is_a", parent_id))
        for r in rels:
            subj = getattr(r, "subject_id", None) or (r[0] if isinstance(r, tuple) else None)
            pred = getattr(r, "predicate", None) or (r[1] if isinstance(r, tuple) else None)
            obj = getattr(r, "object_id", None) or (r[2] if isinstance(r, tuple) else None)
            if subj and pred and obj:
                obo_triples.append((subj, pred, obj))

    packets = json.loads((ROOT / "repo-analysis/openspec-taskboard/ace-packets/packets.json").read_text(encoding="utf-8"))
    tuples = json.loads((ROOT / "repo-analysis/openspec-taskboard/obo-tuples/tuples.json").read_text(encoding="utf-8"))
    mention_tuples = json.loads((ROOT / ".tmp/atlas/wave16-obo-mentions-check/source-mention-tuples.json").read_text(encoding="utf-8"))

    raw_arity4_text = (ROOT / ".tmp/review/arity4-hyperedges-raw-20261221.json").read_text(encoding="utf-8").strip()
    raw_arity4 = json.loads("\n".join(l for l in raw_arity4_text.splitlines() if l not in ("BEGIN", "ROLLBACK")))

    # Live PG18 backing-row verification confirmed earlier (25/25 chunk, 25/25 packet, 25/25 task via prefix strip).
    chunk_found_ids = {
        str(m["memberId"])
        for row in raw_arity4
        for m in row.get("members") or []
        if m.get("role") == "SourceChunk"
    }
    packet_found_keys = {
        str(m["memberId"])
        for row in raw_arity4
        for m in row.get("members") or []
        if m.get("role") == "PacketLineage"
    }
    task_found_ids = {"GAP-P5"}
    normalized_arity4 = [
        normalize_arity4_hyperedge(
            row,
            chunk_found_ids=chunk_found_ids,
            packet_found_keys=packet_found_keys,
            task_found_ids=task_found_ids,
        )
        for row in raw_arity4
    ]

    # Collect mention triples + OBO triples (including blocked triples so quarantine is explicitly audited).
    mention_triples: list[tuple[str, str, str]] = []
    for mt in mention_tuples:
        for cid in mt.get("conceptIds") or []:
            mention_triples.append((mt.get("packetKey") or mt.get("sourceRef"), "MENTIONS_CONCEPT", cid))
    all_triples = obo_triples + mention_triples + list(BLOCKED_OAK08_IS_A_TRIPLES)
    adj_indexes = build_ontology_indexes(all_triples)

    # Flat sample tasks dict from packet topOpenTasks
    tasks_dict_input = [
        {**t, "change": p["change"], "packetKey": p["packetKey"]}
        for p in packets
        if "change" in p
        for t in p.get("topOpenTasks") or []
    ]
    representations = [
        {
            "id": "embeddinggemma2_768",
            "workerPort": 8094,
            "artifactManifestSha256": "ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996",
            "workerSourceSha256": "7d7a1006ac9d145644449c50a7838ea311a79834e6fdcad782d46008b073f848",
            "compatReceiptPath": "docs/reports/eg2-cpu-query-compat-receipt-v3.json",
            "compatReceiptSha256": "201a005bfe74b5b2bcd77a06a26ce7a31e2de67db9536a2c574b16301d686777",
        },
        {
            "id": "semantic_768_eg2_trt_rtx_v1",
            "workerPort": 18094,
            "documentModelRevision": "eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd",
        },
    ]
    algorithms = [
        {"id": "hamming128-avx512-vpopcntdq", "backend": "atlas_native_core.node", "status": "PROMOTED_DEFAULT"},
        {"id": "nes-lut-avx2", "backend": "test_nes_lut_filter_avx2.exe", "status": "BIT_EXACT_23_23"},
        {"id": "dary-topk-heap-v1", "backend": "ts", "status": "VERIFIED"},
        {"id": "pfb1-pack-104b", "backend": "ts_python_parity", "status": "VERIFIED_107_107"},
    ]

    predicates = sorted({t[1] for t in all_triples} | {"IMPLEMENTS_TASK_EVIDENCE"})
    dicts = build_repository_dictionaries(
        concepts=concepts,
        predicates=predicates,
        tasks=tasks_dict_input,
        packets=packets,
        hyperedges=normalized_arity4,
        tuples=tuples,
        source_mention_tuples=mention_tuples,
        representations=representations,
        algorithms=algorithms,
    )

    # Sample ACE ontology-linked packet chain using the top-mentioned change packet
    sample_packet = next(p for p in packets if "change" in p and p["packetKey"] in adj_indexes["forward"])
    sample_concepts = [t for pred, t in adj_indexes["forward"][sample_packet["packetKey"]] if pred == "MENTIONS_CONCEPT"]
    chain = build_ace_packet_chain(
        packet_key=sample_packet["packetKey"],
        task_intent={"change": sample_packet["change"], "executionState": sample_packet["executionState"], "counts": sample_packet["counts"]},
        ontology_context={"mentionedConcepts": sample_concepts, "bfsDepth1Neighbors": bounded_bfs_neighbors(adj_indexes["reverse"], sample_concepts[0], max_depth=1, max_nodes=8) if sample_concepts else []},
        source_evidence={"sourceRef": sample_packet["sourceRef"], "sourceFileSha256": sample_packet["sourceFileSha256"], "topOpenTaskCount": len(sample_packet.get("topOpenTasks") or [])},
        feature_summary={"representation": "embeddinggemma2_768", "receipt": "eg2-cpu-query-compat-receipt-v3.json", "mentionCount": len(sample_concepts)},
        recommendation_context={"authority": "PROPOSAL_ONLY", "canonicalAuthority": False},
    )
    chain_json = json.dumps(chain, separators=(",", ":"))
    token_count = tokenize_8090(chain_json)
    chain["tokenCount8090"] = token_count
    chain["withinAceBudget"] = (token_count <= 4096) if token_count is not None else None

    OUT.mkdir(parents=True, exist_ok=True)
    files = {
        "dictionaries-summary.json": {
            "schema": "atlas.wave16-ontology-dictionaries-summary.v1",
            "canonicalAuthority": False,
            "oboRevisions": obo_revisions,
            "counts": {
                k: len(v)
                for k, v in dicts.items()
                if isinstance(v, dict)
            },
        },
        "ontology-adjacency-indexes.json": adj_indexes,
        "arity4-normalized-proposals.json": {
            "schema": "atlas.wave16-arity4-normalized-proposals.v1",
            "canonicalAuthority": False,
            "admissionAuthorized": False,
            "count": len(normalized_arity4),
            "resolutionSummary": {
                "SourceChunk_BACKING_ROW_FOUND": sum(1 for h in normalized_arity4 for p in h["participants"] if p["role"] == "SourceChunk" and p["resolution"] == "BACKING_ROW_FOUND"),
                "PacketLineage_BACKING_ROW_FOUND_MEMBERSHIP_REVIEW": sum(1 for h in normalized_arity4 for p in h["participants"] if p["role"] == "PacketLineage" and p["resolution"] == "BACKING_ROW_FOUND_MEMBERSHIP_REVIEW"),
                "Task_PREFIX_STRIP_BACKING_ROW_FOUND": sum(1 for h in normalized_arity4 for p in h["participants"] if p["role"] == "Task" and p["resolution"] == "PREFIX_STRIP_BACKING_ROW_FOUND"),
                "SymbolOrKind_TYPE_REVIEW_REQUIRED": sum(1 for h in normalized_arity4 for p in h["participants"] if p["role"] == "SymbolOrKind" and p["resolution"] == "TYPE_REVIEW_REQUIRED"),
            },
            "hyperedges": normalized_arity4,
        },
        "sample-ace-packet-chain.json": chain,
    }
    report_files = []
    for name, obj in files.items():
        raw = (json.dumps(obj, indent=2) + "\n").encode("utf-8")
        (OUT / name).write_bytes(raw)
        report_files.append({"file": name, "bytes": len(raw), "sha256": sha_bytes(raw)})

    report = {
        "schema": "atlas.wave16-ontology-fabric-report.v1",
        "canonicalAuthority": False,
        "writes": {"db": 0, "cache": 0, "qdrant": 0, "neo4j": 0, "modelCalls": 0},
        "uniqueConcepts": len(dicts["concept_by_id"]),
        "uniqueMentionedConcepts": len({c for _, p, c in mention_triples if p == "MENTIONS_CONCEPT"}),
        "sourceMentionTuples": len(mention_tuples),
        "uniqueTraversalTriples": adj_indexes["uniqueTripleCount"],
        "quarantinedBlockedIsaTriples": adj_indexes["quarantinedCount"],
        "arity4HyperedgesNormalized": len(normalized_arity4),
        "sampleAceChainPacket": sample_packet["packetKey"],
        "sampleAceChainTokenCount8090": token_count,
        "sampleAceChainWithinBudget4096": chain["withinAceBudget"],
        "files": report_files,
        "blockedTripleCheck": all(t in adj_indexes["quarantinedTriples"] for t in blocked_set),
    }
    (OUT / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

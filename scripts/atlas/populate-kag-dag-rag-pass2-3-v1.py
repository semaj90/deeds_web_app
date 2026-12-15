#!/usr/bin/env python3
"""Build proposal-only KAG/DAG/HyperGraphRAG packets from Pass 2 source evidence.

Historical July Gemma summaries and unqualified EG2 vectors are deliberately
excluded. This runner rechecks current local bytes and exact spans, then emits
non-canonical artifacts under .tmp/atlas. It does not connect to a database.
"""
from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import (  # noqa: E402
    decode_rpc_packet_v1,
    encode_rpc_packet_v1,
)

DEFAULT_PASS2_PATH = ROOT / ".tmp" / "atlas" / "pass2-reviewed-feature-mapping-v1.json"
OUTPUT_ROOT = (ROOT / ".tmp" / "atlas").resolve()


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _repo_file(source_ref: object) -> tuple[Path, bytes] | None:
    if not isinstance(source_ref, str) or not source_ref.strip():
        return None
    candidate = Path(source_ref)
    if candidate.is_absolute():
        return None
    resolved = (ROOT / candidate).resolve()
    try:
        resolved.relative_to(ROOT.resolve())
    except ValueError:
        return None
    if not resolved.is_file():
        return None
    return resolved, resolved.read_bytes()


def _verify_span(data: bytes, span: object, expected_sha: object) -> bool:
    if not isinstance(span, dict):
        return False
    start, end = span.get("startByte"), span.get("endByte")
    if isinstance(start, bool) or isinstance(end, bool) or not isinstance(start, int) or not isinstance(end, int):
        return False
    if start < 0 or end <= start or end > len(data):
        return False
    raw = data[start:end]
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return False
    return text.encode("utf-8") == raw and isinstance(expected_sha, str) and _sha256(raw) == expected_sha.removeprefix("sha256:").lower()


def _verify_declaration(row: dict[str, Any]) -> tuple[bool, str]:
    parser_provenance = row.get("resolutionProvenance")
    if parser_provenance != "parser_ast":
        return False, "DECLARATION_NOT_PARSER_BACKED"
    source = _repo_file(row.get("sourceRef"))
    if source is None:
        return False, "DECLARATION_SOURCE_UNAVAILABLE_OR_OUTSIDE_REPO"
    _path, source_bytes = source
    if _sha256(source_bytes) != str(row.get("sourceContentSha256", "")).removeprefix("sha256:").lower():
        return False, "DECLARATION_SOURCE_HASH_MISMATCH"
    if not _verify_span(source_bytes, row.get("symbolByteSpan"), row.get("symbolSpanSha256")):
        return False, "DECLARATION_SYMBOL_SPAN_HASH_OR_UTF8_INVALID"
    span = row["symbolByteSpan"]
    start, end = span["startByte"], span["endByte"]
    symbol_text = source_bytes[start:end].decode("utf-8", errors="strict")
    declaration_name = row.get("declarationName")
    if not isinstance(declaration_name, str) or not declaration_name or declaration_name not in symbol_text:
        return False, "DECLARATION_NAME_NOT_IN_SPAN"

    task_source = _repo_file(row.get("taskSourceRef"))
    if task_source is None:
        return False, "TASK_SOURCE_UNAVAILABLE_OR_OUTSIDE_REPO"
    _task_path, task_bytes = task_source
    if _sha256(task_bytes) != str(row.get("taskSourceFileSha256", "")).removeprefix("sha256:").lower():
        return False, "TASK_SOURCE_FILE_HASH_MISMATCH"
    if not _verify_span(task_bytes, row.get("taskLineByteSpan"), row.get("taskLineSha256")):
        return False, "TASK_SOURCE_LINE_SPAN_OR_HASH_MISMATCH"
    return True, "SOURCE_BYTES_AND_SPANS_REVERIFIED_PARSER_AST_BOUND"


def _output_path(flag: str, default_name: str) -> Path:
    prefix = f"--{flag}="
    supplied = next((arg[len(prefix):] for arg in sys.argv[1:] if arg.startswith(prefix)), default_name)
    candidate = Path(supplied)
    if candidate.is_absolute():
        raise SystemExit(f"{flag.upper()}_MUST_BE_REPO_RELATIVE")
    resolved = (ROOT / candidate).resolve()
    try:
        resolved.relative_to(OUTPUT_ROOT)
    except ValueError as exc:
        raise SystemExit(f"{flag.upper()}_MUST_STAY_UNDER_TMP_ATLAS") from exc
    if resolved.exists():
        raise SystemExit(f"OUTPUT_ALREADY_EXISTS:{resolved.relative_to(ROOT)}")
    return resolved


def _input_path() -> Path:
    prefix = "--input="
    supplied = next((arg[len(prefix):] for arg in sys.argv[1:] if arg.startswith(prefix)), None)
    candidate = Path(supplied) if supplied else DEFAULT_PASS2_PATH.relative_to(ROOT)
    if candidate.is_absolute():
        raise SystemExit("INPUT_MUST_BE_REPO_RELATIVE")
    resolved = (ROOT / candidate).resolve()
    try:
        resolved.relative_to(OUTPUT_ROOT)
    except ValueError as exc:
        raise SystemExit("INPUT_MUST_STAY_UNDER_TMP_ATLAS") from exc
    return resolved


def main() -> int:
    run_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_json = _output_path("out-json", f".tmp/atlas/kag-dag-hypergraphrag-proposal-{run_stamp}.json")
    out_ndjson = _output_path("out-ndjson", f".tmp/atlas/kag-dag-hypergraphrag-proposal-{run_stamp}.ndjson")
    if out_json == out_ndjson:
        raise SystemExit("OUTPUT_PATHS_MUST_BE_DISTINCT")
    pass2_path = _input_path()
    if not pass2_path.is_file():
        raise SystemExit("PASS2_MAPPING_NOT_FOUND")
    pass2_bytes = pass2_path.read_bytes()
    pass2 = json.loads(pass2_bytes.decode("utf-8"))
    if pass2.get("schema") != "atlas.pass2-reviewed-feature-mapping.v1":
        raise SystemExit("PASS2_MAPPING_SCHEMA_MISMATCH")
    declarations = pass2.get("declarations")
    if not isinstance(declarations, list) or not declarations:
        raise SystemExit("NO_PASS2_DECLARATIONS")

    by_task: dict[str, list[dict[str, Any]]] = defaultdict(list)
    rejected: list[dict[str, Any]] = []
    for row in declarations:
        if not isinstance(row, dict):
            rejected.append({"reason": "DECLARATION_NOT_OBJECT"})
            continue
        task_id = row.get("taskId")
        if not isinstance(task_id, str) or not task_id.strip():
            rejected.append({"reason": "TASK_ID_MISSING"})
            continue
        ok, reason = _verify_declaration(row)
        if not ok:
            rejected.append({"taskId": task_id, "sourceRef": row.get("sourceRef"), "reason": reason})
            continue
        by_task[task_id].append({**row, "sourceVerificationStatus": reason})

    hyperedges: list[dict[str, Any]] = []
    dag_edges: list[dict[str, Any]] = []
    ace_packets: list[dict[str, Any]] = []
    for task_id in sorted(by_task):
        rows = sorted(by_task[task_id], key=lambda row: (
            str(row.get("sourceRef", "")),
            int(row.get("symbolByteSpan", {}).get("startByte", 0)),
            str(row.get("symbolName", "")),
        ))
        files = sorted({str(row["sourceRef"]) for row in rows})
        symbols = sorted({str(row["symbolName"]) for row in rows if row.get("symbolName")})
        curies = sorted({str(value) for row in rows for value in (row.get("oakCurieHints") or [])})
        topics = sorted({str(value) for row in rows for value in (row.get("relatedOkfTopicIds") or [])})
        evidence = [{
            "sourceRef": row["sourceRef"],
            "sourceContentSha256": row["sourceContentSha256"],
            "symbolByteSpan": row["symbolByteSpan"],
            "symbolSpanSha256": row["symbolSpanSha256"],
            "symbolName": row.get("symbolName"),
            "taskSourceRef": row["taskSourceRef"],
            "taskSourceFileSha256": row["taskSourceFileSha256"],
            "taskLineSha256": row["taskLineSha256"],
            "taskLineByteSpan": row["taskLineByteSpan"],
            "reviewStatus": row.get("reviewStatus", "REVIEW_REQUIRED"),
            "sourceVerification": row.get("sourceVerificationStatus"),
            "parserProvenance": row.get("resolutionProvenance"),
        } for row in rows]
        identity_body = {"taskId": task_id, "participants": {"task": [task_id], "files": files, "symbols": symbols, "oboTerms": curies, "okfTopics": topics}, "evidence": evidence}
        hyperedge_id = "proposal:" + _sha256(_canonical_json(identity_body).encode("utf-8"))[:24]
        hyperedges.append({
            "hyperedgeId": hyperedge_id,
            "tupleType": "TASK_DECLARATION_KAG_V1",
            "taskId": task_id,
            "participants": identity_body["participants"],
            "evidence": evidence,
            "admissionState": "PROPOSAL_ONLY",
            "graphRevision": None,
        })
        for source_ref in files:
            dag_edges.append({"src": task_id, "dst": source_ref, "edgeType": "RECOMMENDS_FILE", "admissionState": "PROPOSAL_ONLY"})
        ace_packets.append({
            "schema": "atlas.kag-dag-ace-packet.v1",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "authority": "PROPOSAL_ONLY",
            "taskId": task_id,
            "hyperedgeId": hyperedge_id,
            "relevantFiles": files,
            "symbolIdentities": symbols,
            "oakCuries": curies,
            "okfTopics": topics,
            "evidence": evidence,
            "featureLabelProposal": None,
            "sourceRevision": None,
            "workspaceRevision": pass2.get("batchRun", {}).get("workspaceRevision"),
            "graphRevision": None,
            "eg2Projection": "NOT_EXERCISED_SOURCE_LINEAGE_REQUIRED",
            "historicalJulySummaries": "EXCLUDED_UNQUALIFIED_PROVENANCE_AND_QUALITY",
        })

    bundle = {
        "schema": "atlas.kag-dag-hypergraphrag-ace-bundle.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "authority": "PROPOSAL_ONLY",
        "sourcePass2Sha256": "sha256:" + _sha256(pass2_bytes),
        "taskCount": len(ace_packets),
        "hyperedgeCount": len(hyperedges),
        "dagEdgeCount": len(dag_edges),
        "rejectedDeclarationCount": len(rejected),
        "rejectedDeclarations": rejected,
        "eg2Status": "NOT_EXERCISED_SOURCE_LINEAGE_REQUIRED",
        "historicalJulySummaries": "EXCLUDED_UNQUALIFIED_PROVENANCE_AND_QUALITY",
        "hyperedges": hyperedges,
        "dagEdges": dag_edges,
        "acePackets": ace_packets,
    }
    packet = encode_rpc_packet_v1(bundle)
    decoded = decode_rpc_packet_v1(packet)
    if _canonical_json(decoded) != _canonical_json(bundle):
        raise SystemExit("ARPC_ROUNDTRIP_MISMATCH")

    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(bundle, indent=2) + "\n", encoding="utf-8")
    out_ndjson.write_text("\n".join(json.dumps(item) for item in ace_packets) + ("\n" if ace_packets else ""), encoding="utf-8")
    print(json.dumps({
        "schema": bundle["schema"],
        "status": "PROPOSAL_ONLY",
        "outJson": str(out_json.relative_to(ROOT)),
        "outNdjson": str(out_ndjson.relative_to(ROOT)),
        "pass2Sha256": bundle["sourcePass2Sha256"],
        "taskCount": bundle["taskCount"],
        "hyperedgeCount": bundle["hyperedgeCount"],
        "dagEdgeCount": bundle["dagEdgeCount"],
        "rejectedDeclarationCount": bundle["rejectedDeclarationCount"],
        "eg2Status": bundle["eg2Status"],
        "historicalJulySummaries": bundle["historicalJulySummaries"],
        "canonicalAuthority": False,
        "writesPerformed": False,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

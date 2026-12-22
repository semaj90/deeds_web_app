#!/usr/bin/env python3
"""Offline UnknownResolutionV1 Pydantic <-> Zod parity replay for Wave 17 n-ary doc-symbol tuples.

Strictly read-only (writes: 0 to PG18/Qdrant/Neo4j/Valkey/docs/.okf).
Reuses the frozen UNKNOWN_RESOLUTION_NAMESPACE_V1 UUIDv5 namespace and the strict
python/atlas_contract_parity/unknown_resolution_v1.py model verbatim.
Does NOT claim local implementation proof or canonical ontology authority.
"""
from __future__ import annotations

import hashlib
import json
import sys
import uuid
from pathlib import Path
from typing import Any

from pydantic import ValidationError

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_contract_parity.unknown_resolution_v1 import UnknownResolutionV1

UNKNOWN_RESOLUTION_NAMESPACE_V1 = uuid.UUID("5628bdfd-fe4c-537c-917e-a217b088a9f0")
ATLAS_ROOT_NAMESPACE_V1 = uuid.UUID("01e916cd-b725-4828-9d4d-8f0aff28184f")
DEFAULT_IN = ROOT / ".tmp" / "atlas" / "wave17-staged-docs-and-nary-canary-v1" / "nary_doc_symbol_canary.ndjson"
DEFAULT_OUT = ROOT / ".tmp" / "atlas" / "wave17-unknown-resolution-replay-v1"


def unknown_id_v1(parts: list[str]) -> str:
    return str(uuid.uuid5(UNKNOWN_RESOLUTION_NAMESPACE_V1, "\u0000".join(parts)))


def main() -> None:
    # Verify frozen namespace derivation matches atlas-uuid-namespaces-v1.ts
    derived_ns = uuid.uuid5(ATLAS_ROOT_NAMESPACE_V1, "atlas:unknown-resolution:v1")
    if derived_ns != UNKNOWN_RESOLUTION_NAMESPACE_V1:
        raise RuntimeError(f"NAMESPACE_MISMATCH:{derived_ns}!={UNKNOWN_RESOLUTION_NAMESPACE_V1}")

    raw_bytes = DEFAULT_IN.read_bytes()
    tuples = [json.loads(line) for line in raw_bytes.decode("utf-8").splitlines() if line.strip()]
    if not tuples:
        raise RuntimeError("EMPTY_NARY_CANARY_INPUT")

    rows: list[dict[str, Any]] = []
    natural_keys: list[list[str]] = []
    for t in tuples:
        if t.get("arity") != 4 or len(t.get("members", [])) != 4:
            raise RuntimeError(f"UNEXPECTED_ARITY:{t.get('tupleId')}")
        by_role = {m["role"]: m for m in t["members"]}
        sym_m = by_role["official_api_symbol"]
        chunk_m = by_role["doc_evidence_chunk"]
        repo_m = by_role["repo_candidate_summary"]
        obo_m = by_role["obo_concept_group"]
        if obo_m.get("id") != "UNMAPPED":
            continue  # only emit ONTOLOGY_RESOLUTION_GAP for genuinely unmapped tuples

        snap_rev = str(chunk_m["evidenceRevision"])
        nat_key = ["ONTOLOGY_RESOLUTION_GAP", snap_rev, str(t["tupleId"]), str(sym_m["id"])]
        candidate = {
            "schema": "atlas.unknown-resolution.v1",
            "unknownId": unknown_id_v1(nat_key),
            "subjectKind": "ONTOLOGY_RESOLUTION_GAP",
            "subjectId": str(t["tupleId"]),
            "snapshotRevision": snap_rev,
            "unknownKind": "UNMAPPED_OFFICIAL_API_CANDIDATE_ONTOLOGY",
            "featureName": None,
            "reasonCode": "ONTOLOGY_RESOLUTION_UNAVAILABLE",
            "requiredEvidenceKind": "RESOLVED_ONTOLOGY_CONCEPT",
            "resolverKind": "ONTOLOGY_RESOLUTION",
            "status": "OPEN",
            "evidenceRefs": [
                str(sym_m["id"]),
                str(chunk_m["id"]),
                str(repo_m["id"]),
                str(t["sourceUrl"]),
            ],
            "resolutionRevision": None,
            "canonicalAuthority": False,
        }
        validated = UnknownResolutionV1.model_validate(candidate)
        rows.append(validated.model_dump(by_alias=True))
        natural_keys.append(nat_key)

    if not rows:
        raise RuntimeError("ZERO_UNKNOWN_RESOLUTIONS_GENERATED")

    # Deterministic canonical sort by unknownId (matching unknown-resolution-v1.ts)
    paired = sorted(zip(rows, natural_keys), key=lambda p: p[0]["unknownId"])
    rows = [p[0] for p in paired]
    natural_keys = [p[1] for p in paired]

    # Negative validation gates (must all reject cleanly)
    sample = rows[0]
    negative_cases = {
        "rejectExtraValueField": {**sample, "value": 0.0},
        "rejectCanonicalAuthorityTrue": {**sample, "canonicalAuthority": True},
        "rejectMissingSnapshotNonPacket": {**sample, "snapshotRevision": None},
        "rejectResolvedWithoutRevision": {**sample, "status": "RESOLVED", "resolutionRevision": None},
    }
    negative_results: dict[str, bool] = {}
    for name, bad in negative_cases.items():
        try:
            UnknownResolutionV1.model_validate(bad)
            negative_results[name] = False
        except ValidationError:
            negative_results[name] = True
    if not all(negative_results.values()):
        raise RuntimeError(f"NEGATIVE_GATE_FAILED:{negative_results}")

    DEFAULT_OUT.mkdir(parents=True, exist_ok=True)
    ndjson_bytes = ("\n".join(json.dumps(r, separators=(",", ":")) for r in rows) + "\n").encode("utf-8")
    keys_bytes = (json.dumps(natural_keys, indent=2) + "\n").encode("utf-8")
    (DEFAULT_OUT / "unknown_resolutions.ndjson").write_bytes(ndjson_bytes)
    (DEFAULT_OUT / "natural_keys.json").write_bytes(keys_bytes)

    report = {
        "schema": "atlas.wave17-unknown-resolution-replay.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writes": {"postgres": 0, "qdrant": 0, "neo4j": 0, "valkey": 0, "docsOkf": 0},
        "inputNaryCanaryCount": len(tuples),
        "inputNaryCanarySha256": "sha256:" + hashlib.sha256(raw_bytes).hexdigest(),
        "unknownResolutionCount": len(rows),
        "subjectKind": "ONTOLOGY_RESOLUTION_GAP",
        "reasonCode": "ONTOLOGY_RESOLUTION_UNAVAILABLE",
        "resolverKind": "ONTOLOGY_RESOLUTION",
        "pydanticNegativeGates": negative_results,
        "pydanticNamespaceDerivationOk": True,
        "zodCrossCheckStatus": "PENDING_TS_CHECK",
        "checksums": {
            "unknownResolutionsSha256": "sha256:" + hashlib.sha256(ndjson_bytes).hexdigest(),
            "naturalKeysSha256": "sha256:" + hashlib.sha256(keys_bytes).hexdigest(),
        },
    }
    (DEFAULT_OUT / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()

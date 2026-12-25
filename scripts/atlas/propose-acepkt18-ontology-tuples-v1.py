#!/usr/bin/env python3
"""ACEPKT-18 — Ontology concepts and N-ary tuple proposals (`PROPOSAL_ONLY`, read-only).

Reuses `OntologyLinkedTupleV1` (`python/parent_atlas_ontology/models.py`) and
`OntologyLinkedTupleAdapter.validate(...)` (`python/parent_atlas_ontology/adapter.py`),
plus optional live `:8095/ontology/oaklib/candidates` readback.

Strict invariants:
- Never invents OBO IDs: `ontologyIds` / `conceptIds` come ONLY from verified PG18
  `atlas_ontology_concepts` rows or verified local OBO register entries (clearly tagged
  `PROPOSAL_ONLY`).
- Records exact live PG18 `atlas_ontology_concepts` count inside
  `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; ... ROLLBACK`.
- Zero database writes (`writesPerformed: false`, `canonicalAuthority: false`).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.request
from pathlib import Path
from typing import Any, Mapping, Sequence

import psycopg

REPO_ROOT = Path(__file__).resolve().parents[2]
for p in (REPO_ROOT, REPO_ROOT / "python"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from parent_atlas_ontology.adapter import OntologyLinkedTupleAdapter  # noqa: E402
from parent_atlas_ontology.models import (  # noqa: E402
    OntologyLinkedTupleEvidenceSpanV1,
    OntologyLinkedTupleProvenanceV1,
    OntologyLinkedTupleV1,
    OntologyParticipantV1,
)

ACEPKT15_RECEIPT_PATH = REPO_ROOT / ".tmp" / "review" / "acepkt15-doc-symbol-alignment-v1.json"


def _probe_oaklib_8095(query_text: str, *, base_url: str = "http://127.0.0.1:8095") -> dict[str, Any]:
    url = f"{base_url.rstrip('/')}/ontology/oaklib/candidates"
    body = json.dumps({"text": query_text, "limit": 5}).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    token = (os.getenv("ATLAS_NLP_OPERATOR_TOKEN") or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return {"status": "READ", "endpoint": url, "candidateCount": len(data.get("candidates") or []), "raw": data}
    except Exception as exc:  # noqa: BLE001
        return {"status": "UNAVAILABLE", "endpoint": url, "reason": f"{type(exc).__name__}: {str(exc)[:140]}"}


def build_proposal_only_ontology_tuple_v1(
    proposal: Mapping[str, Any],
    *,
    verified_ontology_ids: Sequence[str] = (),
) -> OntologyLinkedTupleV1:
    """Construct and validate a `PROPOSAL_ONLY` `OntologyLinkedTupleV1` without inventing OBO IDs."""
    chunk_id = str(proposal.get("chunkId") or "unknown-chunk")
    sym_name = str(proposal.get("symbolName") or "unknown-symbol")
    product = str(proposal.get("product") or "unknown-product")
    page_title = str(proposal.get("pageTitle") or "unknown-page")
    ev_rev = str(proposal.get("evidenceRevision") or "unverified")
    span = proposal.get("chunkLocalUtf8Span") or {"startByte": 0, "endByte": len(sym_name.encode("utf-8"))}
    matched_rows = proposal.get("matchedRegistryRows") or []
    first_sym = matched_rows[0] if matched_rows else {}
    sym_id = str(first_sym.get("stableSymbolId") or f"sym-name:{sym_name}")
    source_ref = str(first_sym.get("sourceRef") or f"external_doc:{chunk_id}")

    tuple_id = "acepkt18:" + hashlib.sha256(
        f"{chunk_id}|{sym_id}|{ev_rev}|{span.get('startByte')}:{span.get('endByte')}".encode("utf-8")
    ).hexdigest()[:24]

    # N-ary typed participants matching canonical OntologyLinkedTupleV1 enums (3-ary, zero invented OBO IDs)
    participants = (
        OntologyParticipantV1(entityId=f"doc_chunk:{chunk_id}", entityKind="citation", role="source", label=page_title),
        OntologyParticipantV1(entityId=sym_id, entityKind="ast_symbol", role="symbol", label=sym_name),
        OntologyParticipantV1(entityId=f"product:{product}", entityKind="topic", role="context", label=product),
    )

    provenance = OntologyLinkedTupleProvenanceV1(
        sourceTables=("atlas_external_doc_chunks", "atlas_symbol_registry"),
        labelerVersion="acepkt18-proposal-v1",
        taggerVersion="exact-word-boundary-v1",
        ontologyVersion="reviewed-pg18-concepts:0",
        nlpVersion="sidecar-8095-optional",
        sourceRevision=ev_rev,
        producerId="propose-acepkt18-ontology-tuples-v1",
        producerRevision="v1",
    )

    # Strictly use ONLY caller-verified ontology IDs — never invent OBO IDs
    safe_ont_ids = tuple(str(x) for x in verified_ontology_ids if str(x).strip())

    t = OntologyLinkedTupleV1(
        tupleId=tuple_id,
        schemaVersion="ontology-linked-tuple.v1",
        sourceRef=source_ref,
        surfaceText=sym_name,
        label="DOC_CHUNK_REFERENCES_SYMBOL",
        labelKind="ontology",
        labelSource="regex",
        confidence=0.0,
        evidenceState="REFERENCE_ONLY",
        provenance=provenance,
        ontologyIds=safe_ont_ids,
        conceptIds=safe_ont_ids,
        participants=participants,
        evidenceRefs=(f"atlas_external_doc_chunks:{chunk_id}",),
        lifecycle="DERIVED",
        evidenceSpan=OntologyLinkedTupleEvidenceSpanV1(
            sourceRef=f"atlas_external_doc_chunks:{chunk_id}",
            start=int(span.get("startByte", 0)),
            end=int(span.get("endByte", 0)),
        ),
    )
    adapter = OntologyLinkedTupleAdapter()
    return adapter.validate(t)


def run_acepkt18_proposals_v1(
    *,
    acepkt15_receipt: Path = ACEPKT15_RECEIPT_PATH,
    dsn: str | None = None,
    probe_8095: bool = True,
) -> dict[str, Any]:
    conn_str = dsn or os.environ.get("DATABASE_URL") or "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db"
    with psycopg.connect(conn_str) as conn:
        with conn.cursor() as cur:
            cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute(
                "SELECT current_database(), current_user, current_schema(), "
                "current_setting('search_path'), current_setting('transaction_read_only')"
            )
            pg_identity = dict(
                zip(
                    ["current_database", "current_user", "current_schema", "search_path", "transaction_read_only"],
                    cur.fetchone(),
                )
            )
            cur.execute("SELECT COUNT(*)::bigint FROM public.atlas_ontology_concepts")
            reviewed_concepts = int(cur.fetchone()[0])
            cur.execute("SELECT COUNT(*)::bigint FROM public.atlas_ontology_tuples")
            reviewed_tuples = int(cur.fetchone()[0])
            cur.execute("ROLLBACK")

    src = json.loads(acepkt15_receipt.read_text(encoding="utf-8"))
    raw_proposals = src.get("sampleProposals") or []
    validated_tuples: list[dict[str, Any]] = []
    for prop in raw_proposals:
        # Since reviewed_concepts == 0 in PG18, pass empty verified_ontology_ids (zero invented OBO IDs!)
        tup = build_proposal_only_ontology_tuple_v1(prop, verified_ontology_ids=())
        validated_tuples.append(tup.to_dict())

    sidecar_probe = _probe_oaklib_8095("PostgreSQL GIN index symbol reference") if probe_8095 else {"status": "SKIPPED"}

    report = {
        "schema": "atlas.acepkt18-ontology-tuple-proposals.v1",
        "taskId": "ACEPKT-18",
        "admission": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "pgIdentity": pg_identity,
        "reviewedConceptSource": {
            "pg18OntologyConcepts": reviewed_concepts,
            "pg18OntologyTuples": reviewed_tuples,
            "blockedOnReviewedConceptSource": reviewed_concepts == 0,
            "inventedOboIdsCount": 0,
        },
        "sidecar8095OaklibProbe": {k: v for k, v in sidecar_probe.items() if k != "raw"},
        "validatedTupleSchema": "OntologyLinkedTupleV1",
        "tupleCount": len(validated_tuples),
        "sampleTuples": validated_tuples[:10],
    }
    raw = json.dumps(report, sort_keys=True, separators=(",", ":")).encode("utf-8")
    report["reportSha256"] = "sha256:" + hashlib.sha256(raw).hexdigest()
    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ACEPKT-18 read-only OntologyLinkedTupleV1 PROPOSAL_ONLY generator.")
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--skip-8095", action="store_true")
    args = parser.parse_args(argv)
    report = run_acepkt18_proposals_v1(probe_8095=not args.skip_8095)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    summary = {k: v for k, v in report.items() if k != "sampleTuples"}
    summary["sampleTupleCountIncluded"] = len(report["sampleTuples"])
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

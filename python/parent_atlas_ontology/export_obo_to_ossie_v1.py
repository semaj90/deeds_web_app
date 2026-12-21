"""Project deterministic Parent Atlas OBO register/tuple dry-runs into an
Apache Ossie (formerly Open Semantic Interchange / OSI) semantic-model proposal.

Strictly non-canonical (`canonicalAuthority: False`, `status: "PROPOSAL_ONLY"`,
`writesPerformed: False`). Preserves exact SHA-256 source revisions, byte spans,
and duplicate-resolution conflicts without silently merging terms.

Usage:
    C:\\Python313\\python.exe -I python/parent_atlas_ontology/export_obo_to_ossie_v1.py \\
        --input .tmp/atlas/obo-register-tuple-dryrun-20261220.json \\
        --out-json .tmp/atlas/parent-atlas-ossie-proposal-v1.json \\
        --out-yaml .tmp/atlas/parent-atlas-ossie-proposal-v1.yaml
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
SCHEMA = "atlas.apache-ossie-semantic-model-proposal.v1"
OSSIE_SPEC_VERSION = "0.1.1-proposal"


def _canonical_sha256(obj: Any) -> str:
    payload = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return "sha256:" + hashlib.sha256(payload).hexdigest()


def build_ossie_proposal_from_obo_dryrun_v1(dryrun: dict[str, Any]) -> dict[str, Any]:
    """Convert an `atlas.obo-register-tuple-dryrun.v1` dict into an Apache Ossie proposal."""
    if dryrun.get("schema") != "atlas.obo-register-tuple-dryrun.v1":
        raise ValueError(f"Unsupported OBO dry-run schema: {dryrun.get('schema')!r}")

    source_files: dict[str, str] = dict(sorted((dryrun.get("sourceFiles") or {}).items()))
    register: dict[str, dict[str, Any]] = dryrun.get("register") or {}
    tuples: list[dict[str, Any]] = list(dryrun.get("tuples") or [])
    dup_audit: dict[str, Any] = dryrun.get("duplicateResolutionAudit") or {}

    # Group OBO terms by prefix into logical Ossie datasets (never merge duplicates).
    by_prefix: dict[str, list[tuple[str, dict[str, Any]]]] = defaultdict(list)
    for term_id in sorted(register):
        meta = register[term_id]
        prefix = str(meta.get("prefix") or term_id.split(":", 1)[0])
        by_prefix[prefix].append((term_id, meta))

    datasets: list[dict[str, Any]] = []
    for prefix in sorted(by_prefix):
        items = by_prefix[prefix]
        source_refs = sorted({str(m.get("sourceFile") or "") for _, m in items if m.get("sourceFile")})
        datasets.append(
            {
                "name": f"obo_{prefix.lower()}",
                "description": f"Non-canonical OBO concept dataset for prefix {prefix} ({len(items)} terms).",
                "source": source_refs[0] if len(source_refs) == 1 else source_refs,
                "primary_key": ["term_id"],
                "fields": [
                    {
                        "name": term_id,
                        "datatype": "Concept",
                        "label": str(meta.get("label") or term_id),
                        "description": str(meta.get("definition") or ""),
                        "expression": {"obo_id": term_id},
                        "custom_extensions": {
                            "source_file": meta.get("sourceFile"),
                            "source_sha256": source_files.get(str(meta.get("sourceFile") or "")),
                            "status": meta.get("status") or "PROPOSED",
                            "synonyms": list(meta.get("synonyms") or []),
                            "canonicalAuthority": False,
                        },
                    }
                    for term_id, meta in items
                ],
            }
        )

    # Map verified byte-span OBO relation tuples into Ossie relationships.
    relationships: list[dict[str, Any]] = []
    for row in sorted(tuples, key=lambda r: str(r.get("tupleId") or "")):
        participants = list(row.get("participants") or [])
        src_p = next((p for p in participants if p.get("role") == "source"), participants[0] if participants else {})
        dst_p = next((p for p in participants if p.get("role") == "target"), participants[1] if len(participants) > 1 else {})
        src_id = str(src_p.get("entityId") or "")
        dst_id = str(dst_p.get("entityId") or "")
        left_prefix = src_id.split(":", 1)[0].lower() if ":" in src_id else "unknown"
        right_prefix = dst_id.split(":", 1)[0].lower() if ":" in dst_id else "unknown"
        span = row.get("evidenceSpan") or {}
        prov = row.get("provenance") or {}
        relationships.append(
            {
                "name": f"{row.get('tupleId')}",
                "left_dataset": f"obo_{left_prefix}",
                "right_dataset": f"obo_{right_prefix}",
                "relationship_type": str(row.get("label") or "related_to").replace(" ", "_"),
                "keys": [
                    {
                        "left_field": src_id,
                        "right_field": dst_id,
                    }
                ],
                "custom_extensions": {
                    "tuple_id": row.get("tupleId"),
                    "schema_version": row.get("schemaVersion"),
                    "evidence_state": row.get("evidenceState") or "REFERENCE_ONLY",
                    "lifecycle": row.get("lifecycle") or "OBSERVED",
                    "confidence": float(row.get("confidence", 0.0)),
                    "evidence_refs": list(row.get("evidenceRefs") or []),
                    "evidence_span": {
                        "sourceRef": span.get("sourceRef"),
                        "start": span.get("start"),
                        "end": span.get("end"),
                    },
                    "source_revision": prov.get("sourceRevision"),
                    "ontology_revision": prov.get("ontologyRevision"),
                    "canonicalAuthority": False,
                },
            }
        )

    dup_entries = list(dup_audit.get("entries") or [])
    counts = dict(dryrun.get("counts") or {})
    metrics = [
        {
            "name": "obo_term_count",
            "description": "Count of registered OBO terms in this non-canonical projection.",
            "datatype": "Integer",
            "expression": {"literal": len(register)},
        },
        {
            "name": "obo_relationship_tuple_count",
            "description": "Count of byte-span-grounded OBO relation tuples.",
            "datatype": "Integer",
            "expression": {"literal": len(relationships)},
        },
        {
            "name": "obo_duplicate_name_conflict_count",
            "description": "Unmerged duplicate label conflicts requiring human review.",
            "datatype": "Integer",
            "expression": {"literal": int(counts.get("duplicateNameConflicts", len(dup_entries)))},
        },
    ]

    model: dict[str, Any] = {
        "schema": SCHEMA,
        "version": OSSIE_SPEC_VERSION,
        "name": "parent_atlas_obo_semantic_model",
        "description": (
            "Proposal-only Apache Ossie (formerly OSI) semantic-model projection derived "
            "from Parent Atlas's local OBO register and byte-span relation tuples."
        ),
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "generatedAt": dryrun.get("generatedAt"),
        "ai_context": {
            "instructions": (
                "Use datasets and relationships as non-canonical ontology proposals only. "
                "Do not silently merge duplicate_name_conflicts or treat REFERENCE_ONLY "
                "edges as admitted graph truth without human review."
            ),
            "canonical_embedding_family": "google/embeddinggemma-2 (semantic_768)",
        },
        "datasets": datasets,
        "relationships": relationships,
        "metrics": metrics,
        "custom_extensions": {
            "atlas_source_schema": dryrun.get("schema"),
            "ontologyRevision": dryrun.get("ontologyRevision"),
            "producerRevision": dryrun.get("producerRevision"),
            "sourceFiles": source_files,
            "counts": counts,
            "duplicateTermIds": list(dryrun.get("duplicateTermIds") or []),
            "duplicateResolutionAudit": {
                "schema": dup_audit.get("schema"),
                "status": dup_audit.get("status"),
                "verifiedCount": dup_audit.get("verifiedCount"),
                "projectionSha256": dup_audit.get("projectionSha256"),
                "entryCount": len(dup_entries),
                "entries": dup_entries,
            },
        },
    }
    model["projectionSha256"] = _canonical_sha256(model)
    return model


def _load_or_run_dryrun(input_path: Path | None) -> dict[str, Any]:
    if input_path is not None:
        return json.loads(input_path.read_text(encoding="utf-8"))
    if str(REPO_ROOT / "python") not in sys.path:
        sys.path.insert(0, str(REPO_ROOT / "python"))
    from parent_atlas_ontology.obo_register_tuple_driver_v1 import run as run_obo_driver

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return run_obo_driver(generated_at, repo_root=REPO_ROOT)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export OBO tuple dry-run to Apache Ossie proposal JSON/YAML.")
    parser.add_argument("--input", type=Path, default=None, help="Existing obo-register-tuple-dryrun JSON path.")
    parser.add_argument("--out-json", type=Path, default=REPO_ROOT / ".tmp" / "atlas" / "parent-atlas-ossie-proposal-v1.json")
    parser.add_argument("--out-yaml", type=Path, default=None, help="Optional YAML output path (requires PyYAML).")
    args = parser.parse_args(argv)

    dryrun = _load_or_run_dryrun(args.input)
    model = build_ossie_proposal_from_obo_dryrun_v1(dryrun)

    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(model, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    yaml_written = None
    if args.out_yaml is not None:
        import yaml  # PyYAML required only when YAML output is explicitly requested

        args.out_yaml.parent.mkdir(parents=True, exist_ok=True)
        args.out_yaml.write_text(yaml.safe_dump(model, sort_keys=False, allow_unicode=True), encoding="utf-8")
        yaml_written = str(args.out_yaml)

    print(
        json.dumps(
            {
                "schema": model["schema"],
                "status": model["status"],
                "canonicalAuthority": model["canonicalAuthority"],
                "datasets": len(model["datasets"]),
                "terms": len(dryrun.get("register") or {}),
                "relationships": len(model["relationships"]),
                "duplicateConflicts": model["custom_extensions"]["duplicateResolutionAudit"]["entryCount"],
                "projectionSha256": model["projectionSha256"],
                "outJson": str(args.out_json),
                "outYaml": yaml_written,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

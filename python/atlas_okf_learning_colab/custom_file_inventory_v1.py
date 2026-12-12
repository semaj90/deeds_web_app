"""Review-only inventory for custom Parent Atlas offline-analysis inputs.

This module records hashes and coarse lineage coverage. It never exports file
contents, creates training rows, or marks an input training-eligible.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any


SCHEMA = "atlas.offline-custom-file-inventory.v1"
LINEAGE_FIELDS = {
    "task_id": ("task_id", "taskId"),
    "source_ref": ("source_ref", "sourceRef", "source_path"),
    "source_revision": ("source_revision", "sourceRevision"),
    "workspace_revision": ("workspace_revision", "workspaceRevision"),
    "source_family": ("source_family", "sourceFamily", "source_group"),
    "review_or_execution_receipt": (
        "review_receipt", "reviewReceipt", "validation_receipt", "validationReceipt",
        "execution_receipt", "executionReceipt",
    ),
    "reviewed_label": ("label_status", "labelStatus", "review_status", "reviewStatus"),
}


def classify_name(name: str) -> str:
    """Classify by filename only; classification is navigation, never authority."""
    value = name.casefold()
    if any(term in value for term in ("summary", "summaries", "recommendation")):
        return "SUMMARY_OR_RECOMMENDATION"
    if any(term in value for term in ("feature-label", "feature_label", "domain-label", "domain_label")):
        return "FEATURE_LABEL_OR_DOMAIN_LABEL"
    if any(term in value for term in ("receipt", "validation", "execution")):
        return "EXECUTION_OR_VALIDATION_RECEIPT"
    if any(term in value for term in ("helper", "output", "proposal", "prediction")):
        return "HELPER_OR_MODEL_OUTPUT"
    if value.endswith((".md", ".rst", ".txt", ".html", ".pdf")):
        return "DOCUMENT_OR_NOTES"
    if value.endswith((".jsonl", ".ndjson", ".json", ".parquet", ".arrow", ".csv")):
        return "STRUCTURED_DATA"
    return "UNKNOWN"


def _has_value(row: dict[str, Any], aliases: tuple[str, ...]) -> bool:
    return any(row.get(key) is not None and str(row.get(key)).strip() for key in aliases)


def inspect_file(path: Path) -> dict[str, Any]:
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            size += len(chunk)
            digest.update(chunk)

    item: dict[str, Any] = {
        "file_name": path.name,
        "classification": classify_name(path.name),
        "sha256": digest.hexdigest(),
        "bytes": size,
        "training_eligible": False,
        "content_exported": False,
    }
    if path.suffix.casefold() in {".jsonl", ".ndjson"}:
        total = valid_objects = malformed = 0
        field_counts = {name: 0 for name in LINEAGE_FIELDS}
        try:
            with path.open("r", encoding="utf-8") as stream:
                for line in stream:
                    if not line.strip():
                        continue
                    total += 1
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        malformed += 1
                        continue
                    if not isinstance(row, dict):
                        malformed += 1
                        continue
                    valid_objects += 1
                    for field, aliases in LINEAGE_FIELDS.items():
                        field_counts[field] += int(_has_value(row, aliases))
            item["row_census"] = {
                "nonblank_lines": total,
                "valid_object_rows": valid_objects,
                "malformed_rows": malformed,
                "rows_with_field": field_counts,
            }
        except UnicodeDecodeError:
            item["row_census"] = {"status": "NOT_UTF8_JSONL"}
    item["disposition"] = "REVIEW_ONLY_REQUIRES_LINEAGE_AND_HUMAN_REVIEW"
    return item


def build_inventory(paths: list[Path]) -> dict[str, Any]:
    if not paths:
        raise ValueError("CUSTOM_INPUT_REQUIRED")
    resolved: list[Path] = []
    for path in paths:
        candidate = path.resolve(strict=True)
        if not candidate.is_file():
            raise ValueError(f"CUSTOM_INPUT_NOT_FILE:{path.name}")
        resolved.append(candidate)
    items = [inspect_file(path) for path in resolved]
    return {
        "schema": SCHEMA,
        "status": "REVIEW_ONLY_NOT_TRAINING_ELIGIBLE",
        "items": items,
        "counts": {
            "files": len(items),
            "training_eligible": 0,
            "content_exported": 0,
            "canonical_store_writes": 0,
        },
        "canonical_store_writes_performed": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", action="append", type=Path, required=True,
                        help="Custom file to hash and classify; repeat for multiple files.")
    parser.add_argument("--output", type=Path, required=True,
                        help="New local JSON receipt path; existing files are never overwritten.")
    args = parser.parse_args()
    receipt = build_inventory(args.input)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(receipt, stream, indent=2, sort_keys=True)
        stream.write("\n")
    print(json.dumps(receipt["counts"], sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

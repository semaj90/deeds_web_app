"""Read-only builder for the `atlas.eg2-cohort-manifest.v1` files that train_latent_autoencoder reads.

Rows the trainer would reject (no FP32, truncated input, stale or missing source binding,
unqualified revision or input digest) are left out and counted. One cohort holds one
(workspace_revision, model_revision) pair: the largest, unless one is named.

A cohort is a row selection, not training authority. The database is only read.

    DATABASE_URL=... python build_eg2_cohort_manifest_v1.py --output-dir <new dir> [--dry-run]
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import sys
from collections import Counter
from hashlib import sha256
from pathlib import Path

from train_latent_autoencoder import (
    TARGET_EG2_REPRESENTATION_ID,
    load_cohort_manifest,
    parse_vector_text_chunk,
)

CHUNK_ROWS = 2000
MANIFEST_NAME = "cohort-manifest.json"
ROWS_NAME = "cohort-rows.jsonl.gz"
_REVISION = re.compile(r"sha256:[a-f0-9]{64}")
_DIGEST = re.compile(r"[a-f0-9]{64}")

METADATA_SQL = """
SELECT e.source_id::text AS id, c.source_ref, c.source_revision, c.workspace_revision,
       e.model_revision, e.input_sha256, e.input_truncated,
       e.content_hash AS embedding_content_hash, c.content_hash AS source_content_hash,
       (e.embedding_fp32 IS NOT NULL) AS has_fp32
  FROM public.codebase_chunk_eg2_embeddings e
  LEFT JOIN public.codebase_chunk_index c ON c.id = e.source_id
 WHERE e.representation_id = %s
"""

VECTOR_SQL = """
SELECT e.source_id::text AS id, e.embedding_fp32::text AS embedding
  FROM public.codebase_chunk_eg2_embeddings e
 WHERE e.representation_id = %s AND e.model_revision = %s AND e.source_id = ANY(%s::uuid[])
"""


def exclusion_reason(row: dict) -> str | None:
    """First reason the trainer would reject this row, or None when it is eligible."""
    if not row["has_fp32"]:
        return "NULL_FP32"
    if row["input_truncated"] is not False:
        return "INPUT_TRUNCATED_OR_UNKNOWN"
    if not (row["source_ref"] or "").strip():
        return "SOURCE_REF_MISSING"
    if row["embedding_content_hash"] is None or row["embedding_content_hash"] != row["source_content_hash"]:
        return "CONTENT_HASH_STALE_OR_MISSING"
    if not _REVISION.fullmatch(row["source_revision"] or ""):
        return "SOURCE_REVISION_UNQUALIFIED"
    if not _REVISION.fullmatch(row["workspace_revision"] or ""):
        return "WORKSPACE_REVISION_UNQUALIFIED"
    if not _DIGEST.fullmatch(row["input_sha256"] or ""):
        return "INPUT_SHA256_UNQUALIFIED"
    if not (row["model_revision"] or "").strip():
        return "MODEL_REVISION_MISSING"
    return None


def select_cohort(rows, workspace_revision: str | None = None, model_revision: str | None = None):
    """Classify metadata rows and choose one (workspace_revision, model_revision) group.

    Returns (chosen rows sorted by id, summary dict).
    """
    total = 0
    excluded: Counter = Counter()
    groups: dict[tuple[str, str], list[dict]] = {}
    for row in rows:
        total += 1
        reason = exclusion_reason(row)
        if reason:
            excluded[reason] += 1
            continue
        groups.setdefault((row["workspace_revision"], row["model_revision"]), []).append(row)

    ranked = sorted(groups, key=lambda key: (-len(groups[key]), key))
    matching = [
        key for key in ranked
        if (workspace_revision is None or key[0] == workspace_revision)
        and (model_revision is None or key[1] == model_revision)
    ]
    if not matching:
        raise ValueError("EG2_COHORT_NO_ELIGIBLE_ROWS")
    chosen_key = matching[0]
    chosen = sorted(groups[chosen_key], key=lambda row: row["id"])
    return chosen, {
        "sourceRows": total,
        "excludedRows": dict(sorted(excluded.items())),
        "eligibleRows": sum(len(group) for group in groups.values()),
        "eligibleGroups": [
            {"workspaceRevision": ws, "modelRevision": model, "rows": len(groups[(ws, model)])}
            for ws, model in ranked
        ],
        "workspaceRevision": chosen_key[0],
        "modelRevision": chosen_key[1],
        "cohortRows": len(chosen),
        "distinctSourceRefs": len({row["source_ref"] for row in chosen}),
    }


def encode_rows(chosen: list[dict], vector_digests: dict[str, str]) -> bytes:
    """One JSON line per row: [source_id, ref, revision, input_digest, vector_digest]."""
    missing = [row["id"] for row in chosen if row["id"] not in vector_digests]
    if missing:
        raise ValueError(f"EG2_COHORT_VECTOR_MISSING: {len(missing)} rows")
    lines = [
        json.dumps(
            [row["id"], row["source_ref"], row["source_revision"], row["input_sha256"], vector_digests[row["id"]]],
            separators=(",", ":"), ensure_ascii=False,
        )
        for row in chosen
    ]
    return ("\n".join(lines) + "\n").encode("utf-8")


def write_cohort(output_dir: Path, body: bytes, summary: dict) -> Path:
    """Write the rows file and manifest, never replacing either, then read them back."""
    output_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = output_dir / MANIFEST_NAME
    manifest = {
        "schema": "atlas.eg2-cohort-manifest.v1",
        "representationId": TARGET_EG2_REPRESENTATION_ID,
        "rowsFile": ROWS_NAME,
        "rowsSha256": "sha256:" + sha256(body).hexdigest(),
        **summary,
        "canonicalAuthority": False,
        "trainingAuthority": False,
    }
    with open(output_dir / ROWS_NAME, "xb") as handle:
        handle.write(gzip.compress(body, mtime=0))
    with open(manifest_path, "x", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(manifest, indent=2) + "\n")
    load_cohort_manifest(str(manifest_path))
    return manifest_path


def _vector_digests(conn, model_revision: str, ids: list[str]) -> dict[str, str]:
    import psycopg2.extras

    digests: dict[str, str] = {}
    with conn.cursor(name="eg2_cohort_vectors", cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute(VECTOR_SQL, (TARGET_EG2_REPRESENTATION_ID, model_revision, ids))
        while rows := cur.fetchmany(CHUNK_ROWS):
            block = parse_vector_text_chunk([row["embedding"] for row in rows])
            for row, vector in zip(rows, block, strict=True):
                digests[row["id"]] = sha256(vector.data).hexdigest()
    return digests


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output-dir", type=Path, help="directory for the manifest and rows file")
    parser.add_argument("--workspace-revision", help="sha256:... group to take instead of the largest")
    parser.add_argument("--model-revision", help="model revision group to take instead of the largest")
    parser.add_argument("--dry-run", action="store_true", help="count rows only; write nothing")
    args = parser.parse_args(argv)
    if not args.dry_run and args.output_dir is None:
        parser.error("--output-dir is required unless --dry-run")
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("DATABASE_URL_NOT_SET", file=sys.stderr)
        return 2

    import psycopg2
    import psycopg2.extras

    conn = psycopg2.connect(database_url)
    try:
        # One snapshot for both reads, so the digests describe the rows that were classified.
        conn.set_session(isolation_level="REPEATABLE READ", readonly=True)
        with conn.cursor(name="eg2_cohort_metadata", cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute(METADATA_SQL, (TARGET_EG2_REPRESENTATION_ID,))
            chosen, summary = select_cohort(
                (row for rows in iter(lambda: cur.fetchmany(CHUNK_ROWS), []) for row in rows),
                args.workspace_revision,
                args.model_revision,
            )
        if args.dry_run:
            print(json.dumps({**summary, "dryRun": True, "filesWritten": []}, indent=2))
            return 0
        digests = _vector_digests(conn, summary["modelRevision"], [row["id"] for row in chosen])
    finally:
        conn.close()

    manifest_path = write_cohort(args.output_dir, encode_rows(chosen, digests), summary)
    print(json.dumps({**summary, "manifest": str(manifest_path), "databaseWrites": False}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

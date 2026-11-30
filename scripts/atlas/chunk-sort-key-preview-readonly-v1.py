"""Read-only preview of the six-nibble sort key over chunks that have EG2 RTX-labelled vectors.

One READ ONLY transaction; writes only local files under .tmp/review/. No queue rows, no database
writes, no GPU, no change to the EG2 checkpoint. Every descriptor is non-runnable: priority is unset
and no task id or admitted workspace revision exists.
Run from the repo root:  PYTHONPATH=. py -3.13 scripts/atlas/chunk-sort-key-preview-readonly-v1.py
"""
from __future__ import annotations

import collections
import glob
import hashlib
import json
import re
import struct
import subprocess
import time
import tracemalloc
from pathlib import Path

from tokenizers import Tokenizer

from python.atlas_graph_runtime.chunk_sort_key_helpers_v1 import (
    LANGUAGE_CODES_V1, LENGTH_BUCKET_UPPER_BOUNDS_V1, SORT_KEY_LAYOUT_REVISION_V1,
    encode_sortable_records_u64be_v1, language_code_v1, length_bucket_v1, pack_sort_key_v1,
)

ROOT = Path(__file__).resolve().parents[2]
REP = "semantic_768_eg2_trt_rtx_v1"
TOKENIZER = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"
PROVENANCE_REPORT = ROOT / ".tmp/review/eg2-row-provenance-audit-20261129T2317Z-r3/report.json"

SQL = f"""BEGIN READ ONLY; SET LOCAL statement_timeout='600s';
SELECT coalesce(json_agg(t ORDER BY t.id), '[]') FROM (
  SELECT e.source_id::text AS id, e.input_sha256, e.input_truncated, e.model_revision,
         e.content_hash AS embedding_content_hash, c.content_hash AS chunk_content_hash,
         c.relative_path AS path, c.language, c.extension, c.kind, c.content,
         c.source_revision, c.workspace_revision,
         (SELECT array_agg(DISTINCT l.lut_byte) FROM v_chunk_domain_resolved_v1 v
            JOIN atlas_nes_lut_v1 l ON l.taxonomy_domain_id = v.taxonomy_domain_id WHERE v.chunk_id = c.id) AS lut_bytes,
         (SELECT array_agg(DISTINCT v.taxonomy_domain_id::text) FROM v_chunk_domain_resolved_v1 v
           WHERE v.chunk_id = c.id AND v.taxonomy_domain_id IS NOT NULL) AS domain_ids
    FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id
   WHERE e.representation_id = '{REP}'
     AND e.model_revision = 'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd') t;
ROLLBACK;
"""


def fetch() -> list[dict]:
    done = subprocess.run(
        ["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-X", "-q",
         "-At", "-v", "ON_ERROR_STOP=1"], input=SQL.encode(), capture_output=True, check=False)
    if done.returncode:
        raise RuntimeError(done.stderr.decode("utf-8", "replace")[:600])
    return json.loads(done.stdout.decode("utf-8"))


def obo_labels() -> tuple[dict[str, list[str]], str]:
    labels: dict[str, set[str]] = collections.defaultdict(set)
    digest = hashlib.sha256()
    for name in sorted(glob.glob(str(ROOT / ".okf/ontologies/*.obo"))):
        text = Path(name).read_text(encoding="utf-8")
        digest.update(text.encode())
        for block in re.split(r"\n(?=\[)", text):
            if block.startswith("[Term]"):
                term = re.search(r"^id: (.+)$", block, re.M).group(1).strip()
                names = [re.search(r"^name: (.+)$", block, re.M).group(1).strip()]
                names += re.findall(r'^synonym: "([^"]+)"', block, re.M)
                for label in names:
                    if len(label) >= 3 and not label.startswith("."):
                        labels[label.lower()].add(term)
    return {k: sorted(v) for k, v in labels.items()}, digest.hexdigest()


def build(rows: list[dict]) -> tuple[bytes, bytes, bytes, bytes, dict]:
    labels, obo_sha = obo_labels()
    pattern = re.compile(r"(?<![A-Za-z0-9_])(" + "|".join(sorted(map(re.escape, labels), key=len, reverse=True)) + r")(?![A-Za-z0-9_])", re.I)
    tokenizer = Tokenizer.from_file(str(TOKENIZER))
    tokenizer.no_truncation()
    tokenizer.no_padding()
    texts = [f"title: {(r['path'] or '').strip() or 'none'} | text: {(r['content'] or '').strip()}" for r in rows]
    counts = [len(e.ids) for e in tokenizer.encode_batch(texts)]
    stats: collections.Counter = collections.Counter()
    records = []
    for ordinal, (row, text, tokens) in enumerate(zip(rows, texts, counts)):
        digest_ok = hashlib.sha256(text.encode()).hexdigest() == row["input_sha256"]
        truncation_ok = (tokens > 512) == bool(row["input_truncated"])
        concepts = sorted({t for m in pattern.findall(row["content"] or "") for t in labels[m.lower()]})
        lut = row["lut_bytes"] or []
        # Only a single unambiguous byte that fits a nibble is used; anything else stays unresolved.
        domain = int(lut[0]) if len(lut) == 1 and 0 < int(lut[0]) <= 15 else 0
        fields = {"priority": 0, "domain": domain, "language": language_code_v1(row["language"] or row["extension"]),
                  "kind": 0, "length": length_bucket_v1(tokens) if digest_ok else 0, "obo_count": min(len(concepts), 15)}
        stats.update(["rows", *(f"unresolved_{k}" for k in ("domain", "language", "length") if not fields[k])])
        stats.update(["ambiguous_domain"] if len(lut) > 1 else [])
        stats.update([] if digest_ok else ["input_hash_not_reproduced"])
        stats.update([] if truncation_ok else ["input_truncation_mismatch"])
        stats.update(["over_15_concepts"] if len(concepts) > 15 else [])
        stats.update(["has_source_revision"] if row["source_revision"] else [])
        source_revision = row["source_revision"]
        workspace_revision = row["workspace_revision"]
        if workspace_revision == "sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc":
            qualification = "SOURCE_STALE"
        elif not source_revision or not workspace_revision:
            qualification = "RECIPE_LABEL_ONLY"
        else:
            qualification = "REVISION_REVIEW_REQUIRED"
        blocked = ["NO_ROW_LEVEL_GPU_RUN_LINK", "NO_TASK_ID", "NO_ADMITTED_WORKSPACE_PIN"]
        if not digest_ok:
            blocked.append("INPUT_DIGEST_MISMATCH")
        if not truncation_ok:
            blocked.append("TRUNCATION_RECEIPT_MISMATCH")
        records.append({"ordinal": ordinal, "chunkId": row["id"], "inputSha256": row["input_sha256"],
                        "inputTruncated": row["input_truncated"], "modelRevision": row["model_revision"],
                        "embeddingContentHash": row["embedding_content_hash"], "chunkContentHash": row["chunk_content_hash"],
                        "layoutRevision": SORT_KEY_LAYOUT_REVISION_V1, "sortKey": pack_sort_key_v1(**fields),
                        "oboConceptIds": concepts, "taxonomyDomainIds": sorted(row["domain_ids"] or []),
                        "sourceRevision": source_revision, "workspaceRevision": workspace_revision, "taskId": None,
                        "sourceQualification": qualification, "gpuOrigin": "UNLINKED_TO_ACCEPTED_RUN",
                        "state": "BLOCKED", "runnable": False,
                        "blockedReasons": blocked})
    ordered = sorted(records, key=lambda r: (r["sortKey"], r["ordinal"]))
    ndjson = "".join(json.dumps(r, sort_keys=True, separators=(",", ":")) + "\n" for r in ordered).encode()
    keys = struct.pack(f"<{len(records)}I", *(r["sortKey"] for r in records))
    sortable_records = encode_sortable_records_u64be_v1([(r["sortKey"], r["ordinal"]) for r in records])
    ordinal_entries = [{k: r[k] for k in ("ordinal", "chunkId", "inputSha256", "sourceRevision", "workspaceRevision", "taskId")}
                       for r in sorted(records, key=lambda r: r["ordinal"])]
    ordinal_map = "".join(json.dumps(r, sort_keys=True, separators=(",", ":")) + "\n" for r in ordinal_entries).encode()
    identities = {(r["chunkId"], r["inputSha256"], r["layoutRevision"]) for r in records}
    summary = {"rows": len(records), "distinctSortKeys": len({r["sortKey"] for r in records}),
               "duplicateJobIdentities": len(records) - len(identities), "counts": dict(sorted(stats.items())),
               "oboFilesSha256": obo_sha, "tokenizerSha256": hashlib.sha256(TOKENIZER.read_bytes()).hexdigest(),
               "sortKeyBufferBytes": len(keys), "sortableRecordBytes": len(sortable_records),
               "ordinalMapBytes": len(ordinal_map), "sourceQualificationCounts": dict(sorted(collections.Counter(r["sourceQualification"] for r in records).items())),
               "gpuOriginRowLinkedCount": 0, "runnableDescriptors": sum(1 for r in records if r["runnable"])}
    return ndjson, keys, sortable_records, ordinal_map, summary


def verify_packed_preview_v1(descriptors: bytes, records: bytes, sort_keys: bytes, rows: int) -> None:
    parsed = [json.loads(line) for line in descriptors.splitlines() if line]
    expected = sorted((int(row["sortKey"]), int(row["ordinal"])) for row in parsed)
    if len(parsed) != rows or len(records) != rows * 8 or len(sort_keys) != rows * 4:
        raise RuntimeError("EG2_SORTABLE_PREVIEW_LENGTH_MISMATCH")
    decoded = [(int.from_bytes(records[i:i + 4], "big"), int.from_bytes(records[i + 4:i + 8], "big"))
               for i in range(0, len(records), 8)]
    if decoded != expected:
        raise RuntimeError("EG2_SORTABLE_RECORD_ORDER_OR_IDENTITY_MISMATCH")
    expected_source_order = [key for key, _ in sorted(expected, key=lambda item: item[1])]
    source_keys = list(struct.unpack(f"<{rows}I", sort_keys))
    if source_keys != expected_source_order:
        raise RuntimeError("EG2_SORT_KEY_SOURCE_ORDER_MISMATCH")
    if len({row["ordinal"] for row in parsed}) != rows or len({row["chunkId"] for row in parsed}) != rows:
        raise RuntimeError("EG2_SORTABLE_PREVIEW_DUPLICATE_IDENTITY")


def main() -> None:
    tracemalloc.start()
    started = time.perf_counter()
    rows = fetch()
    fetched = time.perf_counter()
    first = build(rows)
    built = time.perf_counter()
    second = build(list(rows))
    identical = first == second
    ndjson, keys, sortable_records, ordinal_map, summary = first
    verify_packed_preview_v1(ndjson, sortable_records, keys, summary["rows"])
    provenance_bytes = PROVENANCE_REPORT.read_bytes()
    provenance = json.loads(provenance_bytes)
    provenance_hash = hashlib.sha256(provenance_bytes).hexdigest()
    if (provenance.get("schema") != "atlas.eg2-gpu-row-provenance-audit.v1"
            or provenance.get("postgres", {}).get("database") != "legal_ai_db"
            or provenance.get("postgres", {}).get("transaction_read_only") != "on"
            or provenance.get("postgres", {}).get("databaseRowsTotal") != 16304
            or provenance.get("runReconciliation", {}).get("acceptedApplyReportedRows") != 15204
            or provenance.get("runReconciliation", {}).get("unacceptedApplyReportedRows") != 100):
        raise RuntimeError("EG2_GPU_PROVENANCE_AUDIT_SCOPE_MISMATCH")
    row_report = PROVENANCE_REPORT.parent / "per-row.jsonl"
    if hashlib.sha256(row_report.read_bytes()).hexdigest() != provenance["outputFiles"]["perRow"]["sha256"]:
        raise RuntimeError("EG2_GPU_ROW_INVENTORY_CHECKSUM_MISMATCH")
    out = ROOT / f".tmp/review/chunk-sort-key-preview-{time.strftime('%Y%m%dT%H%M%S')}"
    out.mkdir(parents=True, exist_ok=False)
    (out / "descriptors.ndjson").write_bytes(ndjson)
    (out / "sort-keys.u32le").write_bytes(keys)
    (out / "sortable-records.u64be").write_bytes(sortable_records)
    (out / "ordinal-map.proposal.ndjson").write_bytes(ordinal_map)
    manifest = {"schema": "atlas.chunk-sort-key-preview.v1", "representationId": REP,
                "layoutRevision": SORT_KEY_LAYOUT_REVISION_V1, "languageCodes": LANGUAGE_CODES_V1,
                "lengthBucketUpperBounds": LENGTH_BUCKET_UPPER_BOUNDS_V1, **summary,
                "identicalAcrossTwoBuilds": identical,
                "descriptorsSha256": hashlib.sha256(ndjson).hexdigest(), "sortKeysSha256": hashlib.sha256(keys).hexdigest(),
                "sortableRecordsSha256": hashlib.sha256(sortable_records).hexdigest(),
                "ordinalMapProposalSha256": hashlib.sha256(ordinal_map).hexdigest(),
                "sortKeyBufferOrder": "source ordinal (chunk id ascending); descriptors and packed records are sorted by (sortKey, source ordinal)",
                "packedRecordLayout": "u64 big-endian: high32=zero-extended 24-bit sortKey, low32=source ordinal; bytewise sortable",
                "ordinalMapState": "PROPOSAL_ONLY_NOT_SEALED_MISSING_ADMITTED_WORKSPACE_REVISION_AND_TASK_ID",
                "gpuRunEvidence": {"sourceReport": PROVENANCE_REPORT.relative_to(ROOT).as_posix(),
                                   "sourceReportSha256": provenance_hash,
                                   "acceptedApplyReportedRows": provenance["runReconciliation"]["acceptedApplyReportedRows"],
                                   "unacceptedApplyReportedRows": provenance["runReconciliation"]["unacceptedApplyReportedRows"],
                                   "rowLevelAttribution": provenance["runReconciliation"]["exactlyMatchedDatabaseRows"],
                                   "note": "Aggregate accepted-run inserts only; no row identities are linked to runs."},
                "seconds": {"databaseRead": round(fetched - started, 2), "oneBuild": round(built - fetched, 2)},
                "peakPythonHeapBytes": tracemalloc.get_traced_memory()[1],
                "writesPerformed": False, "runnableDescriptors": 0, "canonicalAuthority": False}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ("rows", "distinctSortKeys", "duplicateJobIdentities", "counts", "identicalAcrossTwoBuilds", "sortKeyBufferBytes", "seconds")}))
    print("manifest", (out / "manifest.json").relative_to(ROOT).as_posix(), hashlib.sha256((out / "manifest.json").read_bytes()).hexdigest())
    if not identical or summary["duplicateJobIdentities"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()

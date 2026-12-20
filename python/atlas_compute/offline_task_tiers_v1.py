"""Offline, proposal-only OpenSpec tiering and sparse label diffusion.

Inputs are local NDJSON. Optional graph edges and reviewed single-class seeds
are supplied by the caller. No service, canonical store or GPU is contacted.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("TIMESTAMP_REQUIRED")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("TIMEZONE_REQUIRED")
    return result.astimezone(timezone.utc)


def records(path):
    with Path(path).open("rb") as source:
        for line_no, raw in enumerate(source, 1):
            if raw.strip():
                try:
                    row = json.loads(raw)
                    if not isinstance(row, dict):
                        raise ValueError("OBJECT_REQUIRED")
                    yield row
                except (ValueError, UnicodeError) as exc:
                    raise ValueError(f"INVALID_NDJSON_LINE:{line_no}") from exc


def file_sha(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def classify(row, as_of, hot_days, warm_days, ids):
    successor = row.get("supersededBy")
    if successor is not None:
        if successor == row["taskId"] or successor not in ids:
            raise ValueError("INVALID_SUPERSESSION_TARGET")
        return "SUPERSEDED"
    current = row.get("currentSourceSha256")
    if current is None:
        return "UNKNOWN_FRESHNESS"
    if not valid_sha(current):
        raise ValueError("INVALID_CURRENT_SOURCE_SHA256")
    if current != row["sourceSha256"]:
        return "STALE"
    if not row.get("lastAccessAt"):
        return "COLD"
    age = (as_of - timestamp(row["lastAccessAt"])).total_seconds() / 86400
    if age < 0:
        raise ValueError("FUTURE_ACCESS_TIMESTAMP")
    return "HOT" if age <= hot_days else "WARM" if age <= warm_days else "COLD"


def valid_sha(value):
    return isinstance(value, str) and re.fullmatch(r"(?:sha256:)?[0-9a-f]{64}", value) is not None


def bind_local_sources(rows, workspace_root):
    """Read exact local source bytes once per path; never infer a revision."""
    root = Path(workspace_root).resolve(strict=True)
    cache = {}
    for row in rows:
        ref = row['sourceRef']
        path = (root / ref).resolve()
        if not path.is_relative_to(root):
            raise ValueError('SOURCE_OUTSIDE_WORKSPACE')
        if path not in cache:
            cache[path] = file_sha(path) if path.is_file() else None
        current = cache[path]
        asserted = row.get('currentSourceSha256')
        if asserted is not None and (current is None or asserted.removeprefix('sha256:') != current):
            raise ValueError('LOCAL_SOURCE_ASSERTION_MISMATCH')
        row['currentSourceSha256'] = ('sha256:' if row['sourceSha256'].startswith('sha256:') else '') + current if current else None
    return len(cache)


def run(source, output, *, as_of, hot_days=7, warm_days=30, edges=None,
        graph_revision=None, graph_receipt=None, workspace_root=None, gpu_config=None,
        max_rows=200000, max_edges=1000000, top_k=3):
    source, output = Path(source), Path(output)
    if output.exists():
        raise ValueError("OUTPUT_ALREADY_EXISTS")
    if not 0 <= hot_days <= warm_days or not 1 <= top_k <= 20 or max_rows < 1 or max_edges < 1:
        raise ValueError("INVALID_BOUNDS")
    now = timestamp(as_of)
    source_sha = file_sha(source)
    rows, ids = [], {}
    for row in records(source):
        if len(rows) >= max_rows:
            raise ValueError("ROW_LIMIT_EXCEEDED")
        for field in ("taskId", "taskRevision", "sourceRef", "sourceSha256"):
            if not isinstance(row.get(field), str) or not row[field]:
                raise ValueError("MISSING_IDENTITY:" + field)
        if not valid_sha(row["sourceSha256"]):
            raise ValueError("INVALID_SOURCE_SHA256")
        if row["taskId"] in ids:
            raise ValueError("DUPLICATE_TASK_ID")
        ids[row["taskId"]] = len(rows)
        rows.append(row)
    # Reject cycles before interpreting a supersession chain.
    done = set()
    for row in rows:
        chain, key = set(), row["taskId"]
        while key not in done:
            if key in chain:
                raise ValueError("SUPERSESSION_CYCLE")
            chain.add(key)
            nxt = rows[ids[key]].get("supersededBy")
            if nxt is None:
                break
            if nxt not in ids:
                raise ValueError("INVALID_SUPERSESSION_TARGET")
            key = nxt
        done.update(chain)
    source_files_checked = bind_local_sources(rows, workspace_root) if workspace_root else None
    tiers = [classify(row, now, hot_days, warm_days, ids) for row in rows]
    ordinal_sha = hashlib.sha256(canonical([[r[k] for k in ("taskId", "taskRevision", "sourceRef", "sourceSha256")]
                                            for r in rows]).encode()).hexdigest()
    diffusion, classes, gpu_receipt = None, [], None
    if gpu_config is not None and edges is None:
        raise ValueError("GPU_REQUIRES_QUALIFIED_GRAPH")
    edge_sha = None
    if edges is not None:
        if not graph_revision or not graph_receipt:
            raise ValueError("GRAPH_REVISION_AND_RECEIPT_REQUIRED")
        import numpy as np
        from scipy import sparse
        from .sparse_spectral_labels_v1 import solve_sparse_spectral_labels_v1

        edge_sha = file_sha(edges)
        binding = json.loads(Path(graph_receipt).read_text(encoding="utf-8-sig"))
        if (binding.get("graphRevision") != graph_revision or binding.get("edgeSha256") != edge_sha
                or binding.get("ordinalMapSha256") != ordinal_sha):
            raise ValueError("GRAPH_RECEIPT_BINDING_MISMATCH")
        ii, jj, ww = [], [], []
        for edge in records(edges):
            if len(ww) // 2 >= max_edges:
                raise ValueError("EDGE_LIMIT_EXCEEDED")
            a, b, weight = edge.get("sourceTaskId"), edge.get("targetTaskId"), edge.get("weight")
            if a not in ids or b not in ids or a == b or isinstance(weight, bool) or not isinstance(weight, (float, int)) or not np.isfinite(weight) or weight <= 0:
                raise ValueError("INVALID_GRAPH_EDGE")
            i, j = ids[a], ids[b]
            if tiers[i] not in {"HOT", "WARM", "COLD"} or tiers[j] not in {"HOT", "WARM", "COLD"}:
                continue
            ii.extend((i, j)); jj.extend((j, i)); ww.extend((weight, weight))
        adjacency = sparse.csr_matrix((ww, (ii, jj)), shape=(len(rows), len(rows)))
        labels = []
        for row, tier in zip(rows, tiers):
            label = row.get("reviewedLabel")
            # A reviewed label is an input assertion; stale or unverified rows cannot seed.
            if tier in {"HOT", "WARM", "COLD"} and row.get("labelReviewReceipt") and isinstance(label, str) and label:
                labels.append(label)
            else:
                labels.append(None)
        classes = sorted({x for x in labels if x is not None})
        if len(classes) > 64:
            raise ValueError("CLASS_LIMIT_EXCEEDED")
        if classes:
            lookup = {label: i for i, label in enumerate(classes)}
            encoded = np.array([lookup.get(x, -1) for x in labels], dtype=np.int64)
            diffusion = solve_sparse_spectral_labels_v1(adjacency, encoded, ordinal_checksum=ordinal_sha,
                                                       graph_revision=graph_revision)
            if gpu_config is not None:
                from .offline_spectral_gpu_v1 import solve_gpu_checked
                started = time.perf_counter()
                gpu_receipt = solve_gpu_checked(adjacency, encoded, diffusion, lease_config=gpu_config)
                gpu_receipt['elapsedMs'] = round((time.perf_counter() - started) * 1000, 3)
        elif gpu_config is not None:
            raise ValueError("GPU_REQUIRES_REVIEWED_SEEDS")
    proposals = []
    for i, (row, tier) in enumerate(zip(rows, tiers)):
        candidates = []
        if diffusion is not None and tier not in {"STALE", "SUPERSEDED", "UNKNOWN_FRESHNESS"} and not row.get("labelReviewReceipt") and diffusion["available"][i]:
            scores = diffusion["probabilities"][i]
            order = sorted(range(len(classes)), key=lambda j: (-float(scores[j]), classes[j]))[:top_k]
            candidates = [{"label": classes[j], "score": float(scores[j])} for j in order]
        proposals.append({**{k: row[k] for k in ("taskId", "taskRevision", "sourceRef", "sourceSha256")},
                          "ordinal": i, "tier": tier, "labelProposals": candidates,
                          "authority": "PROPOSAL_ONLY"})
    output.mkdir(parents=True, exist_ok=False)
    ndjson = output / "task-tier-proposals.ndjson"
    with ndjson.open("x", encoding="utf-8", newline="\n") as out:
        for row in proposals:
            out.write(canonical(row) + "\n")
    parquet = output / "task-tier-proposals.parquet"
    helper = Path(__file__).with_name("offline-task-tiers-duckdb-v1.cjs")
    result = subprocess.run(["node", str(helper), str(ndjson.resolve()), str(parquet.resolve())],
                            capture_output=True, text=True, check=True, timeout=300)
    counts = json.loads(result.stdout)["tierCounts"]
    if sum(counts.values()) != len(rows):
        raise ValueError("DUCKDB_READBACK_COUNT_MISMATCH")
    receipt = {"schema": "atlas.offline-task-tiers.v1", "authority": "PROPOSAL_ONLY", "backend": "DUCKDB_CPU",
               "sourceSha256": source_sha, "ordinalMapSha256": ordinal_sha, "graphRevision": graph_revision,
               "edgeSha256": edge_sha, "asOf": as_of, "hotDays": hot_days, "warmDays": warm_days,
               "rowCount": len(rows), "tierCounts": counts, "diffusion": "SPARSE_CPU" if diffusion is not None else "NOT_RUN_NO_QUALIFIED_SEEDS_OR_GRAPH",
               "localSourcePathsChecked": source_files_checked,
               "diffusionChecksum": diffusion["checksum"] if diffusion is not None else None,
               "gpu": gpu_receipt or "NOT_REQUESTED", "artifacts": {ndjson.name: file_sha(ndjson), parquet.name: file_sha(parquet)}}
    (output / "receipt.json").write_text(canonical(receipt) + "\n", encoding="utf-8")
    return receipt


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True, help="New output directory")
    parser.add_argument("--as-of", required=True, help="Timezone-qualified ISO timestamp")
    parser.add_argument("--hot-days", type=int, default=7)
    parser.add_argument("--warm-days", type=int, default=30)
    parser.add_argument("--edges")
    parser.add_argument("--workspace-root", help="Read and hash sourceRef files within this local workspace")
    parser.add_argument("--graph-revision")
    parser.add_argument("--graph-receipt", help="Graph revision, edge SHA-256 and ordinal map SHA-256 binding")
    parser.add_argument("--gpu-config", help="Explicit worker-bound lease configuration JSON; requires GPU authorization")
    parser.add_argument("--max-rows", type=int, default=200000)
    parser.add_argument("--max-edges", type=int, default=1000000)
    parser.add_argument("--top-k", type=int, default=3)
    args = parser.parse_args()
    result = run(args.input, args.output, as_of=args.as_of, hot_days=args.hot_days, warm_days=args.warm_days,
                 edges=args.edges, graph_revision=args.graph_revision, graph_receipt=args.graph_receipt,
                 workspace_root=args.workspace_root, gpu_config=json.loads(Path(args.gpu_config).read_text(encoding='utf-8-sig')) if args.gpu_config else None, max_rows=args.max_rows,
                 max_edges=args.max_edges, top_k=args.top_k)
    print(canonical(result))


if __name__ == "__main__":
    main()

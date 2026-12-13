"""Task 12.2 dry run: symbol version -> packet closure by exact byte-span containment.

Read-only. Fetches rows with `docker exec legal-ai-postgres psql ... COPY ... TO STDOUT`.
For each (source_ref, source_revision) it reads the worktree file, requires
sha256(bytes) == source_revision (otherwise SOURCE_UNVERIFIED, never guessed), maps
symbol byte offsets to 1-based lines, and tests containment in the lineage chunk's
line span. Chunks carry only line spans, so containment is line-level (documented).

Also reports intervalUnionCoverage (S subset of union of chunk spans, lineage chunks only).
Classes: ONE_PACKET, MULTI_PACKET, NONE_CONTAINED, SOURCE_UNVERIFIED, SOURCE_MISSING.
Usage (repo root):  py -3.13 scripts/atlas/symbol-packet-span-closure-dryrun-v1.py [--out PATH]
"""
from __future__ import annotations

import argparse
import bisect
import collections
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_compute.symbol_span_coverage_v1 import ChunkSpan, classify_symbol_coverage, line_span_to_interval  # noqa: E402
SQL = """COPY (
SELECT s.symbol_version_id, s.source_ref, s.source_revision, s.byte_start, s.byte_end,
       l.packet_key, l.chunk_row_id, c.line_start, c.line_end
FROM atlas_symbol_versions s
JOIN atlas_packet_chunk_lineage l ON l.source_ref = s.source_ref AND l.source_revision = s.source_revision
JOIN codebase_chunk_index c ON c.id = l.chunk_row_id
) TO STDOUT"""


def fetch() -> list[list[str]]:
    out = subprocess.run(
        ["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-At", "-c", SQL],
        capture_output=True, text=True, check=True, encoding="utf-8",
    ).stdout
    return [line.split("\t") for line in out.splitlines() if line]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / ".tmp" / "atlas" / "symbol-packet-span-closure-dryrun-v1.json"))
    args = ap.parse_args()

    rows = fetch()
    by_file: dict[tuple[str, str], list[list[str]]] = collections.defaultdict(list)
    for r in rows:
        by_file[(r[1], r[2])].append(r)

    per_symbol: dict[str, dict] = {}
    file_state: dict[str, int] = collections.Counter()
    for (ref, rev), items in by_file.items():
        path = ROOT / ref
        state = None
        newlines: list[int] = []
        if not path.is_file():
            state = "SOURCE_MISSING"
        else:
            data = path.read_bytes()
            if "sha256:" + hashlib.sha256(data).hexdigest() != rev:
                state = "SOURCE_UNVERIFIED"
            else:
                newlines = [i for i, b in enumerate(data) if b == 10]
        file_state[state or "VERIFIED"] += 1
        for sid, _ref, _rev, bs, be, pk, chunk, ls, le in items:
            entry = per_symbol.setdefault(sid, {"state": state, "packets": set()})
            if state:
                continue
            bs_i, be_i = int(bs), int(be)
            if be_i <= bs_i:
                entry["state"] = "SOURCE_UNVERIFIED"
                continue
            sl = bisect.bisect_left(newlines, bs_i) + 1
            el = bisect.bisect_left(newlines, be_i - 1) + 1
            entry.setdefault("chunk_packets", collections.defaultdict(set))[chunk].add(pk)
            entry["sym"] = line_span_to_interval(sl, el)
            entry["rev"] = rev
            if ls == "\\N" or le == "\\N":
                entry.setdefault("chunks", {})[chunk] = ChunkSpan(chunk, rev, None, None)
                entry["unspanned_chunks"] = entry.get("unspanned_chunks", 0) + 1
                continue  # chunk has no line span: cannot test containment, never assumed
            entry.setdefault("chunks", {})[chunk] = ChunkSpan(chunk, rev, *line_span_to_interval(int(ls), int(le)))
            if int(ls) <= sl and el <= int(le):
                entry["packets"].add(pk)
            elif int(ls) <= sl <= int(le) or int(ls) <= el <= int(le):
                entry["partial"] = True  # one end inside a chunk, other end outside

    counts: collections.Counter = collections.Counter()
    for entry in per_symbol.values():
        if entry["state"]:
            counts[entry["state"]] += 1
        elif not entry["packets"]:
            counts["STRADDLES_CHUNK_BOUNDARY" if entry.get("partial") else
                   ("CHUNK_SPAN_MISSING" if entry.get("unspanned_chunks") else "NO_CHUNK_COVERS_SPAN")] += 1
        elif len(entry["packets"]) == 1:
            counts["ONE_PACKET"] += 1
        else:
            counts["MULTI_PACKET"] += 1

    coverage: collections.Counter = collections.Counter()
    composite_packets: collections.Counter = collections.Counter()
    ambiguous_kinds: collections.Counter = collections.Counter()
    composite_arity: collections.Counter = collections.Counter()
    for entry in per_symbol.values():
        if not entry["state"] and entry.get("chunks") and "sym" in entry:
            res = classify_symbol_coverage(entry["sym"], entry["rev"], list(entry["chunks"].values()))
            coverage[res["status"]] += 1
            if res["status"] == "AMBIGUOUS_MULTIPLE_CONTAINERS":
                iv = sorted({(entry["chunks"][c].start, entry["chunks"][c].end) for c in res["chunkIds"]})
                cp = entry["chunk_packets"]
                nested = all(a[0] <= b[0] and b[1] <= a[1] or b[0] <= a[0] and a[1] <= b[1] for a in iv for b in iv)
                kind = "IDENTICAL_SPAN" if len(iv) == 1 else ("NESTED_CHAIN" if nested else "OVERLAPPING_NOT_NESTED")
                ambiguous_kinds[kind] += 1
                ambiguous_kinds["SHARED_PACKET" if set.intersection(*(cp[c] for c in res["chunkIds"])) else "NO_SHARED_PACKET"] += 1
                ambiguous_kinds["containers=%d" % min(len(res["chunkIds"]), 5)] += 1
            if res["status"] == "COMPOSITE_COMPLETE":
                cp = entry["chunk_packets"]
                common = set.intersection(*(cp[c] for c in res["chunkIds"]))
                union = set().union(*(cp[c] for c in res["chunkIds"]))
                composite_packets["ONE_SHARED_PACKET" if common else "CROSSES_PACKETS"] += 1
                composite_arity[len(res["chunkIds"])] += 1
                if not common and len(union) > 1:
                    composite_packets["DISTINCT_PACKET_COUNT_GT1"] += 1

    receipt = {
        "intervalUnionCoverage": dict(coverage),
        "ambiguousContainerKinds": dict(ambiguous_kinds),
        "compositePacketMembership": dict(composite_packets),
        "compositeChunkCountHistogram": {str(k): v for k, v in sorted(composite_arity.items())},
        "schema": "atlas.symbol-packet-span-closure-dryrun.v1",
        "writesPerformed": False,
        "granularity": "LINE_LEVEL_CONTAINMENT",
        "candidateJoinRows": len(rows),
        "symbolVersionsInPool": len(per_symbol),
        "filesByState": dict(file_state),
        "symbolClasses": dict(counts),
    }
    receipt["receiptChecksum"] = hashlib.sha256(json.dumps(receipt, sort_keys=True).encode()).hexdigest()
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())

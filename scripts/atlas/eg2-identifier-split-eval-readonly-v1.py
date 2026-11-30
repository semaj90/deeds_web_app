"""SK-08: does splitting code identifiers help find known targets? In-memory only.

Reuses the targets, queries and stored lane results of a known-item receipt, builds a small
reference BM25 over the same chunks with and without `code_identifier_tokens_v1`, and fuses lanes
offline with reciprocal rank fusion. This is not pg_search, not SearchRuntime, and not relevance.
Run:  PYTHONPATH=. py -3.13 scripts/atlas/eg2-identifier-split-eval-readonly-v1.py <known-item-receipt.json>
"""
from __future__ import annotations

import collections
import hashlib
import json
import math
import re
import subprocess
import sys
import time
from pathlib import Path

from python.atlas_graph_runtime.chunk_sort_key_helpers_v1 import code_identifier_tokens_v1

ROOT = Path(__file__).resolve().parents[2]
WORD = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+")
K1, B, RRF_K = 1.2, 0.75, 60  # fixed standard values; nothing is tuned on these queries


def whole(text: str) -> list[str]:
    return [w.lower() for w in WORD.findall(text)]


def with_parts(text: str) -> list[str]:
    tokens: list[str] = []
    for word in WORD.findall(text):
        tokens.append(word.lower())  # the original name is always kept
        parts = code_identifier_tokens_v1(word)
        if len(parts) > 1:
            tokens.extend(parts)
    return tokens


class Bm25:
    def __init__(self, ids: list[str], documents: list[list[str]]):
        self.ids = ids
        self.lengths = [len(d) for d in documents]
        self.average = sum(self.lengths) / len(self.lengths)
        self.postings: dict[str, list[tuple[int, int]]] = collections.defaultdict(list)
        for index, document in enumerate(documents):
            for token, count in collections.Counter(document).items():
                self.postings[token].append((index, count))

    def top(self, tokens: list[str], limit: int = 10) -> list[str]:
        scores: dict[int, float] = collections.defaultdict(float)
        for token in set(tokens):
            found = self.postings.get(token, [])
            idf = math.log(1 + (len(self.ids) - len(found) + 0.5) / (len(found) + 0.5))
            for index, count in found:
                scores[index] += idf * count * (K1 + 1) / (count + K1 * (1 - B + B * self.lengths[index] / self.average))
        return [self.ids[i] for i in sorted(scores, key=lambda i: (-scores[i], self.ids[i]))[:limit]]


def fuse(*lanes: list[str]) -> list[str]:
    scores: dict[str, float] = collections.defaultdict(float)
    for lane in lanes:
        for rank, chunk_id in enumerate(lane, 1):
            scores[chunk_id] += 1 / (RRF_K + rank)
    return sorted(scores, key=lambda i: (-scores[i], i))[:10]


def main() -> None:
    receipt_path = Path(sys.argv[1])
    baseline = json.loads(receipt_path.read_text(encoding="utf-8"))
    sql = ("BEGIN READ ONLY; SET LOCAL statement_timeout='600s';\n"
           "SELECT coalesce(json_agg(t ORDER BY t.id), '[]') FROM (SELECT e.source_id::text AS id, c.relative_path AS p, c.content AS c "
           "FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id "
           f"WHERE e.representation_id = '{baseline['representationId']}') t;\nROLLBACK;\n")
    done = subprocess.run(["docker", "exec", "-i", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db",
                           "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"], input=sql.encode(), capture_output=True, check=True)
    rows = json.loads(done.stdout.decode("utf-8"))
    if len(rows) != baseline["corpusChunks"]:
        raise SystemExit("CORPUS_SIZE_CHANGED_SINCE_BASELINE")
    ids = [r["id"] for r in rows]
    texts = [f"{r['p']}\n{r['c'] or ''}" for r in rows]
    plain = Bm25(ids, [whole(t) for t in texts])
    split = Bm25(ids, [with_parts(t) for t in texts])

    summary: dict = {}
    for form in ("exact_name", "split_words"):
        ranks: dict[str, list[int]] = collections.defaultdict(list)
        for item in (r for r in baseline["results"] if r["form"] == form):
            fts, dense = item["lanes"]["fts_all_terms"], item["lanes"]["eg2_dense"]
            bm25_plain = plain.top(whole(item["query"]))
            bm25_split = split.top(with_parts(item["query"]))
            lanes = {"fts_current": fts, "eg2_dense": dense, "bm25_whole_names": bm25_plain, "bm25_split_names": bm25_split,
                     "rrf_fts_eg2": fuse(fts, dense), "rrf_bm25split_eg2": fuse(bm25_split, dense),
                     "rrf_fts_bm25split_eg2": fuse(fts, bm25_split, dense)}
            for name, lane in lanes.items():
                ranks[name].append(lane.index(item["targetId"]) + 1 if item["targetId"] in lane else 0)
        summary[form] = {name: {"first": sum(k == 1 for k in values), "top10": sum(k > 0 for k in values),
                                "mrr10": round(sum(1 / k for k in values if k) / len(values), 3), "queries": len(values)}
                         for name, values in ranks.items()}

    report = {"schema": "atlas.eg2-identifier-split-eval.v1", "baselineReceipt": receipt_path.as_posix(),
              "baselineSha256": hashlib.sha256(receipt_path.read_bytes()).hexdigest(), "corpusChunks": len(ids),
              "bm25": {"implementation": "in-memory reference", "k1": K1, "b": B}, "rrfK": RRF_K, "summary": summary,
              "limits": ["Known-item only. Targets and split-word queries come from the same splitting idea, which favours splitting.",
                         "Not pg_search BM25 and not SearchRuntime fusion."], "writesPerformed": False, "canonicalAuthority": False}
    out = ROOT / f".tmp/review/eg2-identifier-split-eval-{time.strftime('%Y%m%dT%H%M%S')}.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    for form, lanes in summary.items():
        print(form)
        for name, value in lanes.items():
            print(f"  {name:24s} first {value['first']:2d}  top10 {value['top10']:2d}/{value['queries']}  mrr {value['mrr10']}")
    print("receipt", out.relative_to(ROOT).as_posix(), hashlib.sha256(out.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()

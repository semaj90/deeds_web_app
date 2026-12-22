"""Which title form makes a chunk easier to find? Read-only; vectors stay in memory.

Known-item test: each sampled prefixed-title row gets a query built from its own declaration name and
first comment line (no path). The row is re-embedded on the CPU worker (:8094) with the prefixed and the
plain title; its rank against every other stored FP32 vector is compared, paired. Only the target row
changes. Queries are derived from content, not human judged.
argv[1] = new JSON report path. Only the local database (read-only) and local worker are contacted.
"""
import hashlib
import importlib.util
import json
import pathlib
import re
import subprocess
import sys

import numpy as np

spec = importlib.util.spec_from_file_location(
    "base", pathlib.Path(__file__).with_name("eg2-title-prefix-effect-readonly-v1.py"))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)

N = 300
DECL = re.compile(r"\b(?:function|class|interface|type|enum|def|const|let)\s+([A-Za-z_][A-Za-z0-9_]{5,})")
COMMENT = re.compile(r"^\s*(?://+|/\*\*?|\*|<!--|#)\s*([A-Za-z][^*<>\n]{20,160})", re.M)


def words(name):
    return " ".join(re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name).replace("_", " ").split()).lower()


def make_query(content):
    parts = []
    d = DECL.search(content)
    if d:
        parts.append(words(d.group(1)))
    c = COMMENT.search(content)
    if c:
        parts.append(c.group(1).strip())
    return " - ".join(parts) or None


def sql(q):
    return subprocess.run(base.PSQL + [q], capture_output=True, check=True).stdout


def main(report_path):
    rep = base.REP
    lines = sql(
        "SELECT json_build_object('id', e.source_id, 'p', c.relative_path, 'c', c.content, 'h', right(e.input_sha256,64)) "
        "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id "
        f"WHERE e.representation_id='{rep}' AND e.embedding_fp32 IS NOT NULL AND NOT coalesce(e.input_truncated,false) "
        "AND e.created_at::date = DATE '2026-12-17' AND c.source_revision IS NULL "
        "ORDER BY md5('relevance-v1' || e.source_id::text) LIMIT 1500").decode("utf-8").splitlines()

    def text(r, prefix):
        return f"title: {prefix}{r['p']} | text: {r['c'].strip()}"

    rows = []
    for line in lines:
        if not line.startswith("{"):
            continue
        r = json.loads(line)
        r["q"] = make_query(r["c"])
        if r["q"] and hashlib.sha256(text(r, "sveltekit-frontend/").encode()).hexdigest() == r["h"]:
            rows.append(r)
        if len(rows) == N:
            break

    raw = subprocess.run(base.PSQL + [
        "COPY (SELECT source_id, embedding_fp32 FROM public.codebase_chunk_eg2_embeddings "
        f"WHERE representation_id='{rep}' AND embedding_fp32 IS NOT NULL ORDER BY source_id) TO STDOUT (FORMAT binary)"],
        capture_output=True, check=True).stdout
    off = 19 + int.from_bytes(raw[15:19], "big")
    dt = np.dtype([("nf", ">i2"), ("il", ">i4"), ("id", "V16"), ("vl", ">i4"),
                   ("dim", ">i2"), ("pad", ">i2"), ("v", ">f4", 768)])
    a = np.frombuffer(raw, dtype=dt, count=(len(raw) - off - 2) // dt.itemsize, offset=off)
    where = {bytes(i).hex(): n for n, i in enumerate(a["id"])}
    full = a["v"].astype(np.float32)
    full /= np.linalg.norm(full, axis=1, keepdims=True)
    idx = np.array([where[r["id"].replace("-", "")] for r in rows])

    pref = base.embed([text(r, "sveltekit-frontend/") for r in rows])
    plain = base.embed([text(r, "") for r in rows])
    q = base.embed([f"task: code retrieval | query: {r['q']}" for r in rows])

    others = q @ full.T
    others[np.arange(len(rows)), idx] = -np.inf

    def ranks(vecs):
        own = (q * vecs).sum(1)
        return 1 + (others > own[:, None] + 1e-6).sum(1)

    rp, rl = ranks(pref), ranks(plain)

    def summary(r):
        return {"hit@1": float((r <= 1).mean()), "hit@10": float((r <= 10).mean()),
                "mrr@10": float(np.where(r <= 10, 1.0 / r, 0.0).mean()), "median_rank": float(np.median(r))}

    diff = np.where(rl <= 10, 1.0 / rl, 0.0) - np.where(rp <= 10, 1.0 / rp, 0.0)
    boot = np.random.default_rng(0).choice(diff, size=(10000, len(diff))).mean(1)
    report = {
        "schema": "atlas.eg2-title-form-relevance.v1", "sample_rows": len(rows), "corpus_rows": len(full),
        "relevance": "known-item, query derived from chunk content; not human judged",
        "databaseWrites": False, "canonicalAuthority": False,
        "prefixed": summary(rp), "plain": summary(rl),
        "plain_better": int((rl < rp).sum()), "prefixed_better": int((rp < rl).sum()), "same": int((rp == rl).sum()),
        "mrr10_plain_minus_prefixed": float(diff.mean()),
        "mrr10_diff_ci95": [float(np.quantile(boot, 0.025)), float(np.quantile(boot, 0.975))],
    }
    with open(report_path, "x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main(sys.argv[1])

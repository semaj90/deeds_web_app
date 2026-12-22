"""Does adding the symbol name / heading to the title make a chunk easier to find? Read-only.

Same method and row ordering as eg2-title-form-relevance-readonly-v1.py: only the target row is
re-embedded (CPU worker :8094) and ranked against every stored FP32 vector. Two query sets:
name_and_comment (the earlier set; leaks the added name) and comment_only (does not use the name).
argv[1] = new JSON report path. No database writes.
"""
import hashlib
import importlib.util
import json
import pathlib
import re
import subprocess
import sys

import numpy as np

here = pathlib.Path(__file__)
spec = importlib.util.spec_from_file_location("rel", here.with_name("eg2-title-form-relevance-readonly-v1.py"))
rel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rel)
base = rel.base
HEADING = re.compile(r"^#{1,4}\s+(.{4,120})$", re.M)


def label(path, content):
    if path.endswith(".md"):
        m = HEADING.search(content)
    else:
        m = rel.DECL.search(content)
    return m.group(1).strip() if m else None


def main(report_path):
    rep = base.REP
    lines = rel.sql(
        "SELECT json_build_object('id', e.source_id, 'p', c.relative_path, 'c', c.content, 'h', right(e.input_sha256,64)) "
        "FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id "
        f"WHERE e.representation_id='{rep}' AND e.embedding_fp32 IS NOT NULL AND NOT coalesce(e.input_truncated,false) "
        "AND e.created_at::date = DATE '2026-12-17' AND c.source_revision IS NULL "
        "ORDER BY md5('relevance-v1' || e.source_id::text) LIMIT 3000").decode("utf-8").splitlines()

    def text(r, extra=""):
        return f"title: {r['p']}{extra} | text: {r['c'].strip()}"

    rows = []
    for line in lines:
        if not line.startswith("{"):
            continue
        r = json.loads(line)
        r["name"] = label(r["p"], r["c"])
        comment = rel.COMMENT.search(r["c"])
        r["qc"] = comment.group(1).strip() if comment else None
        r["qn"] = rel.make_query(r["c"])
        if r["name"] and r["qc"] and hashlib.sha256(text(r).encode()).hexdigest() == r["h"]:
            rows.append(r)
        if len(rows) == rel.N:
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

    forms = {
        "path": base.embed([text(r) for r in rows]),
        "path_name": base.embed([text(r, f" {r['name']}") for r in rows]),
        "path_words": base.embed([text(r, f" {rel.words(r['name'])}") for r in rows]),
    }
    report = {"schema": "atlas.eg2-title-enhancer-relevance.v1", "sample_rows": len(rows),
              "corpus_rows": len(full), "databaseWrites": False, "canonicalAuthority": False,
              "relevance": "known-item, query derived from chunk content; not human judged",
              "limitation": "only the target row gets the enhanced title; competitors keep the path title",
              "query_sets": {}}
    for set_name, key in (("comment_only", "qc"), ("name_and_comment", "qn")):
        q = base.embed([f"task: code retrieval | query: {r[key]}" for r in rows])
        others = q @ full.T
        others[np.arange(len(rows)), idx] = -np.inf
        ranks = {k: 1 + (others > (q * v).sum(1)[:, None] + 1e-6).sum(1) for k, v in forms.items()}
        out = {}
        rr = {k: np.where(r <= 10, 1.0 / r, 0.0) for k, r in ranks.items()}
        for k, r in ranks.items():
            out[k] = {"hit@1": float((r <= 1).mean()), "hit@10": float((r <= 10).mean()),
                      "mrr@10": float(rr[k].mean()), "median_rank": float(np.median(r))}
            if k != "path":
                diff = rr[k] - rr["path"]
                boot = np.random.default_rng(0).choice(diff, size=(10000, len(diff))).mean(1)
                out[k].update(mrr10_minus_path=float(diff.mean()),
                              ci95=[float(np.quantile(boot, 0.025)), float(np.quantile(boot, 0.975))],
                              better=int((r < ranks["path"]).sum()), worse=int((r > ranks["path"]).sum()))
        report["query_sets"][set_name] = out
    with open(report_path, "x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main(sys.argv[1])

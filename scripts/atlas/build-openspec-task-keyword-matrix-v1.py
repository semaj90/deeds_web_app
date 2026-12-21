#!/usr/bin/env python
"""Task x term TF-IDF matrix + per-task keywords for OPEN OpenSpec tasks. CPU only, no model/service/DB calls.
Reads repo-analysis/openspec-taskboard/board-shards/tasks-*.ndjson. Output (derived, canonicalAuthority:false):
matrix/tfidf.csr.npz (scipy CSR, float32), matrix/vocab.json, matrix/rows.json (row i -> taskKey), matrix/keywords.ndjson, matrix/report.json.
Keywords are lexical proposals, not ontology concepts. Usage: py -3.13 scripts/atlas/build-openspec-task-keyword-matrix-v1.py [--top=8]
"""
import argparse, glob, hashlib, json, re
from pathlib import Path
import numpy as np, scipy.sparse as sp
from sklearn.feature_extraction.text import TfidfVectorizer
ROOT = Path(__file__).resolve().parents[2]
ap = argparse.ArgumentParser()
ap.add_argument("--top", type=int, default=8)
ap.add_argument("--shards", default="repo-analysis/openspec-taskboard/board-shards")
ap.add_argument("--out", default="repo-analysis/openspec-taskboard/matrix")
a = ap.parse_args()
OUT = ROOT / a.out; OUT.mkdir(parents=True, exist_ok=True)
tasks = []
for f in sorted(glob.glob(str(ROOT / a.shards / "tasks-*.ndjson"))):
    for line in open(f, encoding="utf8"):
        t = json.loads(line)
        if t["state"] == "OPEN": tasks.append(t)
clean = lambda s: re.sub(r"`|\*\*|\[[ xX]\]|https?://\S+", " ", s or "")
vec = TfidfVectorizer(stop_words="english", lowercase=True, ngram_range=(1, 2), min_df=2, max_df=0.5, sublinear_tf=True,
                      token_pattern=r"[A-Za-z][A-Za-z0-9_\-]{2,}", dtype=np.float32)
X = vec.fit_transform([clean(t["text"]) for t in tasks]).tocsr()
terms = vec.get_feature_names_out()
sp.save_npz(OUT / "tfidf.csr.npz", X)
(OUT / "vocab.json").write_text(json.dumps(terms.tolist()), encoding="utf8")
(OUT / "rows.json").write_text(json.dumps([t["taskKey"] for t in tasks]), encoding="utf8")
empty = 0
with open(OUT / "keywords.ndjson", "w", encoding="utf8") as fh:
    for i, t in enumerate(tasks):
        r = X.getrow(i); o = np.argsort(r.data)[::-1][:a.top]
        kw = [{"term": str(terms[r.indices[j]]), "w": round(float(r.data[j]), 4)} for j in o]
        empty += not kw
        fh.write(json.dumps({"taskKey": t["taskKey"], "change": t["change"], "blockHash": t.get("blockHash"),
                             "keywords": kw, "canonicalAuthority": False}) + "\n")
vh = hashlib.sha256("\n".join(terms).encode()).hexdigest()
rep = {"schema": "atlas.openspec-task-keyword-matrix.v1", "canonicalAuthority": False, "rows": X.shape[0], "terms": X.shape[1],
       "nnz": int(X.nnz), "density": round(X.nnz / (X.shape[0] * X.shape[1]), 6), "rowsWithNoKeywords": empty, "vocabSha256": vh,
       "note": "lexical keywords only; not OBO concepts, not summaries"}
(OUT / "report.json").write_text(json.dumps(rep, indent=1), encoding="utf8")
print(json.dumps(rep))

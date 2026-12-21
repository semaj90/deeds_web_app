#!/usr/bin/env python
"""TF-IDF + MiniBatchKMeans clustering and near-duplicate detection over OPEN OpenSpec tasks.
Reads repo-analysis/openspec-taskboard/board-shards/tasks-*.ndjson. CPU only, seeded, no model/service/DB calls.
Output (derived, canonicalAuthority:false): clusters.json (<=9 MB), near-duplicates.json, report.json.
Lexical similarity only: a near-duplicate is a REVIEW candidate, never proof of equivalence or completion.
Usage: py -3.13 -I scripts/atlas/cluster-openspec-open-tasks-v1.py [--k=120] [--dup=0.9] [--seed=7]
"""
import argparse, glob, json, re, sys
from collections import Counter, defaultdict
from pathlib import Path
import numpy as np
from sklearn.cluster import MiniBatchKMeans
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import silhouette_score
from sklearn.decomposition import TruncatedSVD
from sklearn.neighbors import NearestNeighbors
from sklearn.preprocessing import Normalizer

ROOT = Path(__file__).resolve().parents[2]
ap = argparse.ArgumentParser()
ap.add_argument("--k", type=int, default=120)
ap.add_argument("--dup", type=float, default=0.9)
ap.add_argument("--seed", type=int, default=7)
ap.add_argument("--shards", default="repo-analysis/openspec-taskboard/board-shards")
ap.add_argument("--out", default="repo-analysis/openspec-taskboard/clusters")
a = ap.parse_args()
OUT = ROOT / a.out
OUT.mkdir(parents=True, exist_ok=True)

tasks = []
for f in sorted(glob.glob(str(ROOT / a.shards / "tasks-*.ndjson"))):
    for line in open(f, encoding="utf8"):
        t = json.loads(line)
        if t["state"] == "OPEN":
            tasks.append(t)
clean = lambda s: re.sub(r"`|\*\*|\[[ xX]\]|https?://\S+", " ", s or "")
texts = [clean(t["text"]) for t in tasks]
vec = TfidfVectorizer(stop_words="english", lowercase=True, ngram_range=(1, 2), min_df=2, max_df=0.5, sublinear_tf=True,
                      token_pattern=r"[A-Za-z][A-Za-z0-9_\-]{2,}")
X = vec.fit_transform(texts)
terms = np.array(vec.get_feature_names_out())

svd = TruncatedSVD(n_components=100, random_state=a.seed)
Z = Normalizer(copy=False).fit_transform(svd.fit_transform(X))  # LSA space for KMeans
km = MiniBatchKMeans(n_clusters=a.k, random_state=a.seed, n_init=5, batch_size=2048).fit(Z)
labels = km.labels_
rng = np.random.default_rng(a.seed)
sidx = rng.choice(X.shape[0], size=min(3000, X.shape[0]), replace=False)
sil = float(silhouette_score(Z[sidx], labels[sidx], metric="cosine"))

clusters = []
for c in range(a.k):
    idx = np.where(labels == c)[0]
    if not len(idx):
        continue
    cen = np.asarray(X[idx].mean(axis=0)).ravel()
    top = terms[np.argsort(cen)[::-1][:8]].tolist()
    d = Z[idx] @ km.cluster_centers_[c]
    rep = idx[np.argsort(d)[::-1][:5]]
    mut = Counter(tasks[i].get("mutationClass") for i in idx)
    exe = Counter(tasks[i]["executionState"] for i in idx)
    chg = Counter(tasks[i]["change"] for i in idx)
    clusters.append({
        "cluster": c, "size": int(len(idx)), "topTerms": top,
        "mutationClass": dict(mut.most_common()), "executionState": dict(exe.most_common()),
        "topChanges": chg.most_common(5), "distinctChanges": len(chg),
        "representatives": [{"taskKey": tasks[i]["taskKey"], "text": tasks[i]["text"][:140]} for i in rep],
        "taskKeys": [tasks[i]["taskKey"] for i in idx],
    })
clusters.sort(key=lambda c: -c["size"])

# near-duplicates: cosine >= dup, cross-checked inside the same mutation class only
nn = NearestNeighbors(metric="cosine", algorithm="brute", n_jobs=1).fit(X)
parent = list(range(len(tasks)))
def find(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]; i = parent[i]
    return i
dist, ind = nn.kneighbors(X, n_neighbors=6)
for i in range(len(tasks)):
    for dd, j in zip(dist[i][1:], ind[i][1:]):
        if 1 - dd >= a.dup and tasks[i].get("mutationClass") == tasks[j].get("mutationClass"):
            parent[find(i)] = find(j)
groups = defaultdict(list)
for i in range(len(tasks)):
    groups[find(i)].append(i)
dups = [g for g in groups.values() if len(g) > 1]
dups.sort(key=lambda g: -len(g))
dup_json = [{"size": len(g), "mutationClass": tasks[g[0]].get("mutationClass"),
             "changes": sorted({tasks[i]["change"] for i in g})[:8],
             "members": [{"taskKey": tasks[i]["taskKey"], "text": tasks[i]["text"][:120]} for i in g[:12]]} for g in dups[:500]]
(OUT / "assignments.json").write_text(json.dumps({t["taskKey"]: int(l) for t, l in zip(tasks, labels)}, separators=(",", ":")), encoding="utf8")
(OUT / "clusters.json").write_text(json.dumps(clusters, separators=(",", ":")), encoding="utf8")
(OUT / "near-duplicates.json").write_text(json.dumps(dup_json, indent=1), encoding="utf8")
rep = {"schema": "atlas.openspec-open-task-clusters.v1", "canonicalAuthority": False, "openTasks": len(tasks),
       "k": a.k, "seed": a.seed, "vocab": int(X.shape[1]), "svdDims": 100, "svdExplainedVariance": round(float(svd.explained_variance_ratio_.sum()), 4), "silhouetteCosineSample3000": round(sil, 4),
       "clusterSizes": {"max": clusters[0]["size"], "median": int(np.median([c["size"] for c in clusters])), "min": clusters[-1]["size"]},
       "nearDuplicateThreshold": a.dup, "nearDuplicateGroups": len(dups),
       "tasksInNearDuplicateGroups": int(sum(len(g) for g in dups)),
       "tasksRemovableIfEachGroupCollapsedToOne": int(sum(len(g) - 1 for g in dups)),
       "writes": {"db": 0, "cache": 0, "qdrant": 0, "neo4j": 0, "modelCalls": 0}}
(OUT / "report.json").write_text(json.dumps(rep, indent=1), encoding="utf8")
print(json.dumps(rep, indent=1))

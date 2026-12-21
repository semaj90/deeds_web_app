#!/usr/bin/env python
"""Derive topology/feature columns for openspec_task_summary_v1 (PROPOSAL_ONLY, canonicalAuthority:false). CPU, seeded, no DB/service calls.
Reads board shards (OPEN tasks) + dag-shard-001.json. Writes repo-analysis/openspec-taskboard/topology/{task-topology.ndjson,report.json}.
Columns: lsp_language (dominant code extension cited in task text; NULL if none), emeans_cluster (BIC split of each KMeans cluster, Pelleg-Moore spherical),
som_x/som_y (20x20 batch SOM BMU over LSA-100), topo_x_cosine (cos to KMeans centroid), topo_y_graph (normalized DAG degree; NULL if task is in no DAG edge),
topo_z_som (SOM quantization error, normalized to [0,1]), topo_w_authority (NULL: no authority producer exists). Missing values stay NULL, never zero-filled."""
import glob, json, re, hashlib, math
from collections import Counter
from pathlib import Path
import numpy as np
from sklearn.cluster import MiniBatchKMeans, KMeans
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.decomposition import TruncatedSVD
from sklearn.preprocessing import Normalizer
ROOT = Path(__file__).resolve().parents[2]; B = ROOT / "repo-analysis/openspec-taskboard"; SEED = 7; K = 120; G = 20
tasks = [t for f in sorted(glob.glob(str(B / "board-shards/tasks-*.ndjson"))) for t in map(json.loads, open(f, encoding="utf8")) if t["state"] == "OPEN"]
clean = lambda s: re.sub(r"`|\*\*|\[[ xX]\]|https?://\S+", " ", s or "")
X = TfidfVectorizer(stop_words="english", lowercase=True, ngram_range=(1, 2), min_df=2, max_df=0.5, sublinear_tf=True, token_pattern=r"[A-Za-z][A-Za-z0-9_\-]{2,}").fit_transform([clean(t["text"]) for t in tasks])
Z = Normalizer(copy=False).fit_transform(TruncatedSVD(n_components=100, random_state=SEED).fit_transform(X))
km = MiniBatchKMeans(n_clusters=K, random_state=SEED, n_init=5, batch_size=2048).fit(Z); lab = km.labels_
ass = json.load(open(B / "clusters/assignments.json")); assert all(ass[t["taskKey"]] == int(l) for t, l in zip(tasks, lab)), "KMEANS_ASSIGNMENT_MISMATCH"
xcos = (Z * km.cluster_centers_[lab]).sum(1) / (np.linalg.norm(km.cluster_centers_[lab], axis=1) + 1e-12)
def bic(P, c, lb):
    n, d = P.shape; k = len(c)
    if n <= k: return -np.inf
    var = max(((P - c[lb]) ** 2).sum() / max(n - k, 1) / d, 1e-9); ll = 0.0
    for j in range(k):
        nj = (lb == j).sum()
        if nj: ll += nj * math.log(nj / n) - nj * d / 2 * math.log(2 * math.pi * var) - (nj - 1) * d / 2
    return ll - (k * (d + 1)) / 2 * math.log(n)
em = np.zeros(len(tasks), dtype=int); nxt = 0
for c in range(K):
    idx = np.where(lab == c)[0]
    if len(idx) >= 8:
        P = Z[idx]; k1 = KMeans(1, n_init=1, random_state=SEED).fit(P); k2 = KMeans(2, n_init=5, random_state=SEED).fit(P)
        if min(np.bincount(k2.labels_, minlength=2)) >= 4 and bic(P, k2.cluster_centers_, k2.labels_) > bic(P, k1.cluster_centers_, k1.labels_):
            em[idx] = nxt + k2.labels_; nxt += 2; continue
    em[idx] = nxt; nxt += 1
rng = np.random.default_rng(SEED); W = Z[rng.choice(len(Z), G * G, replace=False)].copy()
gy, gx = np.divmod(np.arange(G * G), G); gd = (gx[:, None] - gx[None]) ** 2 + (gy[:, None] - gy[None]) ** 2
EP = 25
for e in range(EP):
    sig = max(G / 2 * (1 - e / EP), 0.7); H = np.exp(-gd / (2 * sig * sig))
    bmu = ((Z ** 2).sum(1)[:, None] - 2 * Z @ W.T + (W ** 2).sum(1)[None]).argmin(1)
    A = np.zeros((G * G, len(Z))); A[bmu, np.arange(len(Z))] = 1
    num = H @ (A @ Z); den = H @ A.sum(1); W = np.where(den[:, None] > 1e-9, num / np.maximum(den[:, None], 1e-9), W)
D = (Z ** 2).sum(1)[:, None] - 2 * Z @ W.T + (W ** 2).sum(1)[None]; bmu = D.argmin(1)
qe = np.sqrt(np.maximum(D[np.arange(len(Z)), bmu], 0)); zq = qe / (qe.max() + 1e-12)
deg = Counter()
for comp in json.load(open(B / "dag/dag-shard-001.json")):
    for a, b in comp["edges"]: deg[a] += 1; deg[b] += 1
dmax = max(deg.values()) if deg else 1
LM = {"ts": "typescript", "tsx": "typescript", "mts": "typescript", "js": "javascript", "mjs": "javascript", "cjs": "javascript", "svelte": "svelte", "py": "python", "go": "go", "sql": "sql", "rs": "rust", "cpp": "cpp", "cc": "cpp", "hpp": "cpp", "h": "cpp", "cu": "cuda", "ps1": "powershell", "sh": "shell"}
vsha = hashlib.sha256((B / "matrix/vocab.json").read_bytes()).hexdigest()
feat_rev = "sha256:" + hashlib.sha256(f"openspec-task-lsa100.v1|vocab:{vsha}|svd100|seed{SEED}".encode()).hexdigest()
topo_rev = "sha256:" + hashlib.sha256(f"{feat_rev}|kmeans{K}|emeans-bic|som{G}x{G}x{EP}ep|seed{SEED}".encode()).hexdigest()
out = B / "topology"; out.mkdir(exist_ok=True); langs = Counter()
with open(out / "task-topology.ndjson", "w", encoding="utf8") as f:
    for i, t in enumerate(tasks):
        c = Counter(LM[m.lower()] for m in re.findall(r"\.(tsx?|mts|mjs|cjs|js|svelte|py|go|sql|rs|cpp|cc|hpp|cu|ps1|sh|h)\b", t["text"] or "") if m.lower() in LM)
        lang = c.most_common(1)[0][0] if c else None; langs[lang] += 1
        f.write(json.dumps({"taskKey": t["taskKey"], "lsp_language": lang, "emeans_cluster": int(em[i]), "som_x": int(bmu[i] % G), "som_y": int(bmu[i] // G),
            "topo_x_cosine": round(float(xcos[i]), 6), "topo_y_graph": (round(deg[t["taskKey"]] / dmax, 6) if t["taskKey"] in deg else None),
            "topo_z_som": round(float(zq[i]), 6), "topo_w_authority": None, "feature_revision": feat_rev, "topology_revision": topo_rev, "canonicalAuthority": False}, separators=(",", ":")) + "\n")
rep = {"tasks": len(tasks), "emeansClusters": int(nxt), "somOccupiedCells": int(len(set(bmu))), "somMeanQE": round(float(qe.mean()), 4), "langCounts": {str(k): v for k, v in langs.items()},
       "dagNodes": len(deg), "featureRevision": feat_rev, "topologyRevision": topo_rev, "canonicalAuthority": False, "writes": 0}
(out / "report.json").write_text(json.dumps(rep, indent=1)); print(json.dumps(rep, indent=1))

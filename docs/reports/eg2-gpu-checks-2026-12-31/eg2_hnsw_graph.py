"""CPU, read-only: HNSW kNN graph over the frozen EG2 cohort, recall vs exact, components and PageRank."""
import gc, json, os, sys, time
import numpy as np, faiss, psutil
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
sys.path.insert(0, os.getcwd())
from atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import project_hypersphere_batch_v1 as unit
from train_latent_autoencoder import fetch_semantic_768, load_cohort_manifest

manifest, outdir = sys.argv[1], sys.argv[2]
K, SEED = 16, 20261231
x = unit(fetch_semantic_768(os.environ["DATABASE_URL"], 0, load_cohort_manifest(manifest))[-1]); gc.collect()
n = len(x)
rep = {"schema": "atlas.eg2-hnsw-knn-graph.v1", "rows": n, "k": K, "M": 16, "efConstruction": 80,
       "workspaceRevision": json.load(open(manifest))["workspaceRevision"], "edgeClass": "SEMANTIC_NEIGHBOR",
       "canonicalAuthority": False, "databaseWrites": False}
t = time.time()
index = faiss.IndexHNSWFlat(768, 16, faiss.METRIC_INNER_PRODUCT); index.hnsw.efConstruction = 80
index.add(x); rep["buildSeconds"] = round(time.time() - t, 1); print("built", rep["buildSeconds"], flush=True)
q = np.random.default_rng(SEED).choice(n, 1000, replace=False)
exact = x[q] @ x.T
exact[np.arange(1000), q] = -2
kth = -np.partition(-exact, K - 1, axis=1)[:, K - 1]
rep["recallAt16"] = {}
for ef in (32, 64, 160):
    index.hnsw.efSearch = ef
    t = time.time(); _, ids = index.search(x[q], K + 1); ms = (time.time() - t)
    hit = sum(int((exact[i, [j for j in ids[i] if j != q[i] and j >= 0][:K]] >= kth[i] - 1e-6).sum()) for i in range(1000))
    rep["recallAt16"][str(ef)] = {"recall": round(hit / (1000 * K), 4), "meanMsBatched": round(ms, 3)}
del exact; gc.collect()
index.hnsw.efSearch = 64
sim, ids = index.search(x, K + 1)
del index, x; gc.collect()
src = np.repeat(np.arange(n, dtype=np.int32), K + 1); dst = ids.ravel().astype(np.int32); w = sim.ravel()
keep = (dst >= 0) & (src != dst) & (w > 0)
a = csr_matrix((w[keep], (src[keep], dst[keep])), shape=(n, n)); del src, dst, w, keep, sim, ids
a = a.maximum(a.T).tocsr(); a.sort_indices(); gc.collect()
ncomp, lab = connected_components(a, directed=False)
deg = np.diff(a.indptr)
rep["graph"] = {"undirectedEdges": int(a.nnz // 2), "components": int(ncomp), "largestComponent": int(np.bincount(lab).max()),
    "isolatedNodes": int((deg == 0).sum()), "degreeP50": int(np.percentile(deg, 50)), "degreeP95": int(np.percentile(deg, 95)), "degreeMax": int(deg.max())}
np.savez_compressed(os.path.join(outdir, "eg2-hnsw-graph.npz"), indptr=a.indptr, indices=a.indices, weights=a.data.astype(np.float32))

def pagerank(a, alpha=0.85, tol=1e-12, iters=200):
    out = np.asarray(a.sum(axis=1)).ravel(); r = np.full(n, 1 / n); dangling = out == 0
    p = a.T.tocsr().astype(np.float64); inv = np.divide(1.0, out, out=np.zeros(n), where=~dangling)
    for _ in range(iters):
        new = alpha * (p @ (r * inv) + r[dangling].sum() / n) + (1 - alpha) / n
        if np.abs(new - r).sum() < tol: return new
        r = new
    return r
pr = pagerank(a)
top = np.sort(pr)[::-1][:100]
rep["pagerank"] = {"alpha": 0.85, "distinctInTop100": int(len(np.unique(np.round(top, 12)))), "maxOverMin": round(float(pr.max() / pr.min()), 1)}
np.save(os.path.join(outdir, "eg2-pagerank-scipy.npy"), pr)
rep["ramFreeGbBeforeNetworkx"] = round(psutil.virtual_memory().available / 2**30, 2)
if rep["ramFreeGbBeforeNetworkx"] >= 2.0:
    import networkx as nx
    g = nx.from_scipy_sparse_array(a, create_using=nx.DiGraph)
    ref = nx.pagerank(g, alpha=0.85, tol=1e-12, max_iter=200)
    v = np.fromiter((ref[i] for i in range(n)), float, n)
    rep["networkxParity"] = {"maxRelativeError": float((np.abs(v - pr) / v).max()), "top100Overlap": int(len(set(np.argsort(-v)[:100]) & set(np.argsort(-pr)[:100])))}
else:
    rep["networkxParity"] = "SKIPPED_LOW_MEMORY"
json.dump(rep, open(os.path.join(outdir, "eg2-hnsw-graph.json"), "w"), indent=2)
print(json.dumps(rep))

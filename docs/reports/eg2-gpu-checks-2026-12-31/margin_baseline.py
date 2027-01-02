"""CPU-only follow-up to so4_ivf_rf.py: same cohort, seed, queries and KMeans; adds a centroid-margin heuristic,
candidate P50/P95, under-probe rate and per-query routing time. Read-only."""
import json, os, sys, time
import numpy as np, torch
from sklearn.ensemble import RandomForestRegressor
sys.path.insert(0, os.getcwd())
from atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import project_hypersphere_batch_v1 as unit
from train_latent_autoencoder import fetch_semantic_768, load_cohort_manifest

assert not torch.cuda.is_available(), "RUN_WITH_CUDA_HIDDEN"
manifest, output = sys.argv[1], sys.argv[2]
CHUNK, K, SEED = 20_000, 10, 20261231
G = torch.from_numpy(unit(fetch_semantic_768(os.environ["DATABASE_URL"], 0, load_cohort_manifest(manifest))[-1]))
N = len(G)
rows_t = torch.from_numpy(np.random.default_rng(SEED).choice(N, 3000, replace=False))
exact = []
for s in range(0, len(rows_t), 250):
    part = rows_t[s:s + 250]
    sc = G[part] @ G.T
    sc[torch.arange(len(part)), part] = -2
    exact.append(sc.topk(K, 1).indices)
exact = torch.cat(exact)
print("exact done", N, flush=True)

def kmeans(x, k, iters=10):
    gen = torch.Generator().manual_seed(SEED)
    c = x[torch.randperm(len(x), generator=gen)[:k]].clone()
    for _ in range(iters):
        a = torch.cat([(x[s:s + CHUNK] @ c.T).argmax(1) for s in range(0, len(x), CHUNK)])
        total = torch.zeros_like(c).index_add_(0, a, x)
        empty = total.norm(dim=1) == 0
        total[empty] = c[empty]
        c = torch.nn.functional.normalize(total, dim=1)
    return c, torch.cat([(x[s:s + CHUNK] @ c.T).argmax(1) for s in range(0, len(x), CHUNK)])

train, test = np.arange(2000), np.arange(2000, 3000)
report = {"schema": "atlas.eg2-adaptive-probe-baseline.v1", "rows": N, "device": "cpu", "queries": "stored corpus vectors",
          "split": {"train": 2000, "test": 1000}, "canonicalAuthority": False, "databaseWrites": False, "indexes": []}
for nlist in (256, 1024):
    cent, assign = kmeans(G, nlist)
    sizes = torch.bincount(assign, minlength=nlist)
    sims = G[rows_t] @ cent.T
    order = sims.argsort(1, descending=True)
    nb_rank = order.argsort(1).gather(1, assign[exact]).numpy()
    cum = sizes[order].cumsum(1).numpy()
    ssims = sims.gather(1, order).numpy()

    def score(probes):
        probes = np.clip(probes, 1, nlist)
        hit = (nb_rank[test] < probes[:, None]).mean(1)
        cand = cum[test, probes - 1]
        return {"recallAt10": round(float(hit.mean()), 4), "candidateFraction": round(float(cand.mean() / N), 5),
                "candidatesP50": int(np.percentile(cand, 50)), "candidatesP95": int(np.percentile(cand, 95)),
                "underProbeRateRecallBelow0.9": round(float((hit < 0.9).mean()), 4),
                "meanProbes": round(float(probes.mean()), 1)}

    top = sims.topk(16, 1).values.numpy()
    feats = np.concatenate((top, top[:, :1] - top[:, 1:], cum[:, :16] / N), axis=1)
    target = np.log2(nb_rank.max(1) + 1.0)
    forest = RandomForestRegressor(n_estimators=100, min_samples_leaf=5, random_state=SEED, n_jobs=-1).fit(feats[train], target[train])
    guess = forest.predict(feats[test])
    entry = {"nlist": nlist,
             "fixed": {str(p): score(np.full(1000, p)) for p in (4, 8, 16, 32, 64, 96)},
             "forest": {str(m): score(np.ceil(m * 2 ** guess).astype(int)) for m in (0.5, 1, 2, 4)},
             "margin": {str(m): score((ssims[test] >= ssims[test, :1] - m).sum(1))
                        for m in (0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.10, 0.13, 0.16)}}
    forest.n_jobs = 1
    times = []
    for i in test[:200]:
        t = time.perf_counter(); forest.predict(feats[i:i + 1]); times.append((time.perf_counter() - t) * 1000)
    full = []
    for i in test[:200]:
        t = time.perf_counter(); (G @ G[rows_t[i]]).topk(11); full.append((time.perf_counter() - t) * 1000)
    entry["forestPredictMs"] = {"p50": round(float(np.percentile(times, 50)), 2), "p95": round(float(np.percentile(times, 95)), 2)}
    entry["fullScanMs"] = {"p50": round(float(np.percentile(full, 50)), 2), "p95": round(float(np.percentile(full, 95)), 2)}
    report["indexes"].append(entry)
    print(json.dumps(entry), flush=True)
json.dump(report, open(output, "x"), indent=2)

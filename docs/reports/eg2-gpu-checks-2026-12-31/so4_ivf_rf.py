"""Read-only GPU experiment: SO(4) block rotation + 4-bit codes; cluster range index; random forest picks nprobe."""
import json, os, sys

import numpy as np
import torch
from sklearn.ensemble import RandomForestRegressor

sys.path.insert(0, os.getcwd())
from atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    dequantize_isoquant4_batch_v1 as decode, project_hypersphere_batch_v1 as unit,
    quantize_isoquant4_batch_v1 as quantize,
)
from train_latent_autoencoder import fetch_semantic_768, load_cohort_manifest

manifest, output = sys.argv[1], sys.argv[2]
CHUNK, K, SEED = 20_000, 10, 20261231
assert torch.cuda.is_available()
matrix = unit(fetch_semantic_768(os.environ["DATABASE_URL"], 0, load_cohort_manifest(manifest))[-1])
N = len(matrix)
G = torch.from_numpy(matrix).cuda()
rng = np.random.default_rng(SEED)
rows = rng.choice(N, 3000, replace=False)
rows_t = torch.from_numpy(rows).cuda()

# exact top-10 per query, self excluded
exact = []
for s in range(0, len(rows), 250):
    part = rows_t[s:s + 250]
    sc = G[part] @ G.T
    sc[torch.arange(len(part)), part] = -2
    exact.append(sc.topk(K, 1).indices)
exact = torch.cat(exact)
report = {"schema": "atlas.eg2-so4-ivf-rf-check.v1", "rows": N, "canonicalAuthority": False, "databaseWrites": False}


# --- SO(4): v -> qL v conj(qR) on each 4-coordinate block, random unit quaternions per block
def so4_blocks(blocks, seed):
    q = np.random.default_rng(seed).normal(size=(2, blocks, 4))
    q /= np.linalg.norm(q, axis=2, keepdims=True)
    (a, b, c, d), (e, f, g, h) = q[0].T, q[1].T
    left = np.array([[a, -b, -c, -d], [b, a, -d, c], [c, d, a, -b], [d, -c, b, a]])
    # right multiplication by conj(qR)
    right = np.array([[e, f, g, h], [-f, e, -h, g], [-g, h, e, -f], [-h, -g, f, e]])
    return np.einsum("ijn,jkn->nik", left, right).astype(np.float32)


R = so4_blocks(192, SEED)
assert np.abs(R @ R.transpose(0, 2, 1) - np.eye(4)).max() < 1e-5, "SO4_NOT_ORTHOGONAL"
rotate = lambda x: np.einsum("nbj,bij->nbi", x.reshape(len(x), 192, 4), R, optimize=True).reshape(len(x), 768)
nq = 200
queries = torch.from_numpy(unit(rotate(matrix[rows[:nq]]))).cuda()
best_s = torch.empty((nq, 0), device="cuda")
best_i = torch.empty((nq, 0), dtype=torch.long, device="cuda")
for start in range(0, N, CHUNK):
    codes, scales = quantize(rotate(matrix[start:start + CHUNK]))
    sc = queries @ torch.from_numpy(unit(decode(codes, scales, 768))).cuda().T
    for qi in range(nq):
        if start <= rows[qi] < start + sc.shape[1]:
            sc[qi, rows[qi] - start] = -2
    ids = torch.arange(start, start + sc.shape[1], device="cuda").expand(nq, -1)
    s, i = torch.cat((best_s, sc), 1), torch.cat((best_i, ids), 1)
    best_s, order = s.topk(min(100, s.shape[1]), 1)
    best_i = i.gather(1, order)
thr = (G[exact[:nq]] * G[rows_t[:nq]][:, None]).sum(2).min(1).values - 1e-6
full = (G[best_i] * G[rows_t[:nq]][:, None]).sum(2)
report["so4_int4"] = {
    "recallAt10": round(float((full[:, :K] >= thr[:, None]).float().mean()), 4),
    "recallAt10AfterExactRerankOf100": round(float((full.topk(K, 1).values >= thr[:, None]).float().mean()), 4),
}
print("so4", report["so4_int4"], flush=True)


# --- range index: rows grouped by cluster; recall = share of true neighbours inside the probed clusters
def kmeans(x, k, iters=10):
    gen = torch.Generator().manual_seed(SEED)
    c = x[torch.randperm(len(x), generator=gen)[:k].cuda()].clone()
    for _ in range(iters):
        a = torch.cat([(x[s:s + CHUNK] @ c.T).argmax(1) for s in range(0, len(x), CHUNK)])
        total = torch.zeros_like(c).index_add_(0, a, x)
        empty = total.norm(dim=1) == 0
        total[empty] = c[empty]
        c = torch.nn.functional.normalize(total, dim=1)
    a = torch.cat([(x[s:s + CHUNK] @ c.T).argmax(1) for s in range(0, len(x), CHUNK)])
    return c, a


torch.manual_seed(SEED)
V = torch.svd_lowrank(G, q=64, niter=4)[2]
spaces = {"raw768": G, "spectral64": torch.nn.functional.normalize(G @ V, dim=1)}
train, test = np.arange(2000), np.arange(2000, 3000)
report["rangeIndex"] = []
for name, x in spaces.items():
    for nlist in (256, 1024):
        cent, assign = kmeans(x, nlist)
        sizes = torch.bincount(assign, minlength=nlist)
        sims = x[rows_t] @ cent.T
        order = sims.argsort(1, descending=True)
        rank = order.argsort(1)
        nb_rank = rank.gather(1, assign[exact]).cpu().numpy()          # [Q,10]
        cum = sizes[order].cumsum(1).cpu().numpy() / N                 # [Q,nlist]

        def score(idx, probes):
            probes = np.clip(probes, 1, nlist)
            return {"recallAt10": round(float((nb_rank[idx] < probes[:, None]).mean()), 4),
                    "candidateFraction": round(float(cum[idx, probes - 1].mean()), 5)}

        top = sims.topk(16, 1).values.cpu().numpy()
        feats = np.concatenate((top, top[:, :1] - top[:, 1:], cum[:, :16]), axis=1)
        target = np.log2(nb_rank.max(1) + 1.0)
        forest = RandomForestRegressor(n_estimators=100, min_samples_leaf=5, random_state=SEED, n_jobs=-1)
        forest.fit(feats[train], target[train])
        guess = forest.predict(feats[test])
        entry = {"space": name, "nlist": nlist,
                 "fixed": {str(p): score(test, np.full(len(test), p)) for p in (4, 8, 16, 32, 64)},
                 "forest": {str(m): score(test, np.ceil(m * 2 ** guess).astype(int)) for m in (0.5, 1, 2, 4)}}
        report["rangeIndex"].append(entry)
        print(json.dumps(entry), flush=True)
report["peakTorchVramMiB"] = round(torch.cuda.max_memory_allocated() / 2**20)
with open(output, "x", encoding="utf-8") as handle:
    json.dump(report, handle, indent=2)
print("peakTorchVramMiB", report["peakTorchVramMiB"])

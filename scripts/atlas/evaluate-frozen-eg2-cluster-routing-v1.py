"""CPU-only coarse routing evaluation on the pinned EG2 cohort."""
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
from threadpoolctl import threadpool_limits
from atlas_compute.diagonal_mixture_challenger_v1 import fit_diagonal_mixture_v1, evaluate_diagonal_mixture_v1
from atlas_graph_runtime.polars_145d_fusion_reranker_v1 import fit_spherical_kmeans_shards_v1, route_query_to_kmeans_shards_v1
from pca_svd_representation_baseline_v1 import fit_centered_pca_basis_v1, project_centered_pca_basis_v1

output = (ROOT / sys.argv[1]).resolve()
if not output.is_relative_to((ROOT / ".tmp/review").resolve()):
    raise ValueError("OUTPUT_SCOPE_INVALID")
source = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy"
h = hashlib.sha256()
with source.open("rb") as f:
    for block in iter(lambda: f.read(1024 * 1024), b""):
        h.update(block)
if h.hexdigest() != "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311":
    raise ValueError("INPUT_DIGEST_MISMATCH")
x = np.load(source, mmap_mode="r")
if x.shape != (6524, 768) or not np.isfinite(x).all():
    raise ValueError("INPUT_SHAPE_INVALID")
order = np.random.default_rng(42).permutation(len(x))
train, held = order[:6000], order[6000:6256]

def unit(a):
    norm = np.linalg.norm(a, axis=1, keepdims=True)
    if np.any(norm < 1e-12):
        raise ValueError("ZERO_NORM")
    return a / norm

docs, queries = unit(x[train, :512]), unit(x[held, :512])
results, mixtures = [], []
with threadpool_limits(limits=2):
    truth = np.stack([np.lexsort((np.arange(len(docs)), -(docs @ q)))[:10] for q in queries])
    for k in (64, 128, 256, 512, 1024):
        start = time.perf_counter()
        model = fit_spherical_kmeans_shards_v1(docs, num_clusters=k, max_iters=100,
                                              seed=42, initialization="kmeans++")
        centers = model["centroids"]
        labels = model["assignments"]
        ranked = np.argsort(-(queries @ centers.T), axis=1, kind="stable")
        for probes in (1, 2, 4, 8, 16):
            mask = np.zeros((len(queries), k), dtype=bool)
            np.put_along_axis(mask, ranked[:, :probes], True, axis=1)
            hits = np.take_along_axis(mask[:, labels], truth, axis=1)
            counts = mask[:, labels].sum(axis=1)
            results.append({"clusters": k, "probes": probes, "recallAt10": float(hits.mean()),
                            "meanCandidates": float(counts.mean()), "globalFallbackAvailable": True})
        results[-1]["fitAndEvaluationMs"] = (time.perf_counter() - start) * 1000
    basis = fit_centered_pca_basis_v1(docs, 64, 42)
    d = project_centered_pca_basis_v1(docs, basis)
    q = project_centered_pca_basis_v1(queries, basis)
    for k in (32, 64, 128):
        model = fit_diagonal_mixture_v1(d, clusters=k)
        mixtures.append({"clusters": k, **evaluate_diagonal_mixture_v1(model, q)})
report = {"schema": "atlas.frozen-eg2-cluster-routing.v1", "inputSha256": h.hexdigest(),
          "splitSha256": hashlib.sha256(order.astype("<u4").tobytes()).hexdigest(),
          "trainRows": len(train), "heldQueries": len(held), "routing": results, "diagonalGmmPca64": mixtures,
          "productionAdmission": False, "writesPerformed": False,
          "limitations": ["Spherical Lloyd KMeans with kmeans++ initialization, diagnostic routing only.",
                          "Ordinal split; no reviewed relevance labels or task-group split."]}
payload = json.dumps(report, indent=2, allow_nan=False).encode()
with output.open("xb") as f:
    f.write(payload)
print(json.dumps({"output": str(output), "sha256": hashlib.sha256(payload).hexdigest(),
                  "routingCases": len(results), "mixtureCases": len(mixtures)}))

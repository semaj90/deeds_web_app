"""Bounded transductive 4D topology comparison; CPU only."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
from scipy import sparse
from scipy.sparse.linalg import eigsh
from sklearn.neighbors import kneighbors_graph
from threadpoolctl import threadpool_limits
from atlas_compute.topology_geometry_metrics_v1 import geometry_metrics_v1
from pca_svd_representation_baseline_v1 import fit_centered_pca_basis_v1, project_centered_pca_basis_v1

out = (ROOT / sys.argv[1]).resolve()
if not out.is_relative_to((ROOT / ".tmp/review").resolve()):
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
ordinals = np.random.default_rng(42).permutation(len(x))[:512]
sample = np.asarray(x[ordinals])
results = {}
with threadpool_limits(limits=2):
    basis = fit_centered_pca_basis_v1(sample, 4, 42)
    results["pca4"] = geometry_metrics_v1(sample, project_centered_pca_basis_v1(sample, basis))
    graph = kneighbors_graph(sample, 15, mode="distance", include_self=False)
    graph.data = np.exp(-graph.data ** 2 / max(float(np.median(graph.data) ** 2), 1e-12))
    graph = graph.maximum(graph.T).tocsr()
    degree = np.asarray(graph.sum(axis=1)).ravel()
    inv = sparse.diags(1 / np.sqrt(degree))
    transition = inv @ graph @ inv
    values, vectors = eigsh(transition, k=6, which="LA", v0=np.linspace(1, 2, len(sample)), tol=1e-8)
    order = np.argsort(values)[::-1]
    values, vectors = values[order], vectors[:, order]
    coordinates = vectors[:, 1:5]
    results["spectral4"] = geometry_metrics_v1(sample, coordinates)
    results["diffusion4"] = geometry_metrics_v1(sample, coordinates * values[1:5])
    results["spectralResidual"] = float(np.linalg.norm(transition @ vectors - vectors * values))
    results["boundaryGap"] = float(values[4] - values[5])
report = {"schema": "atlas.frozen-eg2-topology-diagnostic.v1", "inputSha256": h.hexdigest(),
          "ordinalSha256": hashlib.sha256(ordinals.astype("<u4").tobytes()).hexdigest(),
          "sampleRows": len(sample), "results": results, "productionAdmission": False,
          "writesPerformed": False, "limitation": "Transductive bounded sample; no reviewed community labels or out-of-sample spectral mapping."}
data = json.dumps(report, indent=2, allow_nan=False).encode()
with out.open("xb") as f:
    f.write(data)
print(json.dumps({"output": str(out), "sha256": hashlib.sha256(data).hexdigest(), "results": results}))

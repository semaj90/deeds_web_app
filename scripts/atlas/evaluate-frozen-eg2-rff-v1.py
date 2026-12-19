"""CPU RFF kernel approximation on bounded frozen EG2 pairs."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
import torch
from atlas_compute.rff_transform import build_rff, rff_transform, rbf_kernel_exact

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
torch.set_num_threads(2)
order = np.random.default_rng(42).permutation(len(x))
train = torch.tensor(np.asarray(x[order[:64]]))
held_a = torch.tensor(np.asarray(x[order[6000:6128]]))
held_b = torch.tensor(np.asarray(x[order[6128:6256]]))
dist = torch.pdist(torch.nn.functional.normalize(train))
sigma = float(torch.median(dist))
if sigma <= 0:
    raise ValueError("RFF_BANDWIDTH_INVALID")
results = []
with torch.inference_mode():
    for bandwidth in (sigma / 2, sigma, sigma * 2):
        exact = rbf_kernel_exact(held_a, held_b, sigma=bandwidth)
        for dim in (128, 256, 512, 1024):
            w, b = build_rff(input_dim=768, output_dim=dim, sigma=bandwidth, seed=42)
            a = rff_transform(held_a, w, b)
            c = rff_transform(held_b, w, b)
            diff = a @ c.T - exact
            results.append({"sigma": bandwidth, "dimensions": dim, "mae": float(diff.abs().mean()),
                            "rmse": float(diff.square().mean().sqrt()),
                            "basisSha256": hashlib.sha256(w.numpy().astype("<f4").tobytes()
                                + b.numpy().astype("<f4").tobytes()).hexdigest()})
report = {"schema": "atlas.frozen-eg2-rff-diagnostic.v1", "inputSha256": h.hexdigest(),
          "seed": 42, "pairs": 128 * 128, "results": results, "productionAdmission": False,
          "writesPerformed": False, "metric": "RBF kernel inner product, not cosine"}
data = json.dumps(report, indent=2, allow_nan=False).encode()
with out.open("xb") as f:
    f.write(data)
print(json.dumps({"output": str(out), "sha256": hashlib.sha256(data).hexdigest(), "cases": len(results)}))

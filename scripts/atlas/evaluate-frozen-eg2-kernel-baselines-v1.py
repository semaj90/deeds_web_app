"""Bounded CPU kernel geometry comparison; no relevance labels or serving promotion."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
import torch
from sklearn.kernel_approximation import Nystroem
from threadpoolctl import threadpool_limits
from atlas_compute.rff_transform import build_rff, rff_transform, rbf_kernel_exact

source = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy"
expected = "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311"
digest = hashlib.sha256(source.read_bytes()).hexdigest()
if digest != expected:
    raise ValueError("INPUT_DIGEST_MISMATCH")
out = (ROOT / sys.argv[1]).resolve()
if not out.is_relative_to((ROOT / ".tmp/review").resolve()):
    raise ValueError("OUTPUT_SCOPE_INVALID")
x = np.load(source, mmap_mode="r")
if x.shape != (6524, 768) or not np.isfinite(x).all():
    raise ValueError("INPUT_SHAPE_INVALID")
order = np.random.default_rng(42).permutation(len(x))
def unit(a):
    norm = np.linalg.norm(a, axis=1, keepdims=True)
    if np.any(norm <= 1e-12):
        raise ValueError("ZERO_NORM")
    return np.asarray(a / norm, dtype=np.float32)

torch.set_num_threads(2)
with threadpool_limits(limits=2), torch.inference_mode():
    fit = unit(x[order[:1024]])
    a, b = unit(x[order[6000:6128]]), unit(x[order[6128:6256]])
    sigma = float(torch.median(torch.pdist(torch.from_numpy(fit[:64]))))
    exact = rbf_kernel_exact(torch.from_numpy(a), torch.from_numpy(b), sigma=sigma).numpy()
    gamma = 1 / (2 * sigma ** 2)
    results = []
    def record(name, estimate, **metadata):
        diff = estimate - exact
        results.append({"method": name, "maeVsRbf": float(np.abs(diff).mean()),
                        "rmseVsRbf": float(np.sqrt(np.square(diff).mean())), **metadata})
    record("linear_dot_different_kernel", a @ b.T)
    record("polynomial_degree2_different_kernel", ((a @ b.T + 1) / 2) ** 2)
    nys = Nystroem(kernel="rbf", gamma=gamma, n_components=256, random_state=42).fit(fit)
    record("nystrom_rbf", nys.transform(a) @ nys.transform(b).T, dimensions=256)
    for seed in (42, 43, 44):
        w, bias = build_rff(input_dim=768, output_dim=256, sigma=sigma, seed=seed)
        za = rff_transform(torch.from_numpy(a), w, bias).numpy()
        zb = rff_transform(torch.from_numpy(b), w, bias).numpy()
        record("rff_rbf", za @ zb.T, dimensions=256, seed=seed,
               basisSha256=hashlib.sha256(w.numpy().astype('<f4').tobytes() + bias.numpy().astype('<f4').tobytes()).hexdigest())
report = {"schema": "atlas.frozen-eg2-kernel-baselines.v1", "inputSha256": digest,
          "splitSha256": hashlib.sha256(order.astype('<u4').tobytes()).hexdigest(),
          "fitRows": 1024, "heldPairs": 16384, "sigma": sigma, "results": results,
          "productionAdmission": False, "writesPerformed": False,
          "limitation": "Linear and polynomial are different kernels; errors against RBF are descriptive. No relevance labels or source-group split."}
data = json.dumps(report, indent=2, allow_nan=False).encode()
with out.open('xb') as f:
    f.write(data)
print(json.dumps({"output": str(out), "sha256": hashlib.sha256(data).hexdigest(), "results": results}))

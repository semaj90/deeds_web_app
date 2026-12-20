"""CPU kernel approximation on a frozen, source-disjoint EG2 cohort."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
import torch
from atlas_compute.frozen_som_holdout_v1 import split_rows_by_source_ref_v1
from atlas_compute.rff_transform import build_rff, rff_transform
from atlas_compute.source_grouped_kernel_pairs_v1 import paired_rbf_reference_v1


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    payload = json.load(sys.stdin)
    refs, ids = payload["refs"], payload["ids"]
    source = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy"
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311":
        raise ValueError("INPUT_DIGEST_MISMATCH")
    x = np.load(source, mmap_mode="r")
    if x.shape != (6524, 768) or len(refs) != len(x) or len(ids) != len(x) or len(set(ids)) != len(ids):
        raise ValueError("INPUT_IDENTITY_INVALID")
    if not np.isfinite(x).all():
        raise ValueError("NONFINITE_INPUT")
    held = split_rows_by_source_ref_v1(refs)
    train_refs = {r for r, h in zip(refs, held) if not h}
    test_refs = {r for r, h in zip(refs, held) if h}
    if train_refs & test_refs:
        raise ValueError("SOURCE_SPLIT_LEAKAGE")
    order = np.random.default_rng(42)
    train = order.permutation(np.flatnonzero(~held))[:64]
    test = order.permutation(np.flatnonzero(held))[:256]
    if len(train) < 2 or len(test) < 2:
        raise ValueError("SPLIT_TOO_SMALL")
    torch.set_num_threads(2)
    with torch.inference_mode():
        fit = torch.nn.functional.normalize(torch.tensor(np.asarray(x[train])))
        sigma = float(torch.median(torch.pdist(fit)))
        if not np.isfinite(sigma) or sigma <= 0:
            raise ValueError("INVALID_BANDWIDTH")
        # Paired comparisons bound memory to O(batch * dimension).
        a, b = np.array_split(test[:len(test) // 2 * 2], 2)
        xa = torch.nn.functional.normalize(torch.tensor(np.asarray(x[a])))
        xb = torch.nn.functional.normalize(torch.tensor(np.asarray(x[b])))
        exact = paired_rbf_reference_v1(xa, xb, sigma)
        results = []
        for dimension in (128, 256, 512, 1024):
            for seed in (42, 43, 44):
                w, bias = build_rff(768, dimension, sigma, seed)
                za, zb = rff_transform(xa, w, bias, False), rff_transform(xb, w, bias, False)
                error = (za * zb).sum(dim=1) - exact
                results.append({"dimension": dimension, "seed": seed,
                    "mae": float(error.abs().mean()), "rmse": float(error.square().mean().sqrt()),
                    "basisSha256": sha(w.numpy().astype("<f4").tobytes() + bias.numpy().astype("<f4").tobytes())})
    report = {"schema": "atlas.source-grouped-eg2-rff.v1", "inputSha256": digest,
        "workspaceRevision": payload["workspace"], "ordinalMapSha256": sha("\n".join(ids).encode()),
        "manifestSha256": payload["manifestSha256"], "crosswalkSha256": payload["crosswalkSha256"],
        "sourceMapSha256": payload["sourceMapSha256"],
        "split": {"trainRows": int((~held).sum()), "heldRows": int(held.sum()),
            "trainFiles": len(train_refs), "heldFiles": len(test_refs), "overlappingFiles": 0,
            "maskSha256": sha(held.astype("u1").tobytes()), "fitSample": len(train), "pairs": len(a)},
        "sigma": sigma, "results": results, "productionAdmission": False,
        "limitation": "Kernel approximation only. Source-disjoint files may share project context. No relevance labels."}
    print(json.dumps(report, allow_nan=False))


if __name__ == "__main__":
    main()

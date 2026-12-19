"""CPU-only bounded RFF diagnostic for the source-verified Svelte EG2 batch."""
import hashlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from atlas_compute.rff_transform import build_rff, rbf_kernel_exact, rff_transform


def evaluate(payload, meta):
    n, width = meta["shape"]
    ids, refs = meta["ordinalIds"], meta["sourceRefs"]
    if not (11 <= n <= 128 and width == 768 and len(ids) == len(refs) == n
            and len(set(ids)) == n and all(refs)):
        raise ValueError("INVALID_SHAPE_OR_IDENTITIES")
    if len(payload) != n * width * 4 or hashlib.sha256(payload).hexdigest() != meta["payloadSha256"]:
        raise ValueError("PAYLOAD_DIGEST_OR_LENGTH")
    x = torch.from_numpy(np.frombuffer(payload, dtype="<f4").copy().reshape(n, width))
    if not torch.isfinite(x).all() or torch.any(torch.linalg.vector_norm(x, dim=1) <= 0):
        raise ValueError("INVALID_VECTOR")
    x = torch.nn.functional.normalize(x, dim=1)

    def top(scores, i):
        return sorted((j for j in range(n) if j != i),
                      key=lambda j: (-float(scores[j]), ids[j]))[:10]

    # One query at a time, with no corpus-sized pairwise allocation.
    semantic = []
    for i in range(n):
        semantic.append(top(x @ x[i], i))
    results = []
    for dimension in (128, 256, 512, 1024):
        for seed in (42, 43, 44):
            start = time.perf_counter()
            w, b = build_rff(width, dimension, sigma=1.0, seed=seed, device="cpu")
            digest = hashlib.sha256(w.numpy().tobytes() + b.numpy().tobytes()).hexdigest()
            z = rff_transform(x, w, b, normalize_input=False)
            errors, recalls = [], []
            for i in range(n):
                approx = z @ z[i]
                exact = rbf_kernel_exact(x[i:i+1], x, sigma=1.0, normalize_input=False)[0]
                mask = torch.arange(n) != i
                errors.append(float(torch.abs(approx[mask] - exact[mask]).mean()))
                recalls.append(len(set(top(approx, i)) & set(semantic[i])) / 10)
            results.append({"dimension": dimension, "seed": seed, "weightBiasSha256": digest,
                            "meanRbfAbsoluteError": float(np.mean(errors)),
                            "meanRecallAt10VsCosine": float(np.mean(recalls)),
                            "elapsedMs": (time.perf_counter() - start) * 1000})
    return {"schema": "atlas.svelte-rff-diagnostic.v1", "shape": [n, width],
            "payloadSha256": meta["payloadSha256"], "planSha256": meta["planSha256"],
            "workspaceRevision": meta["workspaceRevision"], "ordinalIds": ids,
            "sourceRefs": refs, "sigma": 1.0, "results": results,
            "writesPerformed": False, "productionAdmission": False,
            "limitations": ["Restricted self-excluded cohort; no judged relevance or held-out quality claim.",
                            "Fixed random features approximate RBF, not a trained embedding model."]}


if __name__ == "__main__":
    torch.set_num_threads(2)
    report = evaluate(sys.stdin.buffer.read(128 * 768 * 4 + 1), json.loads(sys.argv[1]))
    with Path(sys.argv[2]).open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, allow_nan=False)
    print(json.dumps({"rows": report["shape"][0], "comparisons": len(report["results"])}))

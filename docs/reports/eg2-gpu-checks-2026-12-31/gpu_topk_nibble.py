"""Read-only GPU check: exact top-k and 4-bit nibble-code recall on the frozen EG2 cohort, CPU as reference."""
import json, os, sys, time

import numpy as np
import torch

sys.path.insert(0, os.getcwd())
from atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    apply_isoquant_rotation_batch_v1 as rotate,
    dequantize_isoquant4_batch_v1 as decode,
    project_hypersphere_batch_v1 as unit,
    quantize_isoquant4_batch_v1 as quantize,
)
from train_latent_autoencoder import fetch_semantic_768, load_cohort_manifest

manifest, output = sys.argv[1], sys.argv[2]
K, SHORT, CHUNK, NQ = 10, 100, 20_000, 200
assert torch.cuda.is_available(), "CUDA_UNAVAILABLE"

matrix = unit(fetch_semantic_768(os.environ["DATABASE_URL"], 0, load_cohort_manifest(manifest))[-1])
rows = np.sort(np.random.default_rng(20261231).choice(len(matrix), NQ, replace=False))
queries = matrix[rows]


def topk(chunk_of, q, keep, device):
    """Stable enough top-k over row chunks, excluding each query's own row."""
    qt = torch.from_numpy(q).to(device)
    best_s = torch.full((NQ, 0), 0.0, device=device)
    best_i = torch.zeros((NQ, 0), dtype=torch.long, device=device)
    for start in range(0, len(matrix), CHUNK):
        block = torch.from_numpy(chunk_of(start)).to(device)
        scores = qt @ block.T
        for qi, row in enumerate(rows):
            if start <= row < start + len(block):
                scores[qi, row - start] = float("-inf")
        ids = torch.arange(start, start + len(block), device=device).expand(NQ, -1)
        s, i = torch.cat((best_s, scores), 1), torch.cat((best_i, ids), 1)
        best_s, order = torch.topk(s, min(keep, s.shape[1]), dim=1)
        best_i = torch.gather(i, 1, order)
    return best_i.cpu().numpy()


def recall(exact, found):
    hits = 0
    for q, e, f in zip(queries, exact, found, strict=True):
        hits += int(((matrix[f] @ q) >= float((matrix[e] @ q).min()) - 1e-6).sum())
    return round(hits / exact.size, 4)


plain = lambda start: matrix[start:start + CHUNK]
torch.cuda.reset_peak_memory_stats()
t = time.time(); gpu_exact = topk(plain, queries, K, "cuda"); gpu_s = time.time() - t
t = time.time(); cpu_exact = topk(plain, queries, K, "cpu"); cpu_s = time.time() - t
report = {
    "schema": "atlas.eg2-gpu-topk-nibble-check.v1", "rows": len(matrix), "queries": NQ,
    "device": torch.cuda.get_device_name(0), "canonicalAuthority": False, "databaseWrites": False,
    "exact": {"gpuSeconds": round(gpu_s, 2), "cpuSeconds": round(cpu_s, 2),
              "gpuRecallAgainstCpu": recall(cpu_exact, gpu_exact),
              "identicalIdSetQueries": int(sum(set(a) == set(b) for a, b in zip(gpu_exact, cpu_exact)))},
    "nibble4bit": [],
}
print(json.dumps(report["exact"]), flush=True)
for variant in ("none", "isoquant_fast", "isoquant_full"):
    codes = [quantize(rotate(matrix[s:s + CHUNK], variant=variant)) for s in range(0, len(matrix), CHUNK)]
    decoded = lambda start: unit(decode(*codes[start // CHUNK], 768))
    short = topk(decoded, rotate(queries, variant=variant), SHORT, "cuda")
    rerank = np.stack([ids[np.argsort(-(matrix[ids] @ q), kind="stable")[:K]] for ids, q in zip(short, queries)])
    report["nibble4bit"].append({
        "variant": variant, "recallAt10": recall(gpu_exact, short[:, :K]),
        "recallAt10AfterExactRerankOf100": recall(gpu_exact, rerank),
        "codeBytes": int(sum(c.nbytes + s.nbytes for c, s in codes)), "fp32Bytes": int(matrix.nbytes),
    })
    print(json.dumps(report["nibble4bit"][-1]), flush=True)
report["peakTorchVramMiB"] = round(torch.cuda.max_memory_allocated() / 2**20)
with open(output, "x", encoding="utf-8") as handle:
    json.dump(report, handle, indent=2)
print("peakTorchVramMiB", report["peakTorchVramMiB"])

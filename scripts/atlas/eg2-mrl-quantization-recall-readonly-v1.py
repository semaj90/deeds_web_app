"""EG2 TRT-RTX: recall@10 of truncated/quantized vectors against exact 768-d FP32. CPU only, no writes to Postgres.

stdin = COPY (SELECT source_id, embedding_fp32 ... ) TO STDOUT (FORMAT binary). argv[1] = new JSON report path.
Order of operations for every arm: FP32 master -> truncate -> L2 renormalize -> quantize.
Queries are stored DOCUMENT vectors (md5 order, self excluded), so this is not query-side retrieval quality.
Quantizer scales are fitted on the same corpus. Tie-aware: hit when FP32-768 similarity >= 10th best - 1e-6.
"""
import hashlib
import json
import sys
import uuid

import numpy as np

NQ, K, RESCORE = 200, 10, 100


def load(stream):
    raw = stream.read()
    assert raw[:11] == b"PGCOPY\n\xff\r\n\x00", "not a binary COPY stream"
    off = 19 + int.from_bytes(raw[15:19], "big")
    row = np.dtype([("nf", ">i2"), ("il", ">i4"), ("id", "V16"), ("vl", ">i4"),
                    ("dim", ">i2"), ("pad", ">i2"), ("v", ">f4", 768)])
    n, rest = divmod(len(raw) - off - 2, row.itemsize)
    assert rest == 0 and raw[-2:] == b"\xff\xff", "unexpected record layout"
    a = np.frombuffer(raw, dtype=row, count=n, offset=off)
    assert (a["nf"] == 2).all() and (a["il"] == 16).all() and (a["dim"] == 768).all()
    return [str(uuid.UUID(bytes=bytes(i))) for i in a["id"]], a["v"].astype(np.float32)


def unit(x):
    n = np.linalg.norm(x, axis=1, keepdims=True)
    assert (n > 0).all(), "zero-norm vector"
    return x / n


def int_quant(x, bits):
    """Per-dimension uniform quantization, reconstructed to float for scoring."""
    lo, hi = x.min(axis=0), x.max(axis=0)
    step = np.where(hi > lo, (hi - lo) / (2 ** bits - 1), 1.0).astype(np.float32)
    return unit(np.round((x - lo) / step).astype(np.float32) * step + lo)


def top(sims, n):
    idx = np.argpartition(-sims, n - 1)[:n]
    return idx[np.argsort(-sims[idx], kind="stable")]


def main(report_path):
    ids, full = load(sys.stdin.buffer)
    full = unit(full)
    order = sorted(range(len(ids)), key=lambda i: hashlib.md5(ids[i].encode()).hexdigest())[:NQ]
    q = np.array(order)
    truth = full[q] @ full.T
    truth[np.arange(NQ), q] = -np.inf
    kth = np.array([truth[i][top(truth[i], K)[-1]] for i in range(NQ)])

    arms = []
    for dim in (768, 512, 256, 128):
        cut = full if dim == 768 else unit(full[:, :dim].copy())
        for fmt in ("fp32", "halfvec", "int8", "int4", "binary"):
            if fmt == "fp32":
                docs = cut
            elif fmt == "halfvec":
                docs = unit(cut.astype(np.float16).astype(np.float32))
            elif fmt == "binary":
                docs = np.where(cut > 0, 1.0, -1.0).astype(np.float32) / np.float32(np.sqrt(dim))
            else:
                docs = int_quant(cut, 8 if fmt == "int8" else 4)
            sims = docs[q] @ docs.T
            sims[np.arange(NQ), q] = -np.inf
            direct, rescored = [], []
            for i in range(NQ):
                direct.append((truth[i][top(sims[i], K)] >= kth[i] - 1e-6).mean())
                cand = top(sims[i], RESCORE)
                best = cand[np.argsort(-truth[i][cand], kind="stable")][:K]
                rescored.append((truth[i][best] >= kth[i] - 1e-6).mean())
            arms.append({"dim": dim, "format": fmt, "recall10": round(float(np.mean(direct)), 4),
                         "recall10_top100_fp32_rescore": round(float(np.mean(rescored)), 4)})
            print(arms[-1], flush=True)
            del docs, sims

    with open(report_path, "x", encoding="utf-8") as f:
        json.dump({"schema": "atlas.eg2-mrl-quantization-recall.v1", "rows": len(ids), "queries": NQ, "k": K,
                   "rescore": RESCORE, "representation": "semantic_768_eg2_trt_rtx_v1",
                   "truth": "exact cosine, 768-d FP32", "canonicalAuthority": False,
                   "databaseWrites": False, "arms": arms}, f, indent=2)


if __name__ == "__main__":
    main(sys.argv[1])

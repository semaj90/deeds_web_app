"""Bounded CPU-vs-CPU Numerical Retrieval Tournament (Parent Atlas).

Compares exact FP32 BLAS GEMM, scalar FP32 (bounded), int8 quantized pre-filter + exact rescore,
and 1-bit packed Hamming pre-filter + exact rescore across frozen 768-D cohorts
(N = 1024, 8192, 32768; query batches B = 1, 8, 32).
Writes a unique generation receipt; never overwrites an earlier platform run.
No canonical DB, Qdrant, Neo4j, or GPU allocations are performed.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import subprocess
import sys
import time
import tracemalloc
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "atlas-gpu-8098"))
from knn_contract import l2_normalize_f32  # noqa: E402


def _p50_p95(samples_ms: list[float]) -> tuple[float, float]:
    arr = np.sort(np.asarray(samples_ms, dtype=np.float64))
    return round(float(np.percentile(arr, 50)), 4), round(float(np.percentile(arr, 95)), 4)


def _exact_topk(scores: np.ndarray, k: int) -> np.ndarray:
    # scores: [B, N], returns [B, K] sorted by score desc, ordinal asc
    b, n = scores.shape
    out = np.empty((b, k), dtype=np.int64)
    for i in range(b):
        row = scores[i]
        idx = np.lexsort((np.arange(n, dtype=np.int64), -row))[:k]
        out[i] = idx
    return out


def _bench_one(n: int, dim: int, batch: int, k: int = 10, k0: int = 64, trials: int = 5) -> dict[str, Any]:
    rng = np.random.default_rng(0xA71A5 + n + batch)
    x = l2_normalize_f32(rng.standard_normal((n, dim), dtype=np.float32))
    q = l2_normalize_f32(rng.standard_normal((batch, dim), dtype=np.float32))

    # Reference exact FP32 GEMM
    ref_scores = q @ x.T
    ref_topk = _exact_topk(ref_scores, k)

    fighters: dict[str, Any] = {}
    matrix_digest = hashlib.sha256(x.tobytes()).hexdigest()
    query_digest = hashlib.sha256(q.tobytes()).hexdigest()
    ordinal_digest = hashlib.sha256(np.arange(n, dtype="<u4").tobytes()).hexdigest()

    # 1. NumPy BLAS FP32 GEMM
    lat_gemm: list[float] = []
    tracemalloc.start()
    for _ in range(trials):
        t0 = time.perf_counter()
        s = q @ x.T
        top = _exact_topk(s, k)
        lat_gemm.append((time.perf_counter() - t0) * 1000.0)
    _, peak_gemm = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    p50, p95 = _p50_p95(lat_gemm)
    fighters["numpy_fp32_gemm"] = {
        "payloadBytes": int(x.nbytes),
        "p50Ms": p50,
        "p95Ms": p95,
        "peakRamBytes": int(peak_gemm),
        "recallAt10": 1.0,
        "exactTop10Parity": bool(np.array_equal(top, ref_topk)),
    }

    # 2. Scalar FP32 loop (only at N <= 1024 and batch == 1 so it stays bounded)
    if n <= 1024 and batch == 1:
        t0 = time.perf_counter()
        row_scores = np.array([float(np.dot(q[0], x[j])) for j in range(n)], dtype=np.float32)
        scalar_top = _exact_topk(row_scores.reshape(1, -1), k)
        scalar_ms = round((time.perf_counter() - t0) * 1000.0, 4)
        fighters["scalar_fp32_dot"] = {
            "payloadBytes": int(x.nbytes),
            "p50Ms": scalar_ms,
            "p95Ms": scalar_ms,
            "recallAt10": 1.0,
            "exactTop10Parity": bool(np.array_equal(scalar_top, ref_topk)),
        }

    # 3. Int8 symmetric quantized pre-filter (K0=64) + exact FP32 rescore
    scale = np.maximum(np.max(np.abs(x), axis=1, keepdims=True) / 127.0, 1e-8)
    x_i8 = np.clip(np.round(x / scale), -127, 127).astype(np.int8)
    q_i8 = np.clip(np.round(q / np.maximum(np.max(np.abs(q), axis=1, keepdims=True) / 127.0, 1e-8)), -127, 127).astype(np.int8)
    lat_i8: list[float] = []
    tracemalloc.start()
    for _ in range(trials):
        t0 = time.perf_counter()
        approx = (q_i8.astype(np.int32) @ x_i8.T.astype(np.int32)).astype(np.float32) * scale.T
        cand_idx = np.argpartition(-approx, min(k0, n - 1), axis=1)[:, : min(k0, n)]
        top_i8 = np.empty((batch, k), dtype=np.int64)
        for bi in range(batch):
            c = cand_idx[bi]
            exact_sub = q[bi] @ x[c].T
            order = np.lexsort((c, -exact_sub))[:k]
            top_i8[bi] = c[order]
        lat_i8.append((time.perf_counter() - t0) * 1000.0)
    _, peak_i8 = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    recalls_i8 = [len(set(top_i8[bi].tolist()) & set(ref_topk[bi].tolist())) / float(k) for bi in range(batch)]
    p50_i8, p95_i8 = _p50_p95(lat_i8)
    fighters["int8_prefilter_exact_rescore"] = {
        "payloadBytes": int(x_i8.nbytes + scale.nbytes + x.nbytes),
        "compressedFilterBytes": int(x_i8.nbytes + scale.nbytes),
        "exactRescoreBytes": int(x.nbytes),
        "p50Ms": p50_i8,
        "p95Ms": p95_i8,
        "peakRamBytes": int(peak_i8),
        "recallAt10": round(float(np.mean(recalls_i8)), 4),
        "exactTop10Parity": bool(np.array_equal(top_i8, ref_topk)),
    }

    # 4. Binary 1-bit sign-hash Hamming pre-filter (K0=128) + exact FP32 rescore
    x_bits = np.packbits((x >= 0).astype(np.uint8), axis=1)
    q_bits = np.packbits((q >= 0).astype(np.uint8), axis=1)
    k0_bin = min(max(k0 * 2, 128), n)
    lat_bin: list[float] = []
    tracemalloc.start()
    for _ in range(trials):
        t0 = time.perf_counter()
        top_bin = np.empty((batch, k), dtype=np.int64)
        for bi in range(batch):
            xor = np.bitwise_xor(x_bits, q_bits[bi])
            # Fast popcount via lookup table
            hamming = np.unpackbits(xor, axis=1).sum(axis=1)
            c = np.argpartition(hamming, min(k0_bin, n - 1))[:k0_bin]
            exact_sub = q[bi] @ x[c].T
            order = np.lexsort((c, -exact_sub))[:k]
            top_bin[bi] = c[order]
        lat_bin.append((time.perf_counter() - t0) * 1000.0)
    _, peak_bin = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    recalls_bin = [len(set(top_bin[bi].tolist()) & set(ref_topk[bi].tolist())) / float(k) for bi in range(batch)]
    p50_b, p95_b = _p50_p95(lat_bin)
    fighters["binary_hamming_prefilter_exact_rescore"] = {
        "payloadBytes": int(x_bits.nbytes + x.nbytes),
        "compressedFilterBytes": int(x_bits.nbytes),
        "exactRescoreBytes": int(x.nbytes),
        "p50Ms": p50_b,
        "p95Ms": p95_b,
        "peakRamBytes": int(peak_bin),
        "recallAt10": round(float(np.mean(recalls_bin)), 4),
        "exactTop10Parity": bool(np.array_equal(top_bin, ref_topk)),
    }

    return {"candidates": n, "batch": batch, "dim": dim, "seed": 0xA71A5 + n + batch,
            "matrixSha256": matrix_digest, "querySha256": query_digest,
            "candidateOrdinalSequenceSha256": ordinal_digest, "fighters": fighters}


def main() -> None:
    runs = []
    for n in (1024, 8192, 32768):
        for batch in (1, 8, 32):
            runs.append(_bench_one(n=n, dim=768, batch=batch))

    report = {
        "schema": "atlas.cpu-numerical-tournament.v1",
        "status": "CPU_REFERENCE_MEASURED_SYNTHETIC_INPUTS",
        "environment": {
            "platform": platform.platform(), "python": sys.version.split()[0], "numpy": np.__version__,
            "blasThreadCountEnv": {key: os.environ.get(key) for key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS")},
            "gitHead": subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip(),
        },
        "coverage": ["numpy_fp32_gemm", "scalar_fp32_dot_bounded", "int8_prefilter_exact_rescore", "binary_hamming_prefilter_exact_rescore"],
        "limitations": ["synthetic isotropic inputs, not qualified EG2", "AVX and TurboVec not measured", "peakRamBytes uses tracemalloc and excludes native NumPy allocations"],
        "canonicalAuthority": False,
        "writesPerformed": False,
        "runs": runs,
    }
    raw = json.dumps(report, indent=2).encode("utf-8")
    report["receiptSha256"] = hashlib.sha256(raw).hexdigest()
    generation = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    out_path = ROOT / ".tmp" / "atlas" / f"cpu-numerical-tournament-{generation}.json"
    if out_path.exists():
        raise FileExistsError(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "receiptSha256": report["receiptSha256"], "outPath": str(out_path)}, indent=2))


if __name__ == "__main__":
    main()

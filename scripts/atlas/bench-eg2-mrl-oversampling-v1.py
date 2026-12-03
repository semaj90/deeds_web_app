"""Real EG2 MRL oversampling + exact 768D rescoring tournament (WSL2 CPU).

Uses the exact frozen 6,524 x 768 FP32 matrix (matrixSha256: 94179fbb...) and
identical 256 evenly-spaced deterministic queries (self-excluded).
Measures Coverage@K0 (K0 in 10, 50, 100, 256, 512) and final Recall@10/50
after exact 768D rescoring. Zero DB writes, zero GPU allocation.
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01"
EXPECTED_MATRIX_SHA256 = "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311"
N_QUERIES = 256
BUDGETS = (10, 50, 100, 256, 512)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def _topk_self_excluded(scores: np.ndarray, q_ord: np.ndarray, k: int) -> np.ndarray:
    b, n = scores.shape
    out = np.empty((b, k), dtype=np.uint32)
    ids = np.arange(n, dtype=np.uint32)
    for i in range(b):
        row = scores[i].copy()
        row[q_ord[i]] = -np.inf
        order = np.lexsort((ids, -row))[:k]
        out[i] = order.astype(np.uint32)
    return out


def main() -> None:
    x768_path = SRC / "eg2-768-document.npy"
    actual_sha = _sha256_file(x768_path)
    if actual_sha != EXPECTED_MATRIX_SHA256:
        raise RuntimeError(f"EG2_MATRIX_SHA256_MISMATCH:{actual_sha}")

    x768 = np.asarray(np.load(x768_path, mmap_mode="r"), dtype=np.float32)
    n = x768.shape[0]
    q_ord = np.linspace(0, n - 1, N_QUERIES, dtype=np.int64)
    q768 = np.asarray(x768[q_ord], dtype=np.float32)

    t_ref0 = time.perf_counter()
    ref_scores = q768 @ x768.T
    ref_top50 = _topk_self_excluded(ref_scores, q_ord, 50)
    ref_top10 = ref_top50[:, :10]
    ref_ms = round((time.perf_counter() - t_ref0) * 1000.0, 2)

    dimensions_report: dict[str, Any] = {}
    max_k0 = max(BUDGETS)

    for dim in (128, 256, 512):
        mpath = SRC / f"eg2-mrl-{dim}-normalized.npy"
        xm = np.asarray(np.load(mpath, mmap_mode="r"), dtype=np.float32)
        qm = np.asarray(xm[q_ord], dtype=np.float32)

        t0 = time.perf_counter()
        m_scores = qm @ xm.T
        cand_max = _topk_self_excluded(m_scores, q_ord, max_k0)
        stage1_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        budgets_out: dict[str, Any] = {}
        for k0 in BUDGETS:
            t_r0 = time.perf_counter()
            cov10_list = []
            rec10_list = []
            rec50_list = []
            for i in range(N_QUERIES):
                cands = cand_max[i, :k0]
                ref10_set = set(ref_top10[i].tolist())
                cov10_list.append(len(set(cands.tolist()) & ref10_set) / 10.0)

                sub_scores = q768[i] @ x768[cands].T
                order = np.lexsort((cands, -sub_scores))
                rescored = cands[order]
                rec10_list.append(len(set(rescored[:10].tolist()) & ref10_set) / 10.0)
                if k0 >= 50:
                    rec50_list.append(len(set(rescored[:50].tolist()) & set(ref_top50[i].tolist())) / 50.0)
            rescore_ms = round((time.perf_counter() - t_r0) * 1000.0, 2)

            budgets_out[str(k0)] = {
                "coverageAtK0OfTop10": round(float(np.mean(cov10_list)), 4),
                "rescoredRecallAt10": round(float(np.mean(rec10_list)), 4),
                "rescoredRecallAt50": round(float(np.mean(rec50_list)), 4) if rec50_list else None,
                "rescoreMs256Queries": rescore_ms,
            }

        dimensions_report[str(dim)] = {
            "mrlMatrixSha256": _sha256_file(mpath),
            "mrlPayloadBytes": int(xm.nbytes),
            "combinedWith768Fp32Bytes": int(xm.nbytes + x768.nbytes),
            "stage1SearchMs256Queries": stage1_ms,
            "budgets": budgets_out,
        }

    receipt = {
        "schema": "atlas.eg2-mrl-oversampling.v1",
        "status": "CPU_PROVEN",
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "candidates": int(n),
        "queries": N_QUERIES,
        "matrixSha256": actual_sha,
        "fp32ReferenceBytes": int(x768.nbytes),
        "fp32ReferenceMs256Queries": ref_ms,
        "dimensions": dimensions_report,
    }
    receipt["receiptSha256"] = hashlib.sha256(json.dumps(receipt, sort_keys=True).encode("utf-8")).hexdigest()
    out_path = ROOT / ".tmp" / "atlas" / "eg2-mrl-oversampling-v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps({"status": receipt["status"], "receiptSha256": receipt["receiptSha256"], "outPath": str(out_path)}, indent=2))


if __name__ == "__main__":
    main()

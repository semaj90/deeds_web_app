#!/usr/bin/env python3
"""Bounded, read-only CPU retrieval comparison on the frozen Pass 6 EG2 cohort.

Compares exact FP32 cosine with FP16-storage and sign-bit Hamming prefilters.
Approximate lanes use an oversampled shortlist followed by exact FP32 rescore.
Every run writes to a new timestamped scratch directory; no canonical stores are
opened and no GPU libraries are imported.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
try:
    import resource
except ImportError:  # Windows does not ship the Unix resource module
    resource = None  # type: ignore[assignment]
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01"
CROSSWALK_DIR = ROOT / ".tmp/atlas/pass8-ordinal-crosswalk-2026-12-02"
PRIOR = ROOT / ".tmp/atlas/pass8-eg2-cpu-reference-2026-12-02/cpu-exact-mrl-reference-receipt.json"
N_QUERIES = 256
TOP_K = 50
SHORTLIST = 200
EXPECTED = {
    "matrix": "94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311",
    "observation_ids": "a17062ae7b07df950ade21ee9a607b0d3eaf7d70b994d074dd65d16f2ce8fc26",
    "crosswalk": "2ca11a74565d985c90c64a250d2feeaa233248457db1f51459250d2d709ba52f",
}


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def sha_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def stable_topk(scores: np.ndarray, ordinals: np.ndarray, k: int) -> np.ndarray:
    return ordinals[np.lexsort((ordinals, -scores))[:k]]


def percentile(values: list[float], p: float) -> float:
    return float(np.percentile(np.asarray(values, dtype=np.float64), p))


def metrics(ids: np.ndarray, reference: np.ndarray) -> dict[str, float]:
    r10 = [len(set(ids[i, :10].tolist()) & set(reference[i, :10].tolist())) / 10 for i in range(len(ids))]
    overlap50 = [len(set(ids[i].tolist()) & set(reference[i].tolist())) / TOP_K for i in range(len(ids))]
    return {
        "recallAt10VsFp32": round(float(np.mean(r10)), 6),
        "top50SetOverlapVsFp32": round(float(np.mean(overlap50)), 6),
        "top1AgreementVsFp32": round(float(np.mean(ids[:, 0] == reference[:, 0])), 6),
    }


def shortlist_coverage(shortlists: np.ndarray, reference: np.ndarray) -> dict[str, float]:
    recall10 = [len(set(reference[i, :10].tolist()) & set(shortlists[i].tolist())) / 10 for i in range(len(reference))]
    coverage50 = [len(set(reference[i].tolist()) & set(shortlists[i].tolist())) / TOP_K for i in range(len(reference))]
    return {"referenceTop10Coverage": round(float(np.mean(recall10)), 6), "referenceTop50Coverage": round(float(np.mean(coverage50)), 6)}


def run_queries(vectors: np.ndarray, queries: np.ndarray, query_ordinals: np.ndarray, k: int) -> tuple[np.ndarray, list[float]]:
    candidate_ordinals = np.arange(vectors.shape[0], dtype=np.uint32)
    # Separate cold representation preparation from steady-state query timing.
    for i in range(min(3, len(queries))):
        warm_scores = vectors @ queries[i]
        warm_scores[int(query_ordinals[i])] = -np.inf
        stable_topk(warm_scores, candidate_ordinals, k)
    out = np.empty((len(queries), k), dtype=np.uint32)
    latencies: list[float] = []
    for i, query in enumerate(queries):
        started = time.perf_counter()
        scores = vectors @ query
        scores[int(query_ordinals[i])] = -np.inf
        out[i] = stable_topk(scores, candidate_ordinals, k)
        latencies.append((time.perf_counter() - started) * 1000)
    return out, latencies


def exact_rescore(x: np.ndarray, queries: np.ndarray, query_ordinals: np.ndarray, shortlist_ids: np.ndarray) -> tuple[np.ndarray, list[float]]:
    out = np.empty((len(queries), TOP_K), dtype=np.uint32)
    latencies: list[float] = []
    for i, q in enumerate(queries):
        started = time.perf_counter()
        ids = shortlist_ids[i]
        scores = x[ids] @ q
        keep = ids != int(query_ordinals[i])
        ids, scores = ids[keep], scores[keep]
        out[i] = stable_topk(scores, ids, TOP_K)
        latencies.append((time.perf_counter() - started) * 1000)
    return out, latencies


def combined_latency(prefilter: list[float], rescore: list[float]) -> dict[str, float]:
    total = np.asarray(prefilter, dtype=np.float64) + np.asarray(rescore, dtype=np.float64)
    return {"p50": round(float(np.percentile(total, 50)), 4), "p95": round(float(np.percentile(total, 95)), 4)}


def eligible_topk(scores: np.ndarray, mask: bytes, row_count: int, excluded: int, k: int) -> np.ndarray:
    """Select only LSB0 eligible ordinals, including when fewer than k remain."""
    from atlas_graph_runtime.packed_feature_block_v1 import assert_unused_tail_bits_zero_v1

    if scores.shape != (row_count,) or not 0 <= excluded < row_count or k < 1:
        raise ValueError("filtered_query_shape_or_bounds_invalid")
    assert_unused_tail_bits_zero_v1(mask, row_count)
    bits = np.unpackbits(np.frombuffer(mask, dtype=np.uint8), bitorder="little")[:row_count].astype(bool)
    bits[excluded] = False
    ids = np.flatnonzero(bits).astype(np.uint32)
    if not np.isfinite(scores[ids]).all():
        raise ValueError("filtered_query_nonfinite_score")
    return stable_topk(scores[ids], ids, min(k, len(ids)))


def filtered_tournament(x: np.ndarray, queries: np.ndarray, query_ordinals: np.ndarray) -> dict[str, object]:
    """Diagnostic eligibility masks over the frozen ordinal order; no admission claims."""
    from atlas_graph_runtime.packed_feature_block_v1 import pack_bits_lsb0_v1

    n = len(x)
    # Deterministic synthetic filter exercises sparse eligibility and retired rows.
    # Real workspace/lifecycle masks require a separately admitted snapshot.
    ordinals = np.arange(n)
    eligible = (ordinals % 3 == 0) & (ordinals % 11 != 0)
    mask = pack_bits_lsb0_v1(eligible.tolist())
    packed = np.packbits(x >= 0, axis=1, bitorder="little")
    recalls: dict[int, list[float]] = {5: [], 10: [], 50: []}
    latency: list[float] = []
    forbidden = 0
    for q, ordinal in zip(queries, query_ordinals, strict=True):
        exact = eligible_topk(x @ q, mask, n, int(ordinal), TOP_K)
        start = time.perf_counter()
        qbits = np.packbits(q >= 0, bitorder="little")
        distances = np.unpackbits(packed ^ qbits, axis=1, bitorder="little").sum(axis=1)
        shortlist = eligible_topk(-distances.astype(np.float32), mask, n, int(ordinal), SHORTLIST)
        scores = x[shortlist] @ q
        result = stable_topk(scores, shortlist, min(TOP_K, len(shortlist)))
        latency.append((time.perf_counter() - start) * 1000)
        forbidden += sum(not eligible[int(i)] or int(i) == int(ordinal) for i in result)
        for k in recalls:
            denominator = min(k, len(exact))
            if denominator:
                recalls[k].append(len(set(result[:k]) & set(exact[:k])) / denominator)
    if forbidden:
        raise RuntimeError("filtered_retrieval_returned_forbidden_ordinal")
    return {
        "policy": "synthetic ordinal % 3 == 0 and % 11 != 0; self excluded",
        "maskSha256": sha_bytes(mask),
        "eligibleRows": int(eligible.sum()),
        "queries": len(queries),
        "forbiddenResults": forbidden,
        "recallVsFilteredFp32": {str(k): round(float(np.mean(v)), 6) if v else None for k, v in recalls.items()},
        "hammingPrefilterAndFp32RescoreMs": {"p50": round(percentile(latency, 50), 4), "p95": round(percentile(latency, 95), 4)},
        "authority": "PROPOSAL_ONLY",
    }


def mrl_tournament(x: np.ndarray, query_ordinals: np.ndarray, reference: np.ndarray) -> list[dict[str, object]]:
    """Evaluate normalized EG2 prefixes against the same full-dimensional oracle."""
    results = []
    for dim in (512, 256, 128):
        started = time.perf_counter()
        prefix = np.array(x[:, :dim], dtype=np.float32, order="C", copy=True)
        norms = np.linalg.norm(prefix, axis=1, keepdims=True)
        if not np.isfinite(norms).all() or np.any(norms <= 1e-12):
            raise ValueError(f"mrl_{dim}_invalid_prefix_norm")
        prefix /= norms
        projection_ms = (time.perf_counter() - started) * 1000
        ids, latency = run_queries(prefix, prefix[query_ordinals], query_ordinals, TOP_K)
        results.append({
            "dimension": dim,
            "transform": "float32 prefix then row L2 normalize",
            "projectionSha256F32LE": sha_bytes(prefix.astype("<f4", copy=False).tobytes()),
            "payloadBytes": int(prefix.nbytes),
            "projectionMs": round(projection_ms, 4),
            "latencyMs": {"p50": round(percentile(latency, 50), 4), "p95": round(percentile(latency, 95), 4)},
            "authority": "PROPOSAL_ONLY",
            **metrics(ids, reference),
        })
    return results


def main() -> None:
    sys.path.insert(0, str(ROOT / "python"))
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", help="New run-scoped output directory, relative to repo root or absolute")
    parser.add_argument("--threads", type=int, default=int(os.environ.get("OPENBLAS_NUM_THREADS", "1")))
    args = parser.parse_args()
    if args.threads < 1:
        raise SystemExit("threads_must_be_positive")

    matrix_path = SRC / "eg2-768-document.npy"
    ids_path = SRC / "observation-ids.json"
    crosswalk_path = CROSSWALK_DIR / "ordinal-crosswalk.jsonl"
    paths = {"matrix": matrix_path, "observation_ids": ids_path, "crosswalk": crosswalk_path}
    actual = {name: digest(path) for name, path in paths.items()}
    if actual != EXPECTED:
        raise RuntimeError(f"frozen_input_digest_mismatch:{actual}")
    prior = json.loads(PRIOR.read_text(encoding="utf-8"))
    if prior.get("matrixSha256") != actual["matrix"] or prior.get("sourceOrdinalCrosswalkSha256") != actual["crosswalk"]:
        raise RuntimeError("prior_reference_does_not_bind_frozen_inputs")

    x = np.asarray(np.load(matrix_path, mmap_mode="r"), dtype=np.float32)
    observation_ids = json.loads(ids_path.read_text(encoding="utf-8"))
    rows = [json.loads(line) for line in crosswalk_path.read_text(encoding="utf-8").splitlines() if line]
    if x.shape != (6524, 768) or len(observation_ids) != len(x) or len(rows) != len(x):
        raise RuntimeError("frozen_population_shape_or_count_mismatch")
    if not np.isfinite(x).all() or float(np.max(np.abs(np.linalg.norm(x, axis=1) - 1.0))) > 2e-6:
        raise RuntimeError("matrix_finite_or_unit_norm_check_failed")
    for i, row in enumerate(rows):
        if row.get("eg2_row") != i or row.get("candidate_ordinal") != i or row.get("observationId") != observation_ids[i]:
            raise RuntimeError(f"ordinal_crosswalk_misaligned:{i}")

    query_ordinals = np.linspace(0, len(x) - 1, N_QUERIES, dtype=np.int64)
    queries = x[query_ordinals]
    ref_ids = np.empty((N_QUERIES, TOP_K), dtype=np.uint32)
    ref_latencies: list[float] = []
    all_ordinals = np.arange(len(x), dtype=np.uint32)
    stored_ids = np.load(SRC / "eg2-768-knn50-ids.npy", mmap_mode="r")
    stored_scores = np.load(SRC / "eg2-768-knn50-scores.npy", mmap_mode="r")
    for i, (ordinal, q) in enumerate(zip(query_ordinals, queries, strict=True)):
        if i < 3:
            warm_scores = x @ q
            warm_scores[int(ordinal)] = -np.inf
            stable_topk(warm_scores, all_ordinals, TOP_K)
        started = time.perf_counter()
        scores = x @ q
        scores[int(ordinal)] = -np.inf
        ref_ids[i] = stable_topk(scores, all_ordinals, TOP_K)
        ref_latencies.append((time.perf_counter() - started) * 1000)
        baseline = np.asarray(stored_ids[int(ordinal)])
        if set(ref_ids[i].tolist()) != set(baseline.tolist()) or not np.allclose(scores[baseline], stored_scores[int(ordinal)], rtol=0, atol=2e-6):
            raise RuntimeError(f"stored_fp32_reference_mismatch:{int(ordinal)}")

    rows_out: list[dict[str, object]] = []
    rows_out.append({
        "method": "numpy_fp32_exact",
        "authority": "PROPOSAL_ONLY",
        "payloadBytes": int(x.nbytes),
        "exactRescoreBytes": 0,
        "residentVectorBytes": int(x.nbytes),
        "latencyMs": {"p50": round(percentile(ref_latencies, 50), 4), "p95": round(percentile(ref_latencies, 95), 4)},
        **metrics(ref_ids, ref_ids),
    })

    # FP16 is storage-only: decode to FP32 for scoring, then rescore the top-200
    # against the original FP32 buffer. Decode is measured separately from warm queries.
    start = time.perf_counter()
    fp16 = x.astype(np.float16)
    fp16_encode_ms = (time.perf_counter() - start) * 1000
    start = time.perf_counter()
    fp16_decoded = fp16.astype(np.float32)
    fp16_norms = np.linalg.norm(fp16_decoded, axis=1, keepdims=True)
    fp16_decoded /= fp16_norms
    fp16_decode_ms = (time.perf_counter() - start) * 1000
    fp16_shortlist, fp16_lat = run_queries(fp16_decoded, queries, query_ordinals, SHORTLIST)
    fp16_result, fp16_rescore_lat = exact_rescore(x, queries, query_ordinals, fp16_shortlist)
    rows_out.append({
        "method": "fp16_storage_prefilter_top200_fp32_rescore",
        "authority": "PROPOSAL_ONLY",
        "payloadBytes": int(fp16.nbytes),
        "encodeMs": round(fp16_encode_ms, 4),
        "decodeNormalizeMs": round(fp16_decode_ms, 4),
        "exactRescoreBytes": int(x.nbytes),
        "residentVectorBytes": int(fp16.nbytes + x.nbytes + fp16_decoded.nbytes),
        "shortlist": SHORTLIST,
        "latencyMs": {
            "prefilterWarmP50": round(percentile(fp16_lat, 50), 4),
            "prefilterWarmP95": round(percentile(fp16_lat, 95), 4),
            "exactRescoreP50": round(percentile(fp16_rescore_lat, 50), 4),
            "exactRescoreP95": round(percentile(fp16_rescore_lat, 95), 4),
            "combinedWarmP50": combined_latency(fp16_lat, fp16_rescore_lat)["p50"],
            "combinedWarmP95": combined_latency(fp16_lat, fp16_rescore_lat)["p95"],
        },
        "prefilterCoverage": shortlist_coverage(fp16_shortlist, ref_ids),
        **metrics(fp16_result, ref_ids),
    })

    # Lossless accounting includes one FP32 scale per row. This is an approximate
    # shortlist only; the final Top-50 always comes from the original FP32 vectors.
    row_scale = np.max(np.abs(x), axis=1).astype(np.float32) / 127.0
    row_scale[row_scale == 0] = 1.0
    start = time.perf_counter()
    int8 = np.clip(np.rint(x / row_scale[:, None]), -127, 127).astype(np.int8)
    int8_encode_ms = (time.perf_counter() - start) * 1000
    start = time.perf_counter()
    int8_decoded = int8.astype(np.float32) * row_scale[:, None]
    int8_decoded /= np.linalg.norm(int8_decoded, axis=1, keepdims=True)
    int8_decode_ms = (time.perf_counter() - start) * 1000
    int8_shortlist, int8_lat = run_queries(int8_decoded, queries, query_ordinals, SHORTLIST)
    int8_result, int8_rescore_lat = exact_rescore(x, queries, query_ordinals, int8_shortlist)
    rows_out.append({
        "method": "int8_rowwise_prefilter_top200_fp32_rescore",
        "authority": "PROPOSAL_ONLY",
        "payloadBytes": int(int8.nbytes + row_scale.nbytes),
        "encodeMs": round(int8_encode_ms, 4),
        "decodeNormalizeMs": round(int8_decode_ms, 4),
        "exactRescoreBytes": int(x.nbytes),
        "residentVectorBytes": int(int8.nbytes + row_scale.nbytes + x.nbytes + int8_decoded.nbytes),
        "shortlist": SHORTLIST,
        "latencyMs": {
            "prefilterWarmP50": round(percentile(int8_lat, 50), 4),
            "prefilterWarmP95": round(percentile(int8_lat, 95), 4),
            "exactRescoreP50": round(percentile(int8_rescore_lat, 50), 4),
            "exactRescoreP95": round(percentile(int8_rescore_lat, 95), 4),
            "combinedWarmP50": combined_latency(int8_lat, int8_rescore_lat)["p50"],
            "combinedWarmP95": combined_latency(int8_lat, int8_rescore_lat)["p95"],
        },
        "prefilterCoverage": shortlist_coverage(int8_shortlist, ref_ids),
        **metrics(int8_result, ref_ids),
    })

    packed = np.packbits((x >= 0).astype(np.uint8), axis=1, bitorder="little")
    for i in range(min(3, len(queries))):
        qpacked = np.packbits((queries[i] >= 0).astype(np.uint8), bitorder="little")
        np.unpackbits(np.bitwise_xor(packed, qpacked), axis=1, bitorder="little").sum(axis=1)
    hamming_shortlist = np.empty((N_QUERIES, SHORTLIST), dtype=np.uint32)
    hamming_lat: list[float] = []
    for i, q in enumerate(queries):
        start = time.perf_counter()
        qpacked = np.packbits((q >= 0).astype(np.uint8), bitorder="little")
        distance = np.unpackbits(np.bitwise_xor(packed, qpacked), axis=1, bitorder="little").sum(axis=1)
        distance[int(query_ordinals[i])] = np.iinfo(np.uint16).max
        hamming_shortlist[i] = np.lexsort((all_ordinals, distance))[:SHORTLIST]
        hamming_lat.append((time.perf_counter() - start) * 1000)
    hamming_result, hamming_rescore_lat = exact_rescore(x, queries, query_ordinals, hamming_shortlist)
    rows_out.append({
        "method": "sign_hamming_prefilter_top200_fp32_rescore",
        "authority": "PROPOSAL_ONLY",
        "payloadBytes": int(packed.nbytes),
        "exactRescoreBytes": int(x.nbytes),
        "residentVectorBytes": int(packed.nbytes + x.nbytes),
        "shortlist": SHORTLIST,
        "latencyMs": {
            "prefilterWarmP50": round(percentile(hamming_lat, 50), 4),
            "prefilterWarmP95": round(percentile(hamming_lat, 95), 4),
            "exactRescoreP50": round(percentile(hamming_rescore_lat, 50), 4),
            "exactRescoreP95": round(percentile(hamming_rescore_lat, 95), 4),
            "combinedWarmP50": combined_latency(hamming_lat, hamming_rescore_lat)["p50"],
            "combinedWarmP95": combined_latency(hamming_lat, hamming_rescore_lat)["p95"],
        },
        "prefilterCoverage": shortlist_coverage(hamming_shortlist, ref_ids),
        **metrics(hamming_result, ref_ids),
    })

    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    out = Path(args.output_dir) if args.output_dir else ROOT / f".tmp/atlas/eg2-cpu-representation-tournament-{run_id}"
    if not out.is_absolute():
        out = ROOT / out
    out.mkdir(parents=True, exist_ok=False)
    output_names = ("fp32_exact_top50_ids.npy", "fp16_rescored_top50_ids.npy", "int8_rescored_top50_ids.npy", "hamming_rescored_top50_ids.npy")
    output_matrices = (ref_ids, fp16_result, int8_result, hamming_result)
    for name, matrix in zip(output_names, output_matrices, strict=True):
        np.save(out / name, matrix, allow_pickle=False)

    receipt = {
        "schema": "atlas.eg2-cpu-representation-tournament.v1",
        "runId": run_id,
        "status": "CPU_PROVEN_FOR_FROZEN_EXPERIMENTAL_COHORT",
        "authority": "PROPOSAL_ONLY",
        "canonicalWrites": 0,
        "gpuUsed": False,
        "python": sys.version,
        "platform": platform.platform(),
        "numpy": np.__version__,
        "blasThreadsRequested": args.threads,
        "blasThreadsEnvironment": os.environ.get("OPENBLAS_NUM_THREADS"),
        "logicalCpuCount": os.cpu_count(),
        "cpuModel": next((line.split(":", 1)[1].strip() for line in Path("/proc/cpuinfo").read_text().splitlines() if line.startswith("model name")), None) if Path("/proc/cpuinfo").exists() else (platform.processor() or None),
        "processPeakRssBytes": int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024) if resource is not None else None,
        "rows": int(x.shape[0]),
        "dimensions": int(x.shape[1]),
        "queries": N_QUERIES,
        "topK": TOP_K,
        "queryOrdinalsPolicy": "linspace over frozen EG2 row order; self excluded",
        "shortlist": SHORTLIST,
        "inputDigests": actual,
        "inputRowsSha256": sha_bytes(("\n".join(row["observationId"] for row in rows) + "\n").encode()),
        "storedReferenceVerification": {"queries": N_QUERIES, "setAndScoresMatch": True, "tieOrderMayDiffer": True},
        "results": rows_out,
        "filteredRetrieval": filtered_tournament(x, queries, query_ordinals),
        "mrlRetrieval": mrl_tournament(x, query_ordinals, ref_ids),
        "outputArtifacts": {name: {"sha256": digest(out / name), "bytes": (out / name).stat().st_size} for name in output_names},
        "limitations": [
            "The crosswalk contains experimental observation and ordinal identities, not admitted canonical source/task authority.",
            "FP16 and INT8 lanes measure storage prefilters with NumPy FP32 decode/scoring and FP32 exact rescore; they are not GPU kernels or native low-precision instructions.",
            "Sign-bit Hamming is a simple binary challenger, not Turbo8 or TurboVec.",
            "Recall is agreement with the 768D exact FP32 reference, not judged relevance.",
            "Process peak RSS is reported from getrusage; whole-system cache effects and end-to-end service latency are not measured.",
        ],
    }
    receipt_path = out / "receipt.json"
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    receipt["receiptSha256"] = digest(receipt_path)
    receipt_path.with_suffix(".json.sha256").write_text(receipt["receiptSha256"] + "  receipt.json\n", encoding="ascii")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()

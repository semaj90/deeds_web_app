"""Experimental EG2 exact-cosine scorer using the existing cuTile/SIMT lane.

The output is proposal-only and keyed by the supplied experimental ordinals.
This module does not create a GPU lease: callers must obtain the lease through
the existing shared residency owner and pass its validated descriptor. The
current descriptor contract is a budget decision, not proof of live ownership;
do not execute until the lifecycle owner supplies an active, fenced lease.
"""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

try:
    import numpy as np
except ModuleNotFoundError as exc:  # pragma: no cover - environment dependent
    np = None  # type: ignore[assignment]
    _NUMPY_IMPORT_ERROR = f"{exc.name}: {exc}"
else:
    _NUMPY_IMPORT_ERROR = None

try:
    import cuda.tile as ct
    import torch
except ModuleNotFoundError as exc:  # pragma: no cover - environment dependent
    ct = None  # type: ignore[assignment]
    torch = None  # type: ignore[assignment]
    _CUDA_IMPORT_ERROR = f"{exc.name}: {exc}"
else:
    _CUDA_IMPORT_ERROR = None


TILE_ROWS = 16
TILE_DIMS = 128
ALLOWED_DIMS = (128, 256, 512, 768)

if ct is not None:
    ConstInt = ct.Constant[int]

    @ct.kernel
    def _cosine_score_kernel(vectors, queries, scores, rows: ConstInt, dims: ConstInt):
        """One program scores one query against one 16-row candidate tile."""
        candidate_tile = ct.bid(0)
        query_index = ct.bid(1)
        row_start = candidate_tile * TILE_ROWS
        score_tile = ct.full((TILE_ROWS,), 0.0, dtype=ct.float32)
        feature_tiles = ct.num_tiles(vectors, axis=1, shape=(TILE_ROWS, TILE_DIMS))
        for feature_tile in range(feature_tiles):
            feature_start = feature_tile * TILE_DIMS
            candidate = ct.load(
                vectors,
                index=(row_start, feature_start),
                shape=(TILE_ROWS, TILE_DIMS),
                padding_mode=ct.PaddingMode.ZERO,
            )
            query = ct.load(
                queries,
                index=(query_index, feature_start),
                shape=(1, TILE_DIMS),
                padding_mode=ct.PaddingMode.ZERO,
            )
            score_tile = score_tile + ct.sum(candidate * query, axis=1)
        ct.store(
            scores,
            index=(query_index * rows + row_start,),
            tile=score_tile,
        )


def validate_experimental_lease_v1(lease: Mapping[str, Any] | None, *, required_bytes: int) -> dict[str, Any]:
    """Validate the shared lease descriptor shape for the cuTile experiment.

    This is deliberately not an issuer or freshness check. The caller must
    obtain the descriptor from the existing lifecycle owner; the current shared
    contract does not encode expiry, GPU identity, or a verifiable signature.
    """
    if lease is None:
        raise ValueError("GPU_RESIDENCY_LEASE_REQUIRED")
    if lease.get("schema") != "atlas.gpu-execution-lease.v1":
        raise ValueError("GPU_RESIDENCY_LEASE_SCHEMA_INVALID")
    if lease.get("executor") != "cutile":
        raise ValueError("GPU_RESIDENCY_EXECUTOR_MISMATCH")
    if lease.get("admission") != "ALLOW":
        raise ValueError("GPU_RESIDENCY_LEASE_NOT_ADMITTED")
    if lease.get("canonicalAuthority") is not False or lease.get("writesPerformed") is not False:
        raise ValueError("GPU_RESIDENCY_LEASE_AUTHORITY_INVALID")
    if not isinstance(lease.get("leaseId"), str) or not lease["leaseId"].strip():
        raise ValueError("GPU_RESIDENCY_LEASE_IDENTITY_UNQUALIFIED")
    if not isinstance(lease.get("leaseEpoch"), int) or lease["leaseEpoch"] < 1:
        raise ValueError("GPU_RESIDENCY_LEASE_EPOCH_INVALID")
    if not isinstance(lease.get("budgetRevision"), str) or not lease["budgetRevision"].strip():
        raise ValueError("GPU_RESIDENCY_BUDGET_REVISION_UNQUALIFIED")
    requested = lease.get("requestedBytes")
    available = lease.get("availableBytes")
    reserved = lease.get("activeReservedBytes")
    if not all(isinstance(value, int) and value >= 0 for value in (requested, available, reserved)):
        raise ValueError("GPU_RESIDENCY_LEASE_BUDGET_FIELDS_INVALID")
    if requested < required_bytes or requested > max(0, available - reserved):
        raise ValueError("GPU_RESIDENCY_BUDGET_EXCEEDED")
    return dict(lease)


def stable_topk_v1(scores: Any, ordinals: Any, k: int) -> tuple[Any, Any]:
    """Return descending-score Top-K with ordinal as a deterministic tie-break."""
    if _NUMPY_IMPORT_ERROR is not None:
        raise RuntimeError("NUMPY_REQUIRED") from ModuleNotFoundError(_NUMPY_IMPORT_ERROR)
    raw_ids = np.asarray(ordinals)
    if raw_ids.dtype.kind not in {"u", "i"} or np.any(raw_ids < 0) or np.any(raw_ids > np.iinfo(np.uint32).max):
        raise ValueError("TOPK_ORDINAL_VALUE_INVALID")
    values = np.asarray(scores, dtype=np.float32)
    ids = raw_ids.astype(np.uint32, copy=False)
    if values.ndim != 1 or ids.ndim != 1 or values.shape != ids.shape:
        raise ValueError("TOPK_SCORE_ORDINAL_SHAPE_INVALID")
    if not 1 <= k <= len(values) or len(np.unique(ids)) != len(ids):
        raise ValueError("TOPK_SIZE_OR_ORDINALS_INVALID")
    if not np.isfinite(values).all():
        raise ValueError("TOPK_NONFINITE_SCORE")
    order = np.lexsort((ids, -values))[:k]
    return ids[order], values[order]


def compare_cpu_gpu_topk_v1(cpu_scores: Any, gpu_scores: Any, ordinals: Any, k: int,
                            *, tie_tolerance: float = 2e-5) -> dict[str, int | float]:
    """Require identical Top-K sets, allowing only numerically tied boundary swaps."""
    if _NUMPY_IMPORT_ERROR is not None:
        raise RuntimeError("NUMPY_REQUIRED") from ModuleNotFoundError(_NUMPY_IMPORT_ERROR)
    cpu = np.asarray(cpu_scores, dtype=np.float32)
    gpu = np.asarray(gpu_scores, dtype=np.float32)
    ids = np.asarray(ordinals)
    if cpu.ndim != 2 or gpu.shape != cpu.shape or ids.ndim != 1 or cpu.shape[1] != len(ids):
        raise ValueError("TOPK_PARITY_SHAPE_INVALID")
    set_matches = 0
    order_matches = 0
    tie_boundary_variances = 0
    for cpu_row, gpu_row in zip(cpu, gpu, strict=True):
        cpu_ids, cpu_top_scores = stable_topk_v1(cpu_row, ids, k)
        gpu_ids, gpu_top_scores = stable_topk_v1(gpu_row, ids, k)
        cpu_set = set(int(value) for value in cpu_ids)
        gpu_set = set(int(value) for value in gpu_ids)
        if cpu_set == gpu_set:
            set_matches += 1
            if np.array_equal(cpu_ids, gpu_ids):
                order_matches += 1
            continue
        cpu_boundary = float(cpu_top_scores[-1])
        gpu_boundary = float(gpu_top_scores[-1])
        swapped_out = np.asarray(sorted(gpu_set - cpu_set), dtype=ids.dtype)
        swapped_in = np.asarray(sorted(cpu_set - gpu_set), dtype=ids.dtype)
        if (len(swapped_out) != len(swapped_in)
                or any(abs(float(cpu_row[np.flatnonzero(ids == value)[0]]) - cpu_boundary) > tie_tolerance
                       or abs(float(gpu_row[np.flatnonzero(ids == value)[0]]) - gpu_boundary) > tie_tolerance
                       for value in np.concatenate((swapped_out, swapped_in)))):
            raise RuntimeError("CUTILE_CPU_TOPK_PARITY_FAILED")
        tie_boundary_variances += 1
    return {
        "queries": int(cpu.shape[0]),
        "exactTopKSetMatches": set_matches,
        "exactTopKOrderMatches": order_matches,
        "tieBoundarySetVariances": tie_boundary_variances,
        "tieTolerance": float(tie_tolerance),
    }


def cutile_cosine_topk_v1(
    vectors: Any,
    query_vectors: Any,
    candidate_ordinals: Any,
    *,
    k: int = 50,
    query_source_ordinals: Any | None = None,
    lease: Mapping[str, Any] | None,
    required_lease_bytes: int,
) -> dict[str, Any]:
    """Score normalized EG2 rows on cuTile, compare with CPU, and return Top-K.

    No persistence is performed. This function requires a caller-provided
    shared lease descriptor and reports that the descriptor's active ownership
    must be verified by its issuing lifecycle owner.
    """
    if _NUMPY_IMPORT_ERROR is not None:
        raise RuntimeError("NUMPY_REQUIRED") from ModuleNotFoundError(_NUMPY_IMPORT_ERROR)
    if _CUDA_IMPORT_ERROR is not None:
        raise RuntimeError("CUTILE_SIMT_UNAVAILABLE") from ModuleNotFoundError(_CUDA_IMPORT_ERROR)
    matrix = np.asarray(vectors, dtype=np.float32)
    queries = np.asarray(query_vectors, dtype=np.float32)
    raw_ordinals = np.asarray(candidate_ordinals)
    if raw_ordinals.dtype.kind not in {"u", "i"} or np.any(raw_ordinals < 0) or np.any(raw_ordinals > np.iinfo(np.uint32).max):
        raise ValueError("EG2_CANDIDATE_ORDINAL_VALUE_INVALID")
    ordinals = raw_ordinals.astype(np.uint32, copy=False)
    if matrix.ndim != 2 or queries.ndim != 2 or matrix.shape[1] != queries.shape[1]:
        raise ValueError("EG2_MATRIX_QUERY_SHAPE_INVALID")
    if matrix.shape[1] not in ALLOWED_DIMS or matrix.shape[0] != len(ordinals) or matrix.shape[0] == 0 or queries.shape[0] == 0:
        raise ValueError("EG2_DIMENSION_OR_ORDINAL_COUNT_INVALID")
    if len(np.unique(ordinals)) != len(ordinals):
        raise ValueError("EG2_CANDIDATE_ORDINALS_NOT_UNIQUE")
    if not np.isfinite(matrix).all() or not np.isfinite(queries).all():
        raise ValueError("EG2_MATRIX_NONFINITE")
    if max(float(np.max(np.abs(np.linalg.norm(matrix, axis=1) - 1.0))),
           float(np.max(np.abs(np.linalg.norm(queries, axis=1) - 1.0)))) > 2e-5:
        raise ValueError("EG2_INPUTS_NOT_L2_NORMALIZED")
    if not 1 <= k < matrix.shape[0]:
        raise ValueError("EG2_TOPK_OUT_OF_RANGE")
    gpu_allocation_bytes = int(matrix.nbytes + queries.nbytes + queries.shape[0] * matrix.shape[0] * np.dtype(np.float32).itemsize)
    if required_lease_bytes < gpu_allocation_bytes:
        raise ValueError("GPU_RESIDENCY_REQUEST_UNDERCOUNTS_CUTILE_BUFFERS")
    admitted_lease = validate_experimental_lease_v1(lease, required_bytes=gpu_allocation_bytes)
    query_rows = None
    if query_source_ordinals is not None:
        raw_query_rows = np.asarray(query_source_ordinals)
        if raw_query_rows.dtype.kind not in {"u", "i"} or np.any(raw_query_rows < 0) or np.any(raw_query_rows > np.iinfo(np.uint32).max):
            raise ValueError("EG2_QUERY_ORDINAL_VALUE_INVALID")
        if raw_query_rows.ndim != 1 or len(raw_query_rows) != len(queries):
            raise ValueError("EG2_QUERY_ORDINAL_COUNT_INVALID")
        row_by_ordinal = {int(ordinal): row for row, ordinal in enumerate(ordinals)}
        try:
            query_rows = np.asarray([row_by_ordinal[int(value)] for value in raw_query_rows], dtype=np.int64)
        except KeyError as exc:
            raise ValueError("EG2_QUERY_ORDINAL_NOT_IN_CANDIDATE_SET") from exc
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA_DEVICE_UNAVAILABLE")
    if tuple(torch.cuda.get_device_capability(0))[0] < 8:
        raise RuntimeError("CUTILE_COMPUTE_CAPABILITY_UNSUPPORTED")

    started = torch.cuda.Event(enable_timing=True)
    ended = torch.cuda.Event(enable_timing=True)
    gpu_vectors = torch.from_numpy(np.ascontiguousarray(matrix)).to("cuda", dtype=torch.float32)
    gpu_queries = torch.from_numpy(np.ascontiguousarray(queries)).to("cuda", dtype=torch.float32)
    gpu_scores = torch.empty((queries.shape[0] * matrix.shape[0],), device="cuda", dtype=torch.float32)
    rows, dims = matrix.shape
    grid = ((rows + TILE_ROWS - 1) // TILE_ROWS, queries.shape[0])
    torch.cuda.synchronize()
    started.record()
    ct.launch(torch.cuda.current_stream(), grid, _cosine_score_kernel,
              (gpu_vectors, gpu_queries, gpu_scores, rows, dims))
    ended.record()
    ended.synchronize()
    gpu_elapsed_ms = float(started.elapsed_time(ended))
    gpu_matrix_scores = gpu_scores.view(queries.shape[0], rows).cpu().numpy()

    cpu_matrix_scores = queries @ matrix.T
    max_absolute_delta = float(np.max(np.abs(gpu_matrix_scores - cpu_matrix_scores)))
    if max_absolute_delta > 2e-5:
        raise RuntimeError(f"CUTILE_CPU_SCORE_PARITY_FAILED:{max_absolute_delta}")

    eligible_scores_cpu = cpu_matrix_scores.copy()
    eligible_scores_gpu = gpu_matrix_scores.copy()
    if query_rows is not None:
        for query_index, source_row in enumerate(query_rows):
            # Cosine for normalized inputs is bounded by [-1, 1], so -2 safely excludes self.
            eligible_scores_cpu[query_index, int(source_row)] = -2.0
            eligible_scores_gpu[query_index, int(source_row)] = -2.0
    parity = compare_cpu_gpu_topk_v1(eligible_scores_cpu, eligible_scores_gpu, ordinals, k)

    top_ids = np.empty((queries.shape[0], k), dtype=np.uint32)
    top_scores = np.empty((queries.shape[0], k), dtype=np.float32)
    for query_index, row_scores in enumerate(eligible_scores_gpu):
        top_ids[query_index], top_scores[query_index] = stable_topk_v1(row_scores, ordinals, k)
    return {
        "schema": "atlas.eg2-cutile-exact-topk.v1",
        "status": "CUTILE_CPU_SCORE_AND_TOPK_PARITY_PROVEN",
        "authority": "PROPOSAL_ONLY",
        "executor": "cutile",
        "leaseId": admitted_lease["leaseId"],
        "leaseActiveOwnershipVerified": False,
        "rows": int(rows),
        "dimensions": int(dims),
        "queries": int(queries.shape[0]),
        "topK": int(k),
        "gpuAllocationBytes": gpu_allocation_bytes,
        "maxAbsoluteScoreDelta": max_absolute_delta,
        "topKParity": parity,
        "cutileKernelMs": gpu_elapsed_ms,
        "candidateOrdinals": top_ids,
        "scores": top_scores,
        "canonicalWrites": 0,
    }

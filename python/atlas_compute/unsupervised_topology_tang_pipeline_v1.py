"""Unsupervised KMeans / E-means -> 20x20 SOM -> 4D topology -> radix-keyed Tang SVD helper.

Reuses `train_deterministic_som` (som.py) and `recommend_sparse_features_tang_ls_v1`
(sparse_feature_svd_recommender_v1.py). Proposal-only; canonical_authority=False, writes_performed=False.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import hashlib
import json
from pathlib import Path
from typing import Any, Mapping, Sequence

import numpy as np

from .radix_sort_cpp_helper_v1 import radix_sort_som_candidates_cpp_or_fallback
from .som import train_deterministic_som
from .sparse_feature_svd_recommender_v1 import (
    SparseFeatureSvdReceipt,
    recommend_sparse_features_tang_ls_v1,
    validate_sparse_feature_snapshot,
)

MUTATION_PRIORITY = {
    "READ_ONLY": 0,
    "CODE_ONLY": 1,
    "LOCAL_ARTIFACT": 2,
    "CACHE_WRITE": 3,
    "PROJECTION_WRITE": 4,
    "DB_WRITE": 5,
    "DDL": 6,
    "GRAPHIFY_RUN": 7,
}


@dataclass(frozen=True)
class ClusteringComparisonReceipt:
    schema: str
    rows: int
    dimensions: int
    k: int
    kmeans_mean_cosine: float
    emeans_mean_cosine: float
    kmeans_quantization_error: float
    emeans_quantization_error: float
    canonical_authority: bool


def _normalize_rows(matrix: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix / np.where(norms > 0.0, norms, 1.0)


def _deterministic_farthest_centers(unit: np.ndarray, k: int) -> np.ndarray:
    n = unit.shape[0]
    chosen = [0]
    min_dist = np.sum((unit - unit[0]) ** 2, axis=1)
    min_dist[0] = -np.inf
    while len(chosen) < k:
        nxt = int(np.argmax(min_dist))
        chosen.append(nxt)
        d = np.sum((unit - unit[nxt]) ** 2, axis=1)
        min_dist = np.minimum(min_dist, d)
        for idx in chosen:
            min_dist[idx] = -np.inf
    return unit[chosen].copy()


def fit_kmeans_and_emeans_v1(
    matrix: Sequence[Sequence[float]] | np.ndarray,
    *,
    k: int = 16,
    max_iter: int = 25,
) -> dict[str, Any]:
    """Run deterministic Lloyd KMeans and E-means (energy-weighted centroid update) on unit vectors."""
    arr = np.asarray(matrix, dtype=np.float64)
    if arr.ndim != 2 or arr.shape[0] < 2 or arr.shape[1] < 1:
        raise ValueError("matrix must be rank-2 with at least 2 rows")
    if not np.isfinite(arr).all():
        raise ValueError("matrix must contain only finite values")
    k_eff = max(1, min(int(k), arr.shape[0]))
    unit = _normalize_rows(arr)
    init_centers = _deterministic_farthest_centers(unit, k_eff)

    # 1. Standard Lloyd KMeans on unit vectors
    km_centers = init_centers.copy()
    km_labels = np.zeros(unit.shape[0], dtype=np.int64)
    for _ in range(max_iter):
        sims = unit @ km_centers.T
        new_labels = np.argmax(sims, axis=1)
        if np.array_equal(new_labels, km_labels):
            break
        km_labels = new_labels
        for c in range(k_eff):
            mask = km_labels == c
            if np.any(mask):
                mean_vec = unit[mask].mean(axis=0)
                norm = float(np.linalg.norm(mean_vec))
                km_centers[c] = mean_vec / norm if norm > 0 else km_centers[c]

    # 2. E-means: energy-distance / dispersion-penalized assignment & damped centroid update
    em_centers = init_centers.copy()
    em_labels = np.zeros(unit.shape[0], dtype=np.int64)
    for _ in range(max_iter):
        sims = unit @ em_centers.T
        # Pairwise cluster-center repulsion term (energy objective)
        center_gram = em_centers @ em_centers.T
        repulsion = (center_gram.sum(axis=1) - np.diag(center_gram)) / max(1, k_eff - 1)
        scores = sims - 0.05 * repulsion[None, :]
        new_labels = np.argmax(scores, axis=1)
        if np.array_equal(new_labels, em_labels):
            break
        em_labels = new_labels
        for c in range(k_eff):
            mask = em_labels == c
            if np.any(mask):
                pts = unit[mask]
                # Weight closer points slightly higher in energy update (robust centroid)
                d = np.linalg.norm(pts - em_centers[c], axis=1) + 1e-6
                w = (1.0 / np.sqrt(d))[:, None]
                mean_vec = (pts * w).sum(axis=0) / w.sum()
                norm = float(np.linalg.norm(mean_vec))
                em_centers[c] = mean_vec / norm if norm > 0 else em_centers[c]

    km_cos = np.sum(unit * km_centers[km_labels], axis=1)
    em_cos = np.sum(unit * em_centers[em_labels], axis=1)
    km_qe = float(np.mean(np.linalg.norm(unit - km_centers[km_labels], axis=1)))
    em_qe = float(np.mean(np.linalg.norm(unit - em_centers[em_labels], axis=1)))

    receipt = ClusteringComparisonReceipt(
        schema="atlas.unsupervised-kmeans-emeans-comparison.v1",
        rows=int(unit.shape[0]),
        dimensions=int(unit.shape[1]),
        k=k_eff,
        kmeans_mean_cosine=round(float(np.mean(km_cos)), 6),
        emeans_mean_cosine=round(float(np.mean(em_cos)), 6),
        kmeans_quantization_error=round(km_qe, 6),
        emeans_quantization_error=round(em_qe, 6),
        canonical_authority=False,
    )
    return {
        "receipt": asdict(receipt),
        "kmeans_labels": km_labels,
        "kmeans_centers": km_centers,
        "emeans_labels": em_labels,
        "emeans_centers": em_centers,
        "unit": unit,
    }


def fit_emeans_bounded_v1(
    matrix: Sequence[Sequence[float]] | np.ndarray,
    *,
    k: int = 16,
    max_iter: int = 25,
    distance_floor: float = 0.1,
    repulsion: float = 0.05,
) -> dict[str, Any]:
    """Bounded-weight E-means challenger with a per-iteration trace (proposal-only).

    `fit_kmeans_and_emeans_v1` weights members by 1/sqrt(d + 1e-6). A member that coincides
    with its own centroid (every seed point) gets weight ~1000 and holds ~99% of the weight
    share, so the centroid cannot move. Here d is floored at `distance_floor`, bounding the
    weight at 1/sqrt(distance_floor). The unbounded implementation is left unchanged and its
    quality comparison is preserved; this function is a separate challenger.
    """
    if distance_floor <= 0.0:
        raise ValueError("EMEANS_DISTANCE_FLOOR_MUST_BE_POSITIVE")
    arr = np.asarray(matrix, dtype=np.float64)
    if arr.ndim != 2 or arr.shape[0] < 2 or arr.shape[1] < 1:
        raise ValueError("matrix must be rank-2 with at least 2 rows")
    if not np.isfinite(arr).all():
        raise ValueError("matrix must contain only finite values")
    k_eff = max(1, min(int(k), arr.shape[0]))
    unit = _normalize_rows(arr)
    centers = _deterministic_farthest_centers(unit, k_eff)
    labels = np.full(unit.shape[0], -1, dtype=np.int64)
    trace: list[dict[str, Any]] = []
    converged = False
    for it in range(max_iter):
        sims = unit @ centers.T
        gram = centers @ centers.T
        rep = (gram.sum(axis=1) - np.diag(gram)) / max(1, k_eff - 1)
        new_labels = np.argmax(sims - repulsion * rep[None, :], axis=1)
        changed = int(np.sum(new_labels != labels))
        if changed == 0:
            converged = True
            break
        labels = new_labels
        previous = centers.copy()
        max_share = 0.0
        for c in range(k_eff):
            mask = labels == c
            if not np.any(mask):
                continue
            pts = unit[mask]
            d = np.linalg.norm(pts - centers[c], axis=1) + distance_floor
            w = (1.0 / np.sqrt(d))[:, None]
            max_share = max(max_share, float(w.max() / w.sum()))
            mean_vec = (pts * w).sum(axis=0) / w.sum()
            norm = float(np.linalg.norm(mean_vec))
            if norm > 0.0:
                centers[c] = mean_vec / norm
        cos = np.sum(unit * centers[labels], axis=1)
        trace.append(
            {
                "iteration": it,
                "assignmentsChanged": changed,
                "maxCentroidMovement": round(float(np.linalg.norm(centers - previous, axis=1).max()), 6),
                "meanCosine": round(float(np.mean(cos)), 6),
                "occupancy": np.bincount(labels, minlength=k_eff).tolist(),
                "maxMemberWeightShare": round(max_share, 6),
            }
        )
    final_cos = np.sum(unit * centers[np.clip(labels, 0, None)], axis=1)
    return {
        "schema": "atlas.emeans-bounded-challenger.v1",
        "canonical_authority": False,
        "writes_performed": False,
        "k": k_eff,
        "converged": converged,
        "mean_cosine": round(float(np.mean(final_cos)), 6),
        "labels": labels,
        "centers": centers,
        "trace": trace,
    }


def radix_sort_key_value_pairs_v1(
    kmeans_cluster_ids: Sequence[int],
    som_bmu_ids: Sequence[int],
    candidate_ordinals: Sequence[int],
) -> list[dict[str, int]]:
    """Sort candidate ordinals by 64-bit composite key [kmeans:16][som_bmu:16][ordinal:32]."""
    pairs, _backend = _radix_sort_key_value_pairs_with_backend_v1(
        kmeans_cluster_ids,
        som_bmu_ids,
        candidate_ordinals,
    )
    return pairs


def _radix_sort_key_value_pairs_with_backend_v1(
    kmeans_cluster_ids: Sequence[int],
    som_bmu_ids: Sequence[int],
    candidate_ordinals: Sequence[int],
) -> tuple[list[dict[str, int]], str]:
    n = len(candidate_ordinals)
    if len(kmeans_cluster_ids) != n or len(som_bmu_ids) != n:
        raise ValueError("SOM_RADIX_ARRAY_LENGTH_MISMATCH")
    if n > 65_536:
        raise ValueError("SOM_RADIX_CANDIDATE_LIMIT_EXCEEDED")
    if len(set(candidate_ordinals)) != n:
        raise ValueError("SOM_RADIX_CANDIDATE_ORDINALS_MUST_BE_UNIQUE")

    pairs: list[tuple[int, int, int, int]] = []
    for km, som_id, ord_id in zip(kmeans_cluster_ids, som_bmu_ids, candidate_ordinals):
        if som_id < 0 or som_id >= 400:
            raise ValueError("SOM_BMU_ID_OUT_OF_RANGE")
        if km < 0 or km >= 65_536 or ord_id < 0 or ord_id >= (1 << 32):
            raise ValueError("SOM_RADIX_KEY_OUT_OF_RANGE")
        key = (int(km) << 48) | (int(som_id) << 32) | int(ord_id)
        pairs.append((key, int(km), int(som_id), int(ord_id)))

    sorted_indices, backend = radix_sort_som_candidates_cpp_or_fallback(
        [entry[1] for entry in pairs],
        [entry[2] for entry in pairs],
        [entry[3] for entry in pairs],
    )
    return [
        {
            "compositeKeyHex": f"0x{pairs[index][0]:016x}",
            "kmeansClusterId": pairs[index][1],
            "somBmuId": pairs[index][2],
            "candidateOrdinal": pairs[index][3],
        }
        for index in sorted_indices
    ], backend


def run_som_4d_topology_pass_v1(
    matrix: Sequence[Sequence[float]] | np.ndarray,
    *,
    k: int = 16,
    grid_rows: int = 20,
    grid_columns: int = 20,
    som_epochs: int = 8,
    qualities: Sequence[float | None] | None = None,
) -> dict[str, Any]:
    """Run KMeans/E-means + 20x20 SOM + 4D topology coordinates + sorted key-value pairs."""
    clust = fit_kmeans_and_emeans_v1(matrix, k=k)
    unit = clust["unit"]
    n = unit.shape[0]
    coords_tensor, _codebook, som_receipt_obj = train_deterministic_som(
        unit,
        grid_rows=grid_rows,
        grid_columns=grid_columns,
        epochs=som_epochs,
        device="cpu",
    )
    coords = coords_tensor.detach().cpu().numpy()
    som_bmu_ids = [int(r) * grid_columns + int(c) for r, c in coords]
    em_labels = clust["emeans_labels"]
    em_centers = clust["emeans_centers"]

    topology_4d: list[dict[str, Any]] = []
    for i in range(n):
        r, c = int(coords[i][0]), int(coords[i][1])
        centroid_cos = float(np.dot(unit[i], em_centers[int(em_labels[i])]))
        q_val = qualities[i] if qualities is not None and i < len(qualities) else None
        topology_4d.append(
            {
                "ordinal": i,
                "kmeansCluster": int(clust["kmeans_labels"][i]),
                "emeansCluster": int(em_labels[i]),
                "somRow": r,
                "somCol": c,
                "somBmuId": r * grid_columns + c,
                "coord4d": [
                    round(r / max(1, grid_rows - 1), 6),
                    round(c / max(1, grid_columns - 1), 6),
                    round(1.0 - centroid_cos, 6),
                    round(float(q_val), 6) if q_val is not None else None,
                ],
            }
        )

    sorted_pairs, radix_sort_backend = _radix_sort_key_value_pairs_with_backend_v1(
        [int(x) for x in clust["kmeans_labels"]],
        som_bmu_ids,
        list(range(n)),
    )
    som_receipt = som_receipt_obj.to_dict() if hasattr(som_receipt_obj, "to_dict") else som_receipt_obj
    return {
        "schema": "atlas.unsupervised-topology-4d-summary.v1",
        "canonical_authority": False,
        "writes_performed": False,
        "clustering": clust["receipt"],
        "som": som_receipt,
        "occupiedSomCells": len(set(som_bmu_ids)),
        "topology4d": topology_4d,
        "sortedKeyValuePairs": sorted_pairs,
        "radixSortBackend": radix_sort_backend,
    }


def index_and_rank_openspec_program_v1(
    program_path: str | Path,
    *,
    target_context_ref: str | None = None,
    feature_snapshot: Mapping[str, Any] | None = None,
    top_k: int = 10,
) -> dict[str, Any]:
    """Rank work packages; run Tang SVD only on a supplied qualified feature snapshot."""
    raw = Path(program_path).read_bytes()
    program_sha = f"sha256:{hashlib.sha256(raw).hexdigest()}"
    doc = json.loads(raw.decode("utf-8"))
    packages = doc.get("workPackages", [])

    ranked_packages: list[dict[str, Any]] = []
    for wp in packages:
        gate_state = str(wp.get("gateState", "REVIEW_REQUIRED"))
        mutation_class = str(wp.get("mutationClass", "READ_ONLY"))
        ready_rank = 0 if gate_state == "READY" else 1
        mut_rank = MUTATION_PRIORITY.get(mutation_class, 99)
        task_count = int(wp.get("taskCount", 0))
        wave_val = wp.get("wave")
        wave_num = int(wave_val) if wave_val is not None else 999
        ranked_packages.append(
            {
                "id": str(wp.get("id", "")),
                "programId": str(wp.get("programId", "UNKNOWN")),
                "owner": str(wp.get("owner", "unknown")),
                "gateState": gate_state,
                "mutationClass": mutation_class,
                "wave": wave_num,
                "taskCount": task_count,
                "sortKey": [ready_rank, mut_rank, wave_num, -task_count, str(wp.get("id", ""))],
            }
        )
    ranked_packages.sort(key=lambda item: item["sortKey"])

    tang_recommendations: dict[str, Any]
    if feature_snapshot is None:
        tang_recommendations = {
            "status": "BLOCKED_NO_QUALIFIED_FEATURE_SNAPSHOT",
            "reason": "OpenSpec readiness and mutation metadata are not verified feature labels.",
            "admission": "PROPOSAL_ONLY",
            "canonical_authority": False,
            "writes_performed": False,
            "recommendations": [],
        }
    else:
        if not target_context_ref:
            raise ValueError("TANG_TARGET_CONTEXT_REQUIRED")
        observations, snapshot_digest = validate_sparse_feature_snapshot(feature_snapshot)
        contexts = {row["contextRef"] for row in observations}
        candidates = {row["candidateFeatureKey"] for row in observations}
        tang_receipt: SparseFeatureSvdReceipt = recommend_sparse_features_tang_ls_v1(
            feature_snapshot,
            target_context_ref,
            rank=min(8, max(1, len(contexts) - 1)),
            row_samples=min(64, max(2, len(contexts))),
            col_samples=min(64, max(2, len(candidates))),
            top_k=top_k,
        )
        tang_recommendations = tang_receipt.to_dict()
    return {
        "schema": "atlas.openspec-program-ranked-tang-summary.v1",
        "programSha256": program_sha,
        "totalPackages": len(ranked_packages),
        "readyPackages": sum(1 for p in ranked_packages if p["gateState"] == "READY"),
        "topRankedPackages": [{k: v for k, v in p.items() if k != "sortKey"} for p in ranked_packages[:15]],
        "featureSnapshotSha256": snapshot_digest if feature_snapshot is not None else None,
        "tangRecommendations": tang_recommendations,
        "canonical_authority": False,
        "writes_performed": False,
    }


def summarize_batch_task_completion_v1(
    workboard_path: str | Path,
    program_path: str | Path,
    *,
    k: int = 8,
    grid_rows: int = 20,
    grid_columns: int = 20,
    top_k: int = 10,
) -> dict[str, Any]:
    """Batch-level task completion + 20x20 SOM/4D topology + Tang enhancer pass (read-only)."""
    wb_raw = Path(workboard_path).read_bytes()
    wb_sha = f"sha256:{hashlib.sha256(wb_raw).hexdigest()}"
    wb = json.loads(wb_raw.decode("utf-8"))
    tracking = wb.get("completionTracking") or {}
    by_program = tracking.get("byProgram") or {}

    prog_raw = Path(program_path).read_bytes()
    prog_sha = f"sha256:{hashlib.sha256(prog_raw).hexdigest()}"
    prog = json.loads(prog_raw.decode("utf-8"))
    packages = prog.get("workPackages", [])
    if len(packages) < 2:
        raise ValueError("BATCH_COMPLETION_REQUIRES_AT_LEAST_2_PACKAGES")

    # Build deterministic 6D numeric feature matrix per workPackage from observed completion & gate state
    rows_vec: list[list[float]] = []
    # Workboard completion ratios are operational metadata, not independently
    # verified outcome quality. Keep the fourth manifold coordinate unknown.
    qualities: list[float | None] = []
    batch_items: list[dict[str, Any]] = []
    for candidate_ordinal, wp in enumerate(packages):
        prog_id = str(wp.get("programId", "UNKNOWN"))
        p_stats = by_program.get(prog_id) or {}
        p_total = max(1, int(p_stats.get("total", 0)))
        p_comp = int(p_stats.get("completed", 0))
        comp_ratio = round(p_comp / p_total, 6) if p_stats else 0.0
        gate_state = str(wp.get("gateState", "REVIEW_REQUIRED"))
        mut_class = str(wp.get("mutationClass", "READ_ONLY"))
        wave_val = wp.get("wave")
        wave_norm = min(1.0, (int(wave_val) if wave_val is not None else 10) / 10.0)
        mut_norm = MUTATION_PRIORITY.get(mut_class, 7) / 7.0
        ready_flag = 1.0 if gate_state == "READY" else 0.0
        blocked_flag = 1.0 if "BLOCKED" in gate_state or "AUTHORIZATION" in gate_state else 0.0
        task_count = int(wp.get("taskCount", 0))
        log_tasks = float(np.log1p(max(0, task_count)) / 4.0)

        rows_vec.append([comp_ratio, ready_flag, 1.0 - mut_norm, 1.0 - wave_norm, log_tasks, 1.0 - blocked_flag])
        qualities.append(None)
        batch_items.append(
            {
                "id": str(wp.get("id", "")),
                "candidateOrdinal": candidate_ordinal,
                "programId": prog_id,
                "owner": str(wp.get("owner", "unknown")),
                "gateState": gate_state,
                "mutationClass": mut_class,
                "wave": wave_val,
                "taskCount": task_count,
                "programCompletionRatio": comp_ratio,
            }
        )

    topo = run_som_4d_topology_pass_v1(
        np.asarray(rows_vec, dtype=np.float32),
        k=k,
        grid_rows=grid_rows,
        grid_columns=grid_columns,
        som_epochs=5,
        qualities=qualities,
    )
    ranked = index_and_rank_openspec_program_v1(program_path, top_k=top_k)
    candidate_ordinal_rows = [
        {
            "candidateOrdinal": item["candidateOrdinal"],
            "workPackageId": item["id"],
            "programId": item["programId"],
            "owner": item["owner"],
            "gateState": item["gateState"],
            "mutationClass": item["mutationClass"],
            "wave": item["wave"],
        }
        for item in batch_items
    ]
    candidate_ordinal_map_checksum = "sha256:" + hashlib.sha256(
        json.dumps(candidate_ordinal_rows, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()

    # Top batch enhancers = READY packages in highest-completion programs
    ready_batches = [
        {
            **batch_items[t["ordinal"]],
            "emeansCluster": t["emeansCluster"],
            "somBmuId": t["somBmuId"],
            "coord4d": t["coord4d"],
        }
        for t in topo["topology4d"]
        if batch_items[t["ordinal"]]["gateState"] == "READY"
    ]
    ready_batches.sort(
        key=lambda item: (
            -item["programCompletionRatio"],
            MUTATION_PRIORITY.get(item["mutationClass"], 99),
            -item["taskCount"],
            item["id"],
        )
    )

    return {
        "schema": "atlas.batch-task-completion-enhancer-summary.v1",
        "workboardSha256": wb_sha,
        "programSha256": prog_sha,
        "completionTotals": {
            "completedTotal": int(tracking.get("completedTotal", wb.get("summary", {}).get("completedTasks", 0))),
            "newlyCompleted": int(tracking.get("newlyCompleted", 0)),
            "reopened": int(tracking.get("reopened", 0)),
            "programsTracked": len(by_program),
        },
        "batchPackageCount": len(packages),
        "readyBatchCount": len(ready_batches),
        "topologySummary": {
            "clustering": topo["clustering"],
            "occupiedSomCells": topo["occupiedSomCells"],
            "sortedKeyValuePairCount": len(topo["sortedKeyValuePairs"]),
            "radixSortBackend": topo["radixSortBackend"],
            "candidateOrdinalCount": len(candidate_ordinal_rows),
            "candidateOrdinalMapChecksum": candidate_ordinal_map_checksum,
        },
        "sortedKeyValuePairs": topo["sortedKeyValuePairs"],
        "topReadyBatchEnhancers": ready_batches[:10],
        "tangRecommendations": ranked["tangRecommendations"],
        "canonical_authority": False,
        "writes_performed": False,
    }

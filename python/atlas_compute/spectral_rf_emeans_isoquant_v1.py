"""Spectral PDE label propagation, Random Forest challenger, E-means clustering,
and IsoQuant4 rotation alignment (v1).

Challenger/advisory alignment only (`canonicalAuthority: false`, `writesPerformed: false`).
Reuses existing Parent Atlas owners:
- `atlas_compute.spectral_reference` (normalized Laplacian + NetworkX oracle parity)
- `atlas_compute.unsupervised_topology_tang_pipeline_v1` (`fit_kmeans_and_emeans_v1`)
- `atlas_graph_runtime.hypersphere_isoquant4_helpers_v1` (`apply_isoquant_rotation_batch_v1`,
  `quantize_isoquant4_batch_v1`, `isoquant4_cosine_topk_batch_v1`)
"""
from __future__ import annotations

from typing import Any

import numpy as np
from scipy.stats import spearmanr
from sklearn.ensemble import RandomForestClassifier

from atlas_compute.spectral_reference import normalized_laplacian
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_kmeans_and_emeans_v1
from atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    RotationVariantV1,
    apply_isoquant_rotation_batch_v1,
    isoquant4_cosine_topk_batch_v1,
    project_hypersphere_batch_v1,
    quantize_isoquant4_batch_v1,
)


def build_cosine_knn_adjacency_v1(
    vectors: np.ndarray,
    *,
    k_neighbors: int = 6,
    min_cosine: float = 0.0,
) -> np.ndarray:
    """Build a symmetric non-negative k-NN affinity matrix from [N, D] vectors."""
    unit = project_hypersphere_batch_v1(vectors)
    n = unit.shape[0]
    if n < 2:
        raise ValueError("GRAPH_MIN_NODES_2")
    k_eff = min(max(1, k_neighbors), n - 1)
    sim = (unit @ unit.T).astype(np.float64)
    np.fill_diagonal(sim, -np.inf)

    adj = np.zeros((n, n), dtype=np.float64)
    for i in range(n):
        nbrs = np.argpartition(-sim[i], k_eff)[:k_eff]
        for j in nbrs:
            w = float(sim[i, j])
            if w > min_cosine:
                adj[i, j] = w
                adj[j, i] = w
    return adj


def solve_spectral_label_propagation_v1(
    adjacency: np.ndarray,
    known_labels: np.ndarray,
    *,
    alpha: float = 0.85,
) -> dict[str, Any]:
    """Solve (I - alpha * S) F = (1 - alpha) Y over normalized Laplacian S = I - L_sym.

    `known_labels` has integer class IDs >= 0 for labeled nodes and -1 for unknown nodes.
    """
    if not (0.0 < alpha < 1.0):
        raise ValueError("SPECTRAL_ALPHA_OUT_OF_RANGE")
    n = adjacency.shape[0]
    if known_labels.shape != (n,):
        raise ValueError("KNOWN_LABELS_SHAPE_MISMATCH")

    labeled_mask = known_labels >= 0
    if not np.any(labeled_mask):
        raise ValueError("NO_LABELED_SEED_NODES")
    classes = np.unique(known_labels[labeled_mask])
    num_classes = int(classes.shape[0])

    edges = [
        (i, j, float(adjacency[i, j]))
        for i in range(n)
        for j in range(i + 1, n)
        if adjacency[i, j] > 0.0
    ]
    l_sym = normalized_laplacian(n, edges)
    s_norm = np.eye(n, dtype=np.float64) - l_sym

    y_mat = np.zeros((n, num_classes), dtype=np.float64)
    class_to_col = {int(c): idx for idx, c in enumerate(classes)}
    for i in range(n):
        if labeled_mask[i]:
            y_mat[i, class_to_col[int(known_labels[i])]] = 1.0

    system_mat = np.eye(n, dtype=np.float64) - alpha * s_norm
    f_scores = np.linalg.solve(system_mat, (1.0 - alpha) * y_mat)
    row_sums = np.clip(f_scores.sum(axis=1, keepdims=True), 1e-12, None)
    probs = f_scores / row_sums
    pred_cols = np.argmax(probs, axis=1)
    pred_labels = np.array([int(classes[c]) for c in pred_cols], dtype=np.int64)
    confidence = np.max(probs, axis=1)

    return {
        "classes": [int(c) for c in classes],
        "probabilities": probs,
        "predictedLabels": pred_labels,
        "confidence": confidence,
        "unknownCount": int(np.sum(~labeled_mask)),
        "laplacianTrace": float(np.trace(l_sym)),
    }


def run_spectral_rf_emeans_isoquant_alignment_v1(
    vectors: np.ndarray,
    known_labels: np.ndarray,
    *,
    k_clusters: int = 4,
    k_neighbors: int = 6,
    rotation_variant: RotationVariantV1 = "isoquant_fast",
    seed: int = 0xA71A5,
) -> dict[str, Any]:
    """Run Spectral PDE + RandomForest + E-means + IsoQuant4 rotation alignment."""
    unit = project_hypersphere_batch_v1(vectors)
    n, dim = unit.shape
    labeled_mask = known_labels >= 0
    unknown_mask = ~labeled_mask
    if not np.any(unknown_mask):
        raise ValueError("NO_UNKNOWN_NODES_TO_SOLVE")

    adj = build_cosine_knn_adjacency_v1(unit, k_neighbors=k_neighbors)
    spectral_res = solve_spectral_label_propagation_v1(adj, known_labels)

    k_eff = min(max(2, k_clusters), n)
    emeans_res = fit_kmeans_and_emeans_v1(
        unit,
        k=k_eff,
        max_iter=20,
    )

    rf = RandomForestClassifier(n_estimators=64, random_state=seed)
    rf.fit(unit[labeled_mask], known_labels[labeled_mask])
    rf_probs = rf.predict_proba(unit)
    rf_pred = rf.predict(unit)
    rf_conf = np.max(rf_probs, axis=1)

    spec_conf_unk = spectral_res["confidence"][unknown_mask]
    rf_conf_unk = rf_conf[unknown_mask]
    spearman_val: float | None
    if len(spec_conf_unk) < 3 or np.std(spec_conf_unk) <= 1e-12 or np.std(rf_conf_unk) <= 1e-12:
        spearman_val, spearman_status = None, "UNDEFINED_CONSTANT_OR_TOO_FEW_INPUTS"
    else:
        raw = float(spearmanr(spec_conf_unk, rf_conf_unk).statistic)
        if np.isnan(raw):
            spearman_val, spearman_status = None, "UNDEFINED_NAN"
        else:
            spearman_val, spearman_status = raw, "DEFINED"

    agreement_unknown = float(
        np.mean(spectral_res["predictedLabels"][unknown_mask] == rf_pred[unknown_mask])
    )

    # IsoQuant4 rotation + 4-bit nibble quantization parity against FP32 cosine Top-K
    rotated = apply_isoquant_rotation_batch_v1(unit, variant=rotation_variant, seed=seed)
    packed, scales = quantize_isoquant4_batch_v1(rotated)
    top_k = min(5, n)
    recall_hits: list[float] = []
    probe_count = min(8, n)
    for i in range(probe_count):
        fp32_scores = unit @ unit[i]
        fp32_top = set(np.argpartition(-fp32_scores, top_k - 1)[:top_k].tolist())
        iq_res = isoquant4_cosine_topk_batch_v1(
            rotated[i], packed, scales, dim, k=top_k
        )
        iq_top = set(iq_res["indices"])
        recall_hits.append(len(fp32_top & iq_top) / float(top_k))

    return {
        "schema": "atlas.spectral-rf-emeans-isoquant-alignment.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "nodeCount": int(n),
        "dim": int(dim),
        "unknownNodesSolved": int(np.sum(unknown_mask)),
        "spectralUnknownAgreementWithRf": agreement_unknown,
        "spearmanSpectralVsRfConfidence": spearman_val,
        "spearmanStatus": spearman_status,
        "emeans": {
            "clusters": int(emeans_res["receipt"]["k"]),
            "meanCosine": float(emeans_res["receipt"]["emeans_mean_cosine"]),
            "kmeansMeanCosine": float(emeans_res["receipt"]["kmeans_mean_cosine"]),
        },
        "isoquant4": {
            "variant": rotation_variant,
            "topK": int(top_k),
            "meanRecallAtK": float(np.mean(recall_hits)),
            "packedBytesPerVector": int(packed.shape[1]),
        },
    }

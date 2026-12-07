"""CPU GraphSAGE-style challenger vs feature-MLP baseline with GNN-05 experiment receipts.

Diagnostic/challenger only: never materializes `graphsage128` into canonical retrieval.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Sequence

import numpy as np

from atlas_compute.graph_tensor_metrics_v1 import mean_incoming_neighbor_aggregation_reference


def _sha256_json(value: Any) -> str:
    return "sha256:" + hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def _fit_ridge_cpu(x: np.ndarray, y: np.ndarray, l2: float = 1e-2) -> np.ndarray:
    xb = np.hstack([x, np.ones((x.shape[0], 1), dtype=np.float64)])
    eye = np.eye(xb.shape[1], dtype=np.float64)
    eye[-1, -1] = 0.0
    return np.linalg.solve(xb.T @ xb + l2 * eye, xb.T @ y)


def _predict_ridge_cpu(weights: np.ndarray, x: np.ndarray) -> np.ndarray:
    xb = np.hstack([x, np.ones((x.shape[0], 1), dtype=np.float64)])
    return xb @ weights


def _group_mrr(query_ids: Sequence[str], labels: np.ndarray, preds: np.ndarray) -> float:
    by_q: dict[str, list[tuple[float, float]]] = {}
    for qid, lbl, pr in zip(query_ids, labels.tolist(), preds.tolist()):
        by_q.setdefault(qid, []).append((float(pr), float(lbl)))
    rrs: list[float] = []
    for items in by_q.values():
        ranked = sorted(items, key=lambda pair: -pair[0])
        rr = 0.0
        for rank, (_, lbl) in enumerate(ranked, start=1):
            if lbl > 0.0:
                rr = 1.0 / rank
                break
        rrs.append(rr)
    return float(sum(rrs) / max(len(rrs), 1))


def run_gnn04_graphsage_challenger_v1(
    *,
    graph_revision: str,
    node_features: np.ndarray,
    edge_pairs: Sequence[tuple[int, int]],
    edge_evidence_checksums: Sequence[str],
    query_ids: Sequence[str],
    node_ordinals: Sequence[int],
    labels: Sequence[float],
    train_query_groups: Sequence[str],
    eval_query_groups: Sequence[str],
    sampler_seed: int,
    neighborhood_budget: int,
) -> dict[str, Any]:
    if not graph_revision.strip():
        raise ValueError("GNN04_GRAPH_REVISION_REQUIRED")
    train_set = set(train_query_groups)
    eval_set = set(eval_query_groups)
    if not train_set or not eval_set:
        raise ValueError("GNN04_SPLITS_REQUIRED")
    if train_set & eval_set:
        raise ValueError("GNN04_QUERY_GROUP_LEAKAGE")
    if neighborhood_budget <= 0:
        raise ValueError("GNN04_NEIGHBORHOOD_BUDGET_POSITIVE")

    feats = np.asarray(node_features, dtype=np.float64)
    y = np.asarray(labels, dtype=np.float64)
    if feats.ndim != 2 or len(query_ids) != len(node_ordinals) or len(y) != len(node_ordinals):
        raise ValueError("GNN04_INPUT_SHAPE_MISMATCH")

    # Apply deterministic bounded neighborhood sampling per node
    rng = np.random.default_rng(sampler_seed)
    incoming_by_dst: dict[int, list[int]] = {}
    for src, dst in edge_pairs:
        incoming_by_dst.setdefault(int(dst), []).append(int(src))
    sampled_edges: list[tuple[int, int]] = []
    for dst, srcs in sorted(incoming_by_dst.items()):
        ordered = sorted(srcs)
        if len(ordered) > neighborhood_budget:
            chosen = rng.choice(len(ordered), size=neighborhood_budget, replace=False)
            ordered = [ordered[int(i)] for i in sorted(chosen)]
        for src in ordered:
            sampled_edges.append((src, dst))

    agg_feats = mean_incoming_neighbor_aggregation_reference(feats, sampled_edges).astype(np.float64)
    sage_feats = np.hstack([feats, agg_feats])

    idx_arr = np.asarray([int(o) for o in node_ordinals], dtype=np.int64)
    train_mask = np.asarray([q in train_set for q in query_ids], dtype=bool)
    eval_mask = np.asarray([q in eval_set for q in query_ids], dtype=bool)
    if not train_mask.any() or not eval_mask.any():
        raise ValueError("GNN04_EMPTY_SPLIT_MASK")

    x_mlp_train = feats[idx_arr[train_mask]]
    x_mlp_eval = feats[idx_arr[eval_mask]]
    x_sage_train = sage_feats[idx_arr[train_mask]]
    x_sage_eval = sage_feats[idx_arr[eval_mask]]
    y_train = y[train_mask]
    y_eval = y[eval_mask]
    eval_qids = [q for q, m in zip(query_ids, eval_mask.tolist()) if m]
    eval_ords = [int(o) for o, m in zip(node_ordinals, eval_mask.tolist()) if m]

    w_mlp = _fit_ridge_cpu(x_mlp_train, y_train)
    w_sage = _fit_ridge_cpu(x_sage_train, y_train)

    pred_mlp = _predict_ridge_cpu(w_mlp, x_mlp_eval)
    pred_sage = _predict_ridge_cpu(w_sage, x_sage_eval)

    mlp_mrr = _group_mrr(eval_qids, y_eval, pred_mlp)
    sage_mrr = _group_mrr(eval_qids, y_eval, pred_sage)

    input_graph_checksum = _sha256_json({
        "graphRevision": graph_revision,
        "nodeCount": int(feats.shape[0]),
        "edgeCount": len(edge_pairs),
        "sampledEdges": sampled_edges,
    })
    model_checksum = _sha256_json({
        "mlpWeights": [round(float(v), 8) for v in w_mlp.tolist()],
        "sageWeights": [round(float(v), 8) for v in w_sage.tolist()],
    })

    per_query_readback: list[dict[str, Any]] = []
    for qid in sorted(eval_set):
        rows = [
            {
                "nodeOrdinal": eval_ords[i],
                "label": float(y_eval[i]),
                "mlpScore": round(float(pred_mlp[i]), 6),
                "graphsageScore": round(float(pred_sage[i]), 6),
            }
            for i, q in enumerate(eval_qids)
            if q == qid
        ]
        per_query_readback.append({"queryGroup": qid, "candidates": rows})

    return {
        "schema": "atlas.gnn04-graphsage-challenger-receipt.v1",
        "status": "CHALLENGER_FIXTURE_PROVEN",
        "canonicalAuthority": False,
        "promotionEligible": False,
        "graphsage128Materialized": False,
        "graphRevision": graph_revision,
        "inputGraphChecksum": input_graph_checksum,
        "edgeEvidenceChecksums": list(edge_evidence_checksums),
        "samplerSeed": sampler_seed,
        "neighborhoodBudget": neighborhood_budget,
        "trainSplit": {
            "trainQueryGroups": sorted(train_set),
            "evalQueryGroups": sorted(eval_set),
            "overlapCount": 0,
        },
        "modelChecksum": model_checksum,
        "metrics": {
            "featureMlpEvalMrr": round(mlp_mrr, 6),
            "graphsageEvalMrr": round(sage_mrr, 6),
            "featureMlpEvalMae": round(float(np.mean(np.abs(pred_mlp - y_eval))), 6),
            "graphsageEvalMae": round(float(np.mean(np.abs(pred_sage - y_eval))), 6),
        },
        "perQueryReadback": per_query_readback,
    }

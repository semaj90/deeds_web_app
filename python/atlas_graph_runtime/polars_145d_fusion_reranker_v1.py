"""
Polars CPU Columnar 145D Fusion Feature Prep & Offline XGBoost 2nd-Pass Reranker Challenger (v1).

Invariants:
- Runs strictly on CPU host RAM (Plane 3) — never contends for 8 GB RTX VRAM.
- Enforces 145D schema: 13D PFB1 + 64D Graph (GraphSAGE64 OR GATv2-64, never mixed) + 64D AE + 4D context.
- Strictly separates train vs held-out candidate sets (zero overlap).
- All outputs are CHALLENGER_ONLY / PROPOSAL_ONLY (canonicalAuthority=False).
"""

from __future__ import annotations

import hashlib
from typing import Literal

import numpy as np
import polars as pl
import xgboost as xgb

GraphRecipeV1 = Literal["GraphSAGE64", "GATv2-64"]

FUSION_DIMS_V1 = {
    "pfb1": 13,
    "graph": 64,
    "ae": 64,
    "context": 4,
    "total": 145,
}


def assemble_fusion_145d_polars_v1(
    pfb1_df: pl.DataFrame,
    graph_df: pl.DataFrame,
    ae_df: pl.DataFrame,
    context_df: pl.DataFrame,
    *,
    graph_recipe: GraphRecipeV1 = "GraphSAGE64",
) -> dict:
    """Join 13D PFB1 + 64D Graph + 64D AE + 4D Context in Polars CPU RAM into a 145D matrix."""
    if graph_recipe not in ("GraphSAGE64", "GATv2-64"):
        raise ValueError(f"UNSUPPORTED_GRAPH_RECIPE:{graph_recipe}")

    joined = (
        pfb1_df.select(["candidate_id", "ordinal", "pfb1_13"])
        .join(graph_df.select(["candidate_id", "graph_recipe", "graph_64"]), on="candidate_id", how="inner")
        .join(ae_df.select(["candidate_id", "ae_64"]), on="candidate_id", how="inner")
        .join(context_df.select(["candidate_id", "context_4"]), on="candidate_id", how="inner")
        .sort("ordinal")
    )
    if joined.height == 0:
        raise ValueError("EMPTY_145D_JOIN")

    recipes = set(joined["graph_recipe"].to_list())
    if recipes != {graph_recipe}:
        raise ValueError(f"GRAPH_RECIPE_MISMATCH:{sorted(recipes)}!={graph_recipe}")

    def _to_2d(col: str, expected_dim: int) -> np.ndarray:
        arr = np.asarray(joined[col].to_list(), dtype=np.float32)
        if arr.ndim != 2 or arr.shape[1] != expected_dim:
            raise ValueError(f"DIM_MISMATCH:{col}:expected={expected_dim}:got={arr.shape}")
        if not np.isfinite(arr).all():
            raise ValueError(f"NON_FINITE_VALUES:{col}")
        return arr

    x_pfb1 = _to_2d("pfb1_13", FUSION_DIMS_V1["pfb1"])
    x_graph = _to_2d("graph_64", FUSION_DIMS_V1["graph"])
    x_ae = _to_2d("ae_64", FUSION_DIMS_V1["ae"])
    x_ctx = _to_2d("context_4", FUSION_DIMS_V1["context"])

    matrix = np.ascontiguousarray(np.hstack([x_pfb1, x_graph, x_ae, x_ctx]), dtype=np.float32)
    if matrix.shape[1] != FUSION_DIMS_V1["total"]:
        raise ValueError(f"FUSION_WIDTH_MISMATCH:{matrix.shape[1]}")

    matrix_sha256 = hashlib.sha256(matrix.tobytes()).hexdigest()
    return {
        "schema": "atlas.polars-fusion-145d.v1",
        "graphRecipe": graph_recipe,
        "candidateIds": joined["candidate_id"].to_list(),
        "ordinals": joined["ordinal"].to_list(),
        "matrix": matrix,
        "shape": list(matrix.shape),
        "matrixSha256": f"sha256:{matrix_sha256}",
        "executionPlane": "CPU_POLARS_HOST_RAM",
        "canonicalAuthority": False,
    }


def train_and_eval_xgboost_145d_challenger_v1(
    train_matrix: np.ndarray,
    train_labels: np.ndarray,
    train_ids: list[str],
    eval_matrix: np.ndarray,
    eval_labels: np.ndarray,
    eval_ids: list[str],
    *,
    graph_recipe: GraphRecipeV1 = "GraphSAGE64",
    seed: int = 42,
) -> dict:
    """Offline CPU XGBoost 2nd-pass reranker challenger with strict train/held-out isolation."""
    overlap = set(train_ids).intersection(eval_ids)
    if overlap:
        raise ValueError(f"HELD_OUT_LEAKAGE_DETECTED:{len(overlap)}")
    if train_matrix.shape[1] != FUSION_DIMS_V1["total"] or eval_matrix.shape[1] != FUSION_DIMS_V1["total"]:
        raise ValueError("EXPECTED_145D_FEATURE_MATRIX")

    clf = xgb.XGBClassifier(
        n_estimators=24,
        max_depth=3,
        learning_rate=0.15,
        subsample=0.9,
        tree_method="hist",
        device="cpu",
        n_jobs=4,
        random_state=seed,
        eval_metric="logloss",
    )
    clf.fit(train_matrix, train_labels.astype(np.int32))
    probs = clf.predict_proba(eval_matrix)[:, 1]

    order = np.argsort(-probs)
    ranked_labels = eval_labels[order]
    top_k = min(10, len(ranked_labels))
    precision_at_k = float(np.mean(ranked_labels[:top_k] > 0)) if top_k > 0 else 0.0
    mrr = 0.0
    for idx, lbl in enumerate(ranked_labels, start=1):
        if lbl > 0:
            mrr = 1.0 / idx
            break

    return {
        "schema": "atlas.xgboost-145d-challenger-eval.v1",
        "status": "CHALLENGER_ONLY",
        "canonicalAuthority": False,
        "promotionAuthorized": False,
        "graphRecipe": graph_recipe,
        "trainRows": int(train_matrix.shape[0]),
        "evalRows": int(eval_matrix.shape[0]),
        "heldOutIsolationVerified": True,
        "precisionAt10": round(precision_at_k, 4),
        "mrr": round(mrr, 4),
        "scores": probs.astype(np.float32),
    }


def benchmark_graphsage_vs_gatv2_145d_v1(
    pfb1_df: pl.DataFrame,
    ae_df: pl.DataFrame,
    context_df: pl.DataFrame,
    graphsage_df: pl.DataFrame,
    gatv2_df: pl.DataFrame,
    labels_by_id: dict[str, int],
    train_ids: list[str],
    eval_ids: list[str],
) -> dict:
    """Head-to-head offline 145D benchmark comparing GraphSAGE64 vs GATv2-64 on identical held-out splits."""
    results = {}
    for recipe, g_df in (("GraphSAGE64", graphsage_df), ("GATv2-64", gatv2_df)):
        train_p = pfb1_df.filter(pl.col("candidate_id").is_in(train_ids))
        eval_p = pfb1_df.filter(pl.col("candidate_id").is_in(eval_ids))
        tr = assemble_fusion_145d_polars_v1(train_p, g_df, ae_df, context_df, graph_recipe=recipe)
        ev = assemble_fusion_145d_polars_v1(eval_p, g_df, ae_df, context_df, graph_recipe=recipe)
        tr_y = np.array([labels_by_id[cid] for cid in tr["candidateIds"]], dtype=np.int32)
        ev_y = np.array([labels_by_id[cid] for cid in ev["candidateIds"]], dtype=np.int32)
        ev_res = train_and_eval_xgboost_145d_challenger_v1(
            tr["matrix"], tr_y, tr["candidateIds"],
            ev["matrix"], ev_y, ev["candidateIds"],
            graph_recipe=recipe,
        )
        results[recipe] = {
            "matrixSha256": ev["matrixSha256"],
            "precisionAt10": ev_res["precisionAt10"],
            "mrr": ev_res["mrr"],
        }
    return {
        "schema": "atlas.graphsage-vs-gatv2-145d-benchmark.v1",
        "status": "CHALLENGER_ONLY",
        "canonicalAuthority": False,
        "results": results,
    }

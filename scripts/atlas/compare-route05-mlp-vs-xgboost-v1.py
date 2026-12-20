"""ROUTE-04 / ROUTE-05: MLP vs XGBoost comparison on reviewed EG2 features.

Consumes only a reviewed, frozen v2 dataset with EG2 lineage and independent labels.
The feature producer emits no labels; `diagnosticScore` and the legacy
`observable_reward` are never training targets. Runs group-held-out evaluation for
PyTorch MLP and XGBoost on the exact same split, and writes
`docs/reports/route05-mlp-vs-xgboost-comparison-v1.json` (`canonicalAuthority=False`).
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn
import xgboost as xgb

REPO_ROOT = Path(__file__).resolve().parents[2]
REPORT_PATH = REPO_ROOT / "docs" / "reports" / "route05-mlp-vs-xgboost-comparison-v1.json"
EG2_FEATURE_COLUMNS_V2 = (
    "eg2_cosine_similarity", "eg2_cosine_available", "pagerank_prior",
    "concept_overlap_jaccard", "relation_degree_norm", "chunk_char_len_norm",
)
_SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def _grouped_split_indices(groups: list[str] | None, row_count: int) -> tuple[np.ndarray, np.ndarray, dict[str, Any]]:
    if groups is None:
        split_idx = max(4, int(round(row_count * 0.7)))
        return np.arange(split_idx), np.arange(split_idx, row_count), {"mode": "legacy_fixture_row_split"}
    if len(groups) != row_count or any(not str(group).strip() for group in groups):
        raise ValueError("QUERY_GROUP_IDS_REQUIRED_FOR_GROUPED_SPLIT")
    unique_groups = sorted(set(groups))
    if len(unique_groups) < 2:
        raise ValueError("HELD_OUT_REQUIRES_AT_LEAST_TWO_QUERY_GROUPS")
    eval_group_count = max(1, int(np.ceil(len(unique_groups) * 0.3)))
    eval_groups = set(unique_groups[-eval_group_count:])
    train_idx = np.asarray([idx for idx, group in enumerate(groups) if group not in eval_groups], dtype=np.int64)
    eval_idx = np.asarray([idx for idx, group in enumerate(groups) if group in eval_groups], dtype=np.int64)
    if train_idx.size < 4 or eval_idx.size < 2:
        raise ValueError("GROUPED_SPLIT_TOO_SMALL")
    return train_idx, eval_idx, {
        "mode": "query_group_holdout",
        "trainGroups": sorted(set(groups[idx] for idx in train_idx)),
        "evalGroups": sorted(set(groups[idx] for idx in eval_idx)),
    }


def qualified_split_indices_v1(groups: list[str] | None, families: list[str] | None, row_count: int, seed: int = 42):
    """Reuse the ranking alignment split owner for transitive source isolation."""
    if families is None:
        return _grouped_split_indices(groups, row_count)
    if groups is None or len(groups) != row_count or any(not isinstance(g, str) or not g.strip() for g in groups):
        raise ValueError("QUERY_GROUP_IDS_REQUIRED_FOR_GROUPED_SPLIT")
    if len(families) != row_count or any(not isinstance(f, str) or not f.strip() for f in families):
        raise ValueError("SOURCE_FAMILY_IDS_REQUIRED_FOR_LEAKAGE_CHECK")
    if str(REPO_ROOT / "python") not in sys.path:
        sys.path.insert(0, str(REPO_ROOT / "python"))
    from atlas_compute.ranking_alignment_v1 import AlignedCandidate, split_by_query
    # Only query and family identities participate in this split. The family key
    # also joins repeated source identities across queries.
    rows = tuple(AlignedCandidate(g, f, 0.0, (), (), (), f) for g, f in zip(groups, families))
    try:
        _, _, heldout = split_by_query(rows, seed=seed, train_fraction=.55, validation_fraction=.15, require_source_family_isolation=True)
    except ValueError as error:
        if str(error) == "RANK_NEEDS_THREE_QUERY_GROUPS":
            raise ValueError("SOURCE_FAMILY_COMPONENTS_INSUFFICIENT") from error
        raise
    eval_groups = {r.qid for r in heldout}
    train_idx = np.asarray([i for i, g in enumerate(groups) if g not in eval_groups], dtype=np.int64)
    eval_idx = np.asarray([i for i, g in enumerate(groups) if g in eval_groups], dtype=np.int64)
    if train_idx.size < 4 or eval_idx.size < 2:
        raise ValueError("GROUPED_SPLIT_TOO_SMALL")
    if {families[i] for i in train_idx} & {families[i] for i in eval_idx}:
        raise ValueError("SOURCE_FAMILY_LEAKAGE_ACROSS_GROUP_SPLIT")
    return train_idx, eval_idx, {
        "mode": "source_family_component_holdout", "seed": seed,
        "trainGroups": sorted({groups[i] for i in train_idx}), "evalGroups": sorted(eval_groups),
        "sourceFamilyOverlap": 0,
    }


def _dcg_at_k(relevances: np.ndarray, k: int) -> float:
    rel = relevances[:k]
    if rel.size == 0:
        return 0.0
    discounts = np.log2(np.arange(2, rel.size + 2))
    return float(np.sum(np.expm1(np.log(2.0) * rel) / discounts))


def _ndcg_at_k(y_true: np.ndarray, y_pred: np.ndarray, k: int = 5) -> float:
    # Match the existing 13D v1 evaluator's stable input-order tie handling.
    order_pred = np.argsort(-y_pred, kind="stable")
    order_ideal = np.argsort(-y_true, kind="stable")
    ideal = _dcg_at_k(y_true[order_ideal], k)
    if ideal <= 0.0:
        return 0.0
    return float(_dcg_at_k(y_true[order_pred], k) / ideal)


def grouped_ndcg_at_k_v1(
    y_true: np.ndarray, y_pred: np.ndarray, groups: list[str] | None, k: int = 5,
) -> float:
    """Macro-average query NDCG. Zero-gain queries contribute zero."""
    truth = np.asarray(y_true, dtype=np.float64).reshape(-1)
    scores = np.asarray(y_pred, dtype=np.float64).reshape(-1)
    if k < 1 or not len(truth) or truth.shape != scores.shape or not np.all(np.isfinite(truth)) or not np.all(np.isfinite(scores)) or np.any(truth < 0) or np.any(truth > 4):
        raise ValueError("NDCG_INPUT_INVALID")
    if groups is None:
        return _ndcg_at_k(truth, scores, k)
    if len(groups) != len(truth) or any(not isinstance(group, str) or not group.strip() for group in groups):
        raise ValueError("NDCG_QUERY_GROUPS_INVALID")
    indices: dict[str, list[int]] = {}
    for index, group in enumerate(groups):
        indices.setdefault(group, []).append(index)
    return float(np.mean([_ndcg_at_k(truth[idx], scores[idx], k) for idx in indices.values()]))


def run_frozen_mlp_vs_xgboost_v1(
    features: np.ndarray,
    targets: np.ndarray,
    *,
    seed: int = 42,
    epochs: int = 60,
    query_groups: list[str] | None = None,
    source_families: list[str] | None = None,
) -> dict[str, Any]:
    """Train and evaluate PyTorch MLP and XGBoost on the identical frozen split."""
    x = np.asarray(features, dtype=np.float32)
    y = np.asarray(targets, dtype=np.float32).reshape(-1)
    if x.ndim != 2 or x.shape[0] < 6:
        raise ValueError("FROZEN_SPLIT_REQUIRES_AT_LEAST_6_ROWS")

    train_idx, eval_idx, split_receipt = qualified_split_indices_v1(query_groups, source_families, x.shape[0], seed)
    if source_families is not None:
        if len(source_families) != x.shape[0] or any(not str(v).strip() for v in source_families):
            raise ValueError("SOURCE_FAMILY_IDS_REQUIRED_FOR_LEAKAGE_CHECK")
        train_families = {source_families[i] for i in train_idx}
        eval_families = {source_families[i] for i in eval_idx}
        if train_families & eval_families:
            raise ValueError("SOURCE_FAMILY_LEAKAGE_ACROSS_GROUP_SPLIT")
    x_train, x_eval = x[train_idx], x[eval_idx]
    y_train, y_eval = y[train_idx], y[eval_idx]
    eval_groups = [query_groups[i] for i in eval_idx] if query_groups is not None else None
    if not np.all(np.isfinite(y_train)) or not np.all(np.isfinite(y_eval)):
        raise ValueError("RELEVANCE_TARGET_NONFINITE")
    # Imputation is a model-input transform fitted on training rows only. The
    # exported source feature remains null/NaN and eg2_cosine_available carries
    # the missingness mask into both models.
    train_medians = np.nanmedian(x_train, axis=0)
    train_medians = np.where(np.isfinite(train_medians), train_medians, 0.0).astype(np.float32)
    x_train = np.where(np.isfinite(x_train), x_train, train_medians).astype(np.float32)
    x_eval = np.where(np.isfinite(x_eval), x_eval, train_medians).astype(np.float32)

    tensor_checksum = f"sha256:{hashlib.sha256(x.tobytes()).hexdigest()}"

    # 1. PyTorch MLP (ROUTE-04)
    torch.manual_seed(seed)
    t0 = time.perf_counter()
    model = nn.Sequential(
        nn.Linear(x.shape[1], 16),
        nn.ReLU(),
        nn.Linear(16, 1),
    )
    opt = torch.optim.Adam(model.parameters(), lr=0.02)
    loss_fn = nn.MSELoss()
    tx_tr = torch.from_numpy(x_train)
    ty_tr = torch.from_numpy(y_train).unsqueeze(1)
    for _ in range(epochs):
        opt.zero_grad()
        pred = model(tx_tr)
        loss = loss_fn(pred, ty_tr)
        loss.backward()
        opt.step()
    with torch.no_grad():
        mlp_pred = model(torch.from_numpy(x_eval)).squeeze(1).numpy()
    mlp_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    # 2. XGBoost (ROUTE-05) on the identical frozen split
    t1 = time.perf_counter()
    if query_groups is None:
        xgb_reg = xgb.XGBRegressor(n_estimators=24, max_depth=3, learning_rate=0.15, random_state=seed, n_jobs=1)
        xgb_reg.fit(x_train, y_train)
        xgb_pred = xgb_reg.predict(x_eval).astype(np.float32)
        xgb_objective = "reg:squarederror"
    else:
        # Ranking gradients require contiguous query groups. Restore prediction
        # order by predicting on the original evaluation matrix.
        train_groups = [query_groups[i] for i in train_idx]
        order = sorted(range(len(train_groups)), key=lambda i: train_groups[i])
        ordered_groups = [train_groups[i] for i in order]
        sizes = [sum(g == label for g in ordered_groups) for label in sorted(set(ordered_groups))]
        dtrain = xgb.DMatrix(x_train[order], label=y_train[order])
        dtrain.set_group(sizes)
        booster = xgb.train({"objective": "rank:ndcg", "ndcg_exp_gain": False,
                             "max_depth": 3, "eta": 0.15, "seed": seed, "nthread": 1,
                             "tree_method": "hist"}, dtrain, num_boost_round=24)
        xgb_pred = booster.predict(xgb.DMatrix(x_eval)).astype(np.float32)
        xgb_objective = "rank:ndcg"
    xgb_ms = round((time.perf_counter() - t1) * 1000.0, 3)

    return {
        "schema": "atlas.route05-mlp-vs-xgboost.v1",
        "frozenTensorChecksum": tensor_checksum,
        "trainRows": int(x_train.shape[0]),
        "evalRows": int(x_eval.shape[0]),
        "pytorchMlp": {
            "evalMse": round(float(np.mean((mlp_pred - y_eval) ** 2)), 6),
            "evalNdcg5": round(grouped_ndcg_at_k_v1(y_eval, mlp_pred, eval_groups, k=5), 6),
            "elapsedMs": mlp_ms,
        },
        "xgboost": {
            "objective": xgb_objective,
            "evalMse": round(float(np.mean((xgb_pred - y_eval) ** 2)), 6),
            "evalNdcg5": round(grouped_ndcg_at_k_v1(y_eval, xgb_pred, eval_groups, k=5), 6),
            "elapsedMs": xgb_ms,
        },
        "identicalFrozenSplit": True,
        "split": split_receipt,
        "ndcgAggregation": "QUERY_MACRO" if eval_groups is not None else "LEGACY_FIXTURE_POOLED",
        "missingFeatureHandling": "TRAIN_ONLY_MEDIAN_WITH_EXPLICIT_AVAILABILITY_MASK",
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def main() -> int:
    manifest_path = REPO_ROOT / "frozen_corpus" / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        training_input = manifest.get("tournamentInput") or {}
        input_path = (REPO_ROOT / str(training_input.get("path") or "")).resolve()
        input_path.relative_to((REPO_ROOT / "frozen_corpus").resolve())
        input_sha = "sha256:" + hashlib.sha256(input_path.read_bytes()).hexdigest()
    except (OSError, ValueError, json.JSONDecodeError):
        manifest, training_input, input_path, input_sha = {}, {}, None, None
    if (
        manifest.get("trainingEligible") is not True
        or training_input.get("featureSchema") != "atlas.graphrag-oak-matrix-eg2.v2"
        or training_input.get("labelSource") != "INDEPENDENTLY_REVIEWED_GOLD"
        or training_input.get("queryGroupSplitVerified") is not True
        or training_input.get("sourceFamilySplitVerified") is not True
        or training_input.get("representationId") != "semantic_768_eg2_trt_rtx_v1"
        or training_input.get("queryRecipeId") != "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
        or input_path is None
        or input_sha != training_input.get("sha256")
    ):
        print(json.dumps({"status": "BLOCKED_NO_REVIEWED_EG2_XGBOOST_DATASET", "manifestPath": str(manifest_path), "modelsFit": False, "writesPerformed": False}))
        return 2

    required = {
        "query_group_id", "candidate_ordinal", "chunk_id", "source_ref", "source_family", "source_id", "source_revision", "workspace_revision",
        "content_hash", "representation_id", "model_revision", "input_sha256", "query_recipe_id",
        "query_input_sha256", "graph_revision", "relevance_label", "label_review_id", *EG2_FEATURE_COLUMNS_V2,
    }
    rows: list[list[float]] = []
    targets: list[float] = []
    groups: list[str] = []
    families: list[str] = []
    with input_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        if not required.issubset(set(reader.fieldnames or [])):
            print(json.dumps({"status": "BLOCKED_REVIEWED_DATASET_SCHEMA_MISMATCH", "modelsFit": False, "writesPerformed": False}))
            return 2
        seen_ordinals: set[tuple[str, str]] = set()
        seen_candidates: set[tuple[str, str, str]] = set()
        for row in reader:
            if row["representation_id"] != training_input.get("representationId") or row["query_recipe_id"] != training_input.get("queryRecipeId") or row["model_revision"] != training_input.get("modelRevision"):
                raise ValueError("EG2_TRAINING_REPRESENTATION_MISMATCH")
            if not _UUID.fullmatch(row["source_id"]) or not all(_SHA256.fullmatch(row[name]) for name in ("source_revision", "workspace_revision", "content_hash", "input_sha256", "query_input_sha256", "graph_revision")):
                raise ValueError("EG2_TRAINING_LINEAGE_INVALID")
            if not all(row[name].strip() for name in ("chunk_id", "source_ref", "source_family", "query_group_id", "candidate_ordinal")):
                raise ValueError("EG2_TRAINING_IDENTITY_FIELDS_REQUIRED")
            ordinal_key = (row["query_group_id"], row["candidate_ordinal"])
            candidate_key = (row["query_group_id"], row["source_id"], row["model_revision"])
            if ordinal_key in seen_ordinals or candidate_key in seen_candidates:
                raise ValueError("EG2_TRAINING_CANDIDATE_DUPLICATE")
            seen_ordinals.add(ordinal_key)
            seen_candidates.add(candidate_key)
            if not row["label_review_id"].strip():
                raise ValueError("INDEPENDENT_LABEL_REVIEW_ID_REQUIRED")
            label = float(row["relevance_label"])
            if not 0.0 <= label <= 4.0:
                raise ValueError("RELEVANCE_LABEL_OUT_OF_RANGE")
            raw = [float(row[name]) if row[name].strip() else float("nan") for name in EG2_FEATURE_COLUMNS_V2]
            if raw[1] not in (0.0, 1.0) or (raw[1] == 0.0 and not np.isnan(raw[0])) or (raw[1] == 1.0 and not np.isfinite(raw[0])):
                raise ValueError("EG2_COSINE_MASK_VALUE_MISMATCH")
            if not np.all(np.isfinite(np.asarray(raw[1:], dtype=np.float32))):
                raise ValueError("EG2_TRAINING_FEATURE_NONFINITE")
            rows.append(raw)
            targets.append(label)
            groups.append(row["query_group_id"])
            families.append(row["source_family"])

    res = run_frozen_mlp_vs_xgboost_v1(
        np.asarray(rows, dtype=np.float32), np.asarray(targets, dtype=np.float32),
        query_groups=groups, source_families=families,
    )
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**res, "reportPath": str(REPORT_PATH)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

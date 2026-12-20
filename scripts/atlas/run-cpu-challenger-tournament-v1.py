"""Unified CPU-vs-CPU challenger tournament on the frozen ROUTE-05 / DOC-14 split.

Compares 5 deterministic CPU challengers on the identical frozen train/eval split:
  1. cosine_baseline (raw col-0 dense cosine)
  2. hybrid_rrf_prior (uniform feature-mean fusion)
  3. ewin_tang_low_rank (rank-2 SVD ridge projection)
  4. pytorch_mlp (reused from compare-route05-mlp-vs-xgboost-v1.py)
  5. xgboost_ranker (reused from compare-route05-mlp-vs-xgboost-v1.py)

Read-only / non-canonical (`canonicalAuthority=False`, `writesPerformed=False`).
"""

from __future__ import annotations

import csv
import hashlib
import importlib.util
import json
import re
import time
from pathlib import Path
from typing import Any

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
REPORT_PATH = REPO_ROOT / "docs" / "reports" / "cpu-challenger-tournament-v1.json"
_SHA256 = re.compile(r"^sha256:[0-9a-f]{64}$")
_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)


def route05_feature_columns() -> tuple[str, ...]:
    return (
        "eg2_cosine_similarity", "eg2_cosine_available", "pagerank_prior",
        "concept_overlap_jaccard", "relation_degree_norm", "chunk_char_len_norm",
    )


def _load_route05_module():
    mod_path = REPO_ROOT / "scripts" / "atlas" / "compare-route05-mlp-vs-xgboost-v1.py"
    spec = importlib.util.spec_from_file_location("compare_route05_mlp_vs_xgboost_v1", mod_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {mod_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _score_predictions(ndcg_fn, y_eval: np.ndarray, y_pred: np.ndarray, elapsed_ms: float, name: str, groups: list[str] | None = None) -> dict[str, Any]:
    return {
        "name": name,
        "evalMse": round(float(np.mean((y_pred - y_eval) ** 2)), 6),
        "evalNdcg5": round(float(ndcg_fn(y_eval, y_pred, groups, k=5)), 6),
        "elapsedMs": round(float(elapsed_ms), 3),
    }


def run_cpu_challenger_tournament_v1(
    features: np.ndarray,
    targets: np.ndarray,
    *,
    seed: int = 42,
    epochs: int = 60,
    query_groups: list[str] | None = None,
    source_families: list[str] | None = None,
) -> dict[str, Any]:
    route05 = _load_route05_module()
    base = route05.run_frozen_mlp_vs_xgboost_v1(
        features, targets, seed=seed, epochs=epochs,
        query_groups=query_groups, source_families=source_families,
    )

    n = features.shape[0]
    train_idx, eval_idx, _ = route05.qualified_split_indices_v1(query_groups, source_families, n, seed)
    x_train, x_eval = features[train_idx], features[eval_idx]
    y_train, y_eval = targets[train_idx], targets[eval_idx]
    eval_groups = [query_groups[i] for i in eval_idx] if query_groups is not None else None
    train_medians = np.nanmedian(x_train, axis=0)
    train_medians = np.where(np.isfinite(train_medians), train_medians, 0.0).astype(np.float32)
    x_train = np.where(np.isfinite(x_train), x_train, train_medians)
    x_eval = np.where(np.isfinite(x_eval), x_eval, train_medians)

    # 1. cosine_baseline (col 0)
    t0 = time.perf_counter()
    cos_pred = np.clip(x_eval[:, 0], 0.0, 1.0)
    cos_ms = (time.perf_counter() - t0) * 1000.0

    # 2. hybrid_rrf_prior (mean across 5 normalized features)
    t1 = time.perf_counter()
    hyb_pred = np.clip(np.mean(x_eval, axis=1), 0.0, 1.0)
    hyb_ms = (time.perf_counter() - t1) * 1000.0

    # 3. ewin_tang_low_rank (rank-2 SVD ridge projection fit on x_train)
    t2 = time.perf_counter()
    rank = min(2, x_train.shape[0], x_train.shape[1])
    _u, _s, vt = np.linalg.svd(x_train, full_matrices=False)
    basis = vt[:rank].T
    z_train = x_train @ basis
    z_eval = x_eval @ basis
    lam = 1e-2
    w = np.linalg.solve(z_train.T @ z_train + lam * np.eye(rank, dtype=np.float32), z_train.T @ y_train)
    svd_pred = np.clip(z_eval @ w, 0.0, 1.0)
    svd_ms = (time.perf_counter() - t2) * 1000.0

    standings = [
        _score_predictions(route05.grouped_ndcg_at_k_v1, y_eval, cos_pred, cos_ms, "cosine_baseline", eval_groups),
        _score_predictions(route05.grouped_ndcg_at_k_v1, y_eval, hyb_pred, hyb_ms, "hybrid_rrf_prior", eval_groups),
        _score_predictions(route05.grouped_ndcg_at_k_v1, y_eval, svd_pred, svd_ms, "ewin_tang_low_rank", eval_groups),
        {"name": "pytorch_mlp", **base["pytorchMlp"]},
        {"name": "xgboost_ranker", **base["xgboost"]},
    ]
    standings.sort(key=lambda row: (-row["evalNdcg5"], row["evalMse"], row["elapsedMs"], row["name"]))

    return {
        "schema": "atlas.cpu-challenger-tournament.v1",
        "frozenTensorChecksum": base["frozenTensorChecksum"],
        "trainRows": base["trainRows"],
        "evalRows": base["evalRows"],
        "challengerCount": len(standings),
        "winner": standings[0]["name"],
        "standings": standings,
        "identicalFrozenSplit": True,
        "ndcgAggregation": base["ndcgAggregation"],
        "split": base["split"],
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def main() -> int:
    manifest_path = REPO_ROOT / "frozen_corpus" / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        manifest = {}
    if not isinstance(manifest, dict):
        manifest = {}
    tournament_input = manifest.get("tournamentInput")
    counts = manifest.get("counts", {})
    if not isinstance(counts, dict):
        counts = {}
    if (
        manifest.get("trainingEligible") is not True
        or not isinstance(tournament_input, dict)
        or tournament_input.get("featureSchema") != "atlas.graphrag-oak-matrix-eg2.v2"
        or tournament_input.get("labelSource") != "INDEPENDENTLY_REVIEWED_GOLD"
        or tournament_input.get("queryGroupSplitVerified") is not True
        or tournament_input.get("sourceFamilySplitVerified") is not True
        or tournament_input.get("representationId") != "semantic_768_eg2_trt_rtx_v1"
        or tournament_input.get("queryRecipeId") != "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
    ):
        print(json.dumps({
            "schema": "atlas.cpu-challenger-tournament-preflight.v1",
            "status": "BLOCKED_NO_REVIEWED_FROZEN_TOURNAMENT_INPUT",
            "manifestPath": str(manifest_path),
            "trainingEligible": manifest.get("trainingEligible") is True,
            "qualifiedRows": counts.get("qualifiedRows", 0),
            "writesPerformed": False,
            "modelsFit": False,
            "reportWritten": False,
        }, indent=2))
        return 2

    input_rel = tournament_input.get("path")
    expected_sha = tournament_input.get("sha256")
    if not isinstance(input_rel, str) or not isinstance(expected_sha, str) or not expected_sha.startswith("sha256:"):
        print("BLOCKED_TOURNAMENT_INPUT_BINDING_MISSING")
        return 2
    csv_path = (REPO_ROOT / input_rel).resolve()
    frozen_root = (REPO_ROOT / "frozen_corpus").resolve()
    try:
        csv_path.relative_to(frozen_root)
    except ValueError:
        print("BLOCKED_TOURNAMENT_INPUT_OUTSIDE_FROZEN_CORPUS")
        return 2
    try:
        actual_sha = "sha256:" + hashlib.sha256(csv_path.read_bytes()).hexdigest()
    except OSError:
        print("BLOCKED_TOURNAMENT_INPUT_UNREADABLE")
        return 2
    if actual_sha != expected_sha:
        print("BLOCKED_TOURNAMENT_INPUT_RECEIPT_MISMATCH")
        return 2

    required = {
        "query_group_id", "candidate_ordinal", "chunk_id", "source_ref", "source_family", "source_id", "source_revision", "workspace_revision",
        "content_hash", "representation_id", "model_revision", "input_sha256", "query_recipe_id",
        "query_input_sha256", "graph_revision", "relevance_label", "label_review_id", *route05_feature_columns(),
    }
    rows: list[list[float]] = []
    targets: list[float] = []
    groups: list[str] = []
    families: list[str] = []
    with csv_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        if not required.issubset(set(reader.fieldnames or [])):
            print("BLOCKED_REVIEWED_DATASET_SCHEMA_MISMATCH")
            return 2
        seen_ordinals: set[tuple[str, str]] = set()
        seen_candidates: set[tuple[str, str, str]] = set()
        for r in reader:
            if r["representation_id"] != tournament_input.get("representationId") or r["query_recipe_id"] != tournament_input.get("queryRecipeId") or r["model_revision"] != tournament_input.get("modelRevision"):
                raise ValueError("EG2_TRAINING_REPRESENTATION_MISMATCH")
            if not _UUID.fullmatch(r["source_id"]) or not all(_SHA256.fullmatch(r[name]) for name in ("source_revision", "workspace_revision", "content_hash", "input_sha256", "query_input_sha256", "graph_revision")):
                raise ValueError("EG2_TRAINING_LINEAGE_INVALID")
            if not all(r[name].strip() for name in ("chunk_id", "source_ref", "source_family", "query_group_id", "candidate_ordinal")):
                raise ValueError("EG2_TRAINING_IDENTITY_FIELDS_REQUIRED")
            ordinal_key = (r["query_group_id"], r["candidate_ordinal"])
            candidate_key = (r["query_group_id"], r["source_id"], r["model_revision"])
            if ordinal_key in seen_ordinals or candidate_key in seen_candidates:
                raise ValueError("EG2_TRAINING_CANDIDATE_DUPLICATE")
            seen_ordinals.add(ordinal_key)
            seen_candidates.add(candidate_key)
            if not r["label_review_id"].strip():
                raise ValueError("INDEPENDENT_LABEL_REVIEW_ID_REQUIRED")
            label = float(r["relevance_label"])
            if not 0 <= label <= 4:
                raise ValueError("RELEVANCE_LABEL_OUT_OF_RANGE")
            raw = [float(r[name]) if r[name].strip() else float("nan") for name in route05_feature_columns()]
            if raw[1] not in (0.0, 1.0) or (raw[1] == 0.0 and not np.isnan(raw[0])) or (raw[1] == 1.0 and not np.isfinite(raw[0])):
                raise ValueError("EG2_COSINE_MASK_VALUE_MISMATCH")
            if not np.all(np.isfinite(np.asarray(raw[1:], dtype=np.float32))):
                raise ValueError("EG2_TRAINING_FEATURE_NONFINITE")
            targets.append(label)
            rows.append(raw)
            groups.append(r["query_group_id"])
            families.append(r["source_family"])

    res = run_cpu_challenger_tournament_v1(
        np.asarray(rows, dtype=np.float32), np.asarray(targets, dtype=np.float32),
        query_groups=groups, source_families=families,
    )
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({**res, "reportPath": str(REPORT_PATH)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

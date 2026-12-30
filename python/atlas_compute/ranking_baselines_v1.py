"""CPU-only shadow baselines over frozen aligned candidate rows.

Reuse canonical ranking-alignment-v1; never auto-promote model checkpoints.
Imports optional sklearn/torch only inside the corresponding trainer.
"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
import json
import math
import re
from .ranking_feature_layout_v2 import LAYOUT, encode_cpu

def to_matrices(rows):
    import numpy as np
    if not rows:
        raise ValueError("RANK_NO_ROWS")
    # Keep baseline column order and missing-mask semantics owned by V2 layout.
    _, _, x = encode_cpu(rows)
    y = np.asarray([r.label for r in rows], dtype=np.float32)
    return x, y

def fit_logistic(train):
    """Binary relevance baseline. Requires actual 0/1 labels."""
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    x, y = to_matrices(train)
    if not set(y.tolist()).issubset({0., 1.}) or len(set(y.tolist())) < 2:
        raise ValueError("RANK_LOGISTIC_BINARY_LABELS_REQUIRED")
    return make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=42)).fit(x, y)


def predict_binary_probability_v1(model, rows):
    """Return positive-class probabilities with strict shape/range checks for evaluation only."""
    import numpy as np
    x, _ = to_matrices(rows)
    if not hasattr(model, "predict_proba"):
        raise ValueError("RANK_BINARY_PROBABILITY_MODEL_REQUIRED")
    probabilities = np.asarray(model.predict_proba(x), dtype=np.float64)
    if probabilities.shape != (len(rows), 2) or not np.isfinite(probabilities).all():
        raise ValueError("RANK_BINARY_PROBABILITY_SHAPE_INVALID")
    positive = probabilities[:, 1]
    if ((positive < 0) | (positive > 1)).any():
        raise ValueError("RANK_BINARY_PROBABILITY_RANGE_INVALID")
    return positive

@dataclass(frozen=True)
class EarlyStoppingStateV1:
    best_metric: float | None = None
    best_epoch: int | None = None
    stale_epochs: int = 0
    should_stop: bool = False

def query_group_batches_v1(rows, *, queries_per_batch: int, seed: int, epoch: int):
    """Return deterministic row-index batches without splitting query groups."""
    import numpy as np
    if not isinstance(queries_per_batch, int) or isinstance(queries_per_batch, bool) or queries_per_batch < 1:
        raise ValueError("RANK_QUERY_BATCH_SIZE_INVALID")
    if not isinstance(epoch, int) or isinstance(epoch, bool) or epoch < 0:
        raise ValueError("RANK_EPOCH_INVALID")
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        raise ValueError("RANK_SEED_INVALID")
    grouped: dict[str, list[int]] = {}
    for index, row in enumerate(rows):
        qid = str(getattr(row, "qid", "") or "").strip()
        if not qid:
            raise ValueError("RANK_QUERY_ID_MISSING")
        grouped.setdefault(qid, []).append(index)
    if not grouped:
        raise ValueError("RANK_NO_ROWS")
    query_ids = sorted(grouped)
    order = np.random.default_rng(seed + epoch).permutation(len(query_ids))
    batches = []
    for start in range(0, len(order), queries_per_batch):
        batch_indices = []
        for position in order[start : start + queries_per_batch]:
            batch_indices.extend(grouped[query_ids[int(position)]])
        batches.append(tuple(batch_indices))
    return tuple(batches)

def update_early_stopping_v1(
    state: EarlyStoppingStateV1,
    *,
    metric: float,
    epoch: int,
    patience: int,
    min_delta: float = 0.0,
) -> tuple[EarlyStoppingStateV1, bool]:
    """Pure lower-is-better early-stopping transition; does not train or save state."""
    if isinstance(metric, bool) or not math.isfinite(float(metric)):
        raise ValueError("RANK_VALIDATION_METRIC_NONFINITE")
    if not isinstance(epoch, int) or isinstance(epoch, bool) or epoch < 0:
        raise ValueError("RANK_EPOCH_INVALID")
    if not isinstance(patience, int) or isinstance(patience, bool) or patience < 1:
        raise ValueError("RANK_EARLY_STOP_PATIENCE_INVALID")
    if isinstance(min_delta, bool) or not math.isfinite(float(min_delta)) or min_delta < 0:
        raise ValueError("RANK_EARLY_STOP_MIN_DELTA_INVALID")
    value = float(metric)
    improved = state.best_metric is None or value < state.best_metric - min_delta
    if improved:
        next_state = EarlyStoppingStateV1(value, epoch, 0, False)
    else:
        stale = state.stale_epochs + 1
        next_state = EarlyStoppingStateV1(state.best_metric, state.best_epoch, stale, stale >= patience)
    return next_state, improved

def clip_grad_norm_cpu_v1(parameters, *, max_norm: float) -> float:
    """Apply bounded CPU gradient clipping; caller controls whether an optimizer steps."""
    import torch
    if isinstance(max_norm, bool) or not math.isfinite(float(max_norm)) or max_norm <= 0:
        raise ValueError("RANK_GRAD_CLIP_MAX_NORM_INVALID")
    params = tuple(parameters)
    if not params:
        raise ValueError("RANK_GRAD_CLIP_PARAMETERS_REQUIRED")
    if any(getattr(parameter, "device", None) is None or parameter.device.type != "cpu" for parameter in params):
        raise ValueError("RANK_CPU_MODEL_DEVICE_REQUIRED")
    norm = torch.nn.utils.clip_grad_norm_(params, float(max_norm), error_if_nonfinite=True)
    return float(norm.detach().cpu().item())

def checkpoint_state_sha256_v1(state_dict) -> str:
    """Hash a deterministic CPU state mapping without writing a checkpoint artifact."""
    import numpy as np
    if not isinstance(state_dict, dict) or not state_dict:
        raise ValueError("RANK_CHECKPOINT_STATE_REQUIRED")
    if any(not isinstance(name, str) or not name for name in state_dict):
        raise ValueError("RANK_CHECKPOINT_STATE_NAME_INVALID")
    digest = hashlib.sha256()
    for name in sorted(state_dict):
        value = state_dict[name]
        if hasattr(value, "detach"):
            if value.device.type != "cpu":
                raise ValueError("RANK_CHECKPOINT_CPU_STATE_REQUIRED")
            value = value.detach().contiguous().numpy()
        array = np.asarray(value)
        if array.dtype.kind not in "fiu" or not np.isfinite(array).all():
            raise ValueError("RANK_CHECKPOINT_STATE_VALUE_INVALID")
        canonical = np.ascontiguousarray(array)
        header = json.dumps(
            {"name": name, "dtype": canonical.dtype.str, "shape": canonical.shape},
            sort_keys=True, separators=(",", ":"),
        ).encode("utf-8")
        digest.update(len(header).to_bytes(8, "little"))
        digest.update(header)
        digest.update(canonical.tobytes())
    return digest.hexdigest()

def build_mlp_checkpoint_receipt_v1(
    state_dict,
    *,
    model_revision: str,
    dataset_sha256: str,
    feature_layout_sha256: str,
    seed: int,
) -> dict[str, object]:
    """Build a non-persisting receipt proposal bound to data/layout/model checksums."""
    for name, value in (("dataset", dataset_sha256), ("feature layout", feature_layout_sha256)):
        if not isinstance(value, str) or re.fullmatch(r"[0-9a-f]{64}", value) is None:
            raise ValueError(f"RANK_CHECKPOINT_{name.upper().replace(' ', '_')}_SHA256_INVALID")
    if not isinstance(model_revision, str) or not model_revision.strip():
        raise ValueError("RANK_CHECKPOINT_MODEL_REVISION_REQUIRED")
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        raise ValueError("RANK_SEED_INVALID")
    payload = {
        "schema": "atlas.cpu-ranking-mlp-checkpoint-receipt.v1",
        "model_revision": model_revision.strip(),
        "dataset_sha256": dataset_sha256,
        "feature_layout_sha256": feature_layout_sha256,
        "state_sha256": checkpoint_state_sha256_v1(state_dict),
        "seed": seed,
        "artifact_written": False,
        "promotion_authorized": False,
        "canonical_authority": False,
    }
    receipt = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return {**payload, "receipt_sha256": receipt}

def fit_mlp_cpu(train, *, epochs=25, seed=42, max_grad_norm=1.0):
    """Tiny MLP CPU-only challenger; train-only normalization."""
    import numpy as np
    import torch
    x, y = to_matrices(train)
    if not isinstance(epochs, int) or isinstance(epochs, bool) or epochs < 1:
        raise ValueError("RANK_EPOCHS_INVALID")
    if isinstance(max_grad_norm, bool) or not math.isfinite(float(max_grad_norm)) or max_grad_norm <= 0:
        raise ValueError("RANK_GRAD_CLIP_MAX_NORM_INVALID")
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        raise ValueError("RANK_SEED_INVALID")
    torch.manual_seed(seed)
    mean = x.mean(axis=0)
    std = x.std(axis=0)
    std = np.where(std < 1e-6, 1., std)
    x_tensor = torch.as_tensor((x - mean) / std)
    y_tensor = torch.as_tensor(y.reshape(-1, 1))
    model = torch.nn.Sequential(torch.nn.Linear(x.shape[1], 32), torch.nn.ReLU(), torch.nn.Linear(32, 1))
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3)
    for _ in range(epochs):
        opt.zero_grad(set_to_none=True)
        loss = torch.nn.functional.mse_loss(model(x_tensor), y_tensor)
        loss.backward()
        clip_grad_norm_cpu_v1(model.parameters(), max_norm=max_grad_norm)
        opt.step()
    model.eval()
    return model, mean, std

@dataclass(frozen=True)
class MLPTrainingResultV1:
    fitted: tuple[object, object, object]
    epochs_run: int
    best_epoch: int
    best_validation_mse: float
    checkpoint_receipt: dict[str, object]
    source_family_isolation: str

def fit_mlp_cpu_grouped_v1(
    train,
    validation,
    *,
    dataset_sha256: str,
    model_revision: str,
    epochs: int = 25,
    seed: int = 42,
    max_grad_norm: float = 1.0,
    queries_per_batch: int = 4,
    patience: int = 4,
    min_delta: float = 0.0,
    require_source_family_isolation: bool = True,
) -> MLPTrainingResultV1:
    """Train the CPU challenger with grouped batches and validation early stopping.

    This function returns an in-memory challenger and a non-persisting receipt
    proposal. It does not establish source-family identity, write a checkpoint,
    authorize promotion, or admit caller-supplied data for training.
    """
    if not train or not validation:
        raise ValueError("RANK_TRAIN_AND_VALIDATION_ROWS_REQUIRED")
    if not isinstance(epochs, int) or isinstance(epochs, bool) or epochs < 1:
        raise ValueError("RANK_EPOCHS_INVALID")
    if not isinstance(patience, int) or isinstance(patience, bool) or patience < 1:
        raise ValueError("RANK_EARLY_STOP_PATIENCE_INVALID")
    if isinstance(min_delta, bool) or not math.isfinite(float(min_delta)) or min_delta < 0:
        raise ValueError("RANK_EARLY_STOP_MIN_DELTA_INVALID")
    if not isinstance(seed, int) or isinstance(seed, bool) or seed < 0:
        raise ValueError("RANK_SEED_INVALID")
    if isinstance(max_grad_norm, bool) or not math.isfinite(float(max_grad_norm)) or max_grad_norm <= 0:
        raise ValueError("RANK_GRAD_CLIP_MAX_NORM_INVALID")
    if not isinstance(queries_per_batch, int) or isinstance(queries_per_batch, bool) or queries_per_batch < 1:
        raise ValueError("RANK_QUERY_BATCH_SIZE_INVALID")
    if not isinstance(dataset_sha256, str) or re.fullmatch(r"[0-9a-f]{64}", dataset_sha256) is None:
        raise ValueError("RANK_CHECKPOINT_DATASET_SHA256_INVALID")
    if not isinstance(model_revision, str) or not model_revision.strip():
        raise ValueError("RANK_CHECKPOINT_MODEL_REVISION_REQUIRED")
    if not isinstance(require_source_family_isolation, bool):
        raise ValueError("RANK_SOURCE_FAMILY_POLICY_INVALID")

    train_queries = {str(row.qid).strip() for row in train}
    validation_queries = {str(row.qid).strip() for row in validation}
    if "" in train_queries | validation_queries or train_queries & validation_queries:
        raise ValueError("RANK_QUERY_GROUP_SPLIT_LEAKAGE")
    train_candidates = {str(row.candidate_key).strip() for row in train}
    validation_candidates = {str(row.candidate_key).strip() for row in validation}
    if "" in train_candidates | validation_candidates or train_candidates & validation_candidates:
        raise ValueError("RANK_CANDIDATE_SPLIT_LEAKAGE")

    train_families = {row.source_family for row in train if row.source_family}
    validation_families = {row.source_family for row in validation if row.source_family}
    if require_source_family_isolation:
        if any(not row.source_family for row in (*train, *validation)):
            raise ValueError("RANK_SOURCE_FAMILY_REQUIRED")
        if train_families & validation_families:
            raise ValueError("RANK_SOURCE_FAMILY_SPLIT_LEAKAGE")

    representation_revisions = {row.revisions[2] for row in (*train, *validation)}
    if len(representation_revisions) != 1 or not all(representation_revisions):
        raise ValueError("RANK_REPRESENTATION_REVISION_MISMATCH")

    import numpy as np
    import torch

    train_x, train_y = to_matrices(train)
    validation_x, validation_y = to_matrices(validation)
    mean = train_x.mean(axis=0)
    std = train_x.std(axis=0)
    std = np.where(std < 1e-6, 1.0, std)
    train_tensor = torch.as_tensor((train_x - mean) / std, dtype=torch.float32, device="cpu")
    train_labels = torch.as_tensor(train_y.reshape(-1, 1), dtype=torch.float32, device="cpu")
    validation_tensor = torch.as_tensor((validation_x - mean) / std, dtype=torch.float32, device="cpu")
    validation_labels = torch.as_tensor(validation_y.reshape(-1, 1), dtype=torch.float32, device="cpu")

    torch_rng_state = torch.random.get_rng_state()
    try:
        torch.manual_seed(seed)
        model = torch.nn.Sequential(
            torch.nn.Linear(train_x.shape[1], 32),
            torch.nn.ReLU(),
            torch.nn.Linear(32, 1),
        ).to(device="cpu")
    finally:
        torch.random.set_rng_state(torch_rng_state)
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-3)
    stopping = EarlyStoppingStateV1()
    best_state = None
    epochs_run = 0

    for epoch in range(epochs):
        model.train()
        for batch in query_group_batches_v1(
            train, queries_per_batch=queries_per_batch, seed=seed, epoch=epoch
        ):
            row_indices = torch.as_tensor(batch, dtype=torch.long, device="cpu")
            optimizer.zero_grad(set_to_none=True)
            prediction = model(train_tensor.index_select(0, row_indices))
            loss = torch.nn.functional.mse_loss(prediction, train_labels.index_select(0, row_indices))
            if not bool(torch.isfinite(loss)):
                raise ValueError("RANK_TRAIN_LOSS_NONFINITE")
            loss.backward()
            clip_grad_norm_cpu_v1(model.parameters(), max_norm=max_grad_norm)
            optimizer.step()

        model.eval()
        with torch.no_grad():
            validation_loss = torch.nn.functional.mse_loss(
                model(validation_tensor), validation_labels
            )
        if not bool(torch.isfinite(validation_loss)):
            raise ValueError("RANK_VALIDATION_METRIC_NONFINITE")
        metric = float(validation_loss.detach().cpu().item())
        stopping, improved = update_early_stopping_v1(
            stopping,
            metric=metric,
            epoch=epoch,
            patience=patience,
            min_delta=min_delta,
        )
        epochs_run = epoch + 1
        if improved:
            best_state = {
                name: value.detach().cpu().clone()
                for name, value in model.state_dict().items()
            }
        if stopping.should_stop:
            break

    if best_state is None or stopping.best_epoch is None or stopping.best_metric is None:
        raise ValueError("RANK_VALIDATION_CHECKPOINT_MISSING")
    model.load_state_dict(best_state)
    model.eval()
    receipt_state = {
        **best_state,
        "normalization.mean": np.asarray(mean, dtype=np.float32),
        "normalization.std": np.asarray(std, dtype=np.float32),
    }
    checkpoint_receipt = build_mlp_checkpoint_receipt_v1(
        receipt_state,
        model_revision=model_revision,
        dataset_sha256=dataset_sha256,
        feature_layout_sha256=LAYOUT.schema_sha256,
        seed=seed,
    )
    return MLPTrainingResultV1(
        fitted=(model, mean, std),
        epochs_run=epochs_run,
        best_epoch=stopping.best_epoch,
        best_validation_mse=stopping.best_metric,
        checkpoint_receipt=checkpoint_receipt,
        source_family_isolation=(
            "CALLER_ASSERTED_UNVERIFIED" if require_source_family_isolation
            else "NOT_REQUIRED"
        ),
    )

def predict_mlp_cpu(fitted, rows):
    import numpy as np
    import torch
    model, mean, std = fitted
    x, _ = to_matrices(rows)
    with torch.no_grad():
        return model(torch.as_tensor((x-mean)/std)).flatten().numpy().tolist()

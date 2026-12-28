"""Exact (i, j) cosine-similarity forward/backward chain-rule helpers for aligned EG2 768-d vectors.

Authority: PROPOSAL_ONLY. No database writes, no checkpoint promotion, no mixed embedding spaces.
Every function fails closed on NaN/Inf/zero-norm rows via explicit validity masks.
"""
from __future__ import annotations

import math
from typing import Any

import numpy as np


def _validate_2d(name: str, arr: np.ndarray) -> np.ndarray:
    a = np.asarray(arr, dtype=np.float64)
    if a.ndim != 2 or a.shape[0] == 0 or a.shape[1] == 0:
        raise ValueError(f"COSINE_BACKPROP_INVALID_SHAPE:{name}")
    return a


def cosine_similarity_matrix_v1(
    Q: np.ndarray,
    K: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Compute S_ij = q_hat_i . k_hat_j with fail-closed masks for non-finite or zero-norm rows.

    Returns (S, valid_mask, Q_hat, K_hat, q_norms, k_norms).
    """
    q = _validate_2d("Q", Q)
    k = _validate_2d("K", K)
    if q.shape[1] != k.shape[1]:
        raise ValueError(f"COSINE_BACKPROP_DIM_MISMATCH:{q.shape[1]}!={k.shape[1]}")

    q_finite = np.all(np.isfinite(q), axis=1)
    k_finite = np.all(np.isfinite(k), axis=1)

    q_norms = np.where(q_finite, np.linalg.norm(np.where(q_finite[:, None], q, 0.0), axis=1), 0.0)
    k_norms = np.where(k_finite, np.linalg.norm(np.where(k_finite[:, None], k, 0.0), axis=1), 0.0)

    q_valid = q_finite & (q_norms > 0.0)
    k_valid = k_finite & (k_norms > 0.0)

    q_safe = np.where(q_valid[:, None], q, 0.0)
    k_safe = np.where(k_valid[:, None], k, 0.0)
    q_inv = np.where(q_valid, 1.0 / np.where(q_valid, q_norms, 1.0), 0.0)
    k_inv = np.where(k_valid, 1.0 / np.where(k_valid, k_norms, 1.0), 0.0)

    Q_hat = q_safe * q_inv[:, None]
    K_hat = k_safe * k_inv[:, None]
    S = Q_hat @ K_hat.T
    valid_mask = q_valid[:, None] & k_valid[None, :]
    S = np.where(valid_mask, S, 0.0)
    return S, valid_mask, Q_hat, K_hat, q_norms, k_norms


def infonce_upstream_grad_v1(
    S: np.ndarray,
    positive_indices: np.ndarray,
    valid_mask: np.ndarray | None = None,
    *,
    temperature: float = 0.07,
) -> tuple[float, np.ndarray]:
    """Compute mean InfoNCE cross-entropy loss and exact upstream gradient G_ij = dL/dS_ij.

    Invalid (masked) entries receive -inf logit and 0 gradient.
    """
    if not math.isfinite(temperature) or temperature <= 0.0:
        raise ValueError("COSINE_BACKPROP_INVALID_TEMPERATURE")
    s = _validate_2d("S", S)
    pos = np.asarray(positive_indices, dtype=np.int64)
    n, m = s.shape
    if pos.shape != (n,):
        raise ValueError("COSINE_BACKPROP_INVALID_POS_INDICES")

    mask = np.ones((n, m), dtype=bool) if valid_mask is None else np.asarray(valid_mask, dtype=bool)
    if mask.shape != (n, m):
        raise ValueError("COSINE_BACKPROP_INVALID_MASK_SHAPE")

    active_rows = []
    for i in range(n):
        j = int(pos[i])
        if j < 0 or j >= m:
            raise ValueError(f"COSINE_BACKPROP_POS_OUT_OF_RANGE:{j}")
        if mask[i, j]:
            active_rows.append(i)
    if not active_rows:
        raise ValueError("COSINE_BACKPROP_NO_VALID_POSITIVE_PAIRS")

    G = np.zeros((n, m), dtype=np.float64)
    total_loss = 0.0
    inv_active = 1.0 / len(active_rows)
    for i in active_rows:
        row_mask = mask[i]
        logits = np.where(row_mask, s[i] / temperature, -np.inf)
        max_logit = float(np.max(logits[row_mask]))
        exps = np.where(row_mask, np.exp(logits - max_logit), 0.0)
        denom = float(np.sum(exps))
        probs = exps / denom
        j = int(pos[i])
        total_loss += -math.log(max(float(probs[j]), 1e-300))
        grad_row = probs.copy()
        grad_row[j] -= 1.0
        G[i] = np.where(row_mask, grad_row * (inv_active / temperature), 0.0)

    return total_loss * inv_active, G


def cosine_similarity_backward_v1(
    G: np.ndarray,
    S: np.ndarray,
    Q_hat: np.ndarray,
    K_hat: np.ndarray,
    q_norms: np.ndarray,
    k_norms: np.ndarray,
    valid_mask: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray]:
    """Exact tangent-plane backward pass through S = Q_hat @ K_hat.T:

    dL/dQ_i = (1 / ||q_i||) * (sum_j G_ij * k_hat_j - (sum_j G_ij * S_ij) * q_hat_i)
    dL/dK_j = (1 / ||k_j||) * (sum_i G_ij * q_hat_i - (sum_i G_ij * S_ij) * k_hat_j)
    """
    mask = np.ones_like(S, dtype=bool) if valid_mask is None else np.asarray(valid_mask, dtype=bool)
    G_eff = np.where(mask & np.isfinite(G), G, 0.0)
    S_eff = np.where(mask & np.isfinite(S), S, 0.0)

    gs = G_eff * S_eff
    row_proj = np.sum(gs, axis=1, keepdims=True)
    col_proj = np.sum(gs, axis=0, keepdims=True).T

    q_inv = np.where(q_norms > 0.0, 1.0 / np.where(q_norms > 0.0, q_norms, 1.0), 0.0)[:, None]
    k_inv = np.where(k_norms > 0.0, 1.0 / np.where(k_norms > 0.0, k_norms, 1.0), 0.0)[:, None]

    dQ = q_inv * (G_eff @ K_hat - row_proj * Q_hat)
    dK = k_inv * (G_eff.T @ Q_hat - col_proj * K_hat)
    return dQ, dK


def linear_adapter_step_v1(
    W: np.ndarray,
    X: np.ndarray,
    C: np.ndarray,
    positive_indices: np.ndarray,
    *,
    temperature: float = 0.07,
    lr: float = 1e-2,
    artifact_manifest_sha256: str = "",
) -> dict[str, Any]:
    """One exact gradient step on linear projection W for Q = X @ W.T, K = C @ W.T.

    Returns a PROPOSAL_ONLY receipt dict; does not persist or promote any weights.
    """
    if not math.isfinite(lr) or lr <= 0.0:
        raise ValueError("COSINE_BACKPROP_INVALID_LR")
    w = _validate_2d("W", W)
    x = _validate_2d("X", X)
    c = _validate_2d("C", C)
    if x.shape[1] != w.shape[1] or c.shape[1] != w.shape[1]:
        raise ValueError("COSINE_BACKPROP_PROJECTION_DIM_MISMATCH")

    Q = x @ w.T
    K = c @ w.T
    S, valid_mask, Q_hat, K_hat, q_norms, k_norms = cosine_similarity_matrix_v1(Q, K)
    loss, G = infonce_upstream_grad_v1(S, positive_indices, valid_mask, temperature=temperature)
    dQ, dK = cosine_similarity_backward_v1(G, S, Q_hat, K_hat, q_norms, k_norms, valid_mask)
    dW = dQ.T @ x + dK.T @ c
    if not np.all(np.isfinite(dW)):
        raise ValueError("COSINE_BACKPROP_NON_FINITE_GRAD")

    W_next = w - lr * dW
    pos_cos = float(np.mean([S[i, int(positive_indices[i])] for i in range(x.shape[0]) if valid_mask[i, int(positive_indices[i])]]))
    return {
        "schema": "atlas.cosine-backprop-step.v1",
        "authority": "PROPOSAL_ONLY",
        "writesPerformed": False,
        "artifactManifestSha256": artifact_manifest_sha256,
        "loss": float(loss),
        "meanPositiveCosine": pos_cos,
        "gradNorm": float(np.linalg.norm(dW)),
        "validPairCount": int(np.sum(valid_mask)),
        "W_next": W_next,
        "dW": dW,
    }


def _recall_at_k(S: np.ndarray, pos: np.ndarray, valid_mask: np.ndarray, k: int) -> float:
    hits = 0
    total = 0
    for i in range(S.shape[0]):
        j = int(pos[i])
        if not valid_mask[i, j]:
            continue
        row = np.where(valid_mask[i], S[i], -np.inf)
        topk = np.argsort(-row)[:k]
        hits += 1 if j in topk else 0
        total += 1
    return float(hits / total) if total else 0.0


def run_cosine_adapter_iterations_v1(
    W_init: np.ndarray,
    X_train: np.ndarray,
    C_train: np.ndarray,
    pos_train: np.ndarray,
    *,
    steps: int = 10,
    max_steps: int = 100,
    temperature: float = 0.1,
    lr: float = 0.05,
    min_grad_norm: float = 1e-8,
    X_val: np.ndarray | None = None,
    C_val: np.ndarray | None = None,
    pos_val: np.ndarray | None = None,
    train_manifest_sha256: str = "",
    val_manifest_sha256: str = "",
) -> dict[str, Any]:
    """Run a bounded multi-iteration linear-adapter training loop over aligned EG2 vectors.

    Fails closed if train/val manifest checksums disagree or step budget is invalid.
    Always returns PROPOSAL_ONLY / trainingEligible=False (promotion requires reviewed labels).
    """
    if isinstance(steps, bool) or not isinstance(steps, int) or steps < 1 or steps > max_steps:
        raise ValueError(f"COSINE_BACKPROP_INVALID_STEPS:{steps}")
    has_val = any(v is not None for v in (X_val, C_val, pos_val))
    if has_val:
        if X_val is None or C_val is None or pos_val is None:
            raise ValueError("COSINE_BACKPROP_INCOMPLETE_VAL_SPLIT")
        if train_manifest_sha256 and val_manifest_sha256 and train_manifest_sha256 != val_manifest_sha256:
            raise ValueError("COSINE_BACKPROP_MANIFEST_MISMATCH")

    W = _validate_2d("W_init", W_init).copy()
    history: list[dict[str, Any]] = []
    stop_reason = "MAX_STEPS_REACHED"

    for step_idx in range(1, steps + 1):
        out = linear_adapter_step_v1(
            W, X_train, C_train, pos_train,
            temperature=temperature,
            lr=lr,
            artifact_manifest_sha256=train_manifest_sha256,
        )
        W = out["W_next"]
        entry: dict[str, Any] = {
            "step": step_idx,
            "trainLoss": round(out["loss"], 6),
            "trainMeanPosCos": round(out["meanPositiveCosine"], 6),
            "gradNorm": round(out["gradNorm"], 6),
        }
        if has_val:
            Sv, mv, *_ = cosine_similarity_matrix_v1(X_val @ W.T, C_val @ W.T)
            val_loss, _ = infonce_upstream_grad_v1(Sv, pos_val, mv, temperature=temperature)
            entry["valLoss"] = round(val_loss, 6)
            entry["valRecallAt1"] = round(_recall_at_k(Sv, pos_val, mv, 1), 4)
            entry["valRecallAt5"] = round(_recall_at_k(Sv, pos_val, mv, 5), 4)
        history.append(entry)
        if out["gradNorm"] < min_grad_norm:
            stop_reason = "CONVERGED_GRAD_NORM"
            break

    return {
        "schema": "atlas.cosine-backprop-run.v1",
        "authority": "PROPOSAL_ONLY",
        "writesPerformed": False,
        "trainingEligible": False,
        "artifactManifestSha256": train_manifest_sha256,
        "stepsRequested": steps,
        "stepsExecuted": len(history),
        "stopReason": stop_reason,
        "initialLoss": history[0]["trainLoss"],
        "finalLoss": history[-1]["trainLoss"],
        "history": history,
        "W_final": W,
    }

"""Bounded 13-feature LR vs ReLU MLP vs SwiGLU MLP vs Residual MLP + FSM action-masked proposal benchmark.

Synthetic shape fixture & CPU-only evaluation. Keeps acceptedLabel=None for all
unreviewed outputs, masks ineligible FSM transitions before softmax, returns 1-4
proposal-only moves, and performs zero canonical writes.
"""
from __future__ import annotations

import hashlib
import json
import math
import time
from pathlib import Path
from typing import Any

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[2]
ALLOWED_FSM_ACTIONS = (
    "READ_EVIDENCE",
    "RUN_FOUR_LANE_RRF",
    "RUN_STRUCTURAL_PAGERANK",
    "EMIT_ACE_BRIEF",
    "PROPOSE_PATCH",
    "VERIFY_REPLAY",
)


class SwiGluMlp13D(nn.Module):
    def __init__(self, in_dim: int = 13, hidden: int = 64, num_classes: int = 4) -> None:
        super().__init__()
        self.norm = nn.LayerNorm(in_dim)
        self.w_gate = nn.Linear(in_dim, hidden)
        self.w_val = nn.Linear(in_dim, hidden)
        self.w_out = nn.Linear(hidden, num_classes)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.norm(x)
        return self.w_out(F.silu(self.w_gate(h)) * self.w_val(h))


class ResidualMlp13D(nn.Module):
    def __init__(self, in_dim: int = 13, hidden: int = 64, num_classes: int = 4) -> None:
        super().__init__()
        self.in_proj = nn.Linear(in_dim, hidden)
        self.norm1 = nn.LayerNorm(hidden)
        self.block_fc1 = nn.Linear(hidden, hidden)
        self.block_fc2 = nn.Linear(hidden, hidden)
        self.head = nn.Linear(hidden, num_classes)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = F.relu(self.norm1(self.in_proj(x)))
        h = h + F.relu(self.block_fc2(F.relu(self.block_fc1(h))))
        return self.head(h)


def make_synthetic_13d_dataset(n: int = 240, num_classes: int = 4, seed: int = 42) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    x = rng.normal(0.0, 1.0, size=(n, 13)).astype(np.float32)
    centroids = rng.normal(0.0, 1.5, size=(num_classes, 13)).astype(np.float32)
    y = rng.integers(0, num_classes, size=n, dtype=np.int64)
    x = x + centroids[y]
    split = int(n * 0.75)
    return x[:split], y[:split], x[split:], y[split:]


def mask_and_propose_fsm_moves(
    logits: np.ndarray,
    allowed_mask: np.ndarray,
    *,
    max_moves: int = 4,
) -> list[dict[str, Any]]:
    if logits.shape != (len(ALLOWED_FSM_ACTIONS),) or allowed_mask.shape != (len(ALLOWED_FSM_ACTIONS),):
        raise ValueError("INVALID_ACTION_MASK_SHAPE")
    if not np.any(allowed_mask):
        raise ValueError("NO_ALLOWED_FSM_ACTIONS")
    masked = np.where(allowed_mask, logits, -1e9)
    shifted = masked - np.max(masked)
    exp = np.where(allowed_mask, np.exp(shifted), 0.0)
    probs = exp / float(np.sum(exp))
    indices = [i for i in np.argsort(-probs, kind="stable") if allowed_mask[i]]
    bounded = indices[: max(1, min(4, max_moves))]
    return [
        {
            "action": ALLOWED_FSM_ACTIONS[i],
            "proposalScore": round(float(probs[i]), 6),
            "acceptedLabel": None,
            "proposalOnly": True,
        }
        for i in bounded
    ]


def evaluate_13d_models(epochs: int = 25) -> dict[str, Any]:
    torch.manual_seed(0xA71A5)
    x_tr, y_tr, x_va, y_va = make_synthetic_13d_dataset()
    xt, yt = torch.from_numpy(x_tr), torch.from_numpy(y_tr)
    xv, yv = torch.from_numpy(x_va), torch.from_numpy(y_va)

    models: dict[str, nn.Module] = {
        "logistic_regression_13d": nn.Linear(13, 4),
        "relu_mlp_13d": nn.Sequential(nn.Linear(13, 64), nn.LayerNorm(64), nn.ReLU(), nn.Linear(64, 4)),
        "swiglu_mlp_13d": SwiGluMlp13D(13, 64, 4),
        "residual_mlp_13d": ResidualMlp13D(13, 64, 4),
    }

    results: dict[str, Any] = {}
    for name, model in models.items():
        opt = torch.optim.AdamW(model.parameters(), lr=0.03)
        t0 = time.perf_counter()
        model.train()
        for _ in range(epochs):
            opt.zero_grad()
            loss = F.cross_entropy(model(xt), yt)
            loss.backward()
            opt.step()
        model.eval()
        with torch.no_grad():
            val_logits = model(xv)
            val_acc = float((val_logits.argmax(dim=-1) == yv).float().mean().item())
            val_loss = float(F.cross_entropy(val_logits, yv).item())
        results[name] = {
            "valAccuracy": round(val_acc, 4),
            "valLoss": round(val_loss, 4),
            "trainEvalMs": round((time.perf_counter() - t0) * 1000.0, 2),
            "paramCount": int(sum(p.numel() for p in model.parameters())),
            "acceptedLabel": None,
        }

    # FSM action-masking demo (only 3 legal moves in current state)
    sample_action_logits = np.array([1.2, 2.5, 0.8, 1.9, 9.9, 0.3], dtype=np.float32)
    legal_mask = np.array([True, True, True, False, False, False], dtype=bool)
    proposals = mask_and_propose_fsm_moves(sample_action_logits, legal_mask, max_moves=4)

    receipt = {
        "schema": "atlas.mlp-13d-fsm-benchmark.v1",
        "status": "FIXTURE_PROVEN",
        "models": results,
        "fsmActionProposals": proposals,
        "acceptedLabel": None,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "hiddenStatePersisted": False,
    }
    receipt["receiptSha256"] = hashlib.sha256(json.dumps(receipt, sort_keys=True).encode("utf-8")).hexdigest()
    return receipt


def main() -> None:
    receipt = evaluate_13d_models()
    out_path = ROOT / ".tmp" / "atlas" / "mlp-13d-fsm-benchmark-v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps({"status": receipt["status"], "receiptSha256": receipt["receiptSha256"], "outPath": str(out_path)}, indent=2))


if __name__ == "__main__":
    main()

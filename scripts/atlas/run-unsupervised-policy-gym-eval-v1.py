#!/usr/bin/env python3
"""
Unsupervised Policy Gym Eval (PyTorch 5D SVD State -> 4-Action Policy -> ARPC BYTEA Roundtrip) (v1).

Non-promotional invariants:
  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
  - Observable, deterministic reward from verified `nativeCosine` & `availabilityMask` (no synthetic promotion).
  - Roundtrips the eval rollout through `encode_rpc_packet_v1` / `decode_rpc_packet_v1` (`ARPC` BYTEA).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from python.atlas_graph_runtime.duckdb_bytea_rpc_packet_v1 import (  # noqa: E402
    decode_rpc_packet_v1,
    encode_rpc_packet_v1,
)

SVD_PATH = ROOT / ".tmp" / "atlas" / "stage4-pagerank-cheirank-svd-e2e-v1.json"
SCORECARD_PATH = ROOT / ".tmp" / "atlas" / "integrated-e2e-rank-scorecard-v1.json"
OUT_PATH = ROOT / ".tmp" / "atlas" / "unsupervised-policy-gym-eval-v1.json"

ACTIONS = [
    "APPLY_DIRECT_FIX_PROPOSAL",
    "EXPAND_GRAPH_HOPS",
    "REQUEST_OBO_TAXONOMY",
    "ESCALATE_WORKTREE_TOURNAMENT",
]


class PolicyHead(nn.Module):
    def __init__(self, state_dim: int = 5, hidden_dim: int = 16, num_actions: int = 4) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(state_dim, hidden_dim),
            nn.ReLU(),
            nn.Linear(hidden_dim, num_actions),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


def main() -> int:
    torch.manual_seed(42)
    svd_doc = json.loads(SVD_PATH.read_text(encoding="utf-8"))
    scorecard_doc = json.loads(SCORECARD_PATH.read_text(encoding="utf-8"))

    candidates = svd_doc.get("candidates", [])
    if not candidates:
        raise SystemExit("NO_STAGE4_CANDIDATES")

    states = torch.tensor([c["svdLatentTopK"][:5] for c in candidates], dtype=torch.float32)
    states = F.normalize(states, p=2, dim=-1)

    policy = PolicyHead(state_dim=states.shape[1], hidden_dim=16, num_actions=len(ACTIONS))
    optimizer = torch.optim.Adam(policy.parameters(), lr=0.05)

    # Observable unsupervised reward: high cosine -> direct proposal; lower cosine -> expand/tournament
    rewards_target = torch.tensor(
        [
            [
                float(c["nativeCosine"]),
                1.0 - float(c["nativeCosine"]) * 0.5,
                0.5 if c["availabilityMask"].get("m_pagerank", 0) == 0 else 0.2,
                0.85 - float(c["nativeCosine"]) * 0.3,
            ]
            for c in candidates
        ],
        dtype=torch.float32,
    )

    losses: list[float] = []
    for _step in range(15):
        optimizer.zero_grad()
        logits = policy(states)
        log_probs = F.log_softmax(logits, dim=-1)
        probs = log_probs.exp()
        expected_reward = (probs * rewards_target).sum(dim=-1).mean()
        # Entropy bonus keeps exploration healthy in unsupervised gym rollout
        entropy = -(probs * log_probs).sum(dim=-1).mean()
        loss = -(expected_reward + 0.05 * entropy)
        loss.backward()
        optimizer.step()
        losses.append(round(float(loss.item()), 6))

    with torch.no_grad():
        final_logits = policy(states)
        final_probs = F.softmax(final_logits, dim=-1)
        chosen_idx = torch.argmax(final_probs, dim=-1).tolist()
        mean_reward = float((final_probs * rewards_target).sum(dim=-1).mean().item())

    episodes: list[dict[str, Any]] = []
    for i, c in enumerate(candidates):
        act_idx = int(chosen_idx[i])
        episodes.append(
            {
                "episode": i + 1,
                "sourceId": c["sourceId"],
                "relativePath": c["relativePath"],
                "domain": c["domain"],
                "nativeCosine": c["nativeCosine"],
                "chosenAction": ACTIONS[act_idx],
                "actionProbUncalibrated": round(float(final_probs[i, act_idx].item()), 6),
                "observableReward": round(float(rewards_target[i, act_idx].item()), 6),
            }
        )

    payload = {
        "schema": "atlas.unsupervised-policy-gym-eval.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "authority": "PROPOSAL_ONLY",
        "torchVersion": torch.__version__,
        "shadowPipelineCompletionPct": scorecard_doc.get("shadowPipelineCompletionPct"),
        "episodeCount": len(episodes),
        "initialLoss": losses[0],
        "finalLoss": losses[-1],
        "meanExpectedReward": round(mean_reward, 6),
        "episodes": episodes,
    }

    arpc_bytes = encode_rpc_packet_v1(payload)
    decoded = decode_rpc_packet_v1(arpc_bytes)
    payload["arpcByteaRoundtrip"] = {
        "byteLength": len(arpc_bytes),
        "roundtripOk": decoded.get("episodeCount") == len(episodes),
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(
        json.dumps(
            {
                "schema": payload["schema"],
                "torchVersion": payload["torchVersion"],
                "episodeCount": payload["episodeCount"],
                "initialLoss": payload["initialLoss"],
                "finalLoss": payload["finalLoss"],
                "meanExpectedReward": payload["meanExpectedReward"],
                "arpcByteaBytes": payload["arpcByteaRoundtrip"]["byteLength"],
                "arpcRoundtripOk": payload["arpcByteaRoundtrip"]["roundtripOk"],
                "outPath": str(OUT_PATH.relative_to(ROOT)),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

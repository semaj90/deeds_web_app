"""PyTorch GRU/RNN ranker over contiguous singly-linked lists for semantic keyword
domain classification (v1).

Consumes the same `(head_by_domain, next_idx)` contiguous `int32` singly-linked list
representation emitted by `feature_label_linked_batch_fixer_v1.py`, walks each domain
chain with cycle detection, encodes bounded semantic-keyword presence vectors, and runs
a deterministic CPU-only `torch.nn.GRU` forward pass (`torch.no_grad()`).

Authority & safety invariants:
  - Strictly `PROPOSAL_ONLY` (`canonicalAuthority=False`, `writesPerformed=False`).
  - Uncalibrated advisory ranking only; never an independent RRF vote or ontology gate.
  - Never persists hidden states (`h_n`), raw tensors, KV cache, or checkpoints.
  - Does not invent calibrated probabilities: marks outputs `modelStatus="UNTRAINED_SHADOW"`
    when running with deterministic seed initialization.
"""

from __future__ import annotations

from hashlib import sha256
import json
import math
from typing import Any, Mapping, Sequence

import torch
from torch import nn

SCHEMA = "atlas.linked-list-keyword-domain-rnn.v1"
SENTINEL = -1
MAX_CHAIN_LENGTH = 512

CANONICAL_DOMAINS: tuple[str, ...] = (
    "auth",
    "ui",
    "retrieval",
    "network",
    "database",
    "cache",
    "agent",
    "graph",
    "ml",
)

DOMAIN_KEYWORDS: dict[str, tuple[str, ...]] = {
    "auth": ("auth", "login", "session", "lucia", "jwt", "oauth", "permission", "rbac", "csrf"),
    "ui": ("svelte", "component", "ui", "canvas", "button", "bits", "unocss", "layout"),
    "retrieval": ("search", "rag", "bm25", "qdrant", "vector", "knn", "topk", "rerank", "ranker"),
    "network": ("grpc", "rpc", "arpc", "http", "api", "endpoint", "sse", "rabbitmq"),
    "database": ("postgres", "pg18", "drizzle", "sql", "migration", "schema", "index", "hnsw"),
    "cache": ("redis", "valkey", "bitfrost", "cache", "ttl", "residency", "lru"),
    "agent": ("agent", "dspy", "gepa", "rlm", "oak", "ornith", "repair", "workflow"),
    "graph": ("graph", "neo4j", "pagerank", "hypergraph", "topology", "som", "ppr"),
    "ml": ("pytorch", "gru", "rnn", "kmeans", "emeans", "embedding", "eg2", "xgboost", "classifier"),
}

INPUT_DIM = len(CANONICAL_DOMAINS) + 2  # 9 domain keyword densities + confidence + log_token_count


def masked_cosine_similarity_v1(
    vec_a: Sequence[float],
    vec_b: Sequence[float],
    *,
    eps: float = 1e-8,
) -> tuple[float | None, bool]:
    """Compute bounded cosine similarity with explicit validity mask.

    Returns `(clip(dot(a, b) / (||a|| * ||b||), -1, 1), True)` only when both
    vectors are same-length, finite, and have norm > `eps`. Otherwise returns
    `(None, False)` so callers never conflate missing/zero-norm/NaN cosine with 0.0.
    """
    if len(vec_a) != len(vec_b) or len(vec_a) == 0:
        return None, False
    dot = 0.0
    norm_a_sq = 0.0
    norm_b_sq = 0.0
    for a_raw, b_raw in zip(vec_a, vec_b):
        if isinstance(a_raw, bool) or isinstance(b_raw, bool):
            return None, False
        a = float(a_raw)
        b = float(b_raw)
        if not (math.isfinite(a) and math.isfinite(b)):
            return None, False
        dot += a * b
        norm_a_sq += a * a
        norm_b_sq += b * b
    norm_a = math.sqrt(norm_a_sq)
    norm_b = math.sqrt(norm_b_sq)
    if norm_a <= eps or norm_b <= eps or not math.isfinite(norm_a) or not math.isfinite(norm_b):
        return None, False
    cos = dot / (norm_a * norm_b)
    if not math.isfinite(cos):
        return None, False
    return max(-1.0, min(1.0, cos)), True


def traverse_linked_list_v1(
    head: int,
    next_idx: Sequence[int],
    *,
    max_len: int = MAX_CHAIN_LENGTH,
) -> list[int]:
    """Traverse a singly-linked list from `head` following `next_idx` until `-1`.

    Fails closed on cycles, out-of-range pointers, and chains exceeding `max_len`.
    """
    n = len(next_idx)
    if head == SENTINEL:
        return []
    if head < 0 or head >= n:
        raise ValueError("LINKED_LIST_INDEX_OUT_OF_RANGE")

    visited: set[int] = set()
    order: list[int] = []
    cur = head
    while cur != SENTINEL:
        if cur < 0 or cur >= n:
            raise ValueError("LINKED_LIST_INDEX_OUT_OF_RANGE")
        if cur in visited:
            raise ValueError("LINKED_LIST_CYCLE_DETECTED")
        if len(order) >= max_len:
            raise ValueError("LINKED_LIST_MAX_LENGTH_EXCEEDED")
        visited.add(cur)
        order.append(cur)
        cur = int(next_idx[cur])
    return order


def encode_keyword_node_features_v1(node: Mapping[str, Any]) -> list[float]:
    """Encode a node's semantic keywords and confidence into a fixed `INPUT_DIM` vector."""
    raw_keywords = node.get("keywords") or ()
    tokens = {str(k).strip().lower() for k in raw_keywords if str(k).strip()}
    for field in ("feature_label", "domain_class", "summary"):
        val = node.get(field)
        if isinstance(val, str) and val.strip():
            for part in val.lower().replace("/", " ").replace("_", " ").replace("-", " ").split():
                if part:
                    tokens.add(part)

    vec: list[float] = []
    for domain in CANONICAL_DOMAINS:
        vocab = DOMAIN_KEYWORDS[domain]
        hits = sum(1 for kw in vocab if kw in tokens)
        vec.append(hits / float(len(vocab)))

    conf_raw = node.get("confidence", 0.0)
    try:
        conf = float(conf_raw)
    except (TypeError, ValueError):
        conf = 0.0
    if not math.isfinite(conf):
        conf = 0.0
    vec.append(max(0.0, min(1.0, conf)))
    vec.append(math.log1p(len(tokens)) / 4.0)
    return vec


def build_keyword_linked_list_v1(
    items: Sequence[Mapping[str, Any]],
) -> tuple[dict[str, int], list[int]]:
    """Build contiguous `(head_by_domain, next_idx)` singly-linked lists matching
    `feature_label_linked_batch_fixer_v1.py`."""
    head_by_domain: dict[str, int] = {}
    next_idx = [SENTINEL] * len(items)
    for idx, item in enumerate(items):
        dom = str(item.get("domain_class") or "unresolved").strip().lower() or "unresolved"
        next_idx[idx] = head_by_domain.get(dom, SENTINEL)
        head_by_domain[dom] = idx
    return head_by_domain, next_idx


class SemanticKeywordDomainGRU(nn.Module):
    """Lightweight CPU GRU that scores nodes in a domain linked list."""

    def __init__(self, input_dim: int = INPUT_DIM, hidden_dim: int = 16) -> None:
        super().__init__()
        self.gru = nn.GRU(input_size=input_dim, hidden_size=hidden_dim, batch_first=True)
        self.node_head = nn.Linear(hidden_dim, 1)
        self.domain_head = nn.Linear(hidden_dim, len(CANONICAL_DOMAINS))

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        # x: [1, seq_len, input_dim]
        seq_out, last_h = self.gru(x)  # seq_out: [1, T, H], last_h: [1, 1, H]
        node_scores = torch.sigmoid(self.node_head(seq_out).squeeze(0).squeeze(-1))  # [T]
        domain_logits = self.domain_head(last_h.squeeze(0).squeeze(0))  # [D]
        return node_scores, domain_logits


def rank_linked_lists_with_gru_v1(
    items: Sequence[Mapping[str, Any]],
    *,
    head_by_domain: Mapping[str, int] | None = None,
    next_idx: Sequence[int] | None = None,
    hidden_dim: int = 16,
    seed: int = 42,
    top_k: int = 5,
) -> dict[str, Any]:
    """Walk each domain's singly-linked list and produce deterministic advisory rankings.

    Zero hidden states, raw tensors, or gradients are persisted in the returned dict.
    """
    if (head_by_domain is None) != (next_idx is None):
        raise ValueError("HEAD_AND_NEXT_IDX_MUST_BE_PAIRED")
    if head_by_domain is None or next_idx is None:
        heads, links = build_keyword_linked_list_v1(items)
    else:
        if len(next_idx) != len(items):
            raise ValueError("LINKED_LIST_LENGTH_MISMATCH")
        heads = dict(head_by_domain)
        links = list(next_idx)

    torch.manual_seed(int(seed))
    model = SemanticKeywordDomainGRU(input_dim=INPUT_DIM, hidden_dim=int(hidden_dim))
    model.eval()

    ranked_chains: dict[str, Any] = {}
    with torch.no_grad():
        for domain in sorted(heads.keys()):
            chain_indices = traverse_linked_list_v1(int(heads[domain]), links)
            if not chain_indices:
                ranked_chains[domain] = {
                    "chainLength": 0,
                    "chainIndices": [],
                    "proposedTopDomain": None,
                    "rankedItems": [],
                }
                continue

            features = [encode_keyword_node_features_v1(items[i]) for i in chain_indices]
            x = torch.tensor([features], dtype=torch.float32)  # [1, T, INPUT_DIM]
            node_scores_t, domain_logits_t = model(x)
            domain_probs = torch.softmax(domain_logits_t, dim=-1).tolist()
            node_scores = [float(s) for s in node_scores_t.tolist()]

            # Combine keyword match density (deterministic lexical signal) with advisory GRU score
            scored_nodes = []
            for pos, (node_idx, gru_score) in enumerate(zip(chain_indices, node_scores)):
                feat = features[pos]
                max_kw_density = max(feat[: len(CANONICAL_DOMAINS)])
                best_kw_domain_idx = feat[: len(CANONICAL_DOMAINS)].index(max_kw_density)
                best_kw_domain = CANONICAL_DOMAINS[best_kw_domain_idx] if max_kw_density > 0 else "unresolved"
                combined_advisory = round(0.65 * max_kw_density + 0.35 * gru_score, 6)
                scored_nodes.append(
                    {
                        "index": node_idx,
                        "sourceRef": items[node_idx].get("source_ref"),
                        "featureLabel": items[node_idx].get("feature_label"),
                        "keywordDomainHint": best_kw_domain,
                        "keywordDensity": round(max_kw_density, 6),
                        "gruScore": round(gru_score, 6),
                        "advisoryScore": combined_advisory,
                    }
                )

            scored_nodes.sort(key=lambda r: (-r["advisoryScore"], r["index"]))
            top_domain_idx = max(range(len(CANONICAL_DOMAINS)), key=lambda i: domain_probs[i])
            ranked_chains[domain] = {
                "chainLength": len(chain_indices),
                "chainIndices": chain_indices,
                "proposedTopDomain": CANONICAL_DOMAINS[top_domain_idx],
                "proposedTopDomainScore": round(float(domain_probs[top_domain_idx]), 6),
                "rankedItems": scored_nodes[: max(1, int(top_k))],
            }

    payload: dict[str, Any] = {
        "schema": SCHEMA,
        "authority": "PROPOSAL_ONLY",
        "modelStatus": "UNTRAINED_SHADOW",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "seed": int(seed),
        "hiddenDim": int(hidden_dim),
        "inputDim": INPUT_DIM,
        "itemCount": len(items),
        "domainCount": len(ranked_chains),
        "rankedChains": ranked_chains,
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    payload["receiptSha256"] = "sha256:" + sha256(canonical).hexdigest()
    return payload

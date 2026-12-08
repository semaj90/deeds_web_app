from __future__ import annotations

import hashlib
import json
import math
import struct
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any, Callable, Iterable

import torch
import torch.nn as nn
import torch.nn.functional as F


# ---------------------------------------------------------------------------
# 1. n-ary Hypergraph Tuple Store (Crawled Docs: Keywords + Key-Value Pairs)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class HyperedgeTuple:
    edge_id: str
    doc_ref: str
    symbol: str
    domain: str
    keywords: tuple[str, ...]
    kv_pairs: tuple[tuple[str, str], ...]  # Canonical sorted (k, v) tuples
    source_revision: str                   # sha256:<64 hex>

    def nodes(self) -> tuple[str, ...]:
        kv_nodes = tuple(f"kv:{k}={v}" for k, v in self.kv_pairs)
        kw_nodes = tuple(f"kw:{k}" for k in self.keywords)
        return (f"sym:{self.symbol}", f"dom:{self.domain}") + kw_nodes + kv_nodes


class NaryHypergraphIndex:
    """Incidence-based n-ary hypergraph with Hypergraph PageRank and Polars export."""

    def __init__(self) -> None:
        self.edges: dict[str, HyperedgeTuple] = {}
        self.node_to_edges: dict[str, set[str]] = defaultdict(set)
        self.edge_to_nodes: dict[str, tuple[str, ...]] = {}

    def add_tuple(self, edge: HyperedgeTuple) -> None:
        nodes = edge.nodes()
        self.edges[edge.edge_id] = edge
        self.edge_to_nodes[edge.edge_id] = nodes
        for n in nodes:
            self.node_to_edges[n].add(edge.edge_id)

    def hypergraph_pagerank(
        self, seed_nodes: list[str], damping: float = 0.85, iters: int = 15
    ) -> dict[str, float]:
        """Two-step random walk: node -> incident hyperedge -> co-occurring node."""
        if not self.node_to_edges:
            return {}
        valid_seeds = [s for s in seed_nodes if s in self.node_to_edges]
        if not valid_seeds:
            return {}

        teleport = {n: 1.0 / len(valid_seeds) for n in valid_seeds}
        pr = dict(teleport)

        for _ in range(iters):
            edge_mass: dict[str, float] = defaultdict(float)
            for node, score in pr.items():
                inc = self.node_to_edges.get(node)
                if not inc:
                    continue
                share = score / len(inc)
                for eid in inc:
                    edge_mass[eid] += share

            next_pr: dict[str, float] = defaultdict(float)
            for eid, mass in edge_mass.items():
                members = self.edge_to_nodes[eid]
                share = (damping * mass) / len(members)
                for m in members:
                    next_pr[m] += share

            for node, base in teleport.items():
                next_pr[node] += (1.0 - damping) * base
            pr = next_pr

        return {
            eid: sum(pr.get(m, 0.0) for m in members) / len(members)
            for eid, members in self.edge_to_nodes.items()
        }

    def to_polars_table(self):
        """Zero-copy columnar export for Polars / DuckDB / Arrow IPC / cuVS batching."""
        import polars as pl  # Lazy import so CPU-only minimal envs still run

        rows = [
            {
                "edge_id": e.edge_id,
                "doc_ref": e.doc_ref,
                "symbol": e.symbol,
                "domain": e.domain,
                "keywords": list(e.keywords),
                "kv_json": json.dumps(dict(e.kv_pairs), sort_keys=True),
                "source_revision": e.source_revision,
            }
            for e in self.edges.values()
        ]
        return pl.DataFrame(rows)


# ---------------------------------------------------------------------------
# 2. Classical Baselines: Naive Bayes, Linear/Logistic (Log Loss), Ellipsoid Gate
# ---------------------------------------------------------------------------
class KeywordNaiveBayes:
    """Multinomial Naive Bayes domain prior over crawled doc keywords/kv tokens."""

    def __init__(self, alpha: float = 1.0) -> None:
        self.alpha = alpha
        self.domain_counts: Counter[str] = Counter()
        self.token_counts: dict[str, Counter[str]] = defaultdict(Counter)
        self.vocab: set[str] = set()

    def fit(self, edges: list[HyperedgeTuple]) -> None:
        for e in edges:
            self.domain_counts[e.domain] += 1
            for tok in e.nodes():
                self.token_counts[e.domain][tok] += 1
                self.vocab.add(tok)

    def log_posteriors(self, query_tokens: list[str]) -> dict[str, float]:
        total_docs = sum(self.domain_counts.values())
        if total_docs == 0:
            return {}
        v_size = max(len(self.vocab), 1)
        scores: dict[str, float] = {}
        for dom, count in self.domain_counts.items():
            log_p = math.log(count / total_docs)
            denom = sum(self.token_counts[dom].values()) + self.alpha * v_size
            for tok in query_tokens:
                log_p += math.log((self.token_counts[dom][tok] + self.alpha) / denom)
            scores[dom] = log_p
        return scores


class ClassicalCalibrators(nn.Module):
    """Linear Regression (MSE) + Logistic Regression (Binary Log Loss)."""

    def __init__(self, feat_dim: int) -> None:
        super().__init__()
        self.linear_head = nn.Linear(feat_dim, 1)
        self.logistic_head = nn.Linear(feat_dim, 1)

    def linear_loss(self, x: torch.Tensor, y_cont: torch.Tensor) -> torch.Tensor:
        return F.mse_loss(self.linear_head(x).squeeze(-1), y_cont)

    def logistic_log_loss(self, x: torch.Tensor, y_bin: torch.Tensor) -> torch.Tensor:
        return F.binary_cross_entropy_with_logits(self.logistic_head(x).squeeze(-1), y_bin)


class EpsilonEllipsoidGate:
    """Mahalanobis ellipsoid gate: (x - mu)^T Sigma^-1 (x - mu) <= eps^2."""

    def __init__(self, reg: float = 1e-3, eps_sq: float = 16.0) -> None:
        self.reg = reg
        self.eps_sq = eps_sq
        self.mu: torch.Tensor | None = None
        self.inv_cov: torch.Tensor | None = None

    def fit(self, embeddings: torch.Tensor) -> None:
        self.mu = embeddings.mean(dim=0)
        centered = embeddings - self.mu
        cov = (centered.T @ centered) / max(embeddings.shape[0] - 1, 1)
        cov = cov + self.reg * torch.eye(cov.shape[0], device=cov.device, dtype=cov.dtype)
        self.inv_cov = torch.linalg.inv(cov)

    def mahalanobis_sq(self, x: torch.Tensor) -> torch.Tensor:
        assert self.mu is not None and self.inv_cov is not None
        diff = x - self.mu
        return torch.einsum("...i,ij,...j->...", diff, self.inv_cov, diff)

    def is_in_ellipsoid(self, x: torch.Tensor) -> torch.Tensor:
        return self.mahalanobis_sq(x) <= self.eps_sq


# ---------------------------------------------------------------------------
# 3. Safetensor-Like ATen Binary Kernel (Zero-Copy Readback for RPC / DuckDB)
# ---------------------------------------------------------------------------
def pack_safetensor_kernel(
    tensors: dict[str, torch.Tensor], metadata: dict[str, str]
) -> bytes:
    """[8B little-endian header_len][UTF-8 JSON header][contiguous ATen tensor bytes]."""
    header: dict[str, Any] = {"__metadata__": metadata}
    chunks: list[bytes] = []
    offset = 0

    for name, t in tensors.items():
        arr = t.detach().cpu().contiguous()
        raw = arr.numpy().tobytes()
        header[name] = {
            "dtype": str(arr.dtype).replace("torch.", ""),
            "shape": list(arr.shape),
            "data_offsets": [offset, offset + len(raw)],
        }
        chunks.append(raw)
        offset += len(raw)

    header_bytes = json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return struct.pack("<Q", len(header_bytes)) + header_bytes + b"".join(chunks)


def unpack_safetensor_kernel(blob: bytes) -> tuple[dict[str, torch.Tensor], dict[str, str]]:
    header_len = struct.unpack("<Q", blob[:8])[0]
    header = json.loads(blob[8 : 8 + header_len].decode("utf-8"))
    meta = header.pop("__metadata__", {})
    data_start = 8 + header_len
    dtype_map = {"float32": torch.float32, "float16": torch.float16, "uint8": torch.uint8}

    out: dict[str, torch.Tensor] = {}
    for name, spec in header.items():
        s, e = spec["data_offsets"]
        buf = memoryview(blob)[data_start + s : data_start + e]
        out[name] = torch.frombuffer(bytearray(buf), dtype=dtype_map[spec["dtype"]]).reshape(spec["shape"])
    return out, meta


def pack_pfb1_nibble_safetensor(
    nibbles_0_to_15: list[int], metadata: dict[str, str]
) -> bytes:
    """Delegate 4-bit nibble packing to the canonical PFB1 owner and wrap in ATen safetensor kernel."""
    from python.atlas_graph_runtime.packed_feature_block_v1 import pack_nibbles_v1

    packed_bytes = pack_nibbles_v1(nibbles_0_to_15)
    u8_tensor = torch.frombuffer(bytearray(packed_bytes), dtype=torch.uint8)
    meta = dict(metadata)
    meta.setdefault("format", "PFB1")
    meta["logical_nibble_count"] = str(len(nibbles_0_to_15))
    return pack_safetensor_kernel({"nibbles": u8_tensor}, meta)


# ---------------------------------------------------------------------------
# 4. FSM-Masked MLP + RNN Backprop Scorer & Fail-Closed ACE Packet Fusion
# ---------------------------------------------------------------------------
class FSMHypergraphRNNScorer(nn.Module):
    def __init__(self, in_dim: int = 768, hidden_dim: int = 256) -> None:
        super().__init__()
        self.rnn = nn.GRUCell(in_dim, hidden_dim)
        self.mlp = nn.Sequential(
            nn.RMSNorm(hidden_dim),
            nn.Linear(hidden_dim, hidden_dim * 2),
            nn.SiLU(),
            nn.Linear(hidden_dim * 2, 1),
        )

    def forward(
        self,
        cand_vecs: torch.Tensor,       # [K, 768] EG2 candidate vectors
        h_prev: torch.Tensor,          # [1, hidden_dim] multi-turn state
        fsm_legal_mask: torch.Tensor,  # [K] bool
    ) -> tuple[torch.Tensor, torch.Tensor]:
        h_rep = h_prev.expand(cand_vecs.shape[0], -1)
        h_next_all = self.rnn(cand_vecs, h_rep)
        logits = self.mlp(h_next_all).squeeze(-1)
        masked = logits.masked_fill(~fsm_legal_mask, float("-inf"))
        legal_f = fsm_legal_mask.unsqueeze(-1).to(h_next_all.dtype)
        h_next = (h_next_all * legal_f).sum(dim=0, keepdim=True) / legal_f.sum().clamp_min(1.0)
        return masked, h_next


def build_ace_proposal_packet(
    task_id: str,
    edge: HyperedgeTuple,
    rank: int,
    workspace_revision: str,
    in_ellipsoid: bool,
    rpc_kernel_bytes: bytes,
) -> dict[str, Any]:
    """Emit a fail-closed ACE JSON packet (MsgPack-ready via msgpack.packb)."""
    return {
        "task_id": task_id,
        "candidate_id": edge.edge_id,
        "action_id": f"cite_api:{edge.symbol}",
        "rank": rank,
        "qualification": "ADVISORY" if in_ellipsoid else "ABSTAIN",
        "status": "PROPOSAL_ONLY",
        "execution_allowed": False,
        "confidence": None,
        "model_space": "semantic_768_eg2",
        "workspace_revision": workspace_revision,
        "source_revision": edge.source_revision,
        "evidence_refs": [
            {
                "doc_ref": edge.doc_ref,
                "symbol": edge.symbol,
                "domain": edge.domain,
                "keywords": list(edge.keywords),
                "kv_pairs": dict(edge.kv_pairs),
            }
        ],
        "kernel_sha256": f"sha256:{hashlib.sha256(rpc_kernel_bytes).hexdigest()}",
    }


# ---------------------------------------------------------------------------
# 5. HyperRAGRetriever: HyperRetriever (Structural-Semantic) + HyperMemory (Beam)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class NaryFact:
    edge_id: str
    entities: tuple[str, ...]      # e.g., ("sym:validateSession", "dom:auth", "kv:runtime=svelte5")
    text: str                      # Compact fact summary for context/scoring
    token_cost: int                # Precomputed token count for headroom budgeting
    source_revision: str           # sha256:<64 hex>


@dataclass(frozen=True)
class BeamState:
    score: float
    edge_path: tuple[str, ...]
    frontier_entities: frozenset[str]
    tokens_used: int


class HyperRAGRetriever:
    """Combines HyperRetriever (budgeted structural-semantic chains) and HyperMemory (beam search)."""

    def __init__(self, facts: Iterable[NaryFact]) -> None:
        self.facts: dict[str, NaryFact] = {}
        self.entity_to_edges: dict[str, set[str]] = {}
        for f in facts:
            self.facts[f.edge_id] = f
            for ent in f.entities:
                self.entity_to_edges.setdefault(ent, set()).add(f.edge_id)

    def _adjacent_edges(self, entities: Iterable[str], visited: set[str]) -> list[NaryFact]:
        cand_ids: set[str] = set()
        for ent in entities:
            cand_ids.update(self.entity_to_edges.get(ent, ()))
        return [self.facts[eid] for eid in sorted(cand_ids - visited)]

    def hyper_retriever(
        self,
        seed_entities: set[str],
        semantic_score_fn: Callable[[NaryFact], float] | None = None,
        max_hops: int = 3,
        token_budget: int = 1200,
    ) -> list[NaryFact]:
        """Build a query-conditioned structural-semantic chain under a strict token budget."""
        chain: list[NaryFact] = []
        visited: set[str] = set()
        frontier = set(seed_entities)
        tokens_used = 0

        for _ in range(max_hops):
            candidates = self._adjacent_edges(frontier, visited)
            if not candidates:
                break

            def rank_key(fact: NaryFact) -> float:
                overlap = len(frontier.intersection(fact.entities)) / max(len(fact.entities), 1)
                if semantic_score_fn is None:
                    return overlap
                return 0.65 * semantic_score_fn(fact) + 0.35 * overlap

            candidates.sort(key=rank_key, reverse=True)
            picked = next((c for c in candidates if tokens_used + c.token_cost <= token_budget), None)
            if picked is None:
                break

            chain.append(picked)
            visited.add(picked.edge_id)
            frontier.update(picked.entities)
            tokens_used += picked.token_cost

        return chain

    def hyper_memory_beam(
        self,
        query: str,
        seed_entities: set[str],
        parametric_score_fn: Callable[[str, tuple[NaryFact, ...], NaryFact], float],
        beam_width: int = 3,
        max_depth: int = 3,
        token_budget: int = 1200,
    ) -> list[BeamState]:
        """Bounded beam search over verified n-ary facts using an injected parametric scorer."""
        beams: list[BeamState] = [
            BeamState(score=0.0, edge_path=(), frontier_entities=frozenset(seed_entities), tokens_used=0)
        ]
        score_cache: dict[tuple[tuple[str, ...], str], float] = {}

        for _ in range(max_depth):
            next_beams: list[BeamState] = []
            for state in beams:
                visited = set(state.edge_path)
                path_facts = tuple(self.facts[eid] for eid in state.edge_path)
                candidates = self._adjacent_edges(state.frontier_entities, visited)

                for cand in candidates:
                    if state.tokens_used + cand.token_cost > token_budget:
                        continue
                    cache_key = (state.edge_path, cand.edge_id)
                    if cache_key not in score_cache:
                        score_cache[cache_key] = parametric_score_fn(query, path_facts, cand)

                    next_beams.append(
                        BeamState(
                            score=state.score + score_cache[cache_key],
                            edge_path=state.edge_path + (cand.edge_id,),
                            frontier_entities=state.frontier_entities | frozenset(cand.entities),
                            tokens_used=state.tokens_used + cand.token_cost,
                        )
                    )

            if not next_beams:
                break
            next_beams.sort(key=lambda b: b.score, reverse=True)
            beams = next_beams[:beam_width]

        return beams


def build_ace_chain_proposal_packet(
    task_id: str,
    facts: list[NaryFact],
    rank: int,
    workspace_revision: str,
    in_ellipsoid: bool,
    rpc_kernel_bytes: bytes | None = None,
) -> dict[str, Any]:
    """Serialize a multi-hop HyperRetriever/HyperMemory path as fail-closed ContextualProposalV1."""
    if not facts:
        raise ValueError("build_ace_chain_proposal_packet requires at least one verified NaryFact")

    kernel_sha = (
        f"sha256:{hashlib.sha256(rpc_kernel_bytes).hexdigest()}"
        if rpc_kernel_bytes is not None
        else None
    )
    return {
        "task_id": task_id,
        "candidate_id": "->".join(f.edge_id for f in facts),
        "action_id": f"chain_cite:{facts[-1].edge_id}",
        "rank": rank,
        "qualification": "ADVISORY" if (in_ellipsoid and len(facts) > 0) else "ABSTAIN",
        "status": "PROPOSAL_ONLY",
        "execution_allowed": False,
        "confidence": None,
        "model_space": "semantic_768_eg2",
        "workspace_revision": workspace_revision,
        "source_revision": facts[0].source_revision,
        "evidence_refs": [
            {
                "hop": idx + 1,
                "edge_id": f.edge_id,
                "entities": list(f.entities),
                "text": f.text,
                "token_cost": f.token_cost,
                "source_revision": f.source_revision,
            }
            for idx, f in enumerate(facts)
        ],
        "kernel_sha256": kernel_sha,
    }

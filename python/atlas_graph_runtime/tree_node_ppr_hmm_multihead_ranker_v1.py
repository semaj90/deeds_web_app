"""
Neural `tree_node_id` GraphSAGE Encoder + Personalized PageRank + User-Word Weighted Query Planner
+ Cognitive HMM Routing Controller + 4-Head Adaptive MLP (`safetensors` + `ONNX`) (v1).

Invariants:
- `tree_node_id` is strictly a lookup key, never a numeric neural input feature.
- Explicit user symbols/terms outrank OBO/DSPy query expansions; original user query is preserved.
- Hidden activations stay ephemeral inside `forward()` and are never persisted.
- Synthetic runs with `allow_export=False` never emit deployable checkpoints.
- `canonicalAuthority: False`, `fsmAuthorityPreserved: True`.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
from pathlib import Path
import re
from typing import Any, Mapping, Sequence
import zlib

import numpy as np
from safetensors.torch import save_file as save_safetensors
import torch
import torch.nn as nn
import torch.nn.functional as F

from python.atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    apply_isoquant_rotation_batch_v1,
    project_hypersphere_batch_v1,
)

EXPLICIT_TECH_TERMS_V1: frozenset[str] = frozenset({
    "aqfb",
    "bytea",
    "isoquant4",
    "avx-512",
    "avx512",
    "avx2",
    "mrl",
    "pfb1",
    "pagerank",
    "tensorrt",
    "safetensors",
    "qdrant",
    "bm25",
    "graphsage",
})

_SYMBOL_RE = re.compile(
    r"\b(?:[A-Za-z][A-Za-z0-9]*(?:[a-z0-9][A-Z]|[A-Z]{2,}[a-z])[A-Za-z0-9]*|[a-z]+_[a-z0-9_]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b"
    r"|[A-Za-z0-9_\-./]+(?:/[A-Za-z0-9_\-./]+|\.(?:ts|tsx|py|go|svelte|sql|json|onnx))"
)
_WORD_RE = re.compile(r"[A-Za-z0-9_\-]{2,}")

HMM_STATES_V1: tuple[str, ...] = (
    "KNOWN_SYMBOL",
    "KNOWN_DOMAIN",
    "AMBIGUOUS_DOMAIN",
    "MISSING_IMPLEMENTATION",
    "STALE_SOURCE",
    "INSUFFICIENT_EVIDENCE",
    "BLOCKED",
    "RESOLVED",
)


def plan_weighted_user_query_v1(
    user_query: str,
    *,
    obo_synonyms: Sequence[str] = (),
    dspy_expansions: Sequence[str] = (),
    num_buckets: int = 2048,
) -> dict[str, Any]:
    """Weights explicit user symbols (3.0) and tech terms (2.5) above OBO (1.0) and DSPy (0.6)."""
    weighted: dict[str, tuple[float, str]] = {}

    def _add(term: str, weight: float, kind: str) -> None:
        key = term.lower().strip()
        if not key:
            return
        prev = weighted.get(key)
        if prev is None or weight > prev[0]:
            weighted[key] = (weight, kind)

    for m in _SYMBOL_RE.finditer(user_query):
        _add(m.group(0), 3.0, "EXPLICIT_SYMBOL")

    for m in _WORD_RE.finditer(user_query):
        tok = m.group(0)
        low = tok.lower()
        if low in EXPLICIT_TECH_TERMS_V1:
            _add(tok, 2.5, "EXPLICIT_TECH_TERM")
        elif low not in weighted:
            _add(tok, 1.8, "USER_WORD")

    for syn in obo_synonyms:
        _add(syn, 1.0, "OBO_EXPANSION")

    for exp in dspy_expansions:
        _add(exp, 0.6, "DSPY_EXPANSION_PROPOSAL")

    bucket_weights: dict[int, float] = {}
    for term, (w, _) in weighted.items():
        b = zlib.crc32(term.encode("utf-8")) % num_buckets
        bucket_weights[b] = max(bucket_weights.get(b, 0.0), w)

    sparse_indices = sorted(bucket_weights.keys())
    sparse_values = [round(bucket_weights[i], 4) for i in sparse_indices]
    return {
        "schema": "atlas.weighted-user-query-plan.v1",
        "preservedDenseUserQuery": user_query.strip(),
        "weightedTerms": [
            {"term": t, "weight": w, "category": cat}
            for t, (w, cat) in sorted(weighted.items(), key=lambda kv: (-kv[1][0], kv[0]))
        ],
        "sparseIndices": sparse_indices,
        "sparseValues": sparse_values,
        "canonicalAuthority": False,
    }


def encode_tree_nodes_graphsage_v1(
    nodes: Sequence[Mapping[str, Any]],
    edges: Sequence[tuple[str, str]],
    *,
    out_dim: int = 64,
    hops: int = 2,
    seed: int = 17,
) -> dict[str, Any]:
    """2-hop CSR GraphSAGE structural encoder keyed by `tree_node_id` (never using ID as numeric feature)."""
    if not nodes:
        raise ValueError("TREE_NODES_REQUIRED")
    node_ids = [str(n["tree_node_id"]) for n in nodes]
    id_to_idx = {nid: i for i, nid in enumerate(node_ids)}
    n_count = len(node_ids)

    in_dim = 16 + 2 + 128  # 16 node_type buckets + depth + byte_span + 128D semantic/zeros
    feats = np.zeros((n_count, in_dim), dtype=np.float32)
    for i, node in enumerate(nodes):
        ntype = str(node.get("node_type") or "unknown")
        bucket = zlib.crc32(ntype.encode("utf-8")) % 16
        feats[i, bucket] = 1.0
        feats[i, 16] = min(1.0, max(0.0, float(node.get("depth", 0)) / 16.0))
        span = max(0, int(node.get("byte_end", 0)) - int(node.get("byte_start", 0)))
        feats[i, 17] = min(1.0, math.log1p(span) / 12.0)
        mrl = node.get("mrl_128")
        if mrl is not None:
            vec = np.asarray(mrl, dtype=np.float32)
            if vec.shape != (128,):
                raise ValueError(f"EXPECTED_MRL_128_GOT:{vec.shape}")
            feats[i, 18:] = project_hypersphere_batch_v1(vec[None, :])[0]

    # Build row-normalized undirected CSR adjacency with self-loops directly
    nbrs: list[set[int]] = [{i} for i in range(n_count)]
    for u_id, v_id in edges:
        ui = id_to_idx.get(str(u_id))
        vi = id_to_idx.get(str(v_id))
        if ui is not None and vi is not None:
            nbrs[ui].add(vi)
            nbrs[vi].add(ui)

    crow = [0]
    cols: list[int] = []
    vals: list[float] = []
    for i in range(n_count):
        deg = float(len(nbrs[i]))
        w = 1.0 / deg
        for j in sorted(nbrs[i]):
            cols.append(j)
            vals.append(w)
        crow.append(len(cols))

    if crow[0] != 0 or crow[-1] != len(cols) or len(cols) != len(vals):
        raise ValueError("INVALID_GRAPHSAGE_CSR_OFFSETS")
    if any(not math.isfinite(w) or w < 0.0 for w in vals):
        raise ValueError("INVALID_GRAPHSAGE_CSR_WEIGHTS")

    adj_csr = torch.sparse_csr_tensor(
        torch.tensor(crow, dtype=torch.int64),
        torch.tensor(cols, dtype=torch.int64),
        torch.tensor(vals, dtype=torch.float32),
        size=(n_count, n_count),
        check_invariants=True,
    )

    torch.manual_seed(seed)
    h = torch.from_numpy(feats)
    for hop in range(max(1, hops)):
        in_w = in_dim if hop == 0 else out_dim
        lin = nn.Linear(in_w, out_dim)
        with torch.no_grad():
            agg = torch.sparse.mm(adj_csr, h)
            h = F.gelu(lin(agg))

    emb = project_hypersphere_batch_v1(h.detach().numpy().astype(np.float32))
    return {
        "schema": "atlas.tree-node-graphsage.v1",
        "nodeIds": node_ids,
        "embeddings": emb,
        "outDim": out_dim,
        "canonicalAuthority": False,
    }


def personalized_pagerank_topk_v1(
    node_ids: Sequence[str],
    edges: Sequence[tuple[str, str]],
    seed_weights: Mapping[str, float],
    *,
    alpha: float = 0.85,
    iters: int = 25,
    top_k: int = 10,
) -> list[dict[str, Any]]:
    """Query-seeded Personalized PageRank with dangling-mass preservation."""
    n = len(node_ids)
    if n == 0:
        return []
    id_to_idx = {str(nid): i for i, nid in enumerate(node_ids)}

    s = np.zeros(n, dtype=np.float64)
    for nid, w in seed_weights.items():
        idx = id_to_idx.get(str(nid))
        if idx is not None and float(w) > 0:
            s[idx] += float(w)
    if s.sum() <= 0:
        s[:] = 1.0 / n
    else:
        s /= s.sum()

    out_adj: list[list[int]] = [[] for _ in range(n)]
    for u_id, v_id in edges:
        ui = id_to_idx.get(str(u_id))
        vi = id_to_idx.get(str(v_id))
        if ui is not None and vi is not None and ui != vi:
            out_adj[ui].append(vi)

    p = s.copy()
    for _ in range(iters):
        p_next = (1.0 - alpha) * s
        dangling_mass = 0.0
        for u in range(n):
            deg = len(out_adj[u])
            if deg == 0:
                dangling_mass += p[u]
            else:
                share = alpha * (p[u] / deg)
                for v in out_adj[u]:
                    p_next[v] += share
        if dangling_mass > 0:
            p_next += alpha * dangling_mass * s
        p = p_next

    ranked = sorted(range(n), key=lambda i: (-p[i], node_ids[i]))[: max(1, top_k)]
    return [
        {"nodeId": str(node_ids[i]), "pprScore": round(float(p[i]), 8), "canonicalAuthority": False}
        for i in ranked
    ]


def infer_cognitive_hmm_routing_v1(
    observations: Sequence[Mapping[str, Any]], *,
    start_probs: Sequence[float] | None = None,
    transition_matrix: Sequence[Sequence[float]] | None = None,
) -> dict[str, Any]:
    """8-state log-Viterbi HMM estimating retrieval state while keeping FSM as execution authority."""
    if not observations:
        raise ValueError("HMM_OBSERVATIONS_REQUIRED")
    n_states = len(HMM_STATES_V1)
    idx_of = {s: i for i, s in enumerate(HMM_STATES_V1)}

    def _emit_scores(obs: Mapping[str, Any]) -> np.ndarray:
        sc = np.full(n_states, -3.5, dtype=np.float64)
        grant_ok = bool(obs.get("grant_authorized", True))
        rev_ok = bool(obs.get("revision_valid", True))
        sym_hit = bool(obs.get("exact_symbol_hit", False))
        dom_prob = float(obs.get("top_domain_prob", 0.5))
        cand_cnt = int(obs.get("candidate_count", 0))
        ev_ok = bool(obs.get("evidence_sufficient", False))

        if not grant_ok:
            sc[idx_of["BLOCKED"]] = 0.0
        if not rev_ok:
            sc[idx_of["STALE_SOURCE"]] = 0.0
        if cand_cnt == 0:
            sc[idx_of["MISSING_IMPLEMENTATION"]] = -0.3
            sc[idx_of["INSUFFICIENT_EVIDENCE"]] = -0.1
        if sym_hit and rev_ok and grant_ok:
            sc[idx_of["KNOWN_SYMBOL"]] = -0.1
        if dom_prob >= 0.70 and grant_ok and rev_ok:
            sc[idx_of["KNOWN_DOMAIN"]] = -0.2
        elif dom_prob < 0.45 and cand_cnt > 0:
            sc[idx_of["AMBIGUOUS_DOMAIN"]] = -0.1
        # Only an explicit False means a search ran and found no implementation.
        no_impl = obs.get("implementation_files_found") is False
        if no_impl:
            sc[idx_of["MISSING_IMPLEMENTATION"]] = -0.05
        if ev_ok and grant_ok and rev_ok and not no_impl and (sym_hit or dom_prob >= 0.65):
            sc[idx_of["RESOLVED"]] = 0.2
        return sc

    if (start_probs is None) != (transition_matrix is None):
        raise ValueError("HMM_MODEL_PROBABILITIES_REQUIRED")
    if start_probs is None:
        # Preserve the historical heuristic when no fitted model is supplied.
        trans = np.full((n_states, n_states), -2.2, dtype=np.float64)
        np.fill_diagonal(trans, -0.4)
        emission = _emit_scores
        dp = emission(observations[0])
    else:
        start = np.asarray(start_probs, dtype=np.float64)
        probabilities = np.asarray(transition_matrix, dtype=np.float64)
        if (start.shape != (n_states,) or probabilities.shape != (n_states, n_states)
                or not np.isfinite(start).all() or not np.isfinite(probabilities).all()
                or np.any(start < 0) or np.any(probabilities < 0)
                or not np.isclose(start.sum(), 1) or not np.allclose(probabilities.sum(axis=1), 1)):
            raise ValueError("INVALID_HMM_PROBABILITIES")
        with np.errstate(divide="ignore"):
            trans = np.log(probabilities)
            dp = np.log(start) + np.log(_hmm_emission_probs_v1(observations[0]))
        emission = lambda obs: np.log(_hmm_emission_probs_v1(obs))
    back: list[np.ndarray] = []

    for obs in observations[1:]:
        emit = emission(obs)
        nxt = np.empty(n_states, dtype=np.float64)
        bp = np.zeros(n_states, dtype=np.int64)
        for j in range(n_states):
            cands = dp + trans[:, j]
            best_prev = int(np.argmax(cands))
            nxt[j] = cands[best_prev] + emit[j]
            bp[j] = best_prev
        dp = nxt
        back.append(bp)

    path_idx = [int(np.argmax(dp))]
    for bp in reversed(back):
        path_idx.append(int(bp[path_idx[-1]]))
    path_idx.reverse()
    states = [HMM_STATES_V1[i] for i in path_idx]

    action_map = {
        "BLOCKED": "VERIFY_GRANT_OR_STOP",
        "STALE_SOURCE": "INVALIDATE_AND_REINDEX_REVISION",
        "MISSING_IMPLEMENTATION": "RUN_PPR_AND_BROADEN_SEARCH",
        "INSUFFICIENT_EVIDENCE": "RUN_PPR_AND_OBO_EXPANSION",
        "AMBIGUOUS_DOMAIN": "RUN_OBO_AND_BYTE_NGRAM_RERANK",
        "KNOWN_SYMBOL": "VERIFY_EXACT_SPAN_AND_HYDRATE",
        "KNOWN_DOMAIN": "ASSEMBLE_ACE_8K_CONTEXT",
        "RESOLVED": "ASSEMBLE_ACE_8K_CONTEXT",
    }
    return {
        "schema": "atlas.cognitive-hmm-routing.v1",
        "statePath": states,
        "finalState": states[-1],
        "recommendedFsmAction": action_map[states[-1]],
        "fsmAuthorityPreserved": True,
        "canonicalAuthority": False,
    }


_HMM_ACTION_MAP_V1: dict[str, str] = {
    "BLOCKED": "VERIFY_GRANT_OR_STOP",
    "STALE_SOURCE": "INVALIDATE_AND_REINDEX_REVISION",
    "MISSING_IMPLEMENTATION": "RUN_PPR_AND_BROADEN_SEARCH",
    "INSUFFICIENT_EVIDENCE": "RUN_PPR_AND_OBO_EXPANSION",
    "AMBIGUOUS_DOMAIN": "RUN_OBO_AND_BYTE_NGRAM_RERANK",
    "KNOWN_SYMBOL": "VERIFY_EXACT_SPAN_AND_HYDRATE",
    "KNOWN_DOMAIN": "ASSEMBLE_ACE_8K_CONTEXT",
    "RESOLVED": "ASSEMBLE_ACE_8K_CONTEXT",
}


def _hmm_emission_probs_v1(obs: Mapping[str, Any]) -> np.ndarray:
    """Returns normalized emission likelihood vector over HMM_STATES_V1."""
    n_states = len(HMM_STATES_V1)
    idx_of = {s: i for i, s in enumerate(HMM_STATES_V1)}
    logits = np.full(n_states, -3.5, dtype=np.float64)
    # Explicit unknown observations carry no evidence of a failed check.
    # The opt-in policy separates cognitive evidence from execution grants.
    separate_policy = obs.get("separate_execution_policy") is True
    grant_value = obs.get("grant_authorized", None if separate_policy else True)
    revision_value = obs.get("revision_valid", None if separate_policy else True)
    grant_ok = grant_value is True if separate_policy else bool(grant_value)
    rev_ok = revision_value is True if separate_policy else bool(revision_value)
    sym_hit = bool(obs.get("exact_symbol_hit", False))
    dom_prob = float(obs.get("top_domain_prob", 0.5))
    cand_cnt = int(obs.get("candidate_count", 0))
    ev_ok = bool(obs.get("evidence_sufficient", False))

    if not grant_ok and not separate_policy:
        logits[idx_of["BLOCKED"]] = 0.2
    if separate_policy and grant_value is False:
        logits[idx_of["BLOCKED"]] = 0.2
    revision_failed = revision_value is False if separate_policy else not rev_ok
    if revision_failed:
        logits[idx_of["STALE_SOURCE"]] = 0.2
    if cand_cnt == 0:
        logits[idx_of["MISSING_IMPLEMENTATION"]] = -0.3
        logits[idx_of["INSUFFICIENT_EVIDENCE"]] = -0.1
    cognitive_current = revision_value is not False if separate_policy else rev_ok and grant_ok
    if sym_hit and cognitive_current:
        logits[idx_of["KNOWN_SYMBOL"]] = -0.1
    if dom_prob >= 0.70 and cognitive_current:
        logits[idx_of["KNOWN_DOMAIN"]] = -0.2
    elif dom_prob < 0.45 and cand_cnt > 0:
        logits[idx_of["AMBIGUOUS_DOMAIN"]] = -0.1
    # Optional diagnostic likelihood adjustment. BM25 mass is not relevance confidence.
    # No score observation can establish freshness, evidence sufficiency, or a grant.
    if obs.get('rank_observation_policy') == 'lexical-ambiguity-diagnostic-v1':
        summary = obs.get('rank_observations')
        if not isinstance(summary, Mapping):
            raise ValueError('INVALID_HMM_RANK_OBSERVATIONS')
        margin, entropy = summary.get('topMargin'), summary.get('scoreMassEntropyNorm')
        for value in (margin, entropy):
            if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))
                                      or not math.isfinite(value) or not 0 <= value <= 1):
                raise ValueError('INVALID_HMM_RANK_OBSERVATIONS')
        if margin is not None and entropy is not None and margin <= 0.05 and entropy >= 0.9:
            logits[idx_of['AMBIGUOUS_DOMAIN']] = max(logits[idx_of['AMBIGUOUS_DOMAIN']], -0.1)
    resolution_supported = ((grant_ok and rev_ok) if not separate_policy
                            else revision_value is True and grant_value is not False)
    no_impl = obs.get("implementation_files_found") is False
    if no_impl:
        logits[idx_of["MISSING_IMPLEMENTATION"]] = 0.1
    if ev_ok and resolution_supported and not no_impl and (sym_hit or dom_prob >= 0.65):
        logits[idx_of["RESOLVED"]] = 0.3

    shifted = logits - np.max(logits)
    probs = np.exp(shifted)
    return probs / probs.sum()


def fit_cognitive_hmm_from_traces_v1(
    traces: Sequence[Sequence[Mapping[str, Any]]],
    *,
    laplace: float = 0.5,
) -> dict[str, Any]:
    """Learns row-stochastic HMM start & transition probabilities from recorded retrieval traces."""
    if not traces:
        raise ValueError("HMM_TRACES_REQUIRED")
    n_states = len(HMM_STATES_V1)
    idx_of = {s: i for i, s in enumerate(HMM_STATES_V1)}
    start_counts = np.full(n_states, float(laplace), dtype=np.float64)
    trans_counts = np.full((n_states, n_states), float(laplace), dtype=np.float64)

    for trace in traces:
        if not trace:
            continue
        state_seq = [
            str(step["state"]) if "state" in step and step["state"] in idx_of
            else infer_cognitive_hmm_routing_v1([step])["finalState"]
            for step in trace
        ]
        start_counts[idx_of[state_seq[0]]] += 1.0
        for s_prev, s_next in zip(state_seq[:-1], state_seq[1:]):
            trans_counts[idx_of[s_prev], idx_of[s_next]] += 1.0

    start_probs = start_counts / start_counts.sum()
    trans_matrix = trans_counts / trans_counts.sum(axis=1, keepdims=True)
    return {
        "schema": "atlas.cognitive-hmm-model.v1",
        "states": list(HMM_STATES_V1),
        "startProbs": [round(float(x), 8) for x in start_probs],
        "transitionMatrix": [[round(float(v), 8) for v in row] for row in trans_matrix],
        "traceCount": len(traces),
        "fsmAuthorityPreserved": True,
        "canonicalAuthority": False,
    }


def forward_backward_cognitive_hmm_v1(
    observations: Sequence[Mapping[str, Any]],
    *,
    start_probs: Sequence[float],
    transition_matrix: Sequence[Sequence[float]],
) -> dict[str, Any]:
    """Offline smoothed state probabilities using the existing emission policy.

    Uses future observations and is unsuitable for online authorization.
    """
    n = len(HMM_STATES_V1)
    start = np.asarray(start_probs, dtype=np.float64)
    trans = np.asarray(transition_matrix, dtype=np.float64)
    if not observations:
        raise ValueError("HMM_OBSERVATIONS_REQUIRED")
    if (start.shape != (n,) or trans.shape != (n, n)
            or not np.isfinite(start).all() or not np.isfinite(trans).all()
            or np.any(start < 0) or np.any(trans < 0)
            or not np.isclose(start.sum(), 1) or not np.allclose(trans.sum(axis=1), 1)):
        raise ValueError("INVALID_HMM_PROBABILITIES")
    emissions = np.stack([_hmm_emission_probs_v1(o) for o in observations])
    if not np.isfinite(emissions).all():
        raise ValueError("INVALID_HMM_EMISSIONS")
    alpha = np.empty_like(emissions)
    scales = np.empty(len(observations), dtype=np.float64)
    for t in range(len(observations)):
        raw = (start if t == 0 else alpha[t - 1] @ trans) * emissions[t]
        scales[t] = raw.sum()
        if scales[t] <= 0:
            raise ValueError("HMM_IMPOSSIBLE_OBSERVATIONS")
        alpha[t] = raw / scales[t]
    beta = np.ones_like(emissions)
    for t in range(len(observations) - 2, -1, -1):
        beta[t] = trans @ (emissions[t + 1] * beta[t + 1]) / scales[t + 1]
    posterior = alpha * beta
    posterior /= posterior.sum(axis=1, keepdims=True)
    return {"schema": "atlas.cognitive-hmm-smoothing.v1", "states": list(HMM_STATES_V1),
            "posterior": posterior.tolist(), "logLikelihood": float(np.log(scales).sum()),
            "offlineOnly": True, "authorizationDecision": "DELEGATED_TO_FSM"}


def fit_cognitive_hmm_baum_welch_v1(
    sequences: Sequence[Sequence[Mapping[str, Any]]], *,
    start_probs: Sequence[float], transition_matrix: Sequence[Sequence[float]],
    max_iterations: int = 50, tolerance: float = 1e-6,
) -> dict[str, Any]:
    """Offline EM for start/transition probabilities with fixed emission policy."""
    if not sequences or any(not seq for seq in sequences) or max_iterations < 1 or tolerance < 0:
        raise ValueError("INVALID_HMM_EM_INPUT")
    n = len(HMM_STATES_V1)
    start = np.asarray(start_probs, dtype=np.float64)
    trans = np.asarray(transition_matrix, dtype=np.float64)
    # Share the probability validation with the smoothing owner.
    forward_backward_cognitive_hmm_v1(sequences[0], start_probs=start, transition_matrix=trans)
    emissions = [np.stack([_hmm_emission_probs_v1(o) for o in seq]) for seq in sequences]
    history = []
    for _ in range(max_iterations):
        starts = np.zeros(n)
        counts = np.zeros((n, n))
        likelihood = 0.0
        for e in emissions:
            alpha = np.empty_like(e)
            scale = np.empty(len(e))
            for t in range(len(e)):
                raw = (start if t == 0 else alpha[t - 1] @ trans) * e[t]
                scale[t] = raw.sum()
                if scale[t] <= 0 or not np.isfinite(scale[t]):
                    raise ValueError("HMM_IMPOSSIBLE_OBSERVATIONS")
                alpha[t] = raw / scale[t]
            likelihood += float(np.log(scale).sum())
            beta = np.ones(n)
            for t in range(len(e) - 2, -1, -1):
                joint = alpha[t, :, None] * trans * (e[t + 1] * beta)[None, :]
                counts += joint / joint.sum()
                beta = trans @ (e[t + 1] * beta) / scale[t + 1]
            first = alpha[0] * beta
            starts += first / first.sum()
        history.append(likelihood)
        if len(history) > 1 and abs(history[-1] - history[-2]) <= tolerance:
            break
        start = starts / starts.sum()
        row_sums = counts.sum(axis=1, keepdims=True)
        trans = np.divide(counts, row_sums, out=trans.copy(), where=row_sums > 0)
    # Evaluate returned parameters, including the last M step at the iteration limit.
    final_ll = sum(forward_backward_cognitive_hmm_v1(seq, start_probs=start,
                   transition_matrix=trans)["logLikelihood"] for seq in sequences)
    if final_ll != history[-1]:
        history.append(final_ll)
    return {"schema": "atlas.cognitive-hmm-em.v1", "startProbs": start.tolist(),
            "transitionMatrix": trans.tolist(), "logLikelihoodHistory": history,
            "emissionPolicy": "FIXED_EXISTING_POLICY", "offlineOnly": True,
            "authorizationDecision": "DELEGATED_TO_FSM"}


def evaluate_cognitive_hmm_calibration_v1(
    sequences: Sequence[Sequence[Mapping[str, Any]]], *, start_probs: Sequence[float],
    transition_matrix: Sequence[Sequence[float]], bins: int = 10,
) -> dict[str, Any]:
    """Offline online-filter evaluation against supplied reviewed state labels.

    Each step contains an observation and a state label. Review authority is
    established by the caller; this evaluator cannot authorize execution.
    """
    from atlas_domain_classifier_eval_v1 import expected_calibration_error

    if not sequences or not 1 <= bins <= 100 or any(not seq for seq in sequences):
        raise ValueError('HMM_EVALUATION_SCOPE_INVALID')
    confidences, correct, brier = [], [], []
    state_index = {state: i for i, state in enumerate(HMM_STATES_V1)}
    for sequence in sequences:
        prior = start_probs
        for step in sequence:
            if step.get('state') not in state_index or not isinstance(step.get('observation'), Mapping):
                raise ValueError('HMM_EVALUATION_LABEL_INVALID')
            result = update_cognitive_hmm_belief_posterior_v1(
                prior, step['observation'], transition_matrix=transition_matrix)
            posterior = result['posteriorByState']
            probabilities = np.array([posterior[s] for s in HMM_STATES_V1])
            target = np.zeros(len(HMM_STATES_V1))
            target[state_index[step['state']]] = 1
            brier.append(float(np.square(probabilities - target).sum()))
            confidences.append(float(probabilities.max()))
            correct.append(result['topState'] == step['state'])
            prior = probabilities
    return {'schema': 'atlas.cognitive-hmm-calibration.v1', 'sequenceCount': len(sequences),
            'observationCount': len(correct), 'multiclassBrier': float(np.mean(brier)),
            'topLabelEce': expected_calibration_error(confidences, correct, bins=bins),
            'accuracy': sum(correct) / len(correct), 'bins': bins,
            'offlineOnly': True, 'canonicalAuthority': False, 'authorizationDecision': 'DELEGATED_TO_FSM'}


def update_cognitive_hmm_belief_posterior_v1(
    prior_probs: Sequence[float] | None,
    observation: Mapping[str, Any],
    *,
    transition_matrix: Sequence[Sequence[float]] | None = None,
) -> dict[str, Any]:
    """Performs a probability-validated Bayes belief update over HMM_STATES_V1."""
    n_states = len(HMM_STATES_V1)
    if prior_probs is None:
        prior = np.full(n_states, 1.0 / n_states, dtype=np.float64)
    else:
        prior = np.asarray(prior_probs, dtype=np.float64)
        if (prior.shape != (n_states,) or not np.isfinite(prior).all()
                or np.any(prior < 0.0) or not np.isfinite(prior.sum()) or prior.sum() <= 0.0):
            raise ValueError("INVALID_HMM_PRIOR_PROBS")
        prior = prior / prior.sum()

    if transition_matrix is None:
        trans = np.full((n_states, n_states), 0.05, dtype=np.float64)
        np.fill_diagonal(trans, 0.65)
        trans = trans / trans.sum(axis=1, keepdims=True)
    else:
        trans = np.asarray(transition_matrix, dtype=np.float64)
        if (trans.shape != (n_states, n_states) or not np.isfinite(trans).all()
                or np.any(trans < 0.0) or not np.isfinite(trans.sum(axis=1)).all()
                or np.any(trans.sum(axis=1) <= 0.0)):
            raise ValueError("INVALID_HMM_TRANSITION_MATRIX")
        trans = trans / trans.sum(axis=1, keepdims=True)

    predicted = prior @ trans
    emit = _hmm_emission_probs_v1(observation)
    if not np.isfinite(emit).all() or np.any(emit < 0.0):
        raise ValueError("INVALID_HMM_EMISSIONS")
    unnorm = predicted * emit
    if unnorm.sum() <= 0.0:
        posterior = np.full(n_states, 1.0 / n_states, dtype=np.float64)
    else:
        posterior = unnorm / unnorm.sum()

    if abs(float(posterior.sum()) - 1.0) > 1e-6:
        raise RuntimeError(f"HMM_POSTERIOR_NOT_NORMALIZED:{posterior.sum()}")

    p_clip = np.clip(posterior, 1e-12, 1.0)
    entropy_norm = float(-np.sum(p_clip * np.log(p_clip)) / math.log(n_states))
    top_idx = int(np.argmax(posterior))
    top_state = HMM_STATES_V1[top_idx]
    return {
        "schema": "atlas.cognitive-hmm-belief.v1",
        "posteriorByState": {
            HMM_STATES_V1[i]: round(float(posterior[i]), 8)
            for i in range(n_states)
        },
        "posteriorSum": round(float(posterior.sum()), 8),
        "topState": top_state,
        "entropyNorm": round(entropy_norm, 6),
        "recommendedFsmAction": _HMM_ACTION_MAP_V1[top_state],
        "authorizationDecision": "DELEGATED_TO_FSM",
        "fsmAuthorityPreserved": True,
        "canonicalAuthority": False,
    }


class FourHeadAtlasRankerV1(nn.Module):
    """4-head adaptive MLP: domain, relevance, unknown/abstention, recommendation."""

    def __init__(self, input_dim: int, hidden_dim: int = 64, num_domains: int = 6, num_actions: int = 4) -> None:
        super().__init__()
        self.net_in = nn.Linear(input_dim, hidden_dim)
        self.norm1 = nn.LayerNorm(hidden_dim)
        self.net_mid = nn.Linear(hidden_dim, hidden_dim)
        self.domain_head = nn.Linear(hidden_dim, num_domains)
        self.relevance_head = nn.Linear(hidden_dim, 1)
        self.unknown_head = nn.Linear(hidden_dim, 1)
        self.recommendation_head = nn.Linear(hidden_dim, num_actions)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        h = F.gelu(self.norm1(self.net_in(x)))
        h = F.gelu(self.net_mid(h))
        return (
            self.domain_head(h),
            self.relevance_head(h).squeeze(-1),
            self.unknown_head(h).squeeze(-1),
            self.recommendation_head(h),
        )


def train_and_export_four_head_ranker_v1(
    features: np.ndarray,
    domain_labels: Sequence[int],
    relevance_targets: Sequence[float],
    unknown_targets: Sequence[float],
    action_labels: Sequence[int],
    *,
    val_features: np.ndarray | None = None,
    val_relevance_targets: Sequence[float] | None = None,
    epochs: int = 35,
    lr: float = 1e-2,
    use_isoquant_rotation: bool = True,
    synthetic_only: bool = True,
    allow_export: bool = False,
    export_dir: Path | None = None,
    seed: int = 23,
    device: str = "cpu",
    num_domains: int = 6,
    num_actions: int = 4,
    embedding_representation_id: str | None = None,
    embedding_model_revision: str | None = None,
) -> dict[str, Any]:
    """Trains FourHeadAtlasRankerV1 with fresh zeroed gradients and optional safetensors+ONNX parity export."""
    torch.manual_seed(seed)
    x_np = np.asarray(features, dtype=np.float32)
    if use_isoquant_rotation and x_np.shape[1] % 16 == 0:
        x_np = apply_isoquant_rotation_batch_v1(x_np, variant="isoquant_fast", seed=0xA71A5)

    dev = torch.device(device)
    x_t = torch.from_numpy(x_np).to(dev)
    y_dom = torch.tensor(list(domain_labels), dtype=torch.long, device=dev)
    y_rel = torch.tensor(list(relevance_targets), dtype=torch.float32, device=dev)
    y_unk = torch.tensor(list(unknown_targets), dtype=torch.float32, device=dev)
    y_act = torch.tensor(list(action_labels), dtype=torch.long, device=dev)

    xv_t = None
    yv_rel = None
    if val_features is not None and val_relevance_targets is not None:
        xv_np = np.asarray(val_features, dtype=np.float32)
        if use_isoquant_rotation and xv_np.shape[1] % 16 == 0:
            xv_np = apply_isoquant_rotation_batch_v1(xv_np, variant="isoquant_fast", seed=0xA71A5)
        xv_t = torch.from_numpy(xv_np).to(dev)
        yv_rel = torch.tensor(list(val_relevance_targets), dtype=torch.float32, device=dev)

    model = FourHeadAtlasRankerV1(
        input_dim=x_np.shape[1],
        num_domains=num_domains,
        num_actions=num_actions,
    ).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-3)
    ce = nn.CrossEntropyLoss()
    bce = nn.BCEWithLogitsLoss()
    mse = nn.MSELoss()

    losses: list[float] = []
    best_val_mse = float("inf")
    best_state: dict[str, torch.Tensor] | None = None
    for _ in range(epochs):
        model.train()
        opt.zero_grad(set_to_none=True)
        dom_logits, rel_pred, unk_logits, act_logits = model(x_t)
        loss = ce(dom_logits, y_dom) + mse(rel_pred, y_rel) + bce(unk_logits, y_unk) + ce(act_logits, y_act)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        losses.append(float(loss.detach().item()))

        if xv_t is not None and yv_rel is not None:
            model.eval()
            with torch.no_grad():
                _, v_rel, _, _ = model(xv_t)
                v_mse = float(mse(v_rel, yv_rel).item())
            if v_mse < best_val_mse:
                best_val_mse = v_mse
                best_state = copy.deepcopy(model.state_dict())

    if best_state is not None:
        model.load_state_dict(best_state)
    model_cpu = model.to("cpu").eval()
    x_cpu_t = x_t.to("cpu")

    exported = False
    max_abs_diff = None
    parity_by_batch: dict[str, float] = {}
    safetensors_path = None
    onnx_path = None

    if allow_export and export_dir is not None:
        import onnxruntime as ort

        export_dir.mkdir(parents=True, exist_ok=True)
        sf_file = export_dir / "model.safetensors"
        onnx_file = export_dir / "model.onnx"
        save_safetensors(
            {k: v.detach().cpu().contiguous() for k, v in model_cpu.state_dict().items()},
            str(sf_file),
            metadata={
                "atlas.artifact_schema": "atlas.four-head-ranker.v1",
                "atlas.feature_schema_revision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
                "atlas.feature_schema_sha256": atlas_rank_feature_schema_sha256_v1(),
                "atlas.embedding_representation_id": (embedding_representation_id or "").strip(),
                "atlas.embedding_model_revision": (embedding_model_revision or "").strip(),
            },
        )
        onnx_prog = torch.onnx.export(
            model_cpu,
            (x_cpu_t[:2],),
            input_names=["features"],
            output_names=["domain_logits", "relevance", "unknown_logits", "action_logits"],
            dynamic_shapes={"x": {0: torch.export.Dim("batch", min=1, max=4096)}},
            opset_version=18,
            dynamo=True,
        )
        if onnx_prog is None:
            raise RuntimeError("ONNX_EXPORT_RETURNED_NONE")
        onnx_prog.save(str(onnx_file))
        sess = ort.InferenceSession(str(onnx_file), providers=["CPUExecutionProvider"])
        inp_name = sess.get_inputs()[0].name
        for bsz in (1, 8, 32):
            reps = max(1, math.ceil(bsz / len(x_np)))
            probe_np = np.tile(x_np, (reps, 1))[:bsz]
            probe_t = torch.from_numpy(probe_np)
            with torch.no_grad():
                pt_outs = [t.cpu().numpy() for t in model_cpu(probe_t)]
            ort_outs = sess.run(None, {inp_name: probe_np})
            diff = float(max(np.max(np.abs(a - b)) for a, b in zip(pt_outs, ort_outs)))
            parity_by_batch[str(bsz)] = round(diff, 8)
        max_abs_diff = max(parity_by_batch.values())
        exported = True
        safetensors_path = str(sf_file)
        onnx_path = str(onnx_file)

    return {
        "schema": "atlas.four-head-ranker-receipt.v1",
        "initialLoss": round(losses[0], 6),
        "finalLoss": round(losses[-1], 6),
        "bestValMse": round(best_val_mse, 6) if best_state is not None else None,
        "device": str(dev),
        "syntheticOnly": synthetic_only,
        "exported": exported,
        "safetensorsPath": safetensors_path,
        "onnxPath": onnx_path,
        "onnxParityMaxAbsDiff": round(max_abs_diff, 8) if max_abs_diff is not None else None,
        "onnxParityByBatch": parity_by_batch,
        "featureSchemaRevision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "featureSchemaSha256": atlas_rank_feature_schema_sha256_v1(),
        "embeddingRepresentationId": (embedding_representation_id or "").strip() or None,
        "embeddingModelRevision": (embedding_model_revision or "").strip() or None,
        "canonicalAuthority": False,
    }


ATLAS_RANK_FEATURE_NAMES_V1: tuple[str, ...] = (
    "eg2_768_cos",
    "eg2_512_cos",
    "eg2_256_cos",
    "eg2_128_cos",
    "bm25_csr_norm",
    "byte_ngram_csr_norm",
    "obo_overlap",
    "tree_graphsage_cos",
    "ppr_score",
    "explicit_symbol_hit",
    "user_term_weight_norm",
    "ast_depth_norm",
    "byte_span_log_norm",
)

ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1 = "atlas-rank-features-v1"
ATLAS_RANK_FEATURE_AVAILABILITY_SCHEMA_V1 = "atlas.rank-feature-availability.v1"


def atlas_rank_feature_schema_sha256_v1() -> str:
    """Stable identity for the ordered 13-feature ABI used by FourHead artifacts."""
    canonical = json.dumps(
        {
            "schema": "atlas.rank-feature-schema.v1",
            "revision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
            "featureNames": list(ATLAS_RANK_FEATURE_NAMES_V1),
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


def assemble_13d_candidate_feature_batch_v1(
    candidates: Sequence[Mapping[str, Any]],
) -> tuple[np.ndarray, np.ndarray]:
    """Returns the fixed 13D value ABI plus a separate per-feature availability mask.

    Unavailable values use a zero storage placeholder only when the returned mask is false.
    Callers must not score incomplete rows with the legacy 13-input model.
    """
    if not candidates:
        raise ValueError("CANDIDATES_REQUIRED")
    rows: list[list[float]] = []
    masks: list[list[bool]] = []
    for idx, cand in enumerate(candidates):
        supplied_mask = cand.get("feature_availability_mask")
        if supplied_mask is not None:
            if not isinstance(supplied_mask, (list, tuple)) or len(supplied_mask) != len(ATLAS_RANK_FEATURE_NAMES_V1):
                raise ValueError(f"EXPECTED_13_FEATURE_AVAILABILITY_BITS_AT_INDEX:{idx}")
            if any(type(value) is not bool for value in supplied_mask):
                raise ValueError(f"INVALID_FEATURE_AVAILABILITY_BIT_AT_INDEX:{idx}")
            availability = list(supplied_mask)
        else:
            availability = []

        if "features" in cand and cand["features"] is not None:
            raw = list(cand["features"])
            if len(raw) != len(ATLAS_RANK_FEATURE_NAMES_V1):
                raise ValueError(f"EXPECTED_13_FEATURES_AT_INDEX:{idx}:got={len(raw)}")
            if not availability:
                availability = [True] * len(ATLAS_RANK_FEATURE_NAMES_V1)
            vec = []
            for feature_idx, value in enumerate(raw):
                if value is None:
                    if availability[feature_idx]:
                        raise ValueError(f"AVAILABLE_FEATURE_VALUE_MISSING_AT_INDEX:{idx}:{ATLAS_RANK_FEATURE_NAMES_V1[feature_idx]}")
                    vec.append(0.0)
                    continue
                if isinstance(value, bool):
                    raise ValueError(f"INVALID_BOOLEAN_FEATURE_AT_INDEX:{idx}:{ATLAS_RANK_FEATURE_NAMES_V1[feature_idx]}")
                numeric = float(value)
                if not availability[feature_idx] and numeric != 0.0:
                    raise ValueError(f"UNAVAILABLE_FEATURE_PLACEHOLDER_MUST_BE_ZERO_AT_INDEX:{idx}:{ATLAS_RANK_FEATURE_NAMES_V1[feature_idx]}")
                vec.append(numeric if availability[feature_idx] else 0.0)
        else:
            if not availability:
                availability = [name in cand and cand[name] is not None for name in ATLAS_RANK_FEATURE_NAMES_V1]
            vec = []
            for feature_idx, name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1):
                value = cand.get(name)
                if value is None:
                    if availability[feature_idx]:
                        raise ValueError(f"AVAILABLE_FEATURE_VALUE_MISSING_AT_INDEX:{idx}:{name}")
                    vec.append(0.0)
                    continue
                if isinstance(value, bool):
                    raise ValueError(f"INVALID_BOOLEAN_FEATURE_AT_INDEX:{idx}:{name}")
                numeric = float(value)
                if not availability[feature_idx] and numeric != 0.0:
                    raise ValueError(f"UNAVAILABLE_FEATURE_PLACEHOLDER_MUST_BE_ZERO_AT_INDEX:{idx}:{name}")
                vec.append(numeric if availability[feature_idx] else 0.0)
        if any(available and (not math.isfinite(v) or abs(v) > np.finfo(np.float32).max)
               for v, available in zip(vec, availability)):
            raise ValueError(f"NON_FINITE_FEATURE_AT_INDEX:{idx}")
        symbol_index = ATLAS_RANK_FEATURE_NAMES_V1.index("explicit_symbol_hit")
        if availability[symbol_index] and vec[symbol_index] not in (0.0, 1.0):
            raise ValueError(f"INVALID_BOOLEAN_FEATURE_AT_INDEX:{idx}:explicit_symbol_hit")
        rows.append(vec)
        masks.append(availability)
    return np.asarray(rows, dtype=np.float32), np.asarray(masks, dtype=np.bool_)


def assemble_13d_candidate_features_v1(candidates: Sequence[Mapping[str, Any]]) -> np.ndarray:
    """Assembles a complete 13D row; incomplete rows require an availability-aware caller."""
    values, availability = assemble_13d_candidate_feature_batch_v1(candidates)
    if not availability.all():
        row, column = np.argwhere(~availability)[0]
        raise ValueError(
            f"FEATURE_UNAVAILABLE_AT_INDEX:{int(row)}:{ATLAS_RANK_FEATURE_NAMES_V1[int(column)]}"
        )
    return values


_CHUNK_IDENTITY_PARTS_V1: tuple[str, ...] = ("canonical_chunk_id", "source_revision", "workspace_revision")
_CANDIDATE_IDENTITY_PARTS_V1: tuple[str, ...] = ("packet_key", *_CHUNK_IDENTITY_PARTS_V1)


def _candidate_chunk_identity_v1(cand: Mapping[str, Any], idx: int) -> tuple[str, ...] | None:
    """Four-part row identity, or None for a row with no chunk/revision parts. Partial identity fails."""
    if all(cand.get(name) is None for name in _CHUNK_IDENTITY_PARTS_V1):
        return None
    missing = [
        name for name in _CANDIDATE_IDENTITY_PARTS_V1
        if not isinstance(cand.get(name), str) or not cand[name].strip()
    ]
    if missing:
        raise ValueError(f"PARTIAL_CANDIDATE_IDENTITY_AT_INDEX:{idx}:missing={','.join(missing)}")
    return tuple(cand[name] for name in _CANDIDATE_IDENTITY_PARTS_V1)


def validate_and_score_rank_feature_request_v1(
    payload: Mapping[str, Any],
    *,
    expected_feature_revision: str = ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
    model: FourHeadAtlasRankerV1 | None = None,
) -> dict[str, Any]:
    """Validates `atlas-rank-features-v1` payload and scores candidates with FourHeadAtlasRankerV1(13)."""
    task_id = str(payload.get("task_id") or "").strip()
    feature_revision = str(payload.get("feature_revision") or "").strip()
    representation_id = str(payload.get("representation_id") or "").strip()
    candidates = list(payload.get("candidates") or [])

    if not task_id:
        raise ValueError("TASK_ID_REQUIRED")
    if feature_revision != expected_feature_revision:
        raise ValueError(
            f"FEATURE_REVISION_MISMATCH:expected={expected_feature_revision}:got={feature_revision}"
        )
    if not representation_id:
        raise ValueError("REPRESENTATION_ID_REQUIRED")
    if not candidates or len(candidates) > 256:
        raise ValueError(f"INVALID_CANDIDATE_COUNT:{len(candidates)}")

    chunk_ids: list[str] = []
    tree_node_ids: list[str] = []
    identities: list[tuple[str, ...] | None] = []
    for idx, cand in enumerate(candidates):
        cid = str(cand.get("chunk_id") or "").strip()
        tid = str(cand.get("tree_node_id") or "").strip()
        if not cid or not tid:
            raise ValueError(f"MISSING_CHUNK_OR_TREE_NODE_ID_AT_INDEX:{idx}")
        chunk_ids.append(cid)
        tree_node_ids.append(tid)
        identities.append(_candidate_chunk_identity_v1(cand, idx))

    # Row key: the four-part identity when carried (never packet_key alone), else chunk_id.
    qualified = [identity for identity in identities if identity is not None]
    if len(set(qualified)) != len(qualified):
        raise ValueError("DUPLICATE_CANDIDATE_IDENTITY")
    unqualified_ids = [cid for cid, identity in zip(chunk_ids, identities) if identity is None]
    qualified_ids = {cid for cid, identity in zip(chunk_ids, identities) if identity is not None}
    if len(set(unqualified_ids)) != len(unqualified_ids) or qualified_ids.intersection(unqualified_ids):
        raise ValueError("DUPLICATE_CANDIDATE_CHUNK_ID")

    x_np, availability = assemble_13d_candidate_feature_batch_v1(candidates)
    eligible_indices = [idx for idx, row in enumerate(availability) if bool(row.all())]
    if model is None:
        torch.manual_seed(23)
        ranker = FourHeadAtlasRankerV1(input_dim=len(ATLAS_RANK_FEATURE_NAMES_V1)).eval()
        rank_head_trained = False
    else:
        # ML-CPU-01: one ranking owner. A type hint does not stop a substitute or a subclass.
        if type(model) is not FourHeadAtlasRankerV1:
            raise ValueError(f"RANKER_OWNER_MISMATCH:{type(model).__name__}")
        ranker = model.eval()
        rank_head_trained = True

    predictions: dict[int, dict[str, Any]] = {}
    if eligible_indices:
        with torch.no_grad():
            eligible_np = x_np[eligible_indices]
            dom_logits, rel_pred, unk_logits, act_logits = ranker(torch.from_numpy(eligible_np))
            if not all(torch.isfinite(head).all() for head in (dom_logits, rel_pred, unk_logits, act_logits)):
                raise ValueError("NON_FINITE_FOUR_HEAD_OUTPUT")
            unk_probs = torch.sigmoid(unk_logits).cpu().numpy()
            rel_scores = rel_pred.cpu().numpy()
            top_domains = torch.argmax(dom_logits, dim=-1).cpu().numpy()
            top_actions = torch.argmax(act_logits, dim=-1).cpu().numpy()
        for prediction_idx, candidate_idx in enumerate(eligible_indices):
            predictions[candidate_idx] = {
                "relevance_score": round(float(rel_scores[prediction_idx]), 6),
                "unknown_prob": round(float(unk_probs[prediction_idx]), 6),
                "top_domain_idx": int(top_domains[prediction_idx]),
                "recommended_action_idx": int(top_actions[prediction_idx]),
                "status": "SCORED_ADVISORY",
            }

    scored = []
    for idx in range(len(candidates)):
        prediction = predictions.get(idx)
        scored.append({
            "chunk_id": chunk_ids[idx],
            "tree_node_id": tree_node_ids[idx],
            **(dict(zip(_CANDIDATE_IDENTITY_PARTS_V1, identities[idx])) if identities[idx] else {}),
            "featureAvailabilityMask": availability[idx].tolist(),
            **(prediction if prediction is not None else {
                "relevance_score": None,
                "unknown_prob": None,
                "top_domain_idx": None,
                "recommended_action_idx": None,
                "status": "FEATURES_UNAVAILABLE",
                "unavailableFeatures": [
                    name for feature_idx, name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1)
                    if not availability[idx, feature_idx]
                ],
            }),
        })
    scored.sort(key=lambda r: (
        r["relevance_score"] is None,
        -(r["relevance_score"] or 0.0),
        r["chunk_id"],
        tuple(r.get(name, "") for name in _CANDIDATE_IDENTITY_PARTS_V1),
    ))
    return {
        "schema": "atlas.rank-feature-response.v1",
        "task_id": task_id,
        "feature_revision": feature_revision,
        "representation_id": representation_id,
        "featureSchemaRevision": ATLAS_RANK_FEATURE_SCHEMA_REVISION_V1,
        "featureSchemaSha256": atlas_rank_feature_schema_sha256_v1(),
        "featureNames": list(ATLAS_RANK_FEATURE_NAMES_V1),
        "featureAvailabilitySchema": ATLAS_RANK_FEATURE_AVAILABILITY_SCHEMA_V1,
        "results": scored,
        "rankHeadTrained": rank_head_trained,
        "rankingQualityProven": False,
        "canonicalAuthority": False,
        "fsmAuthorityPreserved": True,
        "writesPerformed": False,
    }


def split_groups_no_leakage_v1(
    records: Sequence[Mapping[str, Any]],
    *,
    group_key: str = "source_sha256",
    train_ratio: float = 0.7,
    val_ratio: float = 0.15,
) -> dict[str, list[Mapping[str, Any]]]:
    """Deterministic hash-grouped train/val/test split ensuring zero group leakage."""
    splits: dict[str, list[Mapping[str, Any]]] = {"train": [], "val": [], "test": []}
    for rec in records:
        gval = str(rec.get(group_key) or "").strip()
        if not gval:
            raise ValueError(f"MISSING_GROUP_KEY:{group_key}")
        bucket = (zlib.crc32(gval.encode("utf-8")) % 1000) / 1000.0
        if bucket < train_ratio:
            splits["train"].append(rec)
        elif bucket < train_ratio + val_ratio:
            splits["val"].append(rec)
        else:
            splits["test"].append(rec)
    return splits


def evaluate_grouped_ranking_metrics_v1(
    group_ids: Sequence[str],
    relevances: Sequence[float],
    scores: Sequence[float],
    *,
    k: int = 10,
) -> dict[str, float]:
    """Computes grouped MRR, Recall@k, and nDCG@k across query/task groups."""
    if not (len(group_ids) == len(relevances) == len(scores)) or not group_ids:
        raise ValueError("INVALID_RANKING_EVAL_INPUTS")
    by_group: dict[str, list[tuple[float, float]]] = {}
    for gid, rel, sc in zip(group_ids, relevances, scores):
        by_group.setdefault(str(gid), []).append((float(sc), float(rel)))

    mrrs: list[float] = []
    recalls: list[float] = []
    ndcgs: list[float] = []
    for items in by_group.values():
        ranked = sorted(items, key=lambda x: -x[0])[:k]
        total_pos = sum(1 for _, r in items if r > 0.0)
        rr = 0.0
        hits = 0
        dcg = 0.0
        for rank_idx, (_, rel) in enumerate(ranked, start=1):
            if rel > 0.0:
                if rr == 0.0:
                    rr = 1.0 / rank_idx
                hits += 1
            dcg += (2.0**rel - 1.0) / math.log2(rank_idx + 1.0)
        ideal = sorted((r for _, r in items), reverse=True)[:k]
        idcg = sum((2.0**r - 1.0) / math.log2(i + 1.0) for i, r in enumerate(ideal, start=1))
        mrrs.append(rr)
        recalls.append((hits / total_pos) if total_pos > 0 else 0.0)
        ndcgs.append((dcg / idcg) if idcg > 0 else 0.0)

    n = float(len(by_group))
    return {
        "mrr": round(sum(mrrs) / n, 6),
        "recallAtK": round(sum(recalls) / n, 6),
        "ndcgAtK": round(sum(ndcgs) / n, 6),
        "groupCount": int(n),
    }


def prioritize_unembedded_eg2_candidates_by_ppr_v1(
    candidates: Sequence[Mapping[str, Any]],
    *,
    ppr_scores: Mapping[str, float] | None = None,
) -> list[dict[str, Any]]:
    """Order un-embedded EG2 candidates for backfill scheduling using CPU PageRank/PPR.

    Preserves missing cosine similarity as ``None`` with ``cosinePresenceMask: 0``;
    PPR never substitutes for a missing cosine score or grants retrieval/canonical authority.
    """
    unembedded: list[dict[str, Any]] = []
    for cand in candidates:
        if bool(cand.get("hasEg2Embedding", False)):
            continue
        source_id = str(cand.get("sourceId") or cand.get("nodeId") or "").strip()
        if not source_id:
            raise ValueError("UNEMBEDDED_EG2_CANDIDATE_SOURCE_ID_REQUIRED")
        raw_ppr = (
            ppr_scores.get(source_id)
            if ppr_scores is not None and source_id in ppr_scores
            else cand.get("pprScore", cand.get("pagerank", 0.0))
        )
        ppr_val = float(raw_ppr) if raw_ppr is not None and math.isfinite(float(raw_ppr)) else 0.0
        unembedded.append({
            "sourceId": source_id,
            "sourceRef": str(cand.get("sourceRef") or ""),
            "pprScore": round(max(0.0, ppr_val), 8),
            "cosineScore": None,
            "cosinePresenceMask": 0,
            "status": "BACKFILL_PRIORITY_ONLY",
            "canonicalAuthority": False,
            "retrievalVote": False,
        })
    unembedded.sort(key=lambda item: (-item["pprScore"], item["sourceId"]))
    return unembedded

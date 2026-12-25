"""Adaptive HMM Viterbi/Baum-Welch transitions + 4D quaternion rotation,
dynamic 4D Hilbert curve encoding, and Hamming range filter helpers (v1).

Matches `simd-bridge/cpp/binding.cc` (`rotate4dQuaternions`, `hilbert4dEncode`,
`hammingRangeFilter`) and `qfb_aten_view.h` `qL[4]`/`qR[4]` layout.
Strictly derived/advisory (`canonicalAuthority=False`, `derivedOnly=True`).
"""

from __future__ import annotations

from typing import Sequence

import numpy as np


ROTATION_ALGORITHM_IDENTITIES_V1 = {
    "SO4_DOUBLE_QUATERNION": "atlas.rotation.so4-double-quaternion.v1",
    "BLOCK_HADAMARD": "atlas.rotation.block-hadamard-sign.v1",
    "FULL_HAAR_QR": "atlas.rotation.full-haar-qr.v1",
}


class HmmQueryTransitionModelV1:
    """4-state Hidden Markov Model for query/cache residency trajectory decoding & adaptive updates."""

    STATES = ("COLD_IDLE", "WARM_PREFETCH", "HOT_RESIDENT", "RERANK_EXPAND")

    def __init__(self, transition_probs: np.ndarray | None = None, emission_probs: np.ndarray | None = None) -> None:
        if transition_probs is None:
            transition_probs = np.array(
                [
                    [0.60, 0.30, 0.08, 0.02],
                    [0.15, 0.45, 0.35, 0.05],
                    [0.05, 0.15, 0.65, 0.15],
                    [0.05, 0.10, 0.45, 0.40],
                ],
                dtype=np.float64,
            )
        if emission_probs is None:
            # 3 observations: 0=MISS, 1=WARM_HIT, 2=HOT_VERIFIED
            emission_probs = np.array(
                [
                    [0.80, 0.15, 0.05],
                    [0.25, 0.55, 0.20],
                    [0.05, 0.25, 0.70],
                    [0.10, 0.30, 0.60],
                ],
                dtype=np.float64,
            )
        self.A = np.asarray(transition_probs, dtype=np.float64)
        self.B = np.asarray(emission_probs, dtype=np.float64)
        self.pi = np.array([0.50, 0.30, 0.15, 0.05], dtype=np.float64)

    def viterbi_decode(self, observations: Sequence[int]) -> list[str]:
        if not observations:
            return []
        T = len(observations)
        S = len(self.STATES)
        logA = np.log(np.clip(self.A, 1e-12, 1.0))
        logB = np.log(np.clip(self.B, 1e-12, 1.0))
        dp = np.full((T, S), -np.inf, dtype=np.float64)
        back = np.zeros((T, S), dtype=np.int32)
        dp[0] = np.log(np.clip(self.pi, 1e-12, 1.0)) + logB[:, observations[0]]
        for t in range(1, T):
            obs = observations[t]
            for j in range(S):
                scores = dp[t - 1] + logA[:, j]
                best_i = int(np.argmax(scores))
                back[t, j] = best_i
                dp[t, j] = scores[best_i] + logB[j, obs]
        path = [int(np.argmax(dp[T - 1]))]
        for t in range(T - 1, 0, -1):
            path.append(int(back[t, path[-1]]))
        path.reverse()
        return [self.STATES[s] for s in path]

    def adaptive_update_transitions(self, state_indices: Sequence[int], lr: float = 0.1) -> np.ndarray:
        """Offline EMA utility; caller must supply reviewed states. It never persists or promotes."""
        if len(state_indices) < 2:
            return self.A
        counts = np.zeros_like(self.A)
        for s_from, s_to in zip(state_indices[:-1], state_indices[1:]):
            counts[s_from, s_to] += 1.0
        row_sums = counts.sum(axis=1, keepdims=True)
        obs_probs = np.where(row_sums > 0, counts / np.where(row_sums > 0, row_sums, 1.0), self.A)
        self.A = (1.0 - lr) * self.A + lr * obs_probs
        self.A /= self.A.sum(axis=1, keepdims=True)
        return self.A


def rotate_4d_quaternions_v1(
    vectors4d: np.ndarray,
    qL: Sequence[float],
    qR: Sequence[float],
    *,
    inverse: bool = False,
) -> np.ndarray:
    """Exact SO(4) double-quaternion rotation y = qL*x*conj(qR) (or inverse conj(qL)*y*qR)."""
    arr = np.ascontiguousarray(vectors4d, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[1] != 4 or not np.isfinite(arr).all():
        raise ValueError("ROTATE4D_EXPECTED_N_BY_4")
    left = np.asarray(qL, dtype=np.float64)
    right = np.asarray(qR, dtype=np.float64)
    if left.shape != (4,) or right.shape != (4,) or not np.isfinite(left).all() or not np.isfinite(right).all():
        raise ValueError("ROTATE4D_QUATERNIONS_INVALID")
    if abs(float(np.dot(left, left)) - 1.0) > 1e-4 or abs(float(np.dot(right, right)) - 1.0) > 1e-4:
        raise ValueError("ROTATE4D_SO4_QUATERNIONS_MUST_BE_UNIT")
    if inverse:
        lw, lx, ly, lz = (float(qL[0]), -float(qL[1]), -float(qL[2]), -float(qL[3]))
        rw, rx, ry, rz = (float(qR[0]), float(qR[1]), float(qR[2]), float(qR[3]))
    else:
        lw, lx, ly, lz = (float(qL[0]), float(qL[1]), float(qL[2]), float(qL[3]))
        rw, rx, ry, rz = (float(qR[0]), -float(qR[1]), -float(qR[2]), -float(qR[3]))
    out = np.empty_like(arr)
    for i in range(arr.shape[0]):
        vx, vy, vz, vw = (float(arr[i, 0]), float(arr[i, 1]), float(arr[i, 2]), float(arr[i, 3]))
        tw = lw * vx - lx * vy - ly * vz - lz * vw
        tx = lw * vy + lx * vx + ly * vw - lz * vz
        ty = lw * vz - lx * vw + ly * vx + lz * vy
        tz = lw * vw + lx * vz - ly * vy + lz * vx
        out[i, 0] = np.float32(tw * rw - tx * rx - ty * ry - tz * rz)
        out[i, 1] = np.float32(tw * rx + tx * rw + ty * rz - tz * ry)
        out[i, 2] = np.float32(tw * ry - tx * rz + ty * rw + tz * rx)
        out[i, 3] = np.float32(tw * rz + tx * ry - ty * rx + tz * rw)
    return out


def hilbert_4d_encode_v1(coords4d: np.ndarray, bits: int = 8) -> list[int]:
    """Skilling 4D Hilbert curve encoder matching `hilbert4dEncode` in binding.cc."""
    if bits < 1 or bits > 16:
        raise ValueError("HILBERT_BITS_OUT_OF_RANGE")
    arr = np.ascontiguousarray(coords4d, dtype=np.uint32)
    if arr.ndim != 2 or arr.shape[1] != 4:
        raise ValueError("HILBERT_EXPECTED_N_BY_4")
    mask = (1 << bits) - 1
    out: list[int] = []
    M = 1 << (bits - 1)
    for row in arr:
        X = [int(row[0]) & mask, int(row[1]) & mask, int(row[2]) & mask, int(row[3]) & mask]
        Q = M
        while Q > 1:
            P = Q - 1
            for i in range(4):
                if X[i] & Q:
                    X[0] ^= P
                else:
                    t = (X[0] ^ X[i]) & P
                    X[0] ^= t
                    X[i] ^= t
            Q >>= 1
        for i in range(1, 4):
            X[i] ^= X[i - 1]
        t = 0
        Q = M
        while Q > 1:
            if X[3] & Q:
                t ^= (Q - 1)
            Q >>= 1
        for i in range(4):
            X[i] ^= t
        h = 0
        for b in range(bits - 1, -1, -1):
            for i in range(4):
                h = (h << 1) | ((X[i] >> b) & 1)
        out.append(h)
    return out


def hamming_range_filter_v1(query_words: np.ndarray, corpus_words: np.ndarray, max_dist: int) -> dict[str, list[int]]:
    """Bitset Hamming distance filter matching `hammingRangeFilter` in binding.cc."""
    q = np.asarray(query_words, dtype=np.uint32).ravel()
    c = np.asarray(corpus_words, dtype=np.uint32)
    if c.ndim != 2 or c.shape[1] != q.shape[0]:
        raise ValueError("HAMMING_SHAPE_MISMATCH")
    indices: list[int] = []
    distances: list[int] = []
    for idx, row in enumerate(c):
        dist = sum(int(x).bit_count() for x in np.bitwise_xor(q, row))
        if dist <= max_dist:
            indices.append(idx)
            distances.append(dist)
    return {"indices": indices, "distances": distances}


# ── Session 105 Six-State Repair-State Advisory + Offline Pairwise MLP ────────

REPAIR_HMM_STATES_V1: tuple[str, ...] = (
    "IDENTITY_ERROR",   # Session 105 state 0: packet_key / feature_id / title_id
    "STRUCTURE_ERROR",  # Session 105 state 1: tree_node_id / source_ref
    "LEXICAL_ERROR",    # Session 105 state 2: AST-grep features / ngrams
    "SEMANTIC_ERROR",   # Session 105 state 3: concepts / domain_class
    "TOPOLOGY_ERROR",   # Session 105 state 4: SOM / PageRank / community
    "RETRIEVAL_ERROR",  # Session 105 state 5: embedding / index
)

REPAIR_HMM_LANES_V1: dict[str, str] = {
    "IDENTITY_ERROR": "atlas:phase1:identity:verify",
    "STRUCTURE_ERROR": "atlas:phase1:tree-node:dry",
    "LEXICAL_ERROR": "atlas:phase8.8:hmm:dry",
    "SEMANTIC_ERROR": "atlas:phase8:step3:langextract:dry",
    "TOPOLOGY_ERROR": "atlas:phase6:som:clustering",
    "RETRIEVAL_ERROR": "atlas:phase8:qdrant:checkpoint:health",
}


def detect_six_state_hmm_repair_v1(packet: dict[str, object]) -> dict[str, object]:
    """Rule-based advisory preserving Session 105 state labels; not a trained HMM inference call."""
    def present(name: str) -> bool:
        flag = packet.get(f"has_{name}")
        if isinstance(flag, bool):
            return flag
        value = packet.get(name)
        if value is None:
            return False
        if isinstance(value, bool):
            return value
        if isinstance(value, (int, float)):
            # A measured score of zero is still present evidence.
            return bool(np.isfinite(value))
        if isinstance(value, (str, list, tuple, dict, set)):
            return len(value) > 0
        return True

    if not all(present(name) for name in ("packet_key", "feature_id")):
        state = "IDENTITY_ERROR"
    elif not all(present(name) for name in ("tree_node_id", "source_ref")):
        state = "STRUCTURE_ERROR"
    elif not (present("ast_grep_features") or present("lexical_features")) or not present("ngrams"):
        state = "LEXICAL_ERROR"
    elif not all(present(name) for name in ("concept_ids", "domain_class")):
        state = "SEMANTIC_ERROR"
    elif not all(present(name) for name in ("som_cluster", "page_rank_score", "community_id")):
        state = "TOPOLOGY_ERROR"
    elif not any(present(name) for name in ("embedding", "embedding_vector")) or not any(
        present(name) for name in ("qdrant_point_id", "indexed")
    ):
        state = "RETRIEVAL_ERROR"
    else:
        # Fully populated packets have no repair error; the old helper's implicit
        # lexical recommendation was incorrect. Keep the no-op explicit.
        return {
            "errorState": None,
            "recommendedRepairLane": None,
            "canonicalAuthority": False,
            "proposalOnly": True,
            "status": "NO_REPAIR_RECOMMENDED",
        }
    return {
        "errorState": state,
        "recommendedRepairLane": REPAIR_HMM_LANES_V1[state],
        "canonicalAuthority": False,
        "proposalOnly": True,
        "status": "ADVISORY",
        "stateIndex": REPAIR_HMM_STATES_V1.index(state),
    }


def train_pairwise_ranking_mlp_v1(
    pos_features: np.ndarray,
    neg_features: np.ndarray,
    *,
    epochs: int = 8,
    lr: float = 1e-2,
    seed: int = 0xA71A5,
) -> dict[str, object]:
    """Offline PyTorch pairwise MLP fixture/challenger; labels and training authority are not verified here."""
    import torch
    import torch.nn as nn
    import torch.nn.functional as F
    from hashlib import sha256

    pos = torch.as_tensor(np.ascontiguousarray(pos_features, dtype=np.float32))
    neg = torch.as_tensor(np.ascontiguousarray(neg_features, dtype=np.float32))
    if pos.shape != neg.shape or pos.ndim != 2 or pos.shape[0] == 0:
        raise ValueError("PAIRWISE_RANKING_SHAPE_MISMATCH")

    torch.manual_seed(seed)
    mlp = nn.Sequential(nn.Linear(pos.shape[1], 32), nn.GELU(), nn.Linear(32, 1))
    opt = torch.optim.AdamW(mlp.parameters(), lr=lr)
    last_loss = 0.0
    for _ in range(max(1, epochs)):
        opt.zero_grad(set_to_none=True)
        diff = mlp(pos).squeeze(-1) - mlp(neg).squeeze(-1)
        loss = F.softplus(-diff).mean()
        loss.backward()
        opt.step()
        last_loss = float(loss.item())

    with torch.no_grad():
        acc = float(((mlp(pos).squeeze(-1) > mlp(neg).squeeze(-1)).float().mean()).item())
    state_bytes = b"".join(p.detach().cpu().numpy().tobytes() for p in mlp.parameters())
    return {
        "schema": "atlas.pairwise-ranking-mlp.v1",
        "loss": last_loss,
        "pairwiseAccuracy": acc,
        "weightsSha256": "sha256:" + sha256(state_bytes).hexdigest(),
        "canonicalAuthority": False,
        "derivedOnly": True,
        "trainingAuthorityProven": False,
        "labelProvenanceRequired": True,
    }


def normalize_coord4d_v2(raw_coords4d: np.ndarray) -> dict[str, object]:
    """Versioned `coord4d_v2` normalizer addressing TOPO4D-FORMULA-01 scale imbalance.

    Maps raw `[x_cosine, y_graph, z_som, w_authority]` into `[0, 1]^4` using `log1p`
    compression on non-negative heavy-tailed `y_graph` and explicit min-max bounds
    recorded in the output receipt so unweighted L1 / Hilbert distance is never dominated
    by raw graph degree/PageRank scale.
    """
    arr = np.asarray(raw_coords4d, dtype=np.float64)
    if arr.ndim != 2 or arr.shape[1] != 4 or arr.shape[0] == 0:
        raise ValueError("COORD4D_V2_SHAPE_MISMATCH")
    if not np.isfinite(arr).all():
        raise ValueError("COORD4D_V2_NON_FINITE")

    transformed = arr.copy()
    # Apply signed log1p compression on y_graph (column 1) to tame [0, 51014] dynamic range
    transformed[:, 1] = np.sign(transformed[:, 1]) * np.log1p(np.abs(transformed[:, 1]))

    mins = np.min(transformed, axis=0)
    maxs = np.max(transformed, axis=0)
    spans = maxs - mins
    norm = np.zeros_like(transformed, dtype=np.float64)
    for col in range(4):
        if spans[col] > 1e-12:
            norm[:, col] = (transformed[:, col] - mins[col]) / spans[col]
        else:
            norm[:, col] = 0.5
    norm = np.clip(norm, 0.0, 1.0)
    return {
        "schema": "atlas.coord4d-normalized.v2",
        "axes": ["x_cosine", "y_graph_log1p", "z_som", "w_authority"],
        "boundsMin": [round(float(v), 6) for v in mins],
        "boundsMax": [round(float(v), 6) for v in maxs],
        "coords4dV2": norm,
        "fixesFormulaId": "TOPO4D-FORMULA-01",
        "canonicalAuthority": False,
    }


def hilbert_hamming_cosine_hybrid_probe_v1(
    raw_coords4d: np.ndarray,
    vectors_768: np.ndarray,
    query_index: int = 0,
    *,
    hilbert_bits: int = 8,
    max_hamming_dist: int = 16,
    top_k: int = 5,
) -> dict[str, object]:
    """Read-only hybrid probe combining `coord4d_v2` Skilling 4D Hilbert codes, 64-bit sign-hash
    Hamming range filtering, and exact L2-normalized 768D cosine similarity."""
    vecs = np.asarray(vectors_768, dtype=np.float64)
    if vecs.ndim != 2 or vecs.shape[1] != 768 or vecs.shape[0] < 2:
        raise ValueError("EXPECTED_N_BY_768_VECTORS")
    if not (0 <= query_index < vecs.shape[0]):
        raise ValueError("QUERY_INDEX_OUT_OF_RANGE")

    norm_res = normalize_coord4d_v2(raw_coords4d)
    coords_v2 = np.asarray(norm_res["coords4dV2"], dtype=np.float32)
    if coords_v2.shape[0] != vecs.shape[0]:
        raise ValueError("COORD_VECTOR_ROW_MISMATCH")

    hilbert_codes = hilbert_4d_encode_v1(coords_v2, bits=hilbert_bits)

    # Deterministic 64-bit sign-bit projection (2 x uint32 words) from first 64 dims of L2-unit 768D
    norms = np.linalg.norm(vecs, axis=1, keepdims=True)
    if np.any(norms < 1e-6):
        raise ValueError("ZERO_NORM_VECTOR")
    unit = vecs / norms
    sign_bits = (unit[:, :64] >= 0.0).astype(np.uint32)
    weights = (np.uint32(1) << np.arange(32, dtype=np.uint32))
    word0 = (sign_bits[:, :32] * weights[None, :]).sum(axis=1, dtype=np.uint32)
    word1 = (sign_bits[:, 32:64] * weights[None, :]).sum(axis=1, dtype=np.uint32)
    corpus_words = np.stack([word0, word1], axis=1)

    hamming = hamming_range_filter_v1(corpus_words[query_index], corpus_words, max_dist=max_hamming_dist)
    cosines = unit @ unit[query_index]
    q_code = hilbert_codes[query_index]

    k = min(max(1, top_k), vecs.shape[0])
    ranked = sorted(range(vecs.shape[0]), key=lambda i: (-float(cosines[i]), abs(hilbert_codes[i] - q_code), i))[:k]
    return {
        "schema": "atlas.hilbert-hamming-cosine-probe.v1",
        "coordSchema": norm_res["schema"],
        "queryIndex": query_index,
        "queryHilbertCode": q_code,
        "hilbertBits": hilbert_bits,
        "hammingSurvivors": len(hamming["indices"]),
        "maxHammingDist": max_hamming_dist,
        "topHits": [
            {
                "index": i,
                "cosine768": round(float(cosines[i]), 6),
                "hilbertCode": hilbert_codes[i],
                "hilbertDelta": abs(hilbert_codes[i] - q_code),
                "coord4dV2": [round(float(x), 6) for x in coords_v2[i]],
            }
            for i in ranked
        ],
        "canonicalAuthority": False,
        "proposalOnly": True,
        "writesPerformed": False,
    }

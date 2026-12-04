"""Offline unit test wiring OBO ancestor multi-hot priors + PFB1 nibble-packed
features into the 13-D MLP/FSM challenger harness (PROPOSAL_ONLY, no DB/GPU writes).
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
import numpy as np

from python.atlas_graph_runtime.packed_feature_block_v1 import (
    assert_unused_high_nibble_zero_v1,
    assert_unused_tail_bits_zero_v1,
    pack_bits_lsb0_v1,
    pack_nibbles_v1,
    unpack_bit_lsb0_v1,
    unpack_nibble_v1,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "bench_13d_mlp_fsm_proposal_v1",
    REPO_ROOT / "scripts" / "atlas" / "bench-13d-mlp-fsm-proposal-v1.py",
)
BENCH = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(BENCH)

# Minimal offline OBO DAG fixture mirroring atlas-domain-and-language-terms-v1.obo
OBO_PARENTS: dict[str, list[str]] = {
    "ATLAS:0001": [],  # root: retrieval
    "ATLAS:0002": ["ATLAS:0001"],  # dense_retrieval -> retrieval
    "ATLAS:0003": ["ATLAS:0002"],  # eg2_mrl -> dense_retrieval
    "ATLAS:0004": ["ATLAS:0001"],  # graph_projection -> retrieval
    "ATLAS:0005": ["ATLAS:0004"],  # structural_pagerank -> graph_projection
}
OBO_VOCAB = ("ATLAS:0001", "ATLAS:0002", "ATLAS:0003", "ATLAS:0004", "ATLAS:0005")


def obo_ancestor_multihot_v1(term_id: str) -> list[int]:
    """Expand an OBO term to its reflexive-transitive rdfs:subClassOf closure."""
    seen: set[str] = set()
    stack = [term_id]
    while stack:
        cur = stack.pop()
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(OBO_PARENTS.get(cur, ()))
    return [1 if cid in seen else 0 for cid in OBO_VOCAB]


def test_oaklib_ancestor_priors_and_pfb1_nibbles_feed_13d_mlp_fsm():
    # 1. Expand OBO ancestors -> LSB0 bitset (5 logical bits -> 1 byte, 3 tail bits zero)
    ancestor_bits = obo_ancestor_multihot_v1("ATLAS:0003")
    assert ancestor_bits == [1, 1, 1, 0, 0]
    packed_bits = pack_bits_lsb0_v1(ancestor_bits)
    assert_unused_tail_bits_zero_v1(packed_bits, len(ancestor_bits))
    unpacked_bits = [
        unpack_bit_lsb0_v1(packed_bits, i, len(ancestor_bits))
        for i in range(len(ancestor_bits))
    ]
    assert unpacked_bits == ancestor_bits

    # 2. Pack 8 quantized 4-bit domain/stat nibbles (0..15) -> 4 bytes, lossless round-trip
    raw_nibbles = [12, 9, 4, 15, 0, 7, 11, 3]
    packed_nibbles = pack_nibbles_v1(raw_nibbles)
    assert_unused_high_nibble_zero_v1(packed_nibbles, len(raw_nibbles))
    unpacked_nibbles = [
        unpack_nibble_v1(packed_nibbles, i, len(raw_nibbles))
        for i in range(len(raw_nibbles))
    ]
    assert unpacked_nibbles == raw_nibbles

    # Also verify odd-count nibble zero-padding invariant (7 nibbles -> unused high nibble == 0)
    odd_packed = pack_nibbles_v1(raw_nibbles[:7])
    assert_unused_high_nibble_zero_v1(odd_packed, 7)

    # 3. Assemble 13-D feature vector: 5 OBO ancestor bits + 8 normalized nibble features
    feat_13d = np.array(
        [float(b) for b in unpacked_bits] + [n / 15.0 for n in unpacked_nibbles],
        dtype=np.float32,
    )
    assert feat_13d.shape == (13,)
    assert np.all(np.isfinite(feat_13d))

    # 4. Score with deterministic linear projection -> 6 FSM action logits -> FSM legality mask
    rng = np.random.default_rng(42)
    weights = rng.normal(0.0, 0.25, size=(13, 6)).astype(np.float32)
    logits = feat_13d @ weights
    # Make illegal mutating action highest raw logit to verify pre-softmax masking
    logits[4] = 9.9
    allowed_mask = np.array([True, True, True, False, False, False], dtype=bool)

    proposals = BENCH.mask_and_propose_fsm_moves(logits, allowed_mask)
    assert 1 <= len(proposals) <= 4
    assert all(p["proposalOnly"] is True and p["acceptedLabel"] is None for p in proposals)
    assert all(
        p["action"] in ("READ_EVIDENCE", "RUN_FOUR_LANE_RRF", "RUN_STRUCTURAL_PAGERANK")
        for p in proposals
    )
    assert np.isclose(sum(p["proposalScore"] for p in proposals), 1.0, atol=1e-5)

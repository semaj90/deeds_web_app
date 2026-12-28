from __future__ import annotations

import pytest

from python.atlas_graph_runtime.linked_list_keyword_domain_rnn_v1 import (
    INPUT_DIM,
    build_keyword_linked_list_v1,
    encode_keyword_node_features_v1,
    masked_cosine_similarity_v1,
    rank_linked_lists_with_gru_v1,
    traverse_linked_list_v1,
)


def _sample_items() -> list[dict]:
    return [
        {
            "source_ref": "src/lib/server/search/hybrid.ts",
            "domain_class": "retrieval",
            "feature_label": None,
            "keywords": ["search", "bm25", "qdrant", "rerank"],
            "confidence": 0.9,
        },
        {
            "source_ref": "src/lib/server/search/vector.ts",
            "domain_class": "retrieval",
            "feature_label": None,
            "keywords": ["vector", "knn"],
            "confidence": 0.5,
        },
        {
            "source_ref": "src/lib/server/db/client.ts",
            "domain_class": "database",
            "feature_label": None,
            "keywords": ["postgres", "drizzle", "schema", "index", "hnsw"],
            "confidence": 0.85,
        },
        {
            "source_ref": "src/routes/login/+page.svelte",
            "domain_class": "auth",
            "feature_label": None,
            "keywords": ["login", "session", "lucia"],
            "confidence": 0.8,
        },
    ]


def test_build_and_traverse_linked_list_order() -> None:
    items = _sample_items()
    heads, next_idx = build_keyword_linked_list_v1(items)
    # Prepend order: retrieval head=1 -> next=0 -> -1
    assert traverse_linked_list_v1(heads["retrieval"], next_idx) == [1, 0]
    assert traverse_linked_list_v1(heads["database"], next_idx) == [2]
    assert traverse_linked_list_v1(heads["auth"], next_idx) == [3]


def test_traverse_fails_closed_on_cycle_and_oob() -> None:
    with pytest.raises(ValueError, match="LINKED_LIST_CYCLE_DETECTED"):
        traverse_linked_list_v1(0, [1, 0])
    with pytest.raises(ValueError, match="LINKED_LIST_INDEX_OUT_OF_RANGE"):
        traverse_linked_list_v1(0, [5])


def test_encode_keyword_features_shape_and_clamping() -> None:
    vec = encode_keyword_node_features_v1(
        {"keywords": ["postgres", "drizzle"], "confidence": 9.9}
    )
    assert len(vec) == INPUT_DIM
    assert vec[-2] == 1.0  # clamped confidence


def test_rank_linked_lists_deterministic_and_no_hidden_state() -> None:
    items = _sample_items()
    r1 = rank_linked_lists_with_gru_v1(items, seed=42, top_k=2)
    r2 = rank_linked_lists_with_gru_v1(items, seed=42, top_k=2)

    assert r1["receiptSha256"] == r2["receiptSha256"]
    assert r1["authority"] == "PROPOSAL_ONLY"
    assert r1["canonicalAuthority"] is False
    assert r1["writesPerformed"] is False
    assert r1["modelStatus"] == "UNTRAINED_SHADOW"
    assert r1["domainCount"] == 3

    # Stronger keyword hit (4 retrieval keywords) ranks ahead of weaker (2 keywords)
    ret_top = r1["rankedChains"]["retrieval"]["rankedItems"][0]
    assert ret_top["index"] == 0
    assert ret_top["keywordDomainHint"] == "retrieval"

    # Never leak hidden states or raw tensors into output payload
    serialized = str(r1).lower()
    assert "hiddenstate" not in serialized
    assert "hidden_state" not in serialized
    assert "kv_cache" not in serialized
    assert "tensor(" not in serialized


def test_token_accountant_does_not_false_positive_as_auth() -> None:
    items = [
        {
            "source_ref": "sveltekit-frontend/src/lib/server/ace/tokenizer/token-accountant.ts",
            "domain_class": "agent",
            "feature_label": None,
            "keywords": ["tokenizer", "token", "accountant", "budget"],
            "confidence": 0.6,
        }
    ]
    receipt = rank_linked_lists_with_gru_v1(items, seed=42, top_k=1)
    top = receipt["rankedChains"]["agent"]["rankedItems"][0]
    assert top["keywordDomainHint"] != "auth"


def test_masked_cosine_similarity_never_turns_nan_or_zero_into_zero() -> None:
    val, ok = masked_cosine_similarity_v1([1.0, 0.0], [1.0, 0.0])
    assert ok is True and val == pytest.approx(1.0)

    # Zero-norm, NaN, Inf, and shape mismatch must fail closed to (None, False)
    assert masked_cosine_similarity_v1([0.0, 0.0], [1.0, 0.0]) == (None, False)
    assert masked_cosine_similarity_v1([float("nan"), 1.0], [1.0, 0.0]) == (None, False)
    assert masked_cosine_similarity_v1([float("inf"), 1.0], [1.0, 0.0]) == (None, False)
    assert masked_cosine_similarity_v1([1.0], [1.0, 0.0]) == (None, False)

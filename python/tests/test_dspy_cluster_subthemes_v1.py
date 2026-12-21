"""Unit tests for cluster LDA sub-theme extraction and DSPy summary signature helpers."""
from __future__ import annotations

import pytest

import parent_atlas_dspy_repair as dspy_repair


SAMPLE_ROWS = [
    {"taskId": "t1", "cluster": 2, "summary": "Verify pgvector HNSW index recall on semantic_768 embeddings."},
    {"taskId": "t2", "cluster": 2, "summary": "Audit pgvector cosine distance query plan and HNSW build parameters."},
    {"taskId": "t3", "cluster": 2, "summary": "Check Qdrant projection binding checksum and revision fence mismatch."},
    {"taskId": "t4", "cluster": 2, "summary": "Reconcile Qdrant content vector count with PostgreSQL semantic_768 rows."},
    {"taskId": "t5", "cluster": 9, "summary": "Unrelated cluster row about SvelteKit UI layout and button styling."},
]


def test_extract_cluster_subthemes_lda_v1_basic() -> None:
    out = dspy_repair.extract_cluster_subthemes_lda_v1(
        SAMPLE_ROWS, cluster_id=2, n_topics=2, max_features=50, top_terms=5, random_state=42
    )
    assert out["schema"] == "atlas.dspy-cluster-subthemes.v1"
    assert out["status"] == "PROPOSAL_ONLY"
    assert out["canonicalAuthority"] is False
    assert out["dispatchAuthorized"] is False
    assert out["clusterId"] == 2
    assert out["docCount"] == 4
    assert out["nTopics"] == 2
    assert len(out["subthemes"]) == 2
    assert all(len(st["topTerms"]) == 5 for st in out["subthemes"])
    assert all(t["taskId"] != "t5" for t in out["sampleTasks"])


def test_extract_cluster_subthemes_lda_v1_empty_cluster() -> None:
    out = dspy_repair.extract_cluster_subthemes_lda_v1(SAMPLE_ROWS, cluster_id=99)
    assert out["status"] == "INSUFFICIENT_DOCUMENTS"
    assert out["docCount"] == 0
    assert out["subthemes"] == []
    assert out["canonicalAuthority"] is False


def test_extract_cluster_subthemes_lda_v1_stopword_only() -> None:
    out = dspy_repair.extract_cluster_subthemes_lda_v1(
        [{"taskId": "s1", "cluster": 5, "summary": "the and of to"}], cluster_id=5
    )
    assert out["status"] == "INSUFFICIENT_VOCAB"
    assert out["docCount"] == 1
    assert out["subthemes"] == []


@pytest.mark.parametrize(
    "kwargs",
    [
        {"cluster_id": -1},
        {"cluster_id": True},
        {"cluster_id": 2, "n_topics": 0},
        {"cluster_id": 2, "n_topics": 9},
        {"cluster_id": 2, "max_features": 2},
        {"cluster_id": 2, "top_terms": 0},
    ],
)
def test_extract_cluster_subthemes_lda_v1_invalid_args(kwargs: dict) -> None:
    with pytest.raises(ValueError):
        dspy_repair.extract_cluster_subthemes_lda_v1(SAMPLE_ROWS, **kwargs)


def test_extract_cluster_subthemes_lda_v1_extra_stop_words() -> None:
    rows = [
        {"taskId": "o1", "cluster": 23, "summary": "This task requires proof of pgvector HNSW index recall; no matched ontology pairs."},
        {"taskId": "o2", "cluster": 23, "summary": "This task requires proof of Qdrant binding checksum; no matched ontology pairs."},
    ]
    out = dspy_repair.extract_cluster_subthemes_lda_v1(
        rows, cluster_id=23, n_topics=2, top_terms=4, extra_stop_words=dspy_repair.DEFAULT_ATLAS_LDA_STOP_WORDS
    )
    all_terms = {t for st in out["subthemes"] for t in st["topTerms"]}
    assert not (all_terms & {"task", "requires", "matched", "ontology", "pairs"})
    assert "pgvector" in all_terms or "qdrant" in all_terms


def test_build_cluster_subtheme_summary_program_v1_signature() -> None:
    prog = dspy_repair.build_cluster_subtheme_summary_program_v1()
    sig = prog.signature
    assert "cluster_id" in sig.input_fields
    assert "subthemes_json" in sig.input_fields
    assert "domain_glossary" in sig.input_fields
    assert set(sig.output_fields) == {
        "cluster_title",
        "executive_summary",
        "recommended_next_action",
    }

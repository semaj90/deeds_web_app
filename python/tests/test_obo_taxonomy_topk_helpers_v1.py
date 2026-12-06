from __future__ import annotations

import hashlib
from pathlib import Path
import numpy as np

from python.atlas_graph_runtime.obo_taxonomy_topk_helpers_v1 import (
    build_rlm_dspy_recommendation_prompt_v1,
    build_obo_term_source_evidence_v1,
    build_unsupervised_cluster_hint_v1,
    map_keywords_and_relations_v1,
    map_obo_topic_domains_v1,
    parse_obo_terms_v1,
    rank_recommendation_topk_v1,
)


def test_parse_obo_and_map_language_nuances_and_relations() -> None:
    obo_path = Path(".okf/ontologies/atlas-domain-and-language-terms-v1.obo")
    terms = parse_obo_terms_v1(obo_path)
    assert "ATLASLANG:cuda_cpp" in terms
    assert "ATLASDOM:database" in terms

    mapped = map_keywords_and_relations_v1(
        "__global__ void kernel() { /* cuda ptx */ }",
        "simd-bridge/cpp/som_cache.cu",
        terms,
    )
    assert mapped["canonicalAuthority"] is False
    assert mapped["languageNuance"]["language"] == "cuda_cpp"
    assert "ATLASLANG:cuda_cpp" in mapped["matchedTermIds"]
    assert any(r["predicate"] == "compiles_to" for r in mapped["relations"])


def test_topk_recommendation_rlm_dspy_prompt_and_unsupervised_cluster_hint() -> None:
    obo_path = Path(".okf/ontologies/atlas-domain-and-language-terms-v1.obo")
    terms = parse_obo_terms_v1(obo_path)
    candidates = [
        {
            "id": "c1",
            "relative_path": "sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts",
            "content": "export async function SearchRuntime() { return 'database cache'; }",
            "cosine": 0.91,
        },
        {
            "id": "c2",
            "relative_path": "sveltekit-frontend/src/routes/+page.svelte",
            "content": "<script>let x = $state(0);</script>",
            "cosine": 0.65,
        },
    ]
    topk = rank_recommendation_topk_v1("SearchRuntime database cache", candidates, terms, k=1)
    assert len(topk) == 1
    assert topk[0]["id"] == "c1"
    assert topk[0]["canonicalAuthority"] is False

    prompt_pkt = build_rlm_dspy_recommendation_prompt_v1("Where is SearchRuntime?", topk)
    assert prompt_pkt["rawHitsPassedToLlm"] is False
    assert prompt_pkt["canonicalAuthority"] is False
    assert prompt_pkt["manifestSha256"].startswith("sha256:")

    rng = np.random.default_rng(11)
    vecs = rng.normal(size=(8, 64)).astype(np.float32)
    hint = build_unsupervised_cluster_hint_v1(vecs, k=3)
    assert hint["k"] == 3
    assert len(hint["assignments"]) == 8
    assert hint["canonicalAuthority"] is False
    assert hint["derivedOnly"] is True


def test_obo_parser_comments_synonyms_and_topk_tie_stability(tmp_path: Path) -> None:
    obo = tmp_path / "mini.obo"
    obo.write_text(
        '! header comment\n'
        '[Term]\n'
        'id: ATLASDOM:test_dom\n'
        'name: naïve domain ! inline comment\n'
        'synonym: "my_syn" EXACT []\n'
        'is_a: ATLASDOM:root ! parent\n',
        encoding="utf-8",
    )
    parsed = parse_obo_terms_v1(obo)
    assert parsed["ATLASDOM:test_dom"].name == "naïve domain"
    assert "my_syn" in parsed["ATLASDOM:test_dom"].synonyms

    evidence = build_obo_term_source_evidence_v1(obo, repo_root=tmp_path)
    assert evidence["canonicalAuthority"] is False
    assert evidence["writesPerformed"] is False
    assert evidence["termCount"] == 1
    row = evidence["terms"][0]
    raw = obo.read_bytes()
    stanza = raw[row["startByte"]:row["endByte"]]
    assert row["sourceRef"] == "mini.obo"
    assert row["sourceRevision"] == evidence["sourceRevision"]
    assert stanza.decode("utf-8") == row["sourceText"]
    assert row["byteLength"] == len(stanza)
    assert row["spanSha256"] == "sha256:" + hashlib.sha256(stanza).hexdigest()
    assert row["termLabel"] == "naïve domain"

    # Empty candidates & deterministic tie-breaking
    assert rank_recommendation_topk_v1("query", [], parsed, k=5) == []
    tied = rank_recommendation_topk_v1(
        "nothing",
        [
            {"id": "b", "relative_path": "b.txt", "content": "", "cosine": 0.5},
            {"id": "a", "relative_path": "a.txt", "content": "", "cosine": 0.5},
        ],
        parsed,
        k=2,
    )
    assert [r["id"] for r in tied] == ["a", "b"]


def test_obo_source_evidence_rejects_malformed_utf8_and_duplicate_terms(tmp_path: Path) -> None:
    import pytest

    malformed = tmp_path / "malformed.obo"
    malformed.write_bytes(b"[Term]\nid: ATLAS:test\nname: bad \xff\n")
    with pytest.raises(UnicodeDecodeError):
        build_obo_term_source_evidence_v1(malformed)

    duplicate = tmp_path / "duplicate.obo"
    duplicate.write_text(
        "[Term]\nid: ATLAS:test\nname: first\n\n[Term]\nid: ATLAS:test\nname: second\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="OBO_DUPLICATE_TERM_ID"):
        build_obo_term_source_evidence_v1(duplicate)


def test_obo_source_ref_matches_chunk_plan_root(tmp_path: Path) -> None:
    obo = tmp_path / ".okf" / "ontologies" / "sample.obo"
    obo.parent.mkdir(parents=True)
    obo.write_text("[Term]\nid: ATLAS:test\nname: Test\n", encoding="utf-8")
    evidence = build_obo_term_source_evidence_v1(obo, repo_root=tmp_path)
    assert evidence["sourceRef"] == "workspace:ontologies/sample.obo"


def test_topk_rejects_non_finite_candidate_scores() -> None:
    import pytest

    for bad_score in (float("nan"), float("inf"), float("-inf")):
        with pytest.raises(ValueError, match="CANDIDATE_SCORE_MUST_BE_FINITE"):
            rank_recommendation_topk_v1(
                "query",
                [{"id": "bad", "relative_path": "x.py", "content": "", "cosine": bad_score}],
                {},
            )


def test_topic_query_maps_to_canonical_domains_exact_only(tmp_path: Path) -> None:
    lines = [
        "[Term]",
        "id: ATLASDOM:auth",
        "name: Authentication",
        "",
        "[Term]",
        "id: ATLASDOM:database.postgresql",
        "name: PostgreSQL",
        "",
        "[Term]",
        "id: ATLASDOM:compiler",
        "name: Compiler",
    ]
    obo = tmp_path / "domains.obo"
    obo.write_text("\n".join(lines) + "\n", encoding="utf-8")
    terms = parse_obo_terms_v1(obo)
    canonical = ["auth", "ui", "database", "cache"]
    out = map_obo_topic_domains_v1(
        "postgresql authentication and a compiler pass", terms, canonical,
    )
    assert out["domains"] == ["auth", "database"]
    assert out["unresolvedTermIds"] == ["ATLASDOM:compiler"]
    assert out["canonicalAuthority"] is False
    assert map_obo_topic_domains_v1("nothing relevant here", terms, canonical)["domains"] == []

from __future__ import annotations

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from scripts.atlas.w3c_webgpu_section_matcher_v1 import (
    build_section_idf_v1,
    build_webgpu_spec_tuples_and_hmm_rec_v1,
    load_webgpu_sections_v1,
    match_task_to_webgpu_sections_v1,
    score_task_0_to_100_v1,
)


def _write_fixture(tmp_path: Path) -> Path:
    rows = [
        {"title_id": "t:1", "anchor": "programming-model-memory", "heading": "Memory Model", "chars": 800, "source_url": "https://www.w3.org/TR/webgpu/#programming-model-memory", "document_date": "2026-11-16"},
        {"title_id": "t:2", "anchor": "adapter-capability-guarantees", "heading": "Adapter Capability Guarantees", "chars": 1100, "source_url": "https://www.w3.org/TR/webgpu/#adapter-capability-guarantees", "document_date": "2026-11-16"},
        {"title_id": "t:3", "anchor": "timestamp-queries", "heading": "Timestamp Queries", "chars": 950, "source_url": "https://www.w3.org/TR/webgpu/#timestamp-queries", "document_date": "2026-11-16"},
        {"title_id": "t:4", "anchor": "buffer-binding", "heading": "Buffer Binding Layout", "chars": 1000, "source_url": "https://www.w3.org/TR/webgpu/#buffer-binding", "document_date": "2026-11-16"},
        {"title_id": "t:5", "anchor": "idl-index", "heading": "IDL Index", "chars": 36000, "source_url": "https://www.w3.org/TR/webgpu/#idl-index", "document_date": "2026-11-16"},
        {"title_id": "t:6", "anchor": "index-defined-here", "heading": "Terms defined by this specification", "chars": 48000, "source_url": "https://www.w3.org/TR/webgpu/#index-defined-here", "document_date": "2026-11-16"},
    ]
    path = tmp_path / "webgpu-sections.jsonl"
    path.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    return path


def test_excludes_large_lookup_tables(tmp_path: Path) -> None:
    rankable, lookups = load_webgpu_sections_v1(_write_fixture(tmp_path))
    assert len(rankable) == 4
    assert {r["anchor"] for r in lookups} == {"idl-index", "index-defined-here"}


def test_idf_match_prefers_specific_section_and_filters_generic_noise(tmp_path: Path) -> None:
    rankable, _ = load_webgpu_sections_v1(_write_fixture(tmp_path))
    idf = build_section_idf_v1(rankable)

    hits = match_task_to_webgpu_sections_v1("Verify adapter capability guarantees on RTX 3060 Ti", rankable, idf, min_score=1.0)
    assert hits and hits[0]["anchor"] == "adapter-capability-guarantees"

    # Generic stopwords alone ('size', 'service', 'model') must not yield noisy matches
    noisy = match_task_to_webgpu_sections_v1("Check service size model", rankable, idf, min_score=1.0)
    assert noisy == []


def test_score_task_hard_gates_override_weighted_score() -> None:
    perfect = dict(
        evidence_support=1.0,
        code_alignment=1.0,
        spec_alignment=1.0,
        task_completion_evidence=1.0,
        retrieval_confidence=1.0,
        temporal_consistency=1.0,
        explanation_quality=1.0,
        has_cited_source=True,
        cited_locator_valid=True,
        has_named_file_or_symbol=True,
    )
    untested = score_task_0_to_100_v1(**perfect)
    assert untested["finalScore"] == 100.0 and untested["recommendedState"] == "VERIFIED"

    ok = score_task_0_to_100_v1(**perfect, required_tests_passed=True)
    assert ok["finalScore"] == 100.0 and ok["recommendedState"] == "DONE" and ok["capsApplied"] == []

    no_source = score_task_0_to_100_v1(**{**perfect, "has_cited_source": False})
    assert no_source["finalScore"] == 69.0 and "CAP_69_MISSING_CITED_SOURCE" in no_source["capsApplied"]

    bad_locator = score_task_0_to_100_v1(**{**perfect, "cited_locator_valid": False})
    assert bad_locator["finalScore"] == 59.0 and "CAP_59_INVALID_SOURCE_LOCATOR_OR_HASH" in bad_locator["capsApplied"]

    ungrounded = score_task_0_to_100_v1(**{**perfect, "has_named_file_or_symbol": False, "claimed_complete": True})
    assert ungrounded["finalScore"] == 49.0 and ungrounded["recommendedState"] == "UNNAMED"

    failed_test = score_task_0_to_100_v1(**{**perfect, "required_test_failed": True})
    assert failed_test["finalScore"] == 49.0 and failed_test["recommendedState"] == "PARTIAL"


def test_build_webgpu_spec_tuples_and_hmm_recommendation(tmp_path: Path) -> None:
    rankable, _ = load_webgpu_sections_v1(_write_fixture(tmp_path))
    idf = build_section_idf_v1(rankable)
    score = score_task_0_to_100_v1(
        evidence_support=0.8, code_alignment=0.9, spec_alignment=0.8,
        task_completion_evidence=0.5, retrieval_confidence=0.8,
        temporal_consistency=1.0, explanation_quality=0.7,
        has_cited_source=True, cited_locator_valid=True, has_named_file_or_symbol=True,
    )
    rec = build_webgpu_spec_tuples_and_hmm_rec_v1(
        task_id="task:webgpu:14.8g",
        task_text="Verify adapter capability guarantees on RTX 3060 Ti",
        sections=rankable,
        score_result=score,
        ast_spans=[{"filePath": "src/lib/webgpu/taau-webgpu-runner-v1.ts", "symbol": "runTaauCanary", "startByte": 120, "endByte": 480, "sectionAnchor": "adapter-capability-guarantees"}],
        link_destinations=[{
            "resolvedUrl": "https://gpuweb.github.io/gpuweb/",
            "kind": "external",
            "occurrenceCount": 2,
            "linkedFromAnchors": ["adapter-capability-guarantees"],
            "documentDate": "2026-11-16",
            "sourceSha256": "sha256:fixture",
        }],
        idf=idf,
        min_score=1.0,
    )
    assert rec["authority"] == "PROPOSAL_ONLY"
    assert rec["canonicalAuthority"] is False
    assert rec["writesPerformed"] is False
    assert rec["transitionConfidenceStatus"] == "DETERMINISTIC_RULE_PRIOR"
    assert rec["currentState"] == "VERIFIED"
    assert rec["recommendedAction"] == "present_for_human_accept_or_reject"
    predicates = {t["predicate"] for t in rec["tuples"]}
    assert "aligns_to_spec_section" in predicates
    assert "grounded_in_ast_span" in predicates
    assert "references_url" in predicates
    linked = next(t for t in rec["tuples"] if t["predicate"] == "references_url")
    assert linked["object"] == "https://gpuweb.github.io/gpuweb/"


def test_unrelated_ast_span_does_not_align_a_section(tmp_path: Path) -> None:
    rankable, _ = load_webgpu_sections_v1(_write_fixture(tmp_path))
    rec = build_webgpu_spec_tuples_and_hmm_rec_v1(
        task_id="task:webgpu:x",
        task_text="Verify adapter capability guarantees",
        sections=rankable,
        score_result={"recommendedState": "GROUNDED"},
        ast_spans=[{"filePath": "a.ts", "symbol": "writeTimestamps", "sectionAnchor": "timestamp-queries"}],
        min_score=1.0,
    )
    by_anchor = {t.get("anchor"): t["predicate"] for t in rec["tuples"] if "anchor" in t}
    assert by_anchor["adapter-capability-guarantees"] == "needs_grounding_for_spec_section"

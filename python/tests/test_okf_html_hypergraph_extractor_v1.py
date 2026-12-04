"""Tests for BeautifulSoup + Pydantic .okf HTML HyperGraphRAG packet extractor."""
from __future__ import annotations

from pathlib import Path

import pytest

from atlas_graph_runtime.okf_html_hypergraph_extractor_v1 import (
    extract_okf_html_batch_v1,
    extract_okf_html_packet_v1,
)


def test_extract_okf_html_packet_v1_fixture(tmp_path: Path) -> None:
    sample = tmp_path / "gepa_overview.html"
    sample.write_text(
        "<html><head><title>DSPy GEPA Guide</title></head>"
        "<body><h1>GEPA</h1><p>GEPA optimizes DSPy predictors and retrieval metrics.</p>"
        "<a href='https://dspy.ai/'>DSPy</a></body></html>",
        encoding="utf-8",
    )
    pkt = extract_okf_html_packet_v1(sample, repo_root=tmp_path)
    assert pkt.canonicalAuthority is False
    assert pkt.writesPerformed is False
    assert pkt.hiddenStatePersisted is False
    assert pkt.status == "PROPOSED"
    assert pkt.schema_version == "atlas.okf-hypergraphrag-proposal.v2"
    assert pkt.citationSemantics == "EXTERNAL_LINK_TARGETS_ONLY_NOT_SOURCE_SPAN_VERIFICATION"
    assert pkt.sourceRef == "gepa_overview.html"
    assert "dspy_gepa" in pkt.domain_taxonomy
    assert "https://dspy.ai/" in pkt.citations
    assert len(pkt.keywords) > 0
    assert len(pkt.candidates) > 0
    span_ids = {span["spanId"] for span in pkt.evidenceSpans}
    assert set(pkt.summaryEvidenceSpanIds) <= span_ids
    assert all(set(candidate["sourceEvidenceSpanIds"]) <= span_ids for candidate in pkt.candidates)
    assert pkt.evidenceCoverage == "SOURCE_BYTE_VERIFIED"
    raw = sample.read_bytes()
    assert pkt.sourceByteLength == len(raw)
    for span in pkt.evidenceSpans:
        evidence = raw[span["startByte"]:span["endByte"]]
        assert evidence.decode("utf-8") == span["text"]
        assert len(evidence) == span["byteLength"]
        assert "sha256:" in span["spanSha256"]
    assert all(
        not candidate["sourceEvidenceSpanIds"] or candidate["status"] == "PROPOSED"
        for candidate in pkt.candidates
    )


def test_extract_okf_html_rejects_malformed_utf8(tmp_path: Path) -> None:
    sample = tmp_path / "invalid.html"
    sample.write_bytes(b"<p>valid prefix \xff invalid byte</p>")
    with pytest.raises(UnicodeDecodeError):
        extract_okf_html_packet_v1(sample, repo_root=tmp_path)


def test_extract_okf_html_splits_large_multibyte_text_into_exact_spans(tmp_path: Path) -> None:
    sample = tmp_path / "large.html"
    body = "π retrieval " * 800
    sample.write_text(f"<html><body><p>{body}</p></body></html>", encoding="utf-8")
    pkt = extract_okf_html_packet_v1(sample, repo_root=tmp_path)
    matching = [span for span in pkt.evidenceSpans if "π retrieval" in span["text"]]
    assert len(matching) >= 2
    assert all(span["byteLength"] <= 4096 for span in matching)
    assert pkt.unboundTextNodeCount == 0
    raw = sample.read_bytes()
    assert all(raw[span["startByte"]:span["endByte"]].decode("utf-8") == span["text"] for span in matching)


def test_okf_html_source_ref_matches_chunk_plan_root(tmp_path: Path) -> None:
    sample = tmp_path / ".okf" / "docs" / "page.html"
    sample.parent.mkdir(parents=True)
    sample.write_text("<p>Revision bound source</p>", encoding="utf-8")
    pkt = extract_okf_html_packet_v1(sample, repo_root=tmp_path)
    assert pkt.sourceRef == "workspace:docs/page.html"


def test_extract_okf_html_batch_v1_live_repo_subset() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    docs_dir = repo_root / ".okf" / "docs" / "dspy"
    batch = extract_okf_html_batch_v1(docs_dir, limit=3, repo_root=repo_root)
    assert batch["canonicalAuthority"] is False
    assert batch["schema"] == "atlas.okf-hypergraphrag-batch.v2"
    assert batch["writesPerformed"] is False
    assert batch["processedCount"] == 3
    for pkt in batch["packets"]:
        assert pkt["status"] == "PROPOSED"
        assert pkt["sourceSha256"].startswith("sha256:")

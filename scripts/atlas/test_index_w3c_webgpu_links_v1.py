from __future__ import annotations

import hashlib
import json
from pathlib import Path

from scripts.atlas.index_w3c_webgpu_links_v1 import (
    compare_webgpu_destination_snapshots_v1,
    index_webgpu_links_v1,
)


def test_indexes_each_link_occurrence_with_nearest_section_and_source_binding(tmp_path: Path) -> None:
    html = b'''<!doctype html><html><head><title>WebGPU</title></head><body>
      <h2 id="intro">Introduction</h2>
      <p><a href="#intro">jump</a> <a href="https://example.test/spec#x">external</a></p>
      <h2 id="next">Next</h2><a href="mailto:wg@example.test">contact</a>
    </body></html>'''
    html_path = tmp_path / "page.html"
    meta_path = tmp_path / "meta.json"
    html_path.write_bytes(html)
    meta_path.write_text(json.dumps({
        "url": "https://www.w3.org/TR/webgpu/",
        "pinnedUrl": "https://www.w3.org/TR/2026/CRD-webgpu-20261116/",
        "observedAt": "2026-12-28T00:00:00Z",
        "lastModified": "2026-11-16T23:51:03Z",
        "sha256": hashlib.sha256(html).hexdigest(),
    }), encoding="utf-8")

    rows, receipt, destinations = index_webgpu_links_v1(html_path, meta_path)
    assert len(rows) == 3
    assert [row["sectionAnchor"] for row in rows] == ["intro", "intro", "next"]
    assert rows[0]["fragmentResolved"] is True
    assert rows[1]["kind"] == "external"
    assert rows[2]["kind"] == "mailto"
    assert all(row["authority"] == "PROPOSAL_ONLY" for row in rows)
    assert receipt["uniqueResolvedUrls"] == 3
    assert len(destinations) == 3
    assert receipt["canonicalAuthority"] is False


def test_does_not_call_another_same_origin_document_a_local_fragment(tmp_path: Path) -> None:
    html = b'<html><body><h2 id="a">A</h2><a href="https://www.w3.org/TR/infra/#queue">Infra</a></body></html>'
    html_path = tmp_path / "page.html"
    meta_path = tmp_path / "meta.json"
    html_path.write_bytes(html)
    meta_path.write_text(json.dumps({
        "url": "https://www.w3.org/TR/webgpu/",
        "sha256": hashlib.sha256(html).hexdigest(),
    }), encoding="utf-8")
    rows, receipt, _ = index_webgpu_links_v1(html_path, meta_path)
    assert rows[0]["kind"] == "same_origin_other"
    assert rows[0]["fragmentResolved"] is None
    assert receipt["unresolvedSameOriginFragmentOccurrences"] == 0


def test_refuses_capture_whose_bytes_changed(tmp_path: Path) -> None:
    html_path = tmp_path / "page.html"
    meta_path = tmp_path / "meta.json"
    html_path.write_text("<a href='/x'>x</a>", encoding="utf-8")
    meta_path.write_text(json.dumps({"url": "https://www.w3.org/TR/webgpu/", "sha256": "0" * 64}), encoding="utf-8")
    try:
        index_webgpu_links_v1(html_path, meta_path)
    except ValueError as exc:
        assert "checksum" in str(exc)
    else:
        raise AssertionError("checksum mismatch must fail closed")


def test_temporal_delta_requires_two_distinct_captured_revisions() -> None:
    one = [{"resolvedUrl": "https://example.test/a", "sourceSha256": "sha256:old"}]
    no_history = compare_webgpu_destination_snapshots_v1([], one)
    assert no_history["comparisonStatus"] == "NO_COMPARABLE_PRIOR_SNAPSHOT"
    delta = compare_webgpu_destination_snapshots_v1(
        one,
        [
            {"resolvedUrl": "https://example.test/a", "sourceSha256": "sha256:new"},
            {"resolvedUrl": "https://example.test/b", "sourceSha256": "sha256:new"},
        ],
    )
    assert delta["comparisonStatus"] == "COMPARABLE_CAPTURE_REVISIONS"
    assert delta["addedDestinations"] == ["https://example.test/b"]
    assert delta["removedDestinations"] == []
    assert delta["retainedDestinations"] == ["https://example.test/a"]
    assert delta["authority"] == "PROPOSAL_ONLY"

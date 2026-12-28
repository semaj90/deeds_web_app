from __future__ import annotations

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from scripts.atlas.w3c_webgpu_section_matcher_v1 import (
    build_section_idf_v1,
    load_webgpu_sections_v1,
    match_task_to_webgpu_sections_v1,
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

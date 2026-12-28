#!/usr/bin/env python3
"""Deterministic section registry + IDF-weighted matcher for W3C WebGPU spec entries (v1).

Splits/loads named spec sections (`title_id`, `anchor`, `heading`, `source_url`,
`document_date`, `source_sha256`, `text_sha256`), separates large lookup tables
(`index`, `index-defined-here`, `idl-index`) from rankable prose sections, and ranks
open OpenSpec tasks against headings/anchors using log-IDF term weighting.

Strictly `PROPOSAL_ONLY` (`canonicalAuthority=False`, `writesPerformed=False`).
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any, Mapping, Sequence

SCHEMA = "atlas.w3c-webgpu-section-matcher.v1"
LOOKUP_ANCHORS = frozenset({"index", "index-defined-here", "idl-index", "terms"})
MAX_RANKABLE_CHARS = 25_000
STOP_WORDS = frozenset({
    "the", "and", "for", "with", "that", "this", "from", "into", "not", "are",
    "webgpu", "wgsl", "section", "interface", "object", "types", "overview", "api",
    "dom", "gpu", "size", "service", "model", "data", "using", "only", "after",
})
TOKEN_RE = re.compile(r"[a-z][a-z0-9]{2,}")


def tokenize_spec_terms_v1(text: str) -> set[str]:
    return {w for w in TOKEN_RE.findall(text.lower()) if w not in STOP_WORDS}


def load_webgpu_sections_v1(jsonl_path: str | Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return `(rankable_sections, lookup_tables)` from a `webgpu-sections.jsonl` file."""
    rankable: list[dict[str, Any]] = []
    lookup_tables: list[dict[str, Any]] = []
    for raw in Path(jsonl_path).read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line:
            continue
        rec = json.loads(line)
        anchor = str(rec.get("anchor") or "")
        chars = int(rec.get("chars") or 0)
        if anchor in LOOKUP_ANCHORS or chars > MAX_RANKABLE_CHARS:
            lookup_tables.append(rec)
        else:
            rankable.append(rec)
    return rankable, lookup_tables


def build_section_idf_v1(sections: Sequence[Mapping[str, Any]]) -> dict[str, float]:
    """Compute smoothed positive IDF over section headings and anchors."""
    n = len(sections)
    df: Counter[str] = Counter()
    for sec in sections:
        terms = tokenize_spec_terms_v1(f"{sec.get('heading', '')} {sec.get('anchor', '')}")
        for t in terms:
            df[t] += 1
    return {term: math.log(1.0 + (n - count + 0.5) / (count + 0.5)) for term, count in df.items()}


def match_task_to_webgpu_sections_v1(
    task_text: str,
    sections: Sequence[Mapping[str, Any]],
    idf: Mapping[str, float] | None = None,
    *,
    top_k: int = 3,
    min_score: float = 2.0,
) -> list[dict[str, Any]]:
    """Rank WebGPU spec sections for one task using IDF-weighted exact token hits.

    Suppresses weak single generic matches via `min_score`.
    """
    if idf is None:
        idf = build_section_idf_v1(sections)
    task_terms = tokenize_spec_terms_v1(task_text)
    if not task_terms:
        return []

    scored: list[dict[str, Any]] = []
    for sec in sections:
        sec_terms = tokenize_spec_terms_v1(f"{sec.get('heading', '')} {sec.get('anchor', '')}")
        overlap = sorted(task_terms & sec_terms)
        if not overlap:
            continue
        score = sum(float(idf.get(t, 0.0)) for t in overlap)
        if score < min_score:
            continue
        scored.append({
            "titleId": sec.get("title_id"),
            "anchor": sec.get("anchor"),
            "heading": sec.get("heading"),
            "sourceUrl": sec.get("source_url"),
            "documentDate": sec.get("document_date"),
            "matchedTerms": overlap,
            "idfScore": round(score, 4),
        })

    scored.sort(key=lambda r: (-r["idfScore"], str(r["anchor"] or "")))
    return scored[: max(1, int(top_k))]

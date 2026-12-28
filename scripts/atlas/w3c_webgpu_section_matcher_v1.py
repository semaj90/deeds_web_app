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


def _clamp01(value: float) -> float:
    if isinstance(value, bool) or not math.isfinite(float(value)):
        return 0.0
    return max(0.0, min(1.0, float(value)))


def score_task_0_to_100_v1(
    *,
    evidence_support: float,
    code_alignment: float,
    spec_alignment: float,
    task_completion_evidence: float,
    retrieval_confidence: float,
    temporal_consistency: float,
    explanation_quality: float,
    has_cited_source: bool,
    cited_locator_valid: bool,
    has_named_file_or_symbol: bool,
    claimed_complete: bool = False,
    required_test_failed: bool = False,
    required_tests_passed: bool = False,
) -> dict[str, Any]:
    """Deterministic 0-100 verifier score with hard provenance caps.

    Formula:
      100 * (0.25*E + 0.20*C + 0.15*S + 0.15*T + 0.10*R + 0.10*V + 0.05*Q)
    Hard gates:
      - missing cited source -> cap 69
      - broken cited hash/locator -> cap 59
      - claimed completion with no named file/symbol -> cap 49
      - failing required test -> cap 49
    DONE also needs `required_tests_passed`: a test that never ran is not a pass.
    """
    e = _clamp01(evidence_support)
    c = _clamp01(code_alignment)
    s = _clamp01(spec_alignment)
    t = _clamp01(task_completion_evidence)
    r = _clamp01(retrieval_confidence)
    v = _clamp01(temporal_consistency)
    q = _clamp01(explanation_quality)

    raw_score = 100.0 * (
        0.25 * e + 0.20 * c + 0.15 * s + 0.15 * t + 0.10 * r + 0.10 * v + 0.05 * q
    )
    caps_applied: list[str] = []
    final_score = raw_score
    if not has_cited_source:
        final_score = min(final_score, 69.0)
        caps_applied.append("CAP_69_MISSING_CITED_SOURCE")
    if has_cited_source and not cited_locator_valid:
        final_score = min(final_score, 59.0)
        caps_applied.append("CAP_59_INVALID_SOURCE_LOCATOR_OR_HASH")
    if claimed_complete and not has_named_file_or_symbol:
        final_score = min(final_score, 49.0)
        caps_applied.append("CAP_49_NO_FILE_OR_SYMBOL_GROUNDING")
    if required_test_failed:
        final_score = min(final_score, 49.0)
        caps_applied.append("CAP_49_REQUIRED_TEST_FAILED")

    if not has_named_file_or_symbol:
        state = "UNNAMED"
    elif not has_cited_source:
        state = "GROUNDED"
    elif not cited_locator_valid or required_test_failed:
        state = "PARTIAL"
    elif final_score >= 90.0 and required_tests_passed:
        state = "DONE"
    else:
        state = "VERIFIED"

    return {
        "schema": "atlas.task-score-verifier.v1",
        "authority": "PROPOSAL_ONLY",
        "rawScore": round(raw_score, 2),
        "finalScore": round(final_score, 2),
        "capsApplied": caps_applied,
        "recommendedState": state,
        "components": {"E": e, "C": c, "S": s, "T": t, "R": r, "V": v, "Q": q},
    }


# Deterministic stage transition table (HMM-style state prior; NOT a trained model).
HMM_NEXT_STATE_PRIORS: dict[str, tuple[str, ...]] = {
    "UNNAMED": ("GROUNDED", "RESEARCH"),
    "GROUNDED": ("EVIDENCE_RETRIEVED", "BUILD", "BLOCKED"),
    "EVIDENCE_RETRIEVED": ("GENERATED", "RESEARCH"),
    "GENERATED": ("VERIFIED", "PARTIAL"),
    "PARTIAL": ("BUILD", "VERIFIED", "BLOCKED"),
    "VERIFIED": ("DONE", "PARTIAL"),
    "DONE": ("DONE",),
    "BUILD": ("VERIFIED", "BLOCKED"),
    "BLOCKED": ("GROUNDED", "RESEARCH"),
    "RESEARCH": ("GROUNDED", "EVIDENCE_RETRIEVED"),
}

HMM_ACTION_BY_STATE: dict[str, str] = {
    "UNNAMED": "locate_file_or_ast_symbol_span",
    "GROUNDED": "retrieve_spec_sections_and_code_chunks",
    "EVIDENCE_RETRIEVED": "run_dspy_proposal_with_citations",
    "GENERATED": "run_deterministic_verifier_and_tests",
    "PARTIAL": "fix_failing_test_or_invalid_citation",
    "VERIFIED": "present_for_human_accept_or_reject",
    "DONE": "no_action_verified_complete",
    "BUILD": "implement_missing_module_or_route",
    "BLOCKED": "record_blocker_evidence",
    "RESEARCH": "inspect_normative_reference_or_version_delta",
}


def build_webgpu_spec_tuples_and_hmm_rec_v1(
    *,
    task_id: str,
    task_text: str,
    sections: Sequence[Mapping[str, Any]],
    score_result: Mapping[str, Any],
    ast_spans: Sequence[Mapping[str, Any]] = (),
    link_destinations: Sequence[Mapping[str, Any]] = (),
    idf: Mapping[str, float] | None = None,
    top_k: int = 3,
    min_score: float = 2.0,
    max_links_per_section: int = 8,
) -> dict[str, Any]:
    """Emit PROPOSAL_ONLY AST/CST-to-WebGPU-spec tuples plus a deterministic HMM next-action recommendation."""
    matches = match_task_to_webgpu_sections_v1(task_text, sections, idf, top_k=top_k, min_score=min_score)
    current_state = str(score_result.get("recommendedState") or "UNNAMED")
    allowed_next = list(HMM_NEXT_STATE_PRIORS.get(current_state, ("RESEARCH",)))

    tuples: list[dict[str, Any]] = []
    for match in matches:
        # Only a span resolved to this section counts (see webgpu-code-spec-tuples-v1.mjs).
        grounded = any(match["anchor"] in (span.get("sectionAnchor"), span.get("specAnchor")) for span in ast_spans)
        predicate = "aligns_to_spec_section" if grounded else "needs_grounding_for_spec_section"
        tuples.append({
            "subject": task_id,
            "predicate": predicate,
            "object": match["titleId"],
            "anchor": match["anchor"],
            "sourceUrl": match["sourceUrl"],
            "documentDate": match["documentDate"],
            "matchedTerms": match["matchedTerms"],
            "idfScore": match["idfScore"],
            "authority": "PROPOSAL_ONLY",
        })
        linked = [
            destination for destination in link_destinations
            if match["anchor"] in destination.get("linkedFromAnchors", [])
        ]
        linked.sort(key=lambda row: (-int(row.get("occurrenceCount", 0)), str(row.get("resolvedUrl", ""))))
        match["linkedDestinationCount"] = len(linked)
        match["linkedDestinations"] = [
            {
                "resolvedUrl": row.get("resolvedUrl"),
                "kind": row.get("kind"),
                "occurrenceCount": row.get("occurrenceCount", 0),
                "documentDate": row.get("documentDate"),
                "sourceSha256": row.get("sourceSha256"),
            }
            for row in linked[: max(0, int(max_links_per_section))]
        ]
        for destination in linked[: max(0, int(max_links_per_section))]:
            tuples.append({
                "subject": match["titleId"],
                "predicate": "references_url",
                "object": destination.get("resolvedUrl"),
                "anchor": match["anchor"],
                "sourceUrl": match.get("sourceUrl"),
                "sourceSha256": destination.get("sourceSha256"),
                "documentDate": destination.get("documentDate"),
                "authority": "PROPOSAL_ONLY",
            })
    for span in ast_spans:
        tuples.append({
            "subject": task_id,
            "predicate": "grounded_in_ast_span",
            "object": f"{span.get('filePath', '')}:{span.get('symbol', '')}",
            "startByte": span.get("startByte"),
            "endByte": span.get("endByte"),
            "authority": "PROPOSAL_ONLY",
        })

    return {
        "schema": "atlas.webgpu-ast-tuple-hmm-rec.v1",
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "taskId": task_id,
        "currentState": current_state,
        "finalScore": score_result.get("finalScore"),
        "allowedNextStates": allowed_next,
        "recommendedAction": HMM_ACTION_BY_STATE.get(current_state, "inspect_normative_reference_or_version_delta"),
        "transitionConfidenceStatus": "DETERMINISTIC_RULE_PRIOR",
        "tupleCount": len(tuples),
        "tuples": tuples,
    }



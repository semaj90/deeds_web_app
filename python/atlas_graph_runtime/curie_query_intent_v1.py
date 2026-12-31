"""Stage-1 deterministic regex/CURIE lexer, delimiter tokenizer (for DSPy 3.5.0
`answer_passage_match`), and approved ATLASALG:* -> ATLASDOM:* crosswalk resolver.

Pure CPU, zero DB/LLM calls, PROPOSAL_ONLY (canonicalAuthority=False).
"""
from __future__ import annotations

import re
from typing import Mapping

ATLASALG_TO_ATLASDOM_APPROVED_V1: dict[str, tuple[str, ...]] = {
    "ATLASALG:bm25": ("ATLASDOM:retrieval",),
    "ATLASALG:centroid": ("ATLASDOM:cache", "ATLASDOM:retrieval"),
    "ATLASALG:hnsw": ("ATLASDOM:retrieval", "ATLASDOM:database"),
    "ATLASALG:pagerank": ("ATLASDOM:graph",),
}

_CURIE_RE = re.compile(r"\b[A-Z]{4,}:[a-z0-9._-]+\b")
_ERR_RE = re.compile(r"\b[A-Z][A-Z0-9_]{5,}\b(?!:)")
_PORT_RE = re.compile(r"\b(?:8090|8095|8100|8791|8793|6333|6379|5173|503|401|404|200)\b")
_CAMEL_RE = re.compile(
    r"\b(?:[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*"
    r"|[A-Z][a-z]+[A-Z][a-zA-Z0-9]*"
    r"|[A-Z]{2,}(?:[a-z]{2,}|[a-z]+[A-Z])[a-zA-Z0-9]*)\b"
)
_DELIM_RE = re.compile(r"[:_.\-]+")


def tokenize_curie_delimiters_v1(text: str) -> str:
    """Normalize CURIE/code delimiters (:, _, ., -) to spaces for DSPy answer_passage_match."""
    return _DELIM_RE.sub(" ", text).strip()


def resolve_domain_slug_with_crosswalk_v1(
    predicted: str,
    crosswalk: Mapping[str, tuple[str, ...] | list[str]] = ATLASALG_TO_ATLASDOM_APPROVED_V1,
) -> tuple[str, ...]:
    """Resolve an exact domain slug or approved ATLASALG:* CURIE to domain slug(s)."""
    raw = predicted.strip()
    if not raw:
        return ()
    if raw in crosswalk:
        return tuple(dom.split(":", 1)[-1] for dom in crosswalk[raw])
    if ":" in raw:
        return (raw.split(":", 1)[-1].split(".", 1)[0],)
    return (raw.split(".", 1)[0],)


def extract_structured_query_kv_v1(query: str) -> dict[str, list[str]]:
    """Stage-1 deterministic extraction (exact tokens before any NLP/SLM pass)."""
    return {
        "curies": sorted(set(_CURIE_RE.findall(query))),
        "errorCodes": sorted(set(_ERR_RE.findall(query))),
        "portsOrStatuses": sorted(set(_PORT_RE.findall(query))),
        "symbols": sorted(set(_CAMEL_RE.findall(query))),
        "crosswalkDomains": sorted({
            dom
            for curie in _CURIE_RE.findall(query)
            for dom in ATLASALG_TO_ATLASDOM_APPROVED_V1.get(curie, ())
        }),
    }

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
# An error code needs an underscore (TURBOVEC_UNAVAILABLE) or an explicit SQLSTATE prefix.
# A bare uppercase word (TURBOVEC, POSTGRES) is only an unresolved acronym. Environment
# variable names share the underscore shape and are not told apart here.
_ERR_RE = re.compile(r"\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b(?!:)")
_SQLSTATE_RE = re.compile(r"(?i:\bSQLSTATE)\s*[:=]?\s*((?=[0-9A-Z]{0,4}\d)[0-9A-Z]{5})\b")
_ACRONYM_RE = re.compile(r"\b[A-Z][A-Z0-9]+\b")
_EXCEPTION_RE = re.compile(r"\b[A-Za-z_]\w*(?:Error|Exception)\b")
_PORT_RE = re.compile(r"\b(?:8090|8095|8100|8791|8793|6333|6379|5173|503|401|404|200)\b")
_CAMEL_RE = re.compile(
    r"\b(?:[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*"
    r"|[A-Z][a-z]+[A-Z][a-zA-Z0-9]*"
    r"|[A-Z]{2,}(?:[a-z]{2,}|[a-z]+[A-Z])[a-zA-Z0-9]*)\b"
)
_DELIM_RE = re.compile(r"[:_.\-]+")
# Dotted qualified names (dspy.evaluate.answer_passage_match). Each segment needs two or
# more characters, so "e.g." and version numbers do not match; a neighbouring "/" means
# a path or URL, not a symbol.
_DOTTED_RE = re.compile(
    r"(?<![\w./\\:-])[A-Za-z_]\w+(?:\.[A-Za-z_]\w+)+(?![\w/\\-])"
)
_SNAKE_RE = re.compile(r"(?<![\w./\\-])_*[a-z][a-z0-9]*(?:_[a-z0-9]+)+_*(?![\w/\\-])")
_FILE_SUFFIXES = frozenset(
    "py pyc js mjs cjs ts mts tsx jsx svelte json jsonl md yaml yml toml sql ps1 sh "
    "go rs cpp obo txt csv html css arrow parquet pt onnx gguf com org io dev".split()
)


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


def _extract_spans_v1(query: str) -> list[tuple[int, int, str, str]]:
    """(start, end, kind, text) with code-point offsets into the original query."""
    found: set[tuple[int, int, str, str]] = set()

    def add(kind: str, match: re.Match[str], group: int = 0) -> None:
        found.add((match.start(group), match.end(group), kind, match.group(group)))

    for match in _CURIE_RE.finditer(query):
        add("curie", match)
    # Blank CURIEs with equal-length padding so later offsets still match the query.
    text = _CURIE_RE.sub(lambda match: " " * len(match.group()), query)
    for match in _ERR_RE.finditer(text):
        add("errorCode", match)
    for match in _SQLSTATE_RE.finditer(text):
        add("errorCode", match, 1)
    for match in _ACRONYM_RE.finditer(text):
        underscored = "_" in text[max(match.start() - 1, 0):match.end() + 1]
        if not underscored and match.group() != "SQLSTATE":
            add("acronym", match)
    for match in _PORT_RE.finditer(query):
        add("portOrStatus", match)
    for match in _EXCEPTION_RE.finditer(text):
        add("exceptionClass", match)
    for pattern in (_CAMEL_RE, _SNAKE_RE):
        for match in pattern.finditer(text):
            add("symbol", match)
    for match in _DOTTED_RE.finditer(text):
        if match.group().rsplit(".", 1)[-1].lower() not in _FILE_SUFFIXES:
            add("symbol", match)
    return sorted(found)


def extract_structured_query_kv_v1(query: str) -> dict[str, list]:
    """Stage-1 deterministic extraction (exact tokens before any NLP/SLM pass).

    Pattern matching only: it does not say what the user wants done, and no result
    here authorizes any action.
    """
    spans = _extract_spans_v1(query)

    def texts(kind: str) -> list[str]:
        return sorted({text for _, _, found_kind, text in spans if found_kind == kind})

    curies = texts("curie")
    return {
        "curies": curies,
        "errorCodes": texts("errorCode"),
        "portsOrStatuses": texts("portOrStatus"),
        "symbols": texts("symbol"),
        "acronyms": texts("acronym"),
        "exceptionClasses": texts("exceptionClass"),
        "crosswalkDomains": sorted({
            dom
            for curie in curies
            for dom in ATLASALG_TO_ATLASDOM_APPROVED_V1.get(curie, ())
        }),
        "spans": [
            {"kind": kind, "text": text, "start": start, "end": end}
            for start, end, kind, text in spans
        ],
    }

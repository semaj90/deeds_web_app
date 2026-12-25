"""NLP-ROUTE-01: turn :8095 documentation facts into a DSPy proposal.

The facts are NOT an admitted ContextManifest. The result is always
PROPOSAL_ONLY, and nothing here calls a service, writes, or admits.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Mapping

import dspy

from .dspy_predict_ace_recommender_v1 import AceGroundedRecommendationSignature

SCHEMA = "atlas.nlp-fact-proposal.v1"
MAX_FACTS = 8


def _result(status: str, **extra: Any) -> dict[str, Any]:
    return {"schema": SCHEMA, "status": status, "canonicalAuthority": False,
            "writesPerformed": False, **extra}


def verify_documentation_facts_v1(
    source_text: str, source_revision: str, facts: list[Mapping[str, Any]]
) -> str | None:
    """Return a rejection code, or None when every fact is bound to these exact bytes."""
    raw = source_text.encode("utf-8")
    # Stricter than the sidecar: only a revision we can recompute is accepted.
    if source_revision != f"sha256:{hashlib.sha256(raw).hexdigest()}":
        return "SOURCE_REVISION_MISMATCH"
    if not facts or len(facts) > MAX_FACTS:
        return "FACT_COUNT_OUT_OF_BOUNDS"
    for fact in facts:
        if fact.get("sourceRevision") != source_revision:
            return "FACT_REVISION_MISMATCH"
        start, end, text = fact.get("startByte"), fact.get("endByte"), fact.get("evidenceText")
        if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(raw):
            return "FACT_SPAN_INVALID"
        if not isinstance(text, str) or raw[start:end] != text.encode("utf-8"):
            return "FACT_SPAN_MISMATCH"
    return None


def propose_from_documentation_facts_v1(
    *, task_query: str, source_text: str, source_revision: str,
    facts: list[Mapping[str, Any]], lm: Any,
) -> dict[str, Any]:
    rejection = verify_documentation_facts_v1(source_text, source_revision, facts)
    if rejection:
        return _result(rejection)
    chunks = {f"fact-{i}": fact["evidenceText"] for i, fact in enumerate(facts)}
    payload = json.dumps({
        "schema": "atlas.unadmitted-nlp-facts.v1", "admitted": False,
        "sourceRevision": source_revision,
        "chunks": [{"chunkId": key, "text": text} for key, text in chunks.items()],
    }, sort_keys=True)
    with dspy.context(lm=lm):
        prediction = dspy.Predict(AceGroundedRecommendationSignature)(
            task_query=task_query, context_manifest_json=payload)
    cited = str(prediction.cited_chunk_id).strip()
    quote = str(prediction.exact_quote)
    if not quote.strip() or quote not in chunks.get(cited, ""):
        return _result("CITATION_UNVERIFIED")
    return _result("PROPOSAL_ONLY", recommendation=str(prediction.recommendation),
                   citedChunkId=cited, exactQuote=quote, sourceRevision=source_revision)

from __future__ import annotations

import hashlib

import pytest
from dspy.utils import DummyLM

from atlas_graph_runtime.nlp_fact_proposal_bridge_v1 import propose_from_documentation_facts_v1

SOURCE = "Café setup. Use $state for local state in Svelte 5."
QUOTE = "Use $state for local state"
REVISION = "sha256:" + hashlib.sha256(SOURCE.encode("utf-8")).hexdigest()


def fact(**override):
    start = SOURCE.encode("utf-8").index(QUOTE.encode("utf-8"))
    return {"evidenceText": QUOTE, "sourceRevision": REVISION, "startByte": start,
            "endByte": start + len(QUOTE.encode("utf-8")), **override}


def run(facts, revision=REVISION, quote=QUOTE, chunk="fact-0"):
    lm = DummyLM([{"recommendation": "Use runes.", "cited_chunk_id": chunk, "exact_quote": quote}])
    return propose_from_documentation_facts_v1(
        task_query="How is local state declared?", source_text=SOURCE,
        source_revision=revision, facts=facts, lm=lm)


def test_grounded_fact_yields_proposal_only():
    result = run([fact()])
    assert result["status"] == "PROPOSAL_ONLY"
    assert result["canonicalAuthority"] is False and result["writesPerformed"] is False


@pytest.mark.parametrize("facts,revision,status", [
    ([fact(startByte=0)], REVISION, "FACT_SPAN_MISMATCH"),
    ([fact(endByte=10_000)], REVISION, "FACT_SPAN_INVALID"),
    ([fact()], "", "SOURCE_REVISION_MISMATCH"),
    ([fact()], "v1", "SOURCE_REVISION_MISMATCH"),
    ([fact(sourceRevision=None)], REVISION, "FACT_REVISION_MISMATCH"),
    ([], REVISION, "FACT_COUNT_OUT_OF_BOUNDS"),
])
def test_unbound_input_is_rejected_before_the_model(facts, revision, status):
    assert run(facts, revision=revision)["status"] == status


@pytest.mark.parametrize("quote,chunk", [("not in the source", "fact-0"), (QUOTE, "fact-9"), ("", "fact-0")])
def test_unverifiable_citation_is_rejected(quote, chunk):
    assert run([fact()], quote=quote, chunk=chunk)["status"] == "CITATION_UNVERIFIED"

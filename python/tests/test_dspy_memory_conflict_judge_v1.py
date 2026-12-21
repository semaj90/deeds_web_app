import hashlib
import json
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from parent_atlas_ontology.dspy_memory_conflict_judge_v1 import (
    build_dspy_memory_conflict_predictor_v1, judge_memory_conflict_v1,
    build_memory_conflict_proposal_receipt_v1, verify_memory_conflict_proposal_receipt_v1,
    judge_source_bound_memory_conflict_v1,
)


def evidence(text="Source says the old state was replaced."):
    return {"id": "ev:1", "text": text, "sha256": hashlib.sha256(text.encode()).hexdigest()}


def run(output, rows=None):
    def predict(**kwargs):
        assert json.loads(kwargs["claim_bundle_json"])["existing"]["id"] == "old"
        return SimpleNamespace(judgment_json=json.dumps(output))
    return judge_memory_conflict_v1(existing_id="old", proposed_id="new", revision_context="rev:2",
        existing_claim="Old state", proposed_claim="New state", evidence=rows if rows is not None else [evidence()],
        predictor=predict, lm=None)


def test_proposal_only():
    result = run({"verdict": "SUPERSEDED", "supporting_evidence_ids": ["ev:1"],
                  "rationale": "The source explicitly records replacement."})
    assert result.existing_claim_id == "old"
    assert result.canonical_authority is False and result.training_eligible is False


def test_invented_evidence_refused():
    with pytest.raises(ValidationError):
        run({"verdict": "CONTRADICTED", "supporting_evidence_ids": ["ev:fake"],
             "rationale": "A contradiction was detected."})


def test_changed_evidence_refused_before_model():
    with pytest.raises(ValueError, match="DIGEST_MISMATCH"):
        run({}, [{**evidence(), "text": "changed"}])


def test_model_cannot_supply_authority_or_claim_ids():
    with pytest.raises(ValueError, match="FIELDS"):
        run({"verdict": "CONSISTENT", "supporting_evidence_ids": ["ev:1"],
             "rationale": "Both claims agree with source.", "canonical_authority": True})


def test_decisive_verdict_requires_evidence():
    with pytest.raises(ValidationError):
        run({"verdict": "SUPERSEDED", "supporting_evidence_ids": [],
             "rationale": "The source explicitly records replacement."}, [])


def test_real_dspy_predict_with_offline_lm():
    pytest.importorskip("dspy")
    from dspy.utils import DummyLM
    output = json.dumps({"verdict": "CONSISTENT", "supporting_evidence_ids": ["ev:1"],
                         "rationale": "Both claims agree with the supplied source."})
    lm = DummyLM([{"judgment_json": output}])
    result = judge_memory_conflict_v1(existing_id="old", proposed_id="new", revision_context="rev:2",
        existing_claim="Same state", proposed_claim="Same state", evidence=[evidence()],
        predictor=build_dspy_memory_conflict_predictor_v1(), lm=lm)
    assert result.verdict == "CONSISTENT"
    assert len(lm.history) == 1


def test_real_predict_shares_outer_request_budget():
    pytest.importorskip("dspy")
    from dspy.utils import DummyLM
    from python.parent_atlas_dspy_repair import request_lm_budget_v1
    output = json.dumps({"verdict": "CONSISTENT", "supporting_evidence_ids": ["ev:1"],
                         "rationale": "Both claims agree with the supplied source."})
    lm = DummyLM([{"judgment_json": output}] * 5)
    predictor = build_dspy_memory_conflict_predictor_v1()
    with request_lm_budget_v1() as budget:
        for _ in range(4):
            judge_memory_conflict_v1(existing_id="old", proposed_id="new", revision_context="rev:2",
                existing_claim="Same state", proposed_claim="Same state", evidence=[evidence()],
                predictor=predictor, lm=lm)
        with pytest.raises(RuntimeError, match="REQUEST_LM_BUDGET_EXHAUSTED"):
            judge_memory_conflict_v1(existing_id="old", proposed_id="new", revision_context="rev:2",
                existing_claim="Same state", proposed_claim="Same state", evidence=[evidence()],
                predictor=predictor, lm=lm)
        assert budget.used == 4 and budget.exhausted
    assert len(lm.history) == 4


def test_receipt_rejects_changed_claim_evidence_and_verdict():
    judgment = run({"verdict": "SUPERSEDED", "supporting_evidence_ids": ["ev:1"],
                    "rationale": "The source explicitly records replacement."})
    inputs = {"judgment": judgment, "existing_claim": "Old state", "proposed_claim": "New state",
              "evidence": [evidence()]}
    receipt = build_memory_conflict_proposal_receipt_v1(**inputs)
    assert verify_memory_conflict_proposal_receipt_v1(receipt, **inputs)
    assert not verify_memory_conflict_proposal_receipt_v1(receipt, **{**inputs, "proposed_claim": "Other state"})
    assert not verify_memory_conflict_proposal_receipt_v1({**receipt, "canonicalAuthority": True}, **inputs)
    with pytest.raises(ValueError, match="DIGEST_MISMATCH"):
        verify_memory_conflict_proposal_receipt_v1(receipt, **{**inputs, "evidence": [{**evidence(), "text": "changed"}]})


def test_source_bound_judge_checks_revision_and_utf8_before_predicting():
    text = "café"
    rev = "sha256:" + "a" * 64
    row = {"chunk_id": "chunk:1", "evidence_revision": rev, "text": text}
    span = {"chunk_id": "chunk:1", "evidence_revision": rev, "start_byte": 0,
            "end_byte": len(text.encode()), "text_sha256": hashlib.sha256(text.encode()).hexdigest()}
    def predict(**kwargs):
        ids = [r["id"] for r in json.loads(kwargs["claim_bundle_json"])["evidence"]]
        return SimpleNamespace(judgment_json=json.dumps({"verdict": "CONSISTENT",
            "supporting_evidence_ids": ids, "rationale": "Both claims match the source text."}))
    args = dict(existing_id="old", proposed_id="new", revision_context=rev, existing_claim="café",
                proposed_claim="café", scope_authorized=True, canonical_chunks={"chunk:1": row},
                evidence_spans=[span], predictor=predict, lm=None)
    assert judge_source_bound_memory_conflict_v1(**args)["sourceSpans"][0]["endByte"] == 5
    with pytest.raises(ValueError, match="REVISION_MISMATCH"):
        judge_source_bound_memory_conflict_v1(**{**args, "evidence_spans": [{**span, "evidence_revision": "sha256:" + "b" * 64}]})
    with pytest.raises(ValueError, match="SCOPE_UNQUALIFIED"):
        judge_source_bound_memory_conflict_v1(**{**args, "scope_authorized": False})
    with pytest.raises(ValueError, match="NOT_UTF8_BOUNDARY"):
        judge_source_bound_memory_conflict_v1(**{**args, "evidence_spans": [{**span, "end_byte": 4}]})

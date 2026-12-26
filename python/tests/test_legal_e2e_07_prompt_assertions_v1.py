from __future__ import annotations

import pytest

from python.atlas_compute.legal_e2e_07_prompt_assertions_v1 import (
    verify_legal_e2e_07_prompt_and_citations_v1,
)


def test_legal_e2e_07_admits_verified_citations_and_preserves_rejected() -> None:
    admitted = [{"evidenceId": "ev:1", "sourceRevision": "sha256:" + "a" * 64}]
    citations = [
        {"evidenceId": "ev:1", "sourceRevision": "sha256:" + "a" * 64, "spanVerified": True},
        {"evidenceId": "ev:1", "sourceRevision": "sha256:" + "b" * 64, "spanVerified": True},
        {"evidenceId": "ev:2", "sourceRevision": "sha256:" + "a" * 64, "spanVerified": True},
        {"evidenceId": "ev:1", "sourceRevision": "sha256:" + "a" * 64, "spanVerified": False},
    ]

    res = verify_legal_e2e_07_prompt_and_citations_v1(
        prompt_evidence_items=admitted,
        admitted_manifest_items=admitted,
        raw_model_output="Raw model answer citing [ev:1] and [ev:2].",
        extracted_citations=citations,
        sealed=False,
        persistence_candidate={"runLabel": "DIAGNOSTIC_ONLY", "ok": True},
    )
    assert res["runLabel"] == "DIAGNOSTIC_ONLY"
    assert res["onlyAdmittedEvidenceInPrompt"] is True
    assert res["rawModelOutput"] == "Raw model answer citing [ev:1] and [ev:2]."
    assert len(res["verifiedCitations"]) == 1
    assert [r["rejectionReason"] for r in res["rejectedCitations"]] == [
        "SOURCE_REVISION_MISMATCH",
        "EVIDENCE_ID_NOT_ADMITTED",
        "SPAN_NOT_VERIFIED",
    ]
    assert res["forbiddenRuntimeStatePersisted"] is False


@pytest.mark.parametrize("bad_key", ["hiddenThoughts", "chainOfThought", "kv_cache", "tensor"])
def test_legal_e2e_07_rejects_forbidden_persistence_fields(bad_key: str) -> None:
    with pytest.raises(ValueError, match="FORBIDDEN_RUNTIME_STATE_KEY"):
        verify_legal_e2e_07_prompt_and_citations_v1(
            prompt_evidence_items=[],
            admitted_manifest_items=[],
            raw_model_output="ok",
            extracted_citations=[],
            sealed=True,
            persistence_candidate={"nested": {bad_key: "secret"}},
        )

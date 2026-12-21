"""Focused unit + live Python/Zod parity tests for MemoryConflictJudgmentV1."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from parent_atlas_ontology.memory_conflict_judge_v1 import (
    MemoryConflictJudgmentV1,
    build_conflict_judge_json_schema_v1,
)

CTX = {"allowed_evidence_ids": ["ev:chunk-1", "ev:chunk-2"]}


def _base(**overrides):
    data = {
        "existing_claim_id": "mem:old-1",
        "proposed_claim_id": "mem:new-1",
        "verdict": "CONSISTENT",
        "supporting_evidence_ids": ["ev:chunk-1"],
        "rationale": "Both claims match the verified source revision bytes.",
        "revision_context": "sha256:e0a457ea",
    }
    data.update(overrides)
    return data


@pytest.mark.parametrize(
    "verdict", ["CONSISTENT", "SUPERSEDED", "CONTRADICTED", "INSUFFICIENT_EVIDENCE"]
)
def test_all_four_verdicts_valid_with_evidence(verdict: str):
    ev = [] if verdict == "INSUFFICIENT_EVIDENCE" else ["ev:chunk-1"]
    obj = MemoryConflictJudgmentV1.model_validate(
        _base(verdict=verdict, supporting_evidence_ids=ev), context=CTX
    )
    assert obj.verdict == verdict
    assert obj.canonical_authority is False
    assert obj.training_eligible is False


def test_decisive_verdict_without_evidence_rejected():
    with pytest.raises(ValidationError, match="SUPPORTING_EVIDENCE_REQUIRED"):
        MemoryConflictJudgmentV1.model_validate(
            _base(verdict="CONTRADICTED", supporting_evidence_ids=[]), context=CTX
        )


def test_hallucinated_evidence_id_rejected():
    with pytest.raises(ValidationError, match="EVIDENCE_ID_OUTSIDE_ALLOWLIST"):
        MemoryConflictJudgmentV1.model_validate(
            _base(supporting_evidence_ids=["ev:fabricated"]), context=CTX
        )


def test_contradiction_cannot_drop_existing_claim():
    with pytest.raises(ValidationError, match="CONTRADICTED_CLAIMS_MUST_BE_PRESERVED"):
        MemoryConflictJudgmentV1.model_validate(
            _base(verdict="CONTRADICTED", preserve_both_claims=False), context=CTX
        )


def test_cannot_claim_authority_or_training_eligibility():
    with pytest.raises(ValidationError, match="CANNOT_CLAIM_AUTHORITY"):
        MemoryConflictJudgmentV1.model_validate(_base(canonical_authority=True), context=CTX)
    with pytest.raises(ValidationError, match="CANNOT_CLAIM_AUTHORITY"):
        MemoryConflictJudgmentV1.model_validate(_base(training_eligible=True), context=CTX)


def test_missing_evidence_context_fails_closed():
    with pytest.raises(ValidationError, match="ALLOWED_EVIDENCE_CONTEXT_MISSING"):
        MemoryConflictJudgmentV1.model_validate(_base())


def test_strict_json_schema_binds_enum():
    schema = build_conflict_judge_json_schema_v1(["ev:chunk-1", "ev:chunk-2"])
    assert schema["properties"]["supporting_evidence_ids"]["items"]["enum"] == [
        "ev:chunk-1",
        "ev:chunk-2",
    ]
    assert len(schema["properties"]["verdict"]["enum"]) == 4


def test_python_and_zod_parity():
    cases = [
        ("consistent", _base(verdict="CONSISTENT", supporting_evidence_ids=["ev:chunk-1"]), True),
        ("insufficient_empty", _base(verdict="INSUFFICIENT_EVIDENCE", supporting_evidence_ids=[]), True),
        ("contradicted_no_ev", _base(verdict="CONTRADICTED", supporting_evidence_ids=[]), False),
        ("bad_ev", _base(supporting_evidence_ids=["ev:fake"]), False),
        ("drop_contradiction", _base(verdict="CONTRADICTED", preserve_both_claims=False), False),
        ("promote_true", _base(canonical_authority=True), False),
    ]
    js = r"""
import { z } from 'zod';
const input = JSON.parse(process.argv[1]);
const allowed = new Set(input.allowed);
const schema = z.object({
  existing_claim_id: z.string().min(1),
  proposed_claim_id: z.string().min(1),
  verdict: z.enum(['CONSISTENT', 'SUPERSEDED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE']),
  supporting_evidence_ids: z.array(z.string()),
  rationale: z.string().min(10).max(600),
  revision_context: z.string().min(1),
  preserve_both_claims: z.boolean().default(true),
  canonical_authority: z.literal(false).default(false),
  training_eligible: z.literal(false).default(false),
}).superRefine((d, ctx) => {
  if (new Set(d.supporting_evidence_ids).size !== d.supporting_evidence_ids.length)
    ctx.addIssue({ code: 'custom', message: 'DUPLICATE_EVIDENCE' });
  if (d.supporting_evidence_ids.some(id => !allowed.has(id)))
    ctx.addIssue({ code: 'custom', message: 'BAD_EVIDENCE' });
  if (d.verdict !== 'INSUFFICIENT_EVIDENCE' && d.supporting_evidence_ids.length === 0)
    ctx.addIssue({ code: 'custom', message: 'EVIDENCE_REQUIRED' });
  if (d.verdict === 'CONTRADICTED' && !d.preserve_both_claims)
    ctx.addIssue({ code: 'custom', message: 'MUST_PRESERVE' });
});
console.log(JSON.stringify(input.cases.map(([n, p]) => [n, schema.safeParse(p).success])));
"""
    arg = json.dumps({"allowed": CTX["allowed_evidence_ids"], "cases": [[n, p] for n, p, _ in cases]})
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js, arg],
        cwd=str(Path(__file__).resolve().parents[2] / "sveltekit-frontend"),
        capture_output=True, text=True, timeout=15,
    )
    assert proc.returncode == 0, proc.stderr[:300]
    zod_map = dict(json.loads(proc.stdout))
    for name, payload, expected in cases:
        try:
            MemoryConflictJudgmentV1.model_validate(payload, context=CTX)
            py_ok = True
        except ValidationError:
            py_ok = False
        assert py_ok == expected, f"py mismatch on {name}"
        assert zod_map[name] == expected, f"zod mismatch on {name}"

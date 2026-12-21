"""Focused tests for strict OBO domain-concept allowlist + live Python/TS Zod parity."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from parent_atlas_ontology.domain_concept_allowlist_v1 import (
    GroundedDomainSynthesisProposalV1,
    get_canonical_domain_allowlist_v1,
)

ALLOWED, REV = get_canonical_domain_allowlist_v1()
SAMPLE_CONCEPT = sorted(ALLOWED)[0]
CTX = {
    "allowed_domain_concepts": ALLOWED,
    "expected_ontology_revision": REV,
    "allowed_evidence_refs": {"scripts/foo.ts#L1"},
}


def _payload(**overrides):
    base = {
        "task_id": "task-1",
        "summary": "Grounded summary sentence for validation testing.",
        "ontology_revision": REV,
        "domain_concepts": [SAMPLE_CONCEPT],
        "evidence_refs": ["scripts/foo.ts#L1"],
    }
    base.update(overrides)
    return base


def test_valid_concept_passes():
    parsed = GroundedDomainSynthesisProposalV1.model_validate(_payload(), context=CTX)
    assert parsed.domain_concepts == [SAMPLE_CONCEPT]
    assert parsed.canonical_authority is False
    assert parsed.training_eligible is False


def test_invalid_concept_rejected():
    with pytest.raises(ValidationError, match="UNKNOWN_DOMAIN_CONCEPTS"):
        GroundedDomainSynthesisProposalV1.model_validate(
            _payload(domain_concepts=["ATLASDOM:invented_fake_domain"]),
            context=CTX,
        )


def test_missing_allowlist_fails_closed():
    with pytest.raises(ValidationError, match="ONTOLOGY_ALLOWLIST_MISSING"):
        GroundedDomainSynthesisProposalV1.model_validate(
            _payload(),
            context={"expected_ontology_revision": REV},
        )


def test_wrong_ontology_revision_rejected():
    with pytest.raises(ValidationError, match="WRONG_ONTOLOGY_REVISION"):
        GroundedDomainSynthesisProposalV1.model_validate(
            _payload(ontology_revision="sha256:" + "0" * 64),
            context=CTX,
        )


def test_duplicate_concept_rejected():
    with pytest.raises(ValidationError, match="DUPLICATE_DOMAIN_CONCEPTS"):
        GroundedDomainSynthesisProposalV1.model_validate(
            _payload(domain_concepts=[SAMPLE_CONCEPT, SAMPLE_CONCEPT]),
            context=CTX,
        )


def test_unsupported_alias_with_parenthetical_rejected():
    with pytest.raises(ValidationError, match="UNKNOWN_DOMAIN_CONCEPTS"):
        GroundedDomainSynthesisProposalV1.model_validate(
            _payload(domain_concepts=[f"{SAMPLE_CONCEPT} (Testing)"]),
            context=CTX,
        )


def test_empty_evidence_rejected():
    with pytest.raises(ValidationError, match="EMPTY_EVIDENCE_REFS"):
        GroundedDomainSynthesisProposalV1.model_validate(
            _payload(evidence_refs=[]),
            context=CTX,
        )


def test_python_and_zod_parity():
    cases = [
        ("valid", _payload(), True),
        ("invalid_concept", _payload(domain_concepts=["ATLASDOM:fake"]), False),
        ("wrong_rev", _payload(ontology_revision="sha256:" + "0" * 64), False),
        ("duplicate", _payload(domain_concepts=[SAMPLE_CONCEPT, SAMPLE_CONCEPT]), False),
        ("alias_label", _payload(domain_concepts=[f"{SAMPLE_CONCEPT} (Testing)"]), False),
        ("empty_evidence", _payload(evidence_refs=[]), False),
        ("cannot_promote", _payload(canonical_authority=True), False),
    ]
    js = r"""
import { z } from 'zod';
const input = JSON.parse(process.argv[1]);
const allowed = new Set(input.allowed);
const schema = z.object({
  task_id: z.string().min(1),
  summary: z.string().min(10),
  ontology_revision: z.string().refine(v => v === input.rev, 'WRONG_ONTOLOGY_REVISION'),
  domain_concepts: z.array(z.string()).superRefine((arr, ctx) => {
    const seen = new Set();
    for (const c of arr) {
      if (seen.has(c)) ctx.addIssue({ code: 'custom', message: 'DUPLICATE_DOMAIN_CONCEPTS' });
      seen.add(c);
      if (!allowed.has(c)) ctx.addIssue({ code: 'custom', message: 'UNKNOWN_DOMAIN_CONCEPTS' });
    }
  }),
  evidence_refs: z.array(z.string()).min(1, 'EMPTY_EVIDENCE_REFS'),
  canonical_authority: z.literal(false).default(false),
  training_eligible: z.literal(false).default(false),
});
const out = input.cases.map(([name, payload]) => [name, schema.safeParse(payload).success]);
console.log(JSON.stringify(out));
"""
    arg = json.dumps({"allowed": sorted(ALLOWED), "rev": REV, "cases": [[n, p] for n, p, _ in cases]})
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js, arg],
        cwd=str(Path(__file__).resolve().parents[2] / "sveltekit-frontend"),
        capture_output=True, text=True, timeout=15,
    )
    assert proc.returncode == 0, proc.stderr[:300]
    zod_results = dict(json.loads(proc.stdout))
    for name, payload, expected in cases:
        try:
            GroundedDomainSynthesisProposalV1.model_validate(payload, context=CTX)
            py_ok = True
        except ValidationError:
            py_ok = False
        assert py_ok == expected, f"python mismatch on {name}: got {py_ok} want {expected}"
        assert zod_results[name] == expected, f"zod mismatch on {name}: got {zod_results[name]} want {expected}"

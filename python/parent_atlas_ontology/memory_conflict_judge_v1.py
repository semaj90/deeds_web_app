"""Proposal-only bounded memory conflict judge (deterministic validator + strict JSON schema).

Classifies proposed vs existing memory claims into:
  CONSISTENT | SUPERSEDED | CONTRADICTED | INSUFFICIENT_EVIDENCE

Separates deterministic source/evidence verification from LLM judgment.
Never overwrites memory or promotes canonical authority.
"""

from __future__ import annotations

from typing import List, Literal

from pydantic import BaseModel, Field, ValidationInfo, field_validator

ConflictVerdict = Literal[
    "CONSISTENT",
    "SUPERSEDED",
    "CONTRADICTED",
    "INSUFFICIENT_EVIDENCE",
]

VALID_VERDICTS: frozenset[str] = frozenset(
    {"CONSISTENT", "SUPERSEDED", "CONTRADICTED", "INSUFFICIENT_EVIDENCE"}
)

CONFLICT_JUDGE_SYSTEM_PROMPT_V1 = (
    "Classify the relationship between `existing` and `proposed` memory claims using ONLY "
    "the supplied `evidence` IDs. Apply these exact verdict definitions:\n"
    "- CONSISTENT: both claims remain simultaneously true right now and agree on the underlying fact "
    "(even if phrased from different endpoints/layers or verified across consecutive waves).\n"
    "- SUPERSEDED: `evidence` explicitly states the `existing` claim was historical/replaced and the "
    "`proposed` claim is the newer active state or operator decision.\n"
    "- CONTRADICTED: `existing` and `proposed` assert incompatible values for the same metric/cohort/state "
    "and `evidence` disproves one of them.\n"
    "- INSUFFICIENT_EVIDENCE: `evidence` is empty or does not prove/disprove either claim."
)


class MemoryConflictJudgmentV1(BaseModel):
    """Strict schema for a proposal-only conflict judgment over versioned memory claims."""

    existing_claim_id: str = Field(min_length=1)
    proposed_claim_id: str = Field(min_length=1)
    verdict: ConflictVerdict
    supporting_evidence_ids: List[str] = Field(default_factory=list)
    rationale: str = Field(min_length=10, max_length=600)
    revision_context: str = Field(min_length=1)
    preserve_both_claims: bool = True
    canonical_authority: bool = False
    training_eligible: bool = False

    @field_validator("canonical_authority", "training_eligible")
    @classmethod
    def _never_promote(cls, value: bool) -> bool:
        if value:
            raise ValueError("CONFLICT_JUDGE_CANNOT_CLAIM_AUTHORITY_OR_TRAINING_ELIGIBILITY")
        return value

    @field_validator("preserve_both_claims")
    @classmethod
    def _must_preserve_contradictions(cls, value: bool, info: ValidationInfo) -> bool:
        verdict = info.data.get("verdict")
        if verdict == "CONTRADICTED" and not value:
            raise ValueError("CONTRADICTED_CLAIMS_MUST_BE_PRESERVED_UNTIL_RESOLVED")
        return value

    @field_validator("supporting_evidence_ids")
    @classmethod
    def _validate_evidence(cls, values: List[str], info: ValidationInfo) -> List[str]:
        verdict = info.data.get("verdict")
        allowed = (info.context or {}).get("allowed_evidence_ids")
        if allowed is None:
            raise ValueError("ALLOWED_EVIDENCE_CONTEXT_MISSING")
        allowed_set = set(allowed)
        if len(set(values)) != len(values):
            raise ValueError("DUPLICATE_SUPPORTING_EVIDENCE_IDS")
        bad = sorted(v for v in values if v not in allowed_set)
        if bad:
            raise ValueError(f"EVIDENCE_ID_OUTSIDE_ALLOWLIST: {bad}")
        if verdict in ("CONSISTENT", "SUPERSEDED", "CONTRADICTED") and not values:
            raise ValueError("SUPPORTING_EVIDENCE_REQUIRED_FOR_DECISIVE_VERDICT")
        return list(values)


def build_conflict_judge_json_schema_v1(allowed_evidence_ids: List[str]) -> dict:
    """Return a strict JSON Schema suitable for llama-server response_format."""
    return {
        "type": "object",
        "additionalProperties": False,
        "required": [
            "verdict",
            "supporting_evidence_ids",
            "rationale",
        ],
        "properties": {
            "verdict": {
                "type": "string",
                "enum": ["CONSISTENT", "SUPERSEDED", "CONTRADICTED", "INSUFFICIENT_EVIDENCE"],
            },
            "supporting_evidence_ids": {
                "type": "array",
                "items": {"type": "string", "enum": list(allowed_evidence_ids)},
            },
            "rationale": {"type": "string", "minLength": 10, "maxLength": 600},
        },
    }

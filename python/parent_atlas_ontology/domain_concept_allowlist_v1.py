"""Strict versioned OBO domain-concept allowlist validator (proposal-only, read-only).

Reuses ``domain_atlasdom_crosswalk_v1`` (``EXACT_MAP``, ``PROPOSAL_ONLY``,
``crosswalk_revision()``) — never hardcodes a competing taxonomy.
"""

from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, Field, ValidationInfo, field_validator

from .domain_atlasdom_crosswalk_v1 import EXACT_MAP, PROPOSAL_ONLY, crosswalk_revision


def get_canonical_domain_allowlist_v1() -> tuple[frozenset[str], str]:
    """Return (allowed_atlasdom_ids, crosswalk_revision_sha256) from the reviewed crosswalk."""
    allowed = frozenset(EXACT_MAP.values()) | frozenset(PROPOSAL_ONLY)
    return allowed, crosswalk_revision()


class GroundedDomainSynthesisProposalV1(BaseModel):
    """Pydantic validator enforcing exact versioned OBO allowlist, revision, and evidence."""

    task_id: str = Field(min_length=1)
    summary: str = Field(min_length=10)
    ontology_revision: str = Field(min_length=1)
    domain_concepts: List[str] = Field(default_factory=list)
    evidence_refs: List[str] = Field(default_factory=list)
    unresolved_symbols: List[str] = Field(default_factory=list)
    canonical_authority: bool = False
    training_eligible: bool = False

    @field_validator("canonical_authority", "training_eligible")
    @classmethod
    def _never_promote(cls, value: bool) -> bool:
        if value:
            raise ValueError("PROPOSAL_CANNOT_CLAIM_AUTHORITY_OR_TRAINING_ELIGIBILITY")
        return value

    @field_validator("ontology_revision")
    @classmethod
    def _check_ontology_revision(cls, value: str, info: ValidationInfo) -> str:
        expected = (info.context or {}).get("expected_ontology_revision")
        if expected is None:
            raise ValueError("ONTOLOGY_REVISION_CONTEXT_MISSING")
        if value != expected:
            raise ValueError(f"WRONG_ONTOLOGY_REVISION: expected={expected} got={value}")
        return value

    @field_validator("domain_concepts")
    @classmethod
    def _check_domain_concepts(cls, values: List[str], info: ValidationInfo) -> List[str]:
        allowed = (info.context or {}).get("allowed_domain_concepts")
        if allowed is None:
            raise ValueError("ONTOLOGY_ALLOWLIST_MISSING")
        allowed_set = set(allowed)
        seen: set[str] = set()
        dupes: list[str] = []
        unknown: list[str] = []
        for item in values:
            if item in seen:
                dupes.append(item)
            seen.add(item)
            if item not in allowed_set:
                unknown.append(item)
        if dupes:
            raise ValueError(f"DUPLICATE_DOMAIN_CONCEPTS: {sorted(set(dupes))}")
        if unknown:
            raise ValueError(f"UNKNOWN_DOMAIN_CONCEPTS: {sorted(set(unknown))}")
        return list(values)

    @field_validator("evidence_refs")
    @classmethod
    def _require_evidence(cls, values: List[str], info: ValidationInfo) -> List[str]:
        if not values:
            raise ValueError("EMPTY_EVIDENCE_REFS")
        allowed_refs: Optional[set[str]] = (info.context or {}).get("allowed_evidence_refs")
        if allowed_refs is not None:
            bad = sorted(set(v for v in values if v not in allowed_refs))
            if bad:
                raise ValueError(f"EVIDENCE_REF_OUTSIDE_ALLOWLIST: {bad}")
        return list(values)

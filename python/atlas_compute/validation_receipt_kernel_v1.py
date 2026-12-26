"""Shared evidence & validation receipt kernel (v1) — K = (S, F, E, P, R).

Strictly separate from the canonical 13D ranking `feature_mask_u16`.
Zero external dependencies; zero DB writes; all outputs default to
`canonicalAuthority=False`, `writesPerformed=False`.

Reuses existing owners (does NOT replace them):
  - Hypergraph PPR: `python/atlas_compute/observed_hypergraph_ppr_v1.py` (39/39 pytest)
  - Receipt table:  `public.openspec_task_validation_receipt_v1`
  - LUT validation: `sveltekit-frontend/src/lib/server/db/schema-atlas-lut-validation.ts`
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Mapping, Sequence

QUAL_BITS_V1: dict[str, int] = {
    "CANONICAL_IDENTITY": 0,
    "SOURCE_REVISION": 1,
    "CONTENT_CHECKSUM": 2,
    "EXACT_EVIDENCE_SPAN": 3,
    "SCHEMA_VALIDATION": 4,
    "SEMANTIC_VALIDATION": 5,
    "REQUIRED_TEST_EVIDENCE": 6,
    "INDEPENDENT_READBACK": 7,
    "PROJECTION_BINDING": 8,
    "OPERATOR_AUTHORIZATION": 9,
    "TRANSACTION_VERIFICATION": 10,
    "REPLAY_VERIFICATION": 11,
    "FRESHNESS_VERIFICATION": 12,
}

QUAL_MASK_MAX_V1 = (1 << len(QUAL_BITS_V1)) - 1


def bits_to_mask_v1(bit_names: Sequence[str]) -> int:
    """Convert qualification bit names to a compact UINT16 mask."""
    mask = 0
    for name in bit_names:
        if name not in QUAL_BITS_V1:
            raise ValueError(f"UNKNOWN_QUALIFICATION_BIT:{name}")
        mask |= 1 << QUAL_BITS_V1[name]
    return mask


# Operation-specific required masks (strictly distinct per risk level)
OP_MASK_READ_DOC_V1 = bits_to_mask_v1(["CANONICAL_IDENTITY", "CONTENT_CHECKSUM"])
OP_MASK_PROPOSAL_V1 = bits_to_mask_v1([
    "CANONICAL_IDENTITY",
    "SOURCE_REVISION",
    "CONTENT_CHECKSUM",
    "SCHEMA_VALIDATION",
])
OP_MASK_PG_CAS_UPDATE_V1 = bits_to_mask_v1([
    "CANONICAL_IDENTITY",
    "SOURCE_REVISION",
    "CONTENT_CHECKSUM",
    "EXACT_EVIDENCE_SPAN",
    "SCHEMA_VALIDATION",
    "REQUIRED_TEST_EVIDENCE",
    "INDEPENDENT_READBACK",
    "OPERATOR_AUTHORIZATION",
    "TRANSACTION_VERIFICATION",
    "REPLAY_VERIFICATION",
    "FRESHNESS_VERIFICATION",
])

HYPEREDGE_TYPES_V1 = frozenset({
    "RETRIEVAL_PROJECTION_BINDING",
    "SOURCE_EVIDENCE_BINDING",
    "TASK_COMPLETION_VALIDATION",
    "ONTOLOGY_ASSERTION_EVIDENCE",
    "GOVERNED_EXECUTION",
    "TRAINING_EXAMPLE_QUALIFICATION",
    "RECOMMENDATION_EVIDENCE",
})

_SHA256_RE = re.compile(r"^sha256:[a-f0-9]{64}$")


def _canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _sha256_text(text: str) -> str:
    return f"sha256:{hashlib.sha256(text.encode('utf-8')).hexdigest()}"


def is_operation_eligible_v1(observed_mask: int, required_mask: int) -> bool:
    """Eligible(M, R) <=> (M & R) == R, with strict UINT16 range validation."""
    for name, val in (("observed_mask", observed_mask), ("required_mask", required_mask)):
        if isinstance(val, bool) or not isinstance(val, int) or not (0 <= val <= QUAL_MASK_MAX_V1):
            raise ValueError(f"INVALID_QUALIFICATION_MASK:{name}={val}")
    return (observed_mask & required_mask) == required_mask


def compute_hyperedge_identity_v1(
    *,
    hyperedge_type: str,
    members: Sequence[Mapping[str, Any]],
    namespace: str,
    ordered: bool = False,
) -> str:
    """h_e = SHA256(Canonicalize(T_e, M_e, N_e)) — keeps fact identity separate from evidence revision."""
    if hyperedge_type not in HYPEREDGE_TYPES_V1:
        raise ValueError(f"UNKNOWN_HYPEREDGE_TYPE:{hyperedge_type}")
    if not namespace or not namespace.strip():
        raise ValueError("HYPEREDGE_NAMESPACE_REQUIRED")
    if len(members) < 2:
        raise ValueError("HYPEREDGE_REQUIRES_AT_LEAST_TWO_MEMBERS")

    norm_members = []
    for idx, m in enumerate(members):
        role = str(m.get("role") or "").strip()
        entity_id = str(m.get("entityId") or "").strip()
        if not role or not entity_id:
            raise ValueError(f"HYPEREDGE_MEMBER_INCOMPLETE:idx={idx}")
        norm_members.append({
            "role": role,
            "entityId": entity_id,
            "ordinal": int(m.get("ordinal", idx)) if ordered else 0,
        })
    if not ordered:
        norm_members.sort(key=lambda x: (x["role"], x["entityId"], x["ordinal"]))

    payload = {
        "hyperedgeType": hyperedge_type,
        "namespace": namespace.strip(),
        "ordered": bool(ordered),
        "members": norm_members,
    }
    return _sha256_text(_canonical_json(payload))


def build_validation_receipt_v1(
    *,
    subject_id: str,
    operation_type: str,
    observed_mask: int,
    required_mask: int,
    source_revision: str | None = None,
    workspace_revision: str | None = None,
    content_sha256: str | None = None,
    byte_span: tuple[int, int] | None = None,
    schema_revision: str = "atlas.validation-receipt.v1",
    policy_revision: str = "atlas.readonly-proposal.v1",
    pre_image_sha256: str | None = None,
    post_image_sha256: str | None = None,
    approval_receipt_sha256: str | None = None,
    execution_status: str = "NOT_EXECUTED",
) -> dict[str, Any]:
    """Build a canonical, digest-bound `atlas.validation-receipt.v1` envelope."""
    if not subject_id or not subject_id.strip():
        raise ValueError("RECEIPT_SUBJECT_ID_REQUIRED")
    if not operation_type or not operation_type.strip():
        raise ValueError("RECEIPT_OPERATION_TYPE_REQUIRED")
    for name, val in (
        ("content_sha256", content_sha256),
        ("pre_image_sha256", pre_image_sha256),
        ("post_image_sha256", post_image_sha256),
        ("approval_receipt_sha256", approval_receipt_sha256),
    ):
        if val is not None and not _SHA256_RE.match(val):
            raise ValueError(f"INVALID_SHA256:{name}")
    if byte_span is not None:
        start, end = byte_span
        if isinstance(start, bool) or isinstance(end, bool) or start < 0 or end < start:
            raise ValueError(f"INVALID_BYTE_SPAN:{byte_span}")

    eligible = is_operation_eligible_v1(observed_mask, required_mask)
    body = {
        "schema": "atlas.validation-receipt.v1",
        "subjectId": subject_id.strip(),
        "operationType": operation_type.strip(),
        "sourceRevision": source_revision,
        "workspaceRevision": workspace_revision,
        "contentSha256": content_sha256,
        "byteSpan": list(byte_span) if byte_span is not None else None,
        "schemaRevision": schema_revision,
        "policyRevision": policy_revision,
        "preImageSha256": pre_image_sha256,
        "postImageSha256": post_image_sha256,
        "approvalReceiptSha256": approval_receipt_sha256,
        "observedMaskU16": observed_mask,
        "requiredMaskU16": required_mask,
        "missingMaskU16": required_mask & ~observed_mask,
        "qualificationStatus": "ELIGIBLE" if eligible else "BLOCKED_MISSING_GATES",
        "executionStatus": execution_status,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    body["receiptSha256"] = _sha256_text(_canonical_json(body))
    return body


def build_knowledge_kernel_manifest_v1(
    *,
    kernel_id: str,
    kernel_revision: str | None = None,
    sources: Sequence[Mapping[str, Any]] = (),
) -> dict[str, Any]:
    """K = (S, F, E, P, R) manifest — all qualification flags fail closed (False)."""
    if not kernel_id or not kernel_id.strip():
        raise ValueError("KERNEL_ID_REQUIRED")
    manifest = {
        "schema": "atlas.knowledge-kernel.v1",
        "kernelId": kernel_id.strip(),
        "kernelRevision": kernel_revision,
        "schemaRef": "atlas.ontology.schema.v1",
        "functionRegistryRef": "atlas.reasoning.functions.v1",
        "evidencePolicyRef": "atlas.source-evidence.v1",
        "executionPolicyRef": "atlas.readonly-proposal.v1",
        "receiptSchemaRef": "atlas.validation-receipt.v1",
        "sources": list(sources),
        "representations": [
            "semantic_768",
            "mrl512",
            "bm25_csr",
            "concept_csr",
            "hypergraph_incidence_csr",
        ],
        "qualification": {
            "sourceAuthority": False,
            "officialVersionVerified": False,
            "schemaValidated": False,
            "evidenceVerified": False,
            "evaluationReviewed": False,
            "productionAdmission": False,
        },
        "canonicalAuthority": False,
    }
    manifest["manifestSha256"] = _sha256_text(_canonical_json(manifest))
    return manifest

"""Tests for python/atlas_compute/validation_receipt_kernel_v1.py."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from atlas_compute.validation_receipt_kernel_v1 import (  # noqa: E402
    OP_MASK_PG_CAS_UPDATE_V1,
    OP_MASK_PROPOSAL_V1,
    OP_MASK_READ_DOC_V1,
    bits_to_mask_v1,
    build_knowledge_kernel_manifest_v1,
    build_validation_receipt_v1,
    compute_hyperedge_identity_v1,
    is_operation_eligible_v1,
)

SHA_A = "sha256:" + "a" * 64
SHA_B = "sha256:" + "b" * 64


def test_qualification_bitmask_eligibility_separates_read_vs_cas() -> None:
    read_obs = bits_to_mask_v1(["CANONICAL_IDENTITY", "CONTENT_CHECKSUM"])
    assert is_operation_eligible_v1(read_obs, OP_MASK_READ_DOC_V1) is True
    assert is_operation_eligible_v1(read_obs, OP_MASK_PROPOSAL_V1) is False
    assert is_operation_eligible_v1(read_obs, OP_MASK_PG_CAS_UPDATE_V1) is False

    # Full CAS mask passes
    assert is_operation_eligible_v1(OP_MASK_PG_CAS_UPDATE_V1, OP_MASK_PG_CAS_UPDATE_V1) is True


def test_hyperedge_identity_is_order_invariant_when_unordered() -> None:
    m1 = [{"role": "source", "entityId": "src:1"}, {"role": "chunk", "entityId": "chk:9"}]
    m2 = [{"role": "chunk", "entityId": "chk:9"}, {"role": "source", "entityId": "src:1"}]
    h1 = compute_hyperedge_identity_v1(
        hyperedge_type="SOURCE_EVIDENCE_BINDING", members=m1, namespace="atlas.local", ordered=False
    )
    h2 = compute_hyperedge_identity_v1(
        hyperedge_type="SOURCE_EVIDENCE_BINDING", members=m2, namespace="atlas.local", ordered=False
    )
    assert h1 == h2
    assert h1.startswith("sha256:")

    # Ordered preserves member sequence
    ho1 = compute_hyperedge_identity_v1(
        hyperedge_type="TASK_COMPLETION_VALIDATION", members=m1, namespace="atlas.local", ordered=True
    )
    ho2 = compute_hyperedge_identity_v1(
        hyperedge_type="TASK_COMPLETION_VALIDATION", members=m2, namespace="atlas.local", ordered=True
    )
    assert ho1 != ho2


def test_validation_receipt_blocks_missing_gates_and_hashes_deterministically() -> None:
    obs = bits_to_mask_v1(["CANONICAL_IDENTITY", "CONTENT_CHECKSUM", "EXACT_EVIDENCE_SPAN"])
    r = build_validation_receipt_v1(
        subject_id="kparam14:ticket-01",
        operation_type="KANBAN_CLOSURE_REHEARSAL",
        observed_mask=obs,
        required_mask=OP_MASK_PG_CAS_UPDATE_V1,
        content_sha256=SHA_A,
        byte_span=(10, 120),
        pre_image_sha256=SHA_B,
    )
    assert r["qualificationStatus"] == "BLOCKED_MISSING_GATES"
    assert r["missingMaskU16"] == (OP_MASK_PG_CAS_UPDATE_V1 & ~obs)
    assert r["canonicalAuthority"] is False
    assert r["writesPerformed"] is False
    assert r["receiptSha256"].startswith("sha256:")

    with pytest.raises(ValueError, match="INVALID_SHA256"):
        build_validation_receipt_v1(
            subject_id="x", operation_type="op", observed_mask=0, required_mask=0, content_sha256="not-a-sha"
        )


def test_knowledge_kernel_manifest_defaults_fail_closed() -> None:
    m = build_knowledge_kernel_manifest_v1(
        kernel_id="atlas.ontology.oaklib",
        sources=[{"siteId": "oaklib", "snapshot": "20261223T173449Z", "requireChecksum": True}],
    )
    assert m["schema"] == "atlas.knowledge-kernel.v1"
    assert all(v is False for v in m["qualification"].values())
    assert m["canonicalAuthority"] is False
    assert m["manifestSha256"].startswith("sha256:")

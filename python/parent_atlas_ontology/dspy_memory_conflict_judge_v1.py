"""Bounded, proposal-only DSPy judgment over caller-qualified memory evidence."""

import hashlib
import json
from typing import Any, Mapping, Sequence

from .memory_conflict_judge_v1 import (
    CONFLICT_JUDGE_SYSTEM_PROMPT_V1,
    MemoryConflictJudgmentV1,
    build_conflict_judge_json_schema_v1,
)


def judge_source_bound_memory_conflict_v1(
    *, existing_id: str, proposed_id: str, revision_context: str,
    existing_claim: str, proposed_claim: str, scope_authorized: bool,
    canonical_chunks: Mapping[str, Mapping[str, Any]],
    evidence_spans: Sequence[Mapping[str, Any]], predictor: Any, lm: Any,
) -> dict[str, Any]:
    """Judge only independently reread, revision-pinned canonical chunk spans.

    The caller supplies the authorized database readback. This function verifies
    bytes and identities and never grants access or persists a judgment.
    """
    try:
        from python.atlas_summary_claim_span_v1 import verify_summary_claim_byte_span_v1
    except ModuleNotFoundError:
        from atlas_summary_claim_span_v1 import verify_summary_claim_byte_span_v1
    if scope_authorized is not True or not 1 <= len(evidence_spans) <= 8:
        raise ValueError("CONFLICT_SOURCE_SCOPE_UNQUALIFIED")
    evidence = []
    provenance = []
    for span in evidence_spans:
        chunk_id, revision = span.get("chunk_id"), span.get("evidence_revision")
        if not isinstance(chunk_id, str) or chunk_id not in canonical_chunks:
            raise ValueError("CONFLICT_CANONICAL_CHUNK_MISSING")
        row = canonical_chunks[chunk_id]
        check = verify_summary_claim_byte_span_v1(expected_chunk_id=chunk_id,
            expected_chunk_evidence_revision=revision, canonical_chunk_row=row,
            start_byte=span.get("start_byte"), end_byte=span.get("end_byte"),
            text_checksum=span.get("text_sha256"))
        if check["status"] != "VERIFIED":
            raise ValueError("CONFLICT_SOURCE_SPAN_" + check["reason"])
        start, end = span["start_byte"], span["end_byte"]
        text = row["text"].encode("utf-8")[start:end].decode("utf-8")
        eid = f"{chunk_id}:{revision}:{start}:{end}"
        evidence.append({"id": eid, "text": text, "sha256": span["text_sha256"]})
        provenance.append({"id": eid, "chunkId": chunk_id, "evidenceRevision": revision,
                           "startByte": start, "endByte": end})
    judgment = judge_memory_conflict_v1(existing_id=existing_id, proposed_id=proposed_id,
        revision_context=revision_context, existing_claim=existing_claim, proposed_claim=proposed_claim,
        evidence=evidence, predictor=predictor, lm=lm)
    receipt = build_memory_conflict_proposal_receipt_v1(judgment=judgment, existing_claim=existing_claim,
        proposed_claim=proposed_claim, evidence=evidence)
    body = {"proposal": receipt, "sourceSpans": sorted(provenance, key=lambda p: p["id"])}
    return {**body, "checksumSha256": hashlib.sha256(json.dumps(body, sort_keys=True,
        separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()}


def build_memory_conflict_proposal_receipt_v1(
    *, judgment: MemoryConflictJudgmentV1, existing_claim: str, proposed_claim: str,
    evidence: Sequence[Mapping[str, str]],
) -> dict[str, Any]:
    """Bind a proposal to its inputs for independent readback. No admission is granted."""
    rows = []
    seen: set[str] = set()
    for item in evidence:
        eid, text, digest = item.get("id"), item.get("text"), item.get("sha256")
        if not isinstance(eid, str) or not eid or eid in seen or not isinstance(text, str):
            raise ValueError("INVALID_CONFLICT_EVIDENCE_ID")
        if hashlib.sha256(text.encode("utf-8")).hexdigest() != digest:
            raise ValueError("CONFLICT_EVIDENCE_DIGEST_MISMATCH")
        seen.add(eid)
        rows.append({"id": eid, "sha256": digest})
    validated = MemoryConflictJudgmentV1.model_validate(
        judgment.model_dump(), context={"allowed_evidence_ids": seen})
    digest_text = lambda text: hashlib.sha256(text.encode("utf-8")).hexdigest()
    body = {"schema": "atlas.memory-conflict-proposal-receipt.v1",
            "judgment": validated.model_dump(), "existingClaimSha256": digest_text(existing_claim),
            "proposedClaimSha256": digest_text(proposed_claim), "evidence": sorted(rows, key=lambda r: r["id"]),
            "canonicalAuthority": False, "trainingEligible": False, "writesPerformed": False}
    encoded = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return {**body, "checksumSha256": digest_text(encoded)}


def verify_memory_conflict_proposal_receipt_v1(receipt: Mapping[str, Any], **inputs: Any) -> bool:
    """Rebuild from independently supplied claim and evidence bytes."""
    return dict(receipt) == build_memory_conflict_proposal_receipt_v1(**inputs)


def judge_memory_conflict_v1(
    *, existing_id: str, proposed_id: str, revision_context: str,
    existing_claim: str, proposed_claim: str, evidence: Sequence[Mapping[str, str]],
    predictor: Any, lm: Any,
) -> MemoryConflictJudgmentV1:
    """Use an injected DSPy predictor with an existing metered LM.

    The caller must qualify authorization and source revisions before calling.
    Digests here verify the supplied text, not its authority.
    """
    if not all(isinstance(v, str) and v.strip() and len(v) <= 8192 for v in
               (existing_id, proposed_id, revision_context, existing_claim, proposed_claim)):
        raise ValueError("INVALID_CONFLICT_CLAIMS")
    if existing_id == proposed_id or len(evidence) > 8:
        raise ValueError("INVALID_CONFLICT_SCOPE")
    rows = []
    ids: set[str] = set()
    for item in evidence:
        eid, text, digest = item.get("id"), item.get("text"), item.get("sha256")
        if not isinstance(eid, str) or not eid.strip() or eid in ids or len(eid) > 256:
            raise ValueError("INVALID_CONFLICT_EVIDENCE_ID")
        if not isinstance(text, str) or not text.strip() or len(text.encode("utf-8")) > 8192:
            raise ValueError("INVALID_CONFLICT_EVIDENCE_TEXT")
        if digest != hashlib.sha256(text.encode("utf-8")).hexdigest():
            raise ValueError("CONFLICT_EVIDENCE_DIGEST_MISMATCH")
        ids.add(eid)
        rows.append({"id": eid, "text": text, "sha256": digest})

    # Import lazily so schema-only consumers do not require the DSPy runtime.
    try:
        from python.parent_atlas_dspy_repair import request_lm_budget_v1, meter_request_lm_v1
    except ModuleNotFoundError:
        from parent_atlas_dspy_repair import request_lm_budget_v1, meter_request_lm_v1
    payload = {"existing": {"id": existing_id, "claim": existing_claim},
               "proposed": {"id": proposed_id, "claim": proposed_claim},
               "revision_context": revision_context, "evidence": rows}
    schema = build_conflict_judge_json_schema_v1(sorted(ids))
    with request_lm_budget_v1():
        result = predictor(judge_rules=CONFLICT_JUDGE_SYSTEM_PROMPT_V1,
                           claim_bundle_json=json.dumps(payload, ensure_ascii=False),
                           output_schema_json=json.dumps(schema), lm=meter_request_lm_v1(lm))
    raw = getattr(result, "judgment_json", None)
    if not isinstance(raw, str) or len(raw.encode("utf-8")) > 8192:
        raise ValueError("INVALID_CONFLICT_JUDGE_OUTPUT")
    output = json.loads(raw)
    if not isinstance(output, dict) or set(output) != {"verdict", "supporting_evidence_ids", "rationale"}:
        raise ValueError("INVALID_CONFLICT_JUDGE_FIELDS")
    return MemoryConflictJudgmentV1.model_validate(
        {**output, "existing_claim_id": existing_id, "proposed_claim_id": proposed_id,
         "revision_context": revision_context}, context={"allowed_evidence_ids": ids})


def build_dspy_memory_conflict_predictor_v1() -> Any:
    """Construct the existing DSPy Predict lane with explicit structured output."""
    import dspy

    class MemoryConflictSignature(dspy.Signature):
        judge_rules: str = dspy.InputField()
        claim_bundle_json: str = dspy.InputField()
        output_schema_json: str = dspy.InputField()
        judgment_json: str = dspy.OutputField(desc="JSON matching output_schema_json exactly")

    class BoundConflictPredict(dspy.Predict):
        def forward(self, **kwargs: Any) -> Any:
            if kwargs.get("lm") is None:
                raise ValueError("CONFLICT_JUDGE_EXPLICIT_LM_REQUIRED")
            return super().forward(**kwargs)

    return BoundConflictPredict(MemoryConflictSignature)

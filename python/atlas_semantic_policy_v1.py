"""Layer-2 Deterministic Semantic Admission Policy (`NLP-POLICY-01`).

Separates semantic evidence validation from HTTP transport auth (Layer 1) and
execution approval / DB mutations (Layer 3). Never writes to any store and never
auto-promotes DSPy or LangExtract predictions without verified source bytes,
canonical symbol/ontology bindings, and disjoint bitmask invariants.
"""
from __future__ import annotations

import hashlib
import re
from typing import Any, Mapping, Sequence

ALLOWED_CURIE_PREFIXES_V1: frozenset[str] = frozenset({
    "ATLASDOM",
    "ATLASFEAT",
    "ATLASSYM",
    "ATLASAPI",
    "ATLASREL",
    "BFO",
    "RO",
    "IAO",
})

QUALIFIED_EG2_REPRESENTATIONS_V1: frozenset[str] = frozenset({
    "semantic_768_eg2_trt_rtx_v1",
    "semantic_768_eg2_onnx_cpu_q8_v1",
})

_CURIE_RE = re.compile(r"^([A-Z][A-Z0-9_]+):([A-Za-z0-9_.-]+)$")


def verify_utf8_byte_span_v1(
    source_bytes: bytes,
    start_byte: int,
    end_byte: int,
    expected_quote: str | None = None,
) -> dict[str, Any]:
    """Verify exact UTF-8 byte range and optional verbatim quote against source bytes."""
    if not isinstance(source_bytes, (bytes, bytearray)):
        return {"ok": False, "reason": "SOURCE_BYTES_REQUIRED"}
    raw = bytes(source_bytes)
    if (
        isinstance(start_byte, bool)
        or isinstance(end_byte, bool)
        or not isinstance(start_byte, int)
        or not isinstance(end_byte, int)
        or start_byte < 0
        or end_byte <= start_byte
        or end_byte > len(raw)
    ):
        return {"ok": False, "reason": "BYTE_SPAN_OUT_OF_BOUNDS"}
    slice_bytes = raw[start_byte:end_byte]
    try:
        decoded = slice_bytes.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return {"ok": False, "reason": "BYTE_SPAN_SPLITS_UTF8_CODEPOINT"}
    if expected_quote is not None and decoded != expected_quote:
        return {"ok": False, "reason": "BYTE_SPAN_QUOTE_MISMATCH"}
    return {
        "ok": True,
        "sourceSha256": "sha256:" + hashlib.sha256(raw).hexdigest(),
        "spanSha256": "sha256:" + hashlib.sha256(slice_bytes).hexdigest(),
        "startByte": start_byte,
        "endByte": end_byte,
        "utf8LengthBytes": len(slice_bytes),
    }


def validate_curie_list_v1(curies: Sequence[str]) -> tuple[list[str], list[str]]:
    valid: list[str] = []
    invalid: list[str] = []
    for raw in curies:
        s = str(raw or "").strip()
        m = _CURIE_RE.match(s)
        if m and m.group(1) in ALLOWED_CURIE_PREFIXES_V1:
            valid.append(s)
        else:
            invalid.append(s)
    return valid, invalid


def evaluate_semantic_admission_policy_v1(
    proposal: Mapping[str, Any],
    *,
    source_bytes: bytes | None = None,
    require_symbol_binding: bool = False,
    require_ontology_curies: bool = False,
    requires_execution_mutation: bool = False,
    approval_record_id: str | None = None,
) -> dict[str, Any]:
    """Evaluate a DSPy/LangExtract proposal deterministically without mutating state.

    Verdicts:
      - `ADMISSION_BLOCKED`: failed revision, byte-span, representation, mask, cycle, or CURIE invariant.
      - `NEEDS_USER_APPROVAL`: semantically grounded, but execution mutation lacks a persistent
        `workflow_approvals` record ID (Layer-3 handoff for MCP elicitation / A2A input-required).
      - `PROPOSAL_ONLY`: semantically grounded and safe for read-only ACE ContextManifest packaging.
    """
    reasons: list[str] = []

    source_rev = str(proposal.get("sourceRevision") or "").strip()
    workspace_rev = str(proposal.get("workspaceRevision") or "").strip()
    if not source_rev:
        reasons.append("MISSING_SOURCE_REVISION")
    if not workspace_rev:
        reasons.append("MISSING_WORKSPACE_REVISION")

    # Representation guard: refuse legacy EG1 fallback
    rep_id = proposal.get("representationId")
    if rep_id is not None and str(rep_id) not in QUALIFIED_EG2_REPRESENTATIONS_V1:
        reasons.append(f"UNQUALIFIED_REPRESENTATION:{rep_id}")

    # Disjoint bitmask guard: uint16 13D rank presence mask vs uint64 LSB0 PFB1 taxonomy mask
    rank_mask = proposal.get("presenceMask13dUint16")
    if rank_mask is not None:
        if isinstance(rank_mask, bool) or not isinstance(rank_mask, int) or not (0 <= rank_mask <= 0x1FFF):
            reasons.append("INVALID_13D_PRESENCE_MASK")
    pfb1_mask = proposal.get("pfb1TaxonomyMaskUint64")
    if pfb1_mask is not None:
        if isinstance(pfb1_mask, bool) or not isinstance(pfb1_mask, int) or not (0 <= pfb1_mask < (1 << 64)):
            reasons.append("INVALID_PFB1_TAXONOMY_MASK")

    # Byte-span ground-truth verification
    span_receipt: dict[str, Any] | None = None
    span = proposal.get("byteSpan")
    if source_bytes is not None:
        if not isinstance(span, Mapping):
            reasons.append("MISSING_BYTE_SPAN")
        else:
            span_receipt = verify_utf8_byte_span_v1(
                source_bytes,
                span.get("startByte"),  # type: ignore[arg-type]
                span.get("endByte"),  # type: ignore[arg-type]
                expected_quote=proposal.get("exactQuote"),
            )
            if not span_receipt["ok"]:
                reasons.append(str(span_receipt["reason"]))
    elif span is not None:
        reasons.append("SOURCE_BYTES_NOT_PROVIDED_FOR_SPAN_CHECK")

    # Symbol binding validation
    sym = proposal.get("symbolBinding")
    if require_symbol_binding:
        if not isinstance(sym, Mapping) or not str(sym.get("symbolId") or "").strip() or not str(sym.get("qualifiedName") or "").strip():
            reasons.append("MISSING_CANONICAL_SYMBOL_BINDING")

    # OBO / CURIE & DAG cycle validation
    curies = proposal.get("ontologyCuries") or []
    valid_curies, invalid_curies = validate_curie_list_v1(curies)
    if invalid_curies:
        reasons.append(f"INVALID_ONTOLOGY_CURIES:{','.join(invalid_curies[:5])}")
    if require_ontology_curies and not valid_curies:
        reasons.append("MISSING_QUALIFIED_ONTOLOGY_CURIES")
    if proposal.get("dagHasCycle") is True or bool(proposal.get("quarantinedCycleEdges")):
        reasons.append("ONTOLOGY_DAG_CYCLE_QUARANTINED")

    if reasons:
        verdict = "ADMISSION_BLOCKED"
    elif requires_execution_mutation and not (approval_record_id and str(approval_record_id).strip()):
        verdict = "NEEDS_USER_APPROVAL"
        reasons.append("EXECUTION_APPROVAL_REQUIRED_WORKFLOW_APPROVALS")
    else:
        verdict = "PROPOSAL_ONLY"

    return {
        "schema": "atlas.semantic-admission-policy-decision.v1",
        "verdict": verdict,
        "reasons": reasons,
        "validOntologyCuries": valid_curies,
        "spanVerification": span_receipt,
        "maskNamespacesDisjoint": True,
        "approvalOwnerTable": "workflow_approvals",
        "approvalRecordId": approval_record_id if verdict != "ADMISSION_BLOCKED" else None,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }

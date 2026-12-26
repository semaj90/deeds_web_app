#!/usr/bin/env python3
"""LEGAL-E2E-07: Contextual-Prompt Evidence, Citation & Hygiene Assertions.

Verifies every invariant of `LEGAL-E2E-07`:
  - Only `ContextManifest`-admitted evidence items reach the model prompt.
  - Every citation in the model response must resolve to an admitted evidence ID
    with matching `sourceRevision` and verified byte span (`spanVerified is True`).
  - Raw model output AND rejected citations are both preserved for auditability.
  - Unsealed runs are explicitly labelled `DIAGNOSTIC_ONLY`.
  - Any payload containing `hiddenThoughts`, `chainOfThought`, `kv_cache`, or `tensor`
    is rejected fail-closed before persistence.

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
from typing import Any, Mapping, Sequence

FORBIDDEN_PERSIST_KEYS_V1 = frozenset({
    "hiddenThoughts",
    "chainOfThought",
    "kv_cache",
    "tensor",
})


def _find_forbidden_key(obj: Any, path: str = "$") -> str | None:
    if isinstance(obj, Mapping):
        for k, v in obj.items():
            if str(k) in FORBIDDEN_PERSIST_KEYS_V1:
                return f"{path}.{k}"
            nested = _find_forbidden_key(v, f"{path}.{k}")
            if nested is not None:
                return nested
    elif isinstance(obj, (list, tuple)):
        for idx, item in enumerate(obj):
            nested = _find_forbidden_key(item, f"{path}[{idx}]")
            if nested is not None:
                return nested
    return None


def verify_legal_e2e_07_prompt_and_citations_v1(
    *,
    prompt_evidence_items: Sequence[Mapping[str, Any]],
    admitted_manifest_items: Sequence[Mapping[str, Any]],
    raw_model_output: str,
    extracted_citations: Sequence[Mapping[str, Any]],
    sealed: bool,
    persistence_candidate: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Audit prompt admission, citation resolution, diagnostic labeling, and forbidden keys."""
    if persistence_candidate is not None:
        bad_key = _find_forbidden_key(persistence_candidate)
        if bad_key is not None:
            raise ValueError(f"FORBIDDEN_RUNTIME_STATE_KEY:{bad_key}")

    admitted_by_id: dict[str, Mapping[str, Any]] = {
        str(item["evidenceId"]): item for item in admitted_manifest_items
    }

    # 1. Verify only ContextManifest-admitted evidence reached the model
    unadmitted_prompt_ids = [
        str(item.get("evidenceId") or "")
        for item in prompt_evidence_items
        if str(item.get("evidenceId") or "") not in admitted_by_id
        or str(item.get("sourceRevision") or "") != str(admitted_by_id[str(item.get("evidenceId") or "")].get("sourceRevision") or "")
    ]

    # 2. Verify every citation resolves to an admitted evidence ID with matching revision and verified span
    verified_citations: list[dict[str, Any]] = []
    rejected_citations: list[dict[str, Any]] = []
    for cit in extracted_citations:
        eid = str(cit.get("evidenceId") or "")
        rev = str(cit.get("sourceRevision") or "")
        admitted = admitted_by_id.get(eid)
        if admitted is None:
            rejected_citations.append({**dict(cit), "rejectionReason": "EVIDENCE_ID_NOT_ADMITTED"})
            continue
        if rev != str(admitted.get("sourceRevision") or ""):
            rejected_citations.append({**dict(cit), "rejectionReason": "SOURCE_REVISION_MISMATCH"})
            continue
        if cit.get("spanVerified") is not True:
            rejected_citations.append({**dict(cit), "rejectionReason": "SPAN_NOT_VERIFIED"})
            continue
        verified_citations.append(dict(cit))

    run_label = "SEALED_VERIFIED" if (sealed and not unadmitted_prompt_ids and not rejected_citations) else "DIAGNOSTIC_ONLY"
    raw_output_sha = f"sha256:{hashlib.sha256(raw_model_output.encode('utf-8')).hexdigest()}"

    return {
        "schema": "atlas.legal-e2e-07-prompt-audit.v1",
        "canonicalAuthority": False,
        "runLabel": run_label,
        "sealed": bool(sealed),
        "onlyAdmittedEvidenceInPrompt": len(unadmitted_prompt_ids) == 0,
        "unadmittedPromptIds": unadmitted_prompt_ids,
        "rawModelOutput": raw_model_output,
        "rawModelOutputSha256": raw_output_sha,
        "verifiedCitations": verified_citations,
        "rejectedCitations": rejected_citations,
        "forbiddenRuntimeStatePersisted": False,
        "writesPerformed": False,
    }

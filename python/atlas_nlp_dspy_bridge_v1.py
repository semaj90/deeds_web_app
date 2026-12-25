"""Async NLP (:8095) -> DSPy (:8122) -> Deterministic Semantic Policy -> ACE Packet Bridge (`NLP-DSPY-BRIDGE-01`).

Connects the existing disconnected services without mutating any database or bypassing
Layer-2 semantic admission policy or Layer-3 `workflow_approvals` execution gates.
Every unverified prediction stays `PROPOSAL_ONLY` or fails closed as `ADMISSION_BLOCKED`.
"""
from __future__ import annotations

import hashlib
import json
import os
from typing import Any, Awaitable, Callable, Mapping

import httpx

from python.atlas_semantic_policy_v1 import evaluate_semantic_admission_policy_v1

AsyncPostJsonFn = Callable[[str, Mapping[str, Any], Mapping[str, str]], Awaitable[dict[str, Any]]]


async def _default_post_json(
    url: str,
    payload: Mapping[str, Any],
    headers: Mapping[str, str],
    *,
    timeout_s: float = 10.0,
) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        resp = await client.post(url, json=dict(payload), headers=dict(headers))
        resp.raise_for_status()
        data = resp.json()
        if not isinstance(data, dict):
            raise ValueError("NON_OBJECT_JSON_RESPONSE")
        return data


def _sha256_canonical(obj: Any) -> str:
    raw = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return "sha256:" + hashlib.sha256(raw).hexdigest()


async def run_nlp_dspy_policy_ace_bridge_v1(
    *,
    task_id: str,
    query_text: str,
    source_ref: str,
    source_revision: str,
    workspace_revision: str,
    source_bytes: bytes,
    representation_id: str = "semantic_768_eg2_trt_rtx_v1",
    presence_mask_13d_u16: int = 0x0111,
    pfb1_taxonomy_mask_u64: int = 0,
    requires_execution_mutation: bool = False,
    approval_record_id: str | None = None,
    nlp_base_url: str | None = None,
    dspy_base_url: str | None = None,
    nlp_operator_token: str | None = None,
    post_json: AsyncPostJsonFn | None = None,
) -> dict[str, Any]:
    """Execute one bounded async `:8095 -> :8122 -> policy -> ACE packet` pass."""
    caller = post_json or _default_post_json
    nlp_url = (nlp_base_url or os.getenv("ATLAS_NLP_SIDECAR_URL") or "http://127.0.0.1:8095").rstrip("/")
    dspy_url = (dspy_base_url or os.getenv("ATLAS_DSPY_WORKER_URL") or "http://127.0.0.1:8122").rstrip("/")
    token = nlp_operator_token if nlp_operator_token is not None else (os.getenv("ATLAS_NLP_OPERATOR_TOKEN") or "")

    nlp_headers: dict[str, str] = {"Content-Type": "application/json"}
    if token.strip():
        nlp_headers["Authorization"] = f"Bearer {token.strip()}"

    # 1. NLP / AST / OAKlib observations from :8095
    try:
        nlp_obs = await caller(
            f"{nlp_url}/ast/chunk",
            {
                "sourceRef": source_ref,
                "sourceRevision": source_revision,
                "workspaceRevision": workspace_revision,
                "text": source_bytes.decode("utf-8", errors="replace"),
            },
            nlp_headers,
        )
        if nlp_obs.get("error"):
            return {
                "schema": "atlas.nlp-dspy-policy-ace-packet.v1",
                "status": "ABSTAIN_NLP_EXTRACTION_ERROR",
                "taskId": task_id,
                "error": str(nlp_obs.get("error"))[:180],
                "canonicalAuthority": False,
                "writesPerformed": False,
            }
    except Exception as exc:  # noqa: BLE001
        return {
            "schema": "atlas.nlp-dspy-policy-ace-packet.v1",
            "status": "ABSTAIN_NLP_UNREACHABLE",
            "taskId": task_id,
            "error": f"{type(exc).__name__}: {str(exc)[:180]}",
            "canonicalAuthority": False,
            "writesPerformed": False,
        }

    # 2. Typed DSPy proposal from :8122 (no store access from worker)
    try:
        dspy_proposal = await caller(
            f"{dspy_url}/recommend",
            {
                "taskId": task_id,
                "queryText": query_text,
                "sourceRef": source_ref,
                "sourceRevision": source_revision,
                "workspaceRevision": workspace_revision,
                "nlpObservations": nlp_obs,
            },
            {"Content-Type": "application/json"},
        )
        if dspy_proposal.get("error"):
            return {
                "schema": "atlas.nlp-dspy-policy-ace-packet.v1",
                "status": "ABSTAIN_DSPY_PROPOSAL_ERROR",
                "taskId": task_id,
                "error": str(dspy_proposal.get("error"))[:180],
                "canonicalAuthority": False,
                "writesPerformed": False,
            }
    except Exception as exc:  # noqa: BLE001
        return {
            "schema": "atlas.nlp-dspy-policy-ace-packet.v1",
            "status": "ABSTAIN_DSPY_UNREACHABLE",
            "taskId": task_id,
            "nlpObservationKeys": sorted(nlp_obs.keys()),
            "error": f"{type(exc).__name__}: {str(exc)[:180]}",
            "canonicalAuthority": False,
            "writesPerformed": False,
        }

    # 3. Layer-2 Deterministic Semantic Admission Policy (never trust DSPy confidence blindly)
    policy_input = {
        "sourceRevision": source_revision,
        "workspaceRevision": workspace_revision,
        "representationId": representation_id,
        "presenceMask13dUint16": presence_mask_13d_u16,
        "pfb1TaxonomyMaskUint64": pfb1_taxonomy_mask_u64,
        "byteSpan": dspy_proposal.get("byteSpan"),
        "exactQuote": dspy_proposal.get("exactQuote"),
        "symbolBinding": dspy_proposal.get("symbolBinding"),
        "ontologyCuries": dspy_proposal.get("ontologyCuries") or [],
        "dagHasCycle": bool(dspy_proposal.get("dagHasCycle", False)),
    }
    policy_decision = evaluate_semantic_admission_policy_v1(
        policy_input,
        source_bytes=source_bytes,
        require_symbol_binding=bool(dspy_proposal.get("symbolBinding")),
        require_ontology_curies=bool(dspy_proposal.get("ontologyCuries")),
        requires_execution_mutation=requires_execution_mutation,
        approval_record_id=approval_record_id,
    )

    # 4. Bounded ACE JSON Packet (PROPOSAL_ONLY / NEEDS_USER_APPROVAL / ADMISSION_BLOCKED)
    packet = {
        "schema": "atlas.nlp-dspy-policy-ace-packet.v1",
        "status": policy_decision["verdict"],
        "taskId": task_id,
        "sourceRef": source_ref,
        "sourceRevision": source_revision,
        "workspaceRevision": workspace_revision,
        "representationId": representation_id,
        "presenceMask13dHex": f"0x{presence_mask_13d_u16:04x}",
        "pfb1TaxonomyMaskHex": f"0x{pfb1_taxonomy_mask_u64:016x}",
        "maskNamespacesDisjoint": True,
        "recommendation": dspy_proposal.get("recommendation") if policy_decision["verdict"] != "ADMISSION_BLOCKED" else None,
        "policyDecision": policy_decision,
        "approvalOwnerTable": "workflow_approvals",
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    packet["packetSha256"] = _sha256_canonical(packet)
    return packet

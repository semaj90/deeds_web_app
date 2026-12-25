"""KPARAM-03 (Pydantic typed parameter resolver) & KPARAM-04 (Signature and policy registry).

- KPARAM-03: Matches `scripts/atlas/lib/kanban-params-v1.mjs` and
  `sveltekit-frontend/src/lib/server/atlas/kanban/kparam-typed-resolver-v1.ts` with identical
  canonical JSON + SHA-256 digest (`atlas.kparam-typed-params.v1`). Rejects unknown keys
  (`extra="forbid"`), keeps raw params as strings, and never coerces `"false"` to `True`.
- KPARAM-04: Maps signature IDs to existing DSPy signature/program owners and policy IDs to
  explicit allowed operations, budgets, `:8090` single-slot cap, and `workflow_approvals` gates.
  A task parameter NEVER grants a write or GPU permission.
"""
from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Literal, Mapping, Optional

from pydantic import BaseModel, ConfigDict, field_validator

KPARAM_TYPED_SCHEMA_VERSION_V1 = "atlas.kparam-typed-params.v1"

_SITE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_MAX_PAGES_RE = re.compile(r"^[1-9]\d{0,5}$")


def parse_strict_boolean_param_v1(raw: Any) -> bool:
    if not isinstance(raw, str):
        raise ValueError("KPARAM_BOOLEAN_MUST_BE_STRING")
    trimmed = raw.strip()
    if trimmed == "true":
        return True
    if trimmed == "false":
        return False
    raise ValueError(f"KPARAM_INVALID_BOOLEAN:{raw}")


class DeclaredKanbanParamsV1(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    site: Optional[str] = None
    maxPages: Optional[str] = None

    @field_validator("site")
    @classmethod
    def _validate_site(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        trimmed = v.strip()
        if not _SITE_RE.match(trimmed):
            raise ValueError(f"KPARAM_INVALID_VALUE:site:{v}")
        return trimmed

    @field_validator("maxPages")
    @classmethod
    def _validate_max_pages(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        trimmed = v.strip()
        if not _MAX_PAGES_RE.match(trimmed):
            raise ValueError(f"KPARAM_INVALID_VALUE:maxPages:{v}")
        n = int(trimmed)
        if not (1 <= n <= 100000):
            raise ValueError(f"KPARAM_OUT_OF_RANGE:maxPages:{v}")
        return trimmed


def _canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def resolve_typed_kanban_params_v1(raw_params: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(raw_params, Mapping):
        raise ValueError("KPARAM_PARAMS_OBJECT_REQUIRED")
    for k, v in raw_params.items():
        if not isinstance(v, str):
            raise ValueError(f"KPARAM_RAW_VALUE_MUST_BE_STRING:{k}")
    parsed = DeclaredKanbanParamsV1.model_validate(dict(raw_params))
    resolved: dict[str, Any] = {}
    if parsed.site is not None:
        resolved["site"] = parsed.site
    if parsed.maxPages is not None:
        resolved["maxPages"] = int(parsed.maxPages)
    canonical_payload = _canonical_json({
        "schemaVersion": KPARAM_TYPED_SCHEMA_VERSION_V1,
        "resolved": resolved,
    })
    digest = "sha256:" + hashlib.sha256(canonical_payload.encode("utf-8")).hexdigest()
    return {
        "schemaVersion": KPARAM_TYPED_SCHEMA_VERSION_V1,
        "raw": dict(raw_params),
        "resolved": resolved,
        "resolvedSha256": digest,
        "grantsWritePermission": False,
        "grantsGpuPermission": False,
    }


# ── KPARAM-04: Canonical Signature & Policy Registry ──────────────────────────

KPARAM_SIGNATURE_REGISTRY_V1: dict[str, dict[str, Any]] = {
    "ace_grounded_recommendation": {
        "signatureId": "ace_grounded_recommendation",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "AceGroundedRecommendationSignature",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "task_kv_recommendation": {
        "signatureId": "task_kv_recommendation",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "TaskKeyValueRecommendationSignature",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "openspec_summary_validation": {
        "signatureId": "openspec_summary_validation",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "OpenSpecSummaryValidationSignatureV1",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "extract_grounded_facts": {
        "signatureId": "extract_grounded_facts",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "ExtractGroundedFactsSignature",
        "defaultPolicyId": "grounded_extraction_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "classify_feature_label": {
        "signatureId": "classify_feature_label",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "ClassifyFeatureLabelSignature",
        "defaultPolicyId": "grounded_extraction_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "resolve_canonical_symbol": {
        "signatureId": "resolve_canonical_symbol",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "ResolveCanonicalSymbolSignature",
        "defaultPolicyId": "grounded_extraction_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "propose_ontology_tuple": {
        "signatureId": "propose_ontology_tuple",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "ProposeOntologyTupleSignature",
        "defaultPolicyId": "grounded_extraction_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "classify_task_domain": {
        "signatureId": "classify_task_domain",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "ClassifyTaskDomainSignature",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "predict_hmm_observation": {
        "signatureId": "predict_hmm_observation",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "PredictHMMObservationSignature",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "request_user_decision": {
        "signatureId": "request_user_decision",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "RequestUserDecisionSignature",
        "defaultPolicyId": "gated_execution_approval_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "explain_abstention": {
        "signatureId": "explain_abstention",
        "signatureRevision": "v1",
        "ownerModule": "python/atlas_graph_runtime/dspy_predict_ace_recommender_v1.py",
        "dspySignatureName": "ExplainAbstentionSignature",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "memory_conflict_judge": {
        "signatureId": "memory_conflict_judge",
        "signatureRevision": "v1",
        "ownerModule": "python/parent_atlas_ontology/dspy_memory_conflict_judge_v1.py",
        "dspySignatureName": "MemoryConflictSignature",
        "defaultPolicyId": "read_only_proposal_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
    "dspy_repair_v1": {
        "signatureId": "dspy_repair_v1",
        "signatureRevision": "v1",
        "ownerModule": "python/parent_atlas_dspy_repair.py",
        "dspySignatureName": "run_repair_request_v1",
        "defaultPolicyId": "gated_execution_approval_v1",
        "compiledArtifactSha256": None,
        "admission": "PROPOSAL_ONLY",
    },
}

KPARAM_POLICY_REGISTRY_V1: dict[str, dict[str, Any]] = {
    "read_only_proposal_v1": {
        "policyId": "read_only_proposal_v1",
        "policyRevision": "v1",
        "allowedOperations": ["retrieve", "classify", "summarize", "propose_ace_packet"],
        "evidenceRule": "EXACT_SOURCE_REVISION_AND_QUOTE_REQUIRED",
        "maxRetries": 1,
        "maxOutputTokens": 512,
        "llama8090SlotLimit": 1,
        "requiresWorkflowApproval": False,
        "grantsWritePermission": False,
        "grantsGpuPermission": False,
    },
    "grounded_extraction_v1": {
        "policyId": "grounded_extraction_v1",
        "policyRevision": "v1",
        "allowedOperations": ["retrieve", "ast_cst_observe", "oak_curie_resolve", "propose_tuple"],
        "evidenceRule": "EXACT_UTF8_BYTE_SPAN_AND_CURIE_ALLOWLIST",
        "maxRetries": 1,
        "maxOutputTokens": 512,
        "llama8090SlotLimit": 1,
        "requiresWorkflowApproval": False,
        "grantsWritePermission": False,
        "grantsGpuPermission": False,
    },
    "gated_execution_approval_v1": {
        "policyId": "gated_execution_approval_v1",
        "policyRevision": "v1",
        "allowedOperations": ["propose_repair_plan", "request_workflow_approval"],
        "evidenceRule": "EXACT_SOURCE_REVISION_AND_WORKFLOW_APPROVAL_ID",
        "maxRetries": 2,
        "maxOutputTokens": 1024,
        "llama8090SlotLimit": 1,
        "requiresWorkflowApproval": True,
        "approvalOwnerTable": "workflow_approvals",
        "grantsWritePermission": False,
        "grantsGpuPermission": False,
    },
}


def resolve_signature_and_policy_v1(
    signature_id: str,
    policy_id: str | None = None,
    *,
    raw_params: Mapping[str, Any] | None = None,
    model_revision: str | None = None,
) -> dict[str, Any]:
    """Fail-closed KPARAM-04 resolution binding signature, policy, and optional typed params."""
    if signature_id not in KPARAM_SIGNATURE_REGISTRY_V1:
        raise ValueError(f"KPARAM_UNKNOWN_SIGNATURE_ID:{signature_id}")
    sig = KPARAM_SIGNATURE_REGISTRY_V1[signature_id]
    eff_policy_id = policy_id or sig["defaultPolicyId"]
    if eff_policy_id not in KPARAM_POLICY_REGISTRY_V1:
        raise ValueError(f"KPARAM_UNKNOWN_POLICY_ID:{eff_policy_id}")
    pol = KPARAM_POLICY_REGISTRY_V1[eff_policy_id]

    resolved_params = resolve_typed_kanban_params_v1(raw_params) if raw_params is not None else None
    result = {
        "schema": "atlas.kparam-signature-policy-binding.v1",
        "signature": dict(sig),
        "policy": dict(pol),
        "modelRevision": model_revision,
        "typedParams": resolved_params,
        "grantsWritePermission": False,
        "grantsGpuPermission": False,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    result["bindingSha256"] = "sha256:" + hashlib.sha256(_canonical_json(result).encode("utf-8")).hexdigest()
    return result

"""Structured ordered-action intent contract + FSM authorization gate (v1).

Keeps action classification strictly separate from domain classification.
Reuses ``curie_query_intent_v1`` for deterministic identifier extraction and
``atlas_agent_event_v1`` for validated SSE notification emission.

Zero DB writes, zero LLM calls, PROPOSAL_ONLY (canonicalAuthority=False).
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from atlas_graph_runtime.atlas_agent_event_v1 import (
    AtlasAgentEventV1,
    AtlasEventValidationV1,
)
from atlas_graph_runtime.curie_query_intent_v1 import extract_structured_query_kv_v1

ActionKindV1 = Literal[
    "EXPLAIN",
    "REVIEW",
    "DIAGNOSE",
    "REPAIR_PROPOSAL",
    "IMPLEMENT",
    "TRAIN",
    "RESTART",
]

ExecutionScopeV1 = Literal[
    "READ_ONLY",
    "SCRATCH_ONLY",
    "APPROVAL_REQUIRED",
    "ABSTAIN_OR_CLARIFY",
]

_READ_ONLY_ACTIONS = frozenset({"EXPLAIN", "REVIEW", "DIAGNOSE"})
_SCRATCH_ACTIONS = frozenset({"REPAIR_PROPOSAL"})
_APPROVAL_ACTIONS = frozenset({"IMPLEMENT", "TRAIN", "RESTART"})


class OrderedIntentProposalV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_: Literal["atlas.ordered-intent-proposal.v1"] = Field(
        alias="schema", default="atlas.ordered-intent-proposal.v1"
    )
    originalQuery: str = Field(min_length=1, max_length=4000)
    orderedRequestedActions: list[ActionKindV1] = Field(default_factory=list)
    mentionedActions: list[ActionKindV1] = Field(default_factory=list)
    negatedActions: list[ActionKindV1] = Field(default_factory=list)
    hypotheticalActions: list[ActionKindV1] = Field(default_factory=list)
    exactSymbols: list[str] = Field(default_factory=list)
    domainProposals: list[str] = Field(default_factory=list)
    evidenceSpans: list[str] = Field(default_factory=list)
    ambiguous: bool = False
    abstain: bool = False
    canonicalAuthority: Literal[False] = False


class IntentAuthorizationV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    executionScope: ExecutionScopeV1
    requiresApproval: bool
    mayWriteRepo: Literal[False] = False
    mayWriteDb: Literal[False] = False
    blockedActions: list[ActionKindV1] = Field(default_factory=list)
    reason: str


def extract_stage1_symbols_for_intent_v1(query: str) -> list[str]:
    """Attach deterministic Stage-1 symbols without parsing prose as commands."""
    return extract_structured_query_kv_v1(query)["symbols"]


def authorize_intent_scope_v1(intent: OrderedIntentProposalV1) -> IntentAuthorizationV1:
    """Map an ordered-action proposal to a least-privilege FSM execution scope.

    Commands in mentionedActions, negatedActions, or hypotheticalActions NEVER
    grant execution authority.
    """
    if intent.abstain or intent.ambiguous or not intent.orderedRequestedActions:
        return IntentAuthorizationV1(
            executionScope="ABSTAIN_OR_CLARIFY",
            requiresApproval=False,
            reason="Intent is ambiguous, abstained, or has no requested action.",
        )

    approval_hits = [a for a in intent.orderedRequestedActions if a in _APPROVAL_ACTIONS]
    if approval_hits:
        return IntentAuthorizationV1(
            executionScope="APPROVAL_REQUIRED",
            requiresApproval=True,
            blockedActions=approval_hits,
            reason=f"Requested action(s) require explicit operator approval: {approval_hits}.",
        )

    if any(a in _SCRATCH_ACTIONS for a in intent.orderedRequestedActions):
        return IntentAuthorizationV1(
            executionScope="SCRATCH_ONLY",
            requiresApproval=False,
            reason="REPAIR_PROPOSAL is restricted to isolated scratch verification.",
        )

    assert all(a in _READ_ONLY_ACTIONS for a in intent.orderedRequestedActions)
    return IntentAuthorizationV1(
        executionScope="READ_ONLY",
        requiresApproval=False,
        reason="All requested actions are strictly read-only.",
    )


def build_intent_agent_event_v1(
    *,
    event_id: str,
    sequence: int,
    task_id: str,
    context_id: str,
    correlation_id: str,
    agent_id: str,
    intent: OrderedIntentProposalV1,
    timestamp: Optional[datetime] = None,
) -> AtlasAgentEventV1:
    """Build a validated atlas.agent-event.v1 notification for UI SSE dispatch."""
    auth = authorize_intent_scope_v1(intent)
    is_ambiguous = intent.ambiguous or intent.abstain or not intent.orderedRequestedActions
    event_type = "intent.ambiguous" if is_ambiguous else "intent.classified"
    severity = "warning" if (is_ambiguous or auth.requiresApproval) else "info"
    actions_label = " -> ".join(intent.orderedRequestedActions) if intent.orderedRequestedActions else "UNRESOLVED"
    return AtlasAgentEventV1(
        eventId=event_id,
        sequence=sequence,
        timestamp=timestamp or datetime.now(timezone.utc),
        taskId=task_id,
        contextId=context_id,
        correlationId=correlation_id,
        agentId=agent_id,
        eventType=event_type,
        severity=severity,
        message=f"Intent proposal: {actions_label} ({auth.executionScope})",
        protocolState="INPUT_REQUIRED" if (is_ambiguous or auth.requiresApproval) else "WORKING",
        validation=AtlasEventValidationV1(
            status="PROPOSAL_ONLY",
            canonicalAuthority=False,
            trainingEligible=False,
        ),
    )

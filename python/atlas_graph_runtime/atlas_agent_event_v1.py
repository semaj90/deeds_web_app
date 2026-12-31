"""Pydantic mirror of ``atlas.agent-event.v1`` (matches TypeScript Zod contract).

Shared compact metadata/receipt envelope for DSPy 3.5.0, A2A agents, and the
SvelteKit ``/admin/atlas`` SSE notification stream. Never carries raw vectors,
tensors, hidden thoughts, or KV-cache bytes.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

A2AProtocolStateV1 = Literal[
    "SUBMITTED",
    "WORKING",
    "INPUT_REQUIRED",
    "COMPLETED",
    "FAILED",
    "CANCELED",
]

AtlasWorkflowStateV1 = Literal[
    "VALIDATING",
    "ROLLBACK_REQUIRED",
    "ROLLED_BACK",
]

AtlasAgentEventTypeV1 = Literal[
    "task.status",
    "artifact.created",
    "tool.started",
    "tool.completed",
    "validation.completed",
    "approval.required",
    "service.health",
    "deployment.progress",
    "rollback.completed",
    "runtime.discovered",
    "intent.extracted",
    "intent.classified",
    "intent.ambiguous",
    "policy.approval_required",
    "retrieval.started",
    "retrieval.completed",
    "ace.packet.created",
    "repair.proposed",
    "verification.failed",
    "verification.passed",
]

AtlasEventSeverityV1 = Literal["info", "success", "warning", "error"]


class AtlasEventProgressV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    completed: int = Field(ge=0)
    total: int = Field(ge=0)
    unit: str = Field(min_length=1, max_length=32)


class AtlasEventRuntimeV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dspyVersion: Optional[str] = Field(default=None, max_length=32)
    gepaVersion: Optional[str] = Field(default=None, max_length=32)
    modelId: Optional[str] = Field(default=None, max_length=128)
    serviceId: Optional[str] = Field(default=None, max_length=128)
    adapter: Optional[str] = Field(default=None, max_length=128)


class AtlasEventEvidenceV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    receiptId: str = Field(min_length=1, max_length=128)
    receiptSha256: str = Field(pattern=r"^sha256:[0-9a-f]{64}$")
    workspaceRevision: Optional[str] = Field(default=None, max_length=128)
    sourceRevision: Optional[str] = Field(default=None, max_length=128)
    representationRevision: Optional[str] = Field(default=None, max_length=128)
    projectionRevision: Optional[str] = Field(default=None, max_length=128)


class AtlasEventValidationV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str = Field(min_length=1, max_length=64)
    canonicalAuthority: bool
    trainingEligible: bool


class AtlasAgentEventV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_: Literal["atlas.agent-event.v1"] = Field(alias="schema", default="atlas.agent-event.v1")
    eventId: str = Field(min_length=1, max_length=128)
    sequence: int = Field(ge=0)
    timestamp: datetime
    taskId: str = Field(min_length=1, max_length=128)
    contextId: str = Field(min_length=1, max_length=128)
    correlationId: str = Field(min_length=1, max_length=128)
    agentId: str = Field(min_length=1, max_length=128)
    eventType: AtlasAgentEventTypeV1
    severity: AtlasEventSeverityV1
    message: str = Field(min_length=1, max_length=1000)
    protocolState: Optional[A2AProtocolStateV1] = None
    workflowState: Optional[AtlasWorkflowStateV1] = None
    progress: Optional[AtlasEventProgressV1] = None
    runtime: Optional[AtlasEventRuntimeV1] = None
    evidence: Optional[AtlasEventEvidenceV1] = None
    validation: Optional[AtlasEventValidationV1] = None


def merge_agent_events_safe_v1(
    existing: list[AtlasAgentEventV1],
    incoming: list[AtlasAgentEventV1],
) -> list[AtlasAgentEventV1]:
    """Deduplicate by eventId and drop out-of-order task.status regressions."""
    seen_ids = {e.eventId for e in existing}
    max_seq_by_task: dict[str, int] = {}
    for e in existing:
        if e.sequence > max_seq_by_task.get(e.taskId, -1):
            max_seq_by_task[e.taskId] = e.sequence

    merged = list(existing)
    for evt in incoming:
        if evt.eventId in seen_ids:
            continue
        max_seq = max_seq_by_task.get(evt.taskId, -1)
        if evt.eventType == "task.status" and evt.sequence < max_seq:
            continue
        seen_ids.add(evt.eventId)
        if evt.sequence > max_seq:
            max_seq_by_task[evt.taskId] = evt.sequence
        merged.append(evt)

    merged.sort(key=lambda e: (e.sequence, e.eventId))
    return merged

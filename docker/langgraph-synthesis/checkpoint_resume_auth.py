"""Resume-time authorization and revision-binding guard for LangGraph checkpoints.

Ensures a paused or restarted LangGraph thread cannot resume with an expired
grant, a drifted workspace/workflow revision, or a mismatched thread identity,
and tracks completed node IDs so side-effecting nodes are not re-executed.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class WorkflowCheckpointResumeBindingV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_id: Literal["atlas.workflow-checkpoint-resume-binding.v1"] = Field(
        default="atlas.workflow-checkpoint-resume-binding.v1",
        alias="schema",
    )
    thread_id: str = Field(min_length=1, max_length=255)
    workflow_id: str = Field(min_length=1, max_length=255)
    workflow_revision: int = Field(ge=0)
    workspace_revision: str = Field(min_length=1, max_length=255)
    source_snapshot_revision: str = Field(min_length=1, max_length=255)
    checkpoint_id: str = Field(min_length=1, max_length=255)
    grant_id: str = Field(min_length=1, max_length=255)
    grant_expires_at: datetime
    completed_node_ids: list[str] = Field(default_factory=list, max_length=256)
    canonical_authority: Literal[False] = False


class ResumeAuthDecisionV1(BaseModel):
    model_config = ConfigDict(extra="forbid")

    allowed: bool
    reason: Literal[
        "RESUME_AUTHORIZED",
        "RESUME_THREAD_MISMATCH",
        "RESUME_WORKFLOW_REVISION_DRIFT",
        "RESUME_WORKSPACE_REVISION_DRIFT",
        "RESUME_SOURCE_SNAPSHOT_DRIFT",
        "RESUME_GRANT_EXPIRED",
    ]
    thread_id: str
    checkpoint_id: str
    skip_completed_nodes: list[str] = Field(default_factory=list)
    canonical_authority: Literal[False] = False


def _utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def validate_resume_authorization(
    *,
    persisted_checkpoint: WorkflowCheckpointResumeBindingV1,
    resume_request: WorkflowCheckpointResumeBindingV1,
    now: Optional[datetime] = None,
) -> ResumeAuthDecisionV1:
    """Revalidate grant freshness and revision identity before resuming a checkpoint."""
    current_time = _utc(now or datetime.now(timezone.utc))

    if persisted_checkpoint.thread_id != resume_request.thread_id:
        return ResumeAuthDecisionV1(
            allowed=False,
            reason="RESUME_THREAD_MISMATCH",
            thread_id=resume_request.thread_id,
            checkpoint_id=resume_request.checkpoint_id,
        )
    if (
        persisted_checkpoint.workflow_id != resume_request.workflow_id
        or persisted_checkpoint.workflow_revision != resume_request.workflow_revision
    ):
        return ResumeAuthDecisionV1(
            allowed=False,
            reason="RESUME_WORKFLOW_REVISION_DRIFT",
            thread_id=resume_request.thread_id,
            checkpoint_id=resume_request.checkpoint_id,
        )
    if persisted_checkpoint.workspace_revision != resume_request.workspace_revision:
        return ResumeAuthDecisionV1(
            allowed=False,
            reason="RESUME_WORKSPACE_REVISION_DRIFT",
            thread_id=resume_request.thread_id,
            checkpoint_id=resume_request.checkpoint_id,
        )
    if persisted_checkpoint.source_snapshot_revision != resume_request.source_snapshot_revision:
        return ResumeAuthDecisionV1(
            allowed=False,
            reason="RESUME_SOURCE_SNAPSHOT_DRIFT",
            thread_id=resume_request.thread_id,
            checkpoint_id=resume_request.checkpoint_id,
        )
    if _utc(resume_request.grant_expires_at) <= current_time:
        return ResumeAuthDecisionV1(
            allowed=False,
            reason="RESUME_GRANT_EXPIRED",
            thread_id=resume_request.thread_id,
            checkpoint_id=resume_request.checkpoint_id,
        )

    return ResumeAuthDecisionV1(
        allowed=True,
        reason="RESUME_AUTHORIZED",
        thread_id=resume_request.thread_id,
        checkpoint_id=persisted_checkpoint.checkpoint_id,
        skip_completed_nodes=list(persisted_checkpoint.completed_node_ids),
    )


async def resolve_persisted_checkpoint_binding(
    *,
    checkpointer: object | None,
    thread_id: str | None,
    fallback_binding: WorkflowCheckpointResumeBindingV1 | None,
) -> WorkflowCheckpointResumeBindingV1 | None:
    """Prefer server-persisted checkpoint metadata over client-supplied bindings."""
    if checkpointer is not None and thread_id:
        ckpt_tuple = await checkpointer.aget_tuple({"configurable": {"thread_id": thread_id}})
        metadata = getattr(ckpt_tuple, "metadata", None) if ckpt_tuple is not None else None
        if isinstance(metadata, dict) and metadata.get("atlas_resume_binding") is not None:
            return WorkflowCheckpointResumeBindingV1.model_validate(metadata["atlas_resume_binding"])
    return fallback_binding

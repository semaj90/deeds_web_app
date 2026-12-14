from datetime import datetime, timedelta, timezone
import json

from checkpoint_resume_auth import (
    WorkflowCheckpointResumeBindingV1,
    validate_resume_authorization,
)


def _binding(
    *,
    thread_id: str = "thread-atlas-1",
    workflow_revision: int = 3,
    workspace_revision: str = "sha256:ws-1",
    source_snapshot_revision: str = "sha256:snap-1",
    grant_expires_at: datetime,
    completed_node_ids: list[str] | None = None,
) -> WorkflowCheckpointResumeBindingV1:
    return WorkflowCheckpointResumeBindingV1(
        thread_id=thread_id,
        workflow_id="wf-atlas-overnight",
        workflow_revision=workflow_revision,
        workspace_revision=workspace_revision,
        source_snapshot_revision=source_snapshot_revision,
        checkpoint_id="ckpt-001",
        grant_id="grant-001",
        grant_expires_at=grant_expires_at,
        completed_node_ids=completed_node_ids if completed_node_ids is not None else ["admit", "retrieve_rag"],
    )


def test_pause_restart_resume_with_fresh_grant_skips_completed_nodes(tmp_path) -> None:
    now = datetime(2026, 12, 14, 2, 0, tzinfo=timezone.utc)
    persisted = _binding(grant_expires_at=now + timedelta(minutes=15))

    # Simulate process pause + restart via serialized JSON checkpoint store on disk
    ckpt_file = tmp_path / "checkpoint.json"
    ckpt_file.write_text(persisted.model_dump_json(by_alias=True), encoding="utf-8")
    reloaded = WorkflowCheckpointResumeBindingV1.model_validate(json.loads(ckpt_file.read_text(encoding="utf-8")))

    fresh_resume = _binding(grant_expires_at=now + timedelta(minutes=30), completed_node_ids=[])
    decision = validate_resume_authorization(
        persisted_checkpoint=reloaded,
        resume_request=fresh_resume,
        now=now,
    )
    assert decision.allowed is True
    assert decision.reason == "RESUME_AUTHORIZED"
    assert decision.skip_completed_nodes == ["admit", "retrieve_rag"]
    assert decision.canonical_authority is False


def test_resume_rejects_expired_yesterday_grant() -> None:
    now = datetime(2026, 12, 14, 2, 0, tzinfo=timezone.utc)
    persisted = _binding(grant_expires_at=now - timedelta(hours=12))
    expired_resume = _binding(grant_expires_at=now - timedelta(minutes=1))

    decision = validate_resume_authorization(
        persisted_checkpoint=persisted,
        resume_request=expired_resume,
        now=now,
    )
    assert decision.allowed is False
    assert decision.reason == "RESUME_GRANT_EXPIRED"


def test_resume_rejects_workspace_and_workflow_revision_drift() -> None:
    now = datetime(2026, 12, 14, 2, 0, tzinfo=timezone.utc)
    persisted = _binding(grant_expires_at=now + timedelta(minutes=15))

    ws_drift = _binding(workspace_revision="sha256:ws-2", grant_expires_at=now + timedelta(minutes=15))
    assert validate_resume_authorization(
        persisted_checkpoint=persisted,
        resume_request=ws_drift,
        now=now,
    ).reason == "RESUME_WORKSPACE_REVISION_DRIFT"

    wf_drift = _binding(workflow_revision=4, grant_expires_at=now + timedelta(minutes=15))
    assert validate_resume_authorization(
        persisted_checkpoint=persisted,
        resume_request=wf_drift,
        now=now,
    ).reason == "RESUME_WORKFLOW_REVISION_DRIFT"


def test_resume_rejects_thread_mismatch() -> None:
    now = datetime(2026, 12, 14, 2, 0, tzinfo=timezone.utc)
    persisted = _binding(thread_id="thread-a", grant_expires_at=now + timedelta(minutes=15))
    other_thread = _binding(thread_id="thread-b", grant_expires_at=now + timedelta(minutes=15))

    decision = validate_resume_authorization(
        persisted_checkpoint=persisted,
        resume_request=other_thread,
        now=now,
    )
    assert decision.allowed is False
    assert decision.reason == "RESUME_THREAD_MISMATCH"


def test_server_checkpointer_binding_overrides_client_persisted_binding() -> None:
    import asyncio
    from types import SimpleNamespace
    from checkpoint_resume_auth import resolve_persisted_checkpoint_binding

    future = datetime.now(timezone.utc) + timedelta(minutes=20)
    server_binding = _binding(
        thread_id="thread-server-1",
        workspace_revision="sha256:server-authoritative",
        grant_expires_at=future,
    )
    spoofed_client_persisted = _binding(
        thread_id="thread-server-1",
        workspace_revision="sha256:spoofed-by-client",
        grant_expires_at=future,
    )
    client_resume = _binding(
        thread_id="thread-server-1",
        workspace_revision="sha256:spoofed-by-client",
        grant_expires_at=future,
    )

    class FakeCheckpointer:
        async def aget_tuple(self, config):
            return SimpleNamespace(
                metadata={
                    "atlas_resume_binding": server_binding.model_dump(mode="json", by_alias=True)
                }
            )

    resolved = asyncio.run(
        resolve_persisted_checkpoint_binding(
            checkpointer=FakeCheckpointer(),
            thread_id="thread-server-1",
            fallback_binding=spoofed_client_persisted,
        )
    )
    assert resolved is not None
    assert resolved.workspace_revision == "sha256:server-authoritative"
    decision = validate_resume_authorization(
        persisted_checkpoint=resolved,
        resume_request=client_resume,
    )
    assert decision.allowed is False
    assert decision.reason == "RESUME_WORKSPACE_REVISION_DRIFT"

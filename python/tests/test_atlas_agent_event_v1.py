from __future__ import annotations

import pytest
from pydantic import ValidationError

from atlas_graph_runtime.atlas_agent_event_v1 import (
    AtlasAgentEventV1,
    merge_agent_events_safe_v1,
)


def _base_event(**overrides):
    data = {
        "schema": "atlas.agent-event.v1",
        "eventId": "evt-1",
        "sequence": 1,
        "timestamp": "2026-12-30T22:06:00Z",
        "taskId": "task-dspy-eval-01",
        "contextId": "ctx-admin-atlas",
        "correlationId": "corr-001",
        "agentId": "dspy-eval-agent",
        "eventType": "task.status",
        "severity": "info",
        "message": "DSPy 3.5.0 JSONAdapter canary submitted",
        "protocolState": "SUBMITTED",
        "runtime": {
            "dspyVersion": "3.5.0",
            "gepaVersion": "0.1.4",
            "modelId": "ornith-1.5-9b",
            "adapter": "JSONAdapter",
        },
        "validation": {
            "status": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
            "trainingEligible": False,
        },
    }
    data.update(overrides)
    return AtlasAgentEventV1.model_validate(data)


def test_validates_envelope_and_rejects_bad_sha256_or_extra_fields():
    evt = _base_event()
    dumped = evt.model_dump(by_alias=True, exclude_none=True)
    assert dumped["schema"] == "atlas.agent-event.v1"
    assert dumped["runtime"]["dspyVersion"] == "3.5.0"

    with pytest.raises(ValidationError):
        _base_event(evidence={"receiptId": "r-1", "receiptSha256": "not-a-sha256"})

    with pytest.raises(ValidationError):
        _base_event(hiddenThoughts="forbidden")


def test_dedupes_and_drops_out_of_order_task_status_regressions():
    e1 = _base_event(eventId="evt-1", sequence=1, protocolState="SUBMITTED")
    e2 = _base_event(
        eventId="evt-2",
        sequence=3,
        protocolState="FAILED",
        workflowState="ROLLED_BACK",
        severity="warning",
    )
    dup = _base_event(eventId="evt-2", sequence=3, message="duplicate")
    stale = _base_event(eventId="evt-stale", sequence=2, protocolState="WORKING")

    merged = merge_agent_events_safe_v1([e1, e2], [dup, stale])
    assert [e.eventId for e in merged] == ["evt-1", "evt-2"]

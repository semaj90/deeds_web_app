from __future__ import annotations

from atlas_graph_runtime.dspy_ordered_intent_contract_v1 import (
    OrderedIntentProposalV1,
    authorize_intent_scope_v1,
    build_intent_agent_event_v1,
    extract_stage1_symbols_for_intent_v1,
)


def test_explain_then_review_is_read_only_and_emits_intent_classified():
    query = "Explain why cosine similarity produces NaN, then review the implementation."
    intent = OrderedIntentProposalV1(
        originalQuery=query,
        orderedRequestedActions=["EXPLAIN", "REVIEW"],
        exactSymbols=extract_stage1_symbols_for_intent_v1(query),
        domainProposals=["ATLASDOM:retrieval"],
        evidenceSpans=["Explain why cosine similarity produces NaN", "review the implementation"],
    )
    assert intent.exactSymbols == ["NaN"]
    auth = authorize_intent_scope_v1(intent)
    assert auth.executionScope == "READ_ONLY"
    assert auth.requiresApproval is False
    assert auth.mayWriteRepo is False
    assert auth.mayWriteDb is False

    evt = build_intent_agent_event_v1(
        event_id="evt-intent-001",
        sequence=1,
        task_id="task-cosine-nan",
        context_id="ctx-admin-atlas",
        correlation_id="corr-001",
        agent_id="dspy-intent-agent",
        intent=intent,
    )
    assert evt.eventType == "intent.classified"
    assert evt.protocolState == "WORKING"
    assert "EXPLAIN -> REVIEW (READ_ONLY)" in evt.message
    assert evt.validation.canonicalAuthority is False


def test_negated_and_mentioned_restart_never_grant_authority():
    intent = OrderedIntentProposalV1(
        originalQuery="Explain why :8095 returned stale JSON; do not restart :8100.",
        orderedRequestedActions=["EXPLAIN"],
        negatedActions=["RESTART"],
        mentionedActions=["IMPLEMENT"],
        hypotheticalActions=["TRAIN"],
    )
    auth = authorize_intent_scope_v1(intent)
    assert auth.executionScope == "READ_ONLY"
    assert auth.requiresApproval is False


def test_repair_proposal_is_scratch_only_and_implement_requires_approval():
    scratch = OrderedIntentProposalV1(
        originalQuery="Propose a scratch fix for safe_cosine.",
        orderedRequestedActions=["DIAGNOSE", "REPAIR_PROPOSAL"],
    )
    assert authorize_intent_scope_v1(scratch).executionScope == "SCRATCH_ONLY"

    gated = OrderedIntentProposalV1(
        originalQuery="Implement the patch and restart :8095.",
        orderedRequestedActions=["IMPLEMENT", "RESTART"],
    )
    auth = authorize_intent_scope_v1(gated)
    assert auth.executionScope == "APPROVAL_REQUIRED"
    assert auth.requiresApproval is True
    assert auth.blockedActions == ["IMPLEMENT", "RESTART"]


def test_ambiguous_intent_emits_warning_and_abstains():
    intent = OrderedIntentProposalV1(
        originalQuery="maybe check that thing",
        ambiguous=True,
    )
    auth = authorize_intent_scope_v1(intent)
    assert auth.executionScope == "ABSTAIN_OR_CLARIFY"
    evt = build_intent_agent_event_v1(
        event_id="evt-intent-amb-1",
        sequence=2,
        task_id="task-amb",
        context_id="ctx-admin-atlas",
        correlation_id="corr-002",
        agent_id="dspy-intent-agent",
        intent=intent,
    )
    assert evt.eventType == "intent.ambiguous"
    assert evt.severity == "warning"
    assert evt.protocolState == "INPUT_REQUIRED"
